//! Staged HTML uploads (docs/widget-html.md §9.2). An agent whose document is
//! larger than an inline source uploads the bytes itself, through its own
//! session's authenticated gateway: it begins an upload, appends ordered
//! chunks, seals it with the digest and size it expects and publishes it by
//! id. The Controller never reads a file on the agent's behalf, so nothing
//! here can see more than the agent chose to send.
//!
//! A row is bound to its session, the worker grant that began it and the
//! transcript generation it began under (read under the generation row's
//! lock, the lock Clear's bump takes). Every step requires the same grant
//! and generation; Clear deletes the session's rows in its own transaction;
//! a row expires `HTML_STAGE_TTL_MS` after it began. A publish consumes its
//! row in the widget write's transaction ([`consume_stage`]), so a staged
//! upload becomes at most one version. Staged bytes count toward the
//! Controller-wide HTML bound (`TOTAL_HTML_BYTES`) and a per-session bound.
use super::super::{StorageBackend, Store};
use anyhow::Result;

/// How long an upload may stay staged after it began.
pub const HTML_STAGE_TTL_MS: i64 = 15 * 60 * 1000;
/// Uploads one session may have staged at once.
pub const HTML_STAGES_PER_SESSION: i64 = 4;
/// Bytes one session may have staged at once: two whole sources.
pub const HTML_STAGED_BYTES_PER_SESSION: i64 = 2 * 1024 * 1024;
/// Largest chunk one append carries.
pub const HTML_STAGE_CHUNK_BYTES: usize = 128 * 1024;
/// Largest upload: one HTML source.
pub const HTML_STAGE_BYTES: i64 = 1024 * 1024;

/// Who may use a staged upload: the session, the worker grant that began it
/// and the transcript generation it began under.
#[derive(Debug, Clone, Copy)]
pub struct StageOwner<'a> {
    pub session_id: &'a str,
    pub grant_id: &'a str,
}

/// What beginning an upload did.
#[derive(Debug, PartialEq, Eq)]
pub enum StageBegin {
    Begun {
        expires_at_ms: i64,
    },
    /// The same id was begun before (a retried begin) by this owner.
    Existing {
        bytes: i64,
        sealed: bool,
        expires_at_ms: i64,
    },
    /// The session already has `HTML_STAGES_PER_SESSION` uploads staged.
    Limit,
}

/// Which bound an append would exceed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StageBound {
    /// The upload would exceed one source (`HTML_STAGE_BYTES`).
    Upload,
    /// The session's staged bytes would exceed `HTML_STAGED_BYTES_PER_SESSION`.
    Session,
    /// The Controller's stored HTML would exceed `widgets.html_bytes_total`.
    Controller,
}

/// What appending a chunk did.
#[derive(Debug, PartialEq, Eq)]
pub enum StageAppend {
    /// Stored; the upload now holds `bytes`.
    Appended {
        bytes: i64,
    },
    /// The chunk ends exactly where the upload does and its bytes are the
    /// upload's tail: a retried append, nothing stored again.
    Repeated {
        bytes: i64,
    },
    /// The chunk does not start where the upload ends (`bytes`).
    Offset {
        bytes: i64,
    },
    /// The upload is sealed; nothing more is appended.
    Sealed,
    Limit(StageBound),
    /// No such upload for this owner and generation (never begun, expired,
    /// aborted, consumed or cleared).
    Unknown,
}

/// What sealing an upload did.
#[derive(Debug, PartialEq, Eq)]
pub enum StageSeal {
    /// Sealed (or already sealed with the same digest): the upload's bytes.
    Sealed {
        content: Vec<u8>,
    },
    /// The upload holds `bytes` with another size or digest; still open
    /// unless `sealed`.
    Mismatch {
        bytes: i64,
        sealed: bool,
    },
    Unknown,
}

/// The upload a publish consumes: in its transaction, under its admitted
/// generation, sealed with `sha256`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StagedClaim {
    pub staged_id: String,
    pub grant_id: String,
    pub sha256: String,
}

const BEGIN_PG: &str = "SET TRANSACTION ISOLATION LEVEL READ COMMITTED";
/// Reserves the SQLite writer before the first read (see `BEGIN_WRITE_SQLITE`).
const BEGIN_SQLITE: &str = "UPDATE session_widget_html_stages SET bytes = bytes WHERE FALSE";

/// The generation now, under the row locks a widget write takes (the
/// session row, then the generation row Clear's bump takes, in Clear's
/// order); `None` when the session is gone.
macro_rules! lock_generation {
    ($tx:expr, $lock_session:expr, $session:expr) => {{
        if sqlx::query($lock_session)
            .bind($session)
            .fetch_optional(&mut *$tx)
            .await?
            .is_none()
        {
            None
        } else {
            let (generation,): (i64,) = sqlx::query_as(super::clears::LOCK_GENERATION)
                .bind($session)
                .fetch_one(&mut *$tx)
                .await?;
            Some(generation)
        }
    }};
}

/// Bytes the session's live (unexpired) uploads hold, and how many there are.
const SESSION_STAGES: &str = "SELECT COUNT(*), CAST(COALESCE(SUM(bytes), 0) AS BIGINT) \
     FROM session_widget_html_stages WHERE session_id = $1 AND expires_at_ms > $2";

/// A live upload of this owner and generation (the caller appends the row
/// lock clause where the backend has one).
const OWNED: &str = "SELECT bytes, content, sha256 FROM session_widget_html_stages \
     WHERE session_id = $1 AND staged_id = $2 AND grant_id = $3 AND generation = $4 \
     AND expires_at_ms > $5";

/// Consume a sealed upload inside a widget write's transaction (after the
/// write's generation check). Returns whether the claimed upload was there.
pub(super) const CONSUME: &str = "DELETE FROM session_widget_html_stages \
     WHERE session_id = $1 AND staged_id = $2 AND grant_id = $3 AND generation = $4 \
     AND sha256 = $5 AND expires_at_ms > $6";

/// Deletes the session's rows inside Clear's transaction.
pub(super) const CLEAR: &str = "DELETE FROM session_widget_html_stages WHERE session_id = $1";

/// Deletes every expired upload (the collector's sweep).
pub(in crate::store) const EXPIRED: &str =
    "DELETE FROM session_widget_html_stages WHERE expires_at_ms <= $1";

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest as _, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

/// Consume `claim` in a widget write's transaction; `false` when it is
/// gone (expired, aborted, consumed, cleared, or another grant's).
macro_rules! consume_stage {
    ($tx:expr, $session:expr, $generation:expr, $claim:expr, $now:expr) => {{
        let claim: &$crate::store::session_widgets::html_stages::StagedClaim = $claim;
        sqlx::query($crate::store::session_widgets::html_stages::CONSUME)
            .bind($session)
            .bind(&claim.staged_id)
            .bind(&claim.grant_id)
            .bind($generation)
            .bind(&claim.sha256)
            .bind($now)
            .execute(&mut *$tx)
            .await?
            .rows_affected()
            == 1
    }};
}
pub(super) use consume_stage;

impl Store {
    /// Begin upload `staged_id` for `owner`, bound to the generation now.
    /// A retried begin of the same id by the same owner reports it.
    pub async fn begin_html_stage(
        &self,
        owner: StageOwner<'_>,
        staged_id: &str,
        now_ms: i64,
    ) -> Result<StageBegin> {
        let StageOwner {
            session_id,
            grant_id,
        } = owner;
        let expires = now_ms + HTML_STAGE_TTL_MS;
        macro_rules! begin {
            ($db:expr, $begin:expr, $lock_session:expr) => {{
                let mut tx = $db.pool.begin().await?;
                sqlx::query($begin).execute(&mut *tx).await?;
                let Some(generation) = lock_generation!(tx, $lock_session, session_id) else {
                    anyhow::bail!("session {session_id} does not exist");
                };
                let existing: Option<(String, i64, i64, i64, Option<String>)> = sqlx::query_as(
                    "SELECT grant_id, generation, bytes, expires_at_ms, sha256 \
                     FROM session_widget_html_stages WHERE session_id = $1 AND staged_id = $2",
                )
                .bind(session_id)
                .bind(staged_id)
                .fetch_optional(&mut *tx)
                .await?;
                let outcome = match existing {
                    Some((grant, born, bytes, expires_at_ms, sha256))
                        if grant == grant_id && born == generation && expires_at_ms > now_ms =>
                    {
                        StageBegin::Existing {
                            bytes,
                            sealed: sha256.is_some(),
                            expires_at_ms,
                        }
                    }
                    // Another grant's, an older generation's or an expired
                    // upload of the same id: a new upload replaces it.
                    existing => {
                        let (count, _): (i64, i64) = sqlx::query_as(SESSION_STAGES)
                            .bind(session_id)
                            .bind(now_ms)
                            .fetch_one(&mut *tx)
                            .await?;
                        let live = existing.is_some_and(|(_, _, _, at, _)| at > now_ms);
                        if count - i64::from(live) >= HTML_STAGES_PER_SESSION {
                            StageBegin::Limit
                        } else {
                            sqlx::query(
                                "DELETE FROM session_widget_html_stages \
                                 WHERE session_id = $1 AND staged_id = $2",
                            )
                            .bind(session_id)
                            .bind(staged_id)
                            .execute(&mut *tx)
                            .await?;
                            sqlx::query(
                                "INSERT INTO session_widget_html_stages (session_id, staged_id, grant_id, \
                                 generation, bytes, content, sha256, created_at_ms, expires_at_ms) \
                                 VALUES ($1, $2, $3, $4, 0, $5, NULL, $6, $7)",
                            )
                            .bind(session_id)
                            .bind(staged_id)
                            .bind(grant_id)
                            .bind(generation)
                            .bind(Vec::<u8>::new())
                            .bind(now_ms)
                            .bind(expires)
                            .execute(&mut *tx)
                            .await?;
                            StageBegin::Begun {
                                expires_at_ms: expires,
                            }
                        }
                    }
                };
                tx.commit().await?;
                outcome
            }};
        }
        Ok(match &self.backend {
            StorageBackend::Postgres(db) => begin!(db, BEGIN_PG, super::LOCK_SESSION_PG),
            StorageBackend::Sqlite(db) => begin!(db, BEGIN_SQLITE, super::LOCK_SESSION_SQLITE),
        })
    }

    /// Append `chunk` at `offset` of upload `staged_id`. Chunks are ordered:
    /// the offset must be where the upload ends, except that a retried
    /// append (the chunk is the upload's tail) is reported, not stored twice.
    /// `controller_bytes` is the live `widgets.html_bytes_total`.
    pub async fn append_html_stage(
        &self,
        owner: StageOwner<'_>,
        staged_id: &str,
        offset: i64,
        chunk: &[u8],
        controller_bytes: i64,
        now_ms: i64,
    ) -> Result<StageAppend> {
        let StageOwner {
            session_id,
            grant_id,
        } = owner;
        let length = i64::try_from(chunk.len()).unwrap_or(i64::MAX);
        macro_rules! append {
            ($db:expr, $begin:expr, $lock_session:expr, $owned:expr, $total_lock:expr) => {{
                let mut tx = $db.pool.begin().await?;
                sqlx::query($begin).execute(&mut *tx).await?;
                let Some(generation) = lock_generation!(tx, $lock_session, session_id) else {
                    tx.rollback().await?;
                    return Ok(StageAppend::Unknown);
                };
                let row: Option<(i64, Vec<u8>, Option<String>)> = sqlx::query_as($owned)
                    .bind(session_id)
                    .bind(staged_id)
                    .bind(grant_id)
                    .bind(generation)
                    .bind(now_ms)
                    .fetch_optional(&mut *tx)
                    .await?;
                let outcome = match row {
                    None => StageAppend::Unknown,
                    Some((_, _, Some(_))) => StageAppend::Sealed,
                    Some((bytes, content, None)) if offset != bytes => {
                        let tail = usize::try_from(offset).ok().and_then(|start| {
                            content.get(start..start.checked_add(chunk.len())?)
                        });
                        if offset + length == bytes && tail == Some(chunk) {
                            StageAppend::Repeated { bytes }
                        } else {
                            StageAppend::Offset { bytes }
                        }
                    }
                    Some((bytes, mut content, None)) => {
                        let (_, staged): (i64, i64) = sqlx::query_as(SESSION_STAGES)
                            .bind(session_id)
                            .bind(now_ms)
                            .fetch_one(&mut *tx)
                            .await?;
                        if bytes + length > HTML_STAGE_BYTES {
                            StageAppend::Limit(StageBound::Upload)
                        } else if staged + length > HTML_STAGED_BYTES_PER_SESSION {
                            StageAppend::Limit(StageBound::Session)
                        } else {
                            sqlx::query($total_lock).execute(&mut *tx).await?;
                            let (total,): (i64,) = sqlx::query_as(
                                super::html_versions::TOTAL_HTML_BYTES,
                            )
                            .fetch_one(&mut *tx)
                            .await?;
                            if total.saturating_add(length) > controller_bytes {
                                StageAppend::Limit(StageBound::Controller)
                            } else {
                                content.extend_from_slice(chunk);
                                sqlx::query(
                                    "UPDATE session_widget_html_stages SET content = $1, bytes = $2 \
                                     WHERE session_id = $3 AND staged_id = $4",
                                )
                                .bind(&content)
                                .bind(bytes + length)
                                .bind(session_id)
                                .bind(staged_id)
                                .execute(&mut *tx)
                                .await?;
                                StageAppend::Appended {
                                    bytes: bytes + length,
                                }
                            }
                        }
                    }
                };
                tx.commit().await?;
                outcome
            }};
        }
        Ok(match &self.backend {
            StorageBackend::Postgres(db) => append!(
                db,
                BEGIN_PG,
                super::LOCK_SESSION_PG,
                &format!("{OWNED} FOR UPDATE"),
                super::html_versions::LOCK_HTML_TOTAL_PG
            ),
            StorageBackend::Sqlite(db) => append!(
                db,
                BEGIN_SQLITE,
                super::LOCK_SESSION_SQLITE,
                OWNED,
                super::html_versions::LOCK_HTML_TOTAL_SQLITE
            ),
        })
    }

    /// Seal upload `staged_id` when it holds exactly `bytes` with digest
    /// `sha256`; sealing again with the same digest repeats the answer.
    pub async fn seal_html_stage(
        &self,
        owner: StageOwner<'_>,
        staged_id: &str,
        bytes: i64,
        sha256: &str,
        now_ms: i64,
    ) -> Result<StageSeal> {
        let StageOwner {
            session_id,
            grant_id,
        } = owner;
        macro_rules! seal {
            ($db:expr, $begin:expr, $lock_session:expr, $owned:expr) => {{
                let mut tx = $db.pool.begin().await?;
                sqlx::query($begin).execute(&mut *tx).await?;
                let Some(generation) = lock_generation!(tx, $lock_session, session_id) else {
                    tx.rollback().await?;
                    return Ok(StageSeal::Unknown);
                };
                let row: Option<(i64, Vec<u8>, Option<String>)> = sqlx::query_as($owned)
                    .bind(session_id)
                    .bind(staged_id)
                    .bind(grant_id)
                    .bind(generation)
                    .bind(now_ms)
                    .fetch_optional(&mut *tx)
                    .await?;
                let outcome = match row {
                    None => StageSeal::Unknown,
                    Some((stored, content, sealed)) => {
                        let matches = stored == bytes && sha256_hex(&content) == sha256;
                        if !matches {
                            StageSeal::Mismatch {
                                bytes: stored,
                                sealed: sealed.is_some(),
                            }
                        } else {
                            if sealed.is_none() {
                                sqlx::query(
                                    "UPDATE session_widget_html_stages SET sha256 = $1 \
                                     WHERE session_id = $2 AND staged_id = $3",
                                )
                                .bind(sha256)
                                .bind(session_id)
                                .bind(staged_id)
                                .execute(&mut *tx)
                                .await?;
                            }
                            StageSeal::Sealed { content }
                        }
                    }
                };
                tx.commit().await?;
                outcome
            }};
        }
        Ok(match &self.backend {
            StorageBackend::Postgres(db) => seal!(
                db,
                BEGIN_PG,
                super::LOCK_SESSION_PG,
                &format!("{OWNED} FOR UPDATE")
            ),
            StorageBackend::Sqlite(db) => {
                seal!(db, BEGIN_SQLITE, super::LOCK_SESSION_SQLITE, OWNED)
            }
        })
    }

    /// A sealed upload's bytes for `owner` under `generation`, when it is
    /// still staged with digest `sha256`. The publish that reads it consumes
    /// it in its own transaction ([`StagedClaim`]).
    pub async fn sealed_html_stage(
        &self,
        owner: StageOwner<'_>,
        staged_id: &str,
        sha256: &str,
        generation: i64,
        now_ms: i64,
    ) -> Result<Option<Vec<u8>>> {
        let sql = format!("{OWNED} AND sha256 = $6");
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, (i64, Vec<u8>, Option<String>)>(&sql)
                    .bind(owner.session_id)
                    .bind(staged_id)
                    .bind(owner.grant_id)
                    .bind(generation)
                    .bind(now_ms)
                    .bind(sha256)
                    .fetch_optional(&$db.pool)
                    .await?
            };
        }
        let row = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        Ok(row.map(|(_, content, _)| content))
    }

    /// Abort upload `staged_id` of `owner`: the bytes it held, `None` when
    /// there was none.
    pub async fn abort_html_stage(
        &self,
        owner: StageOwner<'_>,
        staged_id: &str,
    ) -> Result<Option<i64>> {
        let sql = "DELETE FROM session_widget_html_stages \
                   WHERE session_id = $1 AND staged_id = $2 AND grant_id = $3 RETURNING bytes";
        macro_rules! abort {
            ($db:expr) => {
                sqlx::query_as::<_, (i64,)>(sql)
                    .bind(owner.session_id)
                    .bind(staged_id)
                    .bind(owner.grant_id)
                    .fetch_optional(&$db.pool)
                    .await?
            };
        }
        let row = match &self.backend {
            StorageBackend::Postgres(db) => abort!(db),
            StorageBackend::Sqlite(db) => abort!(db),
        };
        Ok(row.map(|(bytes,)| bytes))
    }

    /// Delete the session's expired uploads; the bytes they held.
    pub async fn expire_session_html_stages(&self, session_id: &str, now_ms: i64) -> Result<i64> {
        let sql = "DELETE FROM session_widget_html_stages \
                   WHERE session_id = $1 AND expires_at_ms <= $2 RETURNING bytes";
        macro_rules! expire {
            ($db:expr) => {
                sqlx::query_as::<_, (i64,)>(sql)
                    .bind(session_id)
                    .bind(now_ms)
                    .fetch_all(&$db.pool)
                    .await?
            };
        }
        let rows = match &self.backend {
            StorageBackend::Postgres(db) => expire!(db),
            StorageBackend::Sqlite(db) => expire!(db),
        };
        Ok(rows.into_iter().map(|(bytes,)| bytes).sum())
    }

    /// Delete every expired upload (the collector's sweep, for sessions that
    /// never stage again). Returns how many went.
    pub async fn expire_html_stages(&self, now_ms: i64) -> Result<u64> {
        Ok(match &self.backend {
            StorageBackend::Postgres(db) => sqlx::query(EXPIRED)
                .bind(now_ms)
                .execute(&db.pool)
                .await?
                .rows_affected(),
            StorageBackend::Sqlite(db) => sqlx::query(EXPIRED)
                .bind(now_ms)
                .execute(&db.pool)
                .await?
                .rows_affected(),
        })
    }
}
