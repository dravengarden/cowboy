//! Staged HTML uploads (docs/widget-html.md §9.2). An agent whose document is
//! larger than an inline source uploads the bytes itself, through its own
//! session's authenticated gateway: it begins an upload, appends ordered
//! chunks, seals it with the digest and size it expects and publishes it by
//! id. The Controller never reads a file on the agent's behalf, so nothing
//! here can see more than the agent chose to send.
//!
//! An upload is a row of `session_widget_html_stages` (owner, size, digest,
//! expiry) and one row of `session_widget_html_stage_chunks` per appended
//! chunk, keyed by its offset: an append inserts its chunk and never reads
//! or rewrites the bytes the upload already holds, so its database work is
//! bounded by the chunk, and an upload holds at most `HTML_STAGE_CHUNKS`
//! chunks. Seal and publish assemble the chunks in offset order.
//!
//! A row is bound to its session, the worker grant that began it and the
//! transcript generation it began under. Every step names the generation it
//! was admitted under ([`StageOwner::generation`]) and runs under the
//! generation row's lock (the lock Clear's bump takes), so a step admitted
//! before a Clear that committed since is refused as cleared. Clear deletes
//! the session's uploads in its own transaction; an upload expires
//! `HTML_STAGE_TTL_MS` after it began, judged with the clock read at the
//! locked row, and the expiry job ([`Store::expire_html_stages`]) deletes it
//! and reports its bytes for refunding. A publish consumes its upload in the
//! widget write's transaction ([`consume_stage`]), so a staged upload
//! becomes at most one version. Upload ids are random and never reused; a
//! begin receipt keeps the id an operation was given for the upload's
//! lifetime. Staged bytes count toward the Controller-wide HTML bound
//! (`TOTAL_HTML_BYTES`) and a per-session bound.
use super::super::{StorageBackend, Store};
use anyhow::Result;

/// How long an upload may stay staged after it began.
pub const HTML_STAGE_TTL_MS: i64 = 15 * 60 * 1000;
/// Uploads one session may have staged at once.
pub const HTML_STAGES_PER_SESSION: i64 = 4;
/// Largest upload: one HTML source (`widgets::html::HTML_SOURCE_BYTES`).
pub const HTML_STAGE_BYTES: i64 = 4 * 1024 * 1024;
/// Bytes one session may have staged at once: two whole sources.
pub const HTML_STAGED_BYTES_PER_SESSION: i64 = 2 * HTML_STAGE_BYTES;
/// Largest chunk one append carries.
pub const HTML_STAGE_CHUNK_BYTES: usize = 128 * 1024;
/// The chunk size the chunk bound is derived from: a whole source in
/// chunks of at least this size fits `HTML_STAGE_CHUNKS`.
pub const HTML_STAGE_MIN_CHUNK_BYTES: i64 = 8 * 1024;
/// Chunks one upload may hold.
pub const HTML_STAGE_CHUNKS: i64 = HTML_STAGE_BYTES / HTML_STAGE_MIN_CHUNK_BYTES;

/// The clock a step judges expiry with, read once its rows are locked.
pub type StageClock<'a> = &'a (dyn Fn() -> i64 + Send + Sync);

/// The wall clock in milliseconds.
#[must_use]
pub fn wall_clock_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// Who may use a staged upload: the session, the worker grant that began it
/// and the transcript generation the step was admitted under.
#[derive(Debug, Clone, Copy)]
pub struct StageOwner<'a> {
    pub session_id: &'a str,
    pub grant_id: &'a str,
    pub generation: i64,
}

/// What beginning an upload did.
#[derive(Debug, PartialEq, Eq)]
pub enum StageBegin {
    Begun {
        staged_id: String,
        expires_at_ms: i64,
    },
    /// This operation began an upload before (a retried begin) and it is
    /// still staged.
    Existing {
        staged_id: String,
        bytes: i64,
        sealed: bool,
        expires_at_ms: i64,
    },
    /// This operation began `staged_id` before and that upload is gone
    /// (published, aborted, refused at seal, cleared or expired): a retried
    /// begin never creates a second upload; another operation begins one.
    Gone { staged_id: String },
    /// The session already has `HTML_STAGES_PER_SESSION` uploads staged.
    Limit,
    /// A Clear committed since the step was admitted.
    Cleared,
}

/// Which bound an append would exceed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StageBound {
    /// The upload would exceed one source (`HTML_STAGE_BYTES`).
    Upload,
    /// The upload would hold more than `HTML_STAGE_CHUNKS` chunks.
    Chunks,
    /// The session's staged bytes would exceed `HTML_STAGED_BYTES_PER_SESSION`.
    Session,
    /// The Controller's stored HTML would exceed `widgets.html_bytes_total`.
    Controller,
}

/// What appending a chunk did. `R` is the refusal of the byte charge.
#[derive(Debug, PartialEq, Eq)]
pub enum StageAppend<R> {
    /// Stored; the upload now holds `bytes`.
    Appended {
        bytes: i64,
    },
    /// The upload already holds exactly this chunk at this offset: a
    /// retried append, answered without storing or charging anything.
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
    /// The byte charge refused the chunk; nothing was stored.
    Charge(R),
    /// No such upload for this owner (never begun, expired, aborted,
    /// consumed or cleared).
    Unknown,
    /// A Clear committed since the step was admitted.
    Cleared,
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
    /// The bytes are what the agent named but not a publishable source: the
    /// upload was deleted in the same transaction, freeing `bytes`.
    Invalid {
        message: String,
        bytes: i64,
    },
    Unknown,
    /// A Clear committed since the step was admitted.
    Cleared,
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
const OWNED: &str = "SELECT bytes, sha256 FROM session_widget_html_stages \
     WHERE session_id = $1 AND staged_id = $2 AND grant_id = $3 AND generation = $4 \
     AND expires_at_ms > $5";

/// An upload's chunks in offset order.
const CHUNKS: &str = "SELECT content FROM session_widget_html_stage_chunks \
     WHERE session_id = $1 AND staged_id = $2 ORDER BY chunk_offset";

/// Delete an upload's chunks (with the upload row, in its transaction).
pub(super) const DELETE_CHUNKS: &str =
    "DELETE FROM session_widget_html_stage_chunks WHERE session_id = $1 AND staged_id = $2";

/// Consume a sealed upload inside a widget write's transaction (after the
/// write's generation check). Returns whether the claimed upload was there.
pub(super) const CONSUME: &str = "DELETE FROM session_widget_html_stages \
     WHERE session_id = $1 AND staged_id = $2 AND grant_id = $3 AND generation = $4 \
     AND sha256 = $5 AND expires_at_ms > $6";

/// Deletes the session's uploads inside Clear's transaction.
pub(super) const CLEAR: &str = "DELETE FROM session_widget_html_stages WHERE session_id = $1";
/// Deletes the session's chunks inside Clear's transaction.
pub(super) const CLEAR_CHUNKS: &str =
    "DELETE FROM session_widget_html_stage_chunks WHERE session_id = $1";

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest as _, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

/// A fresh upload id: `stg-` and 32 random lowercase hex digits. Never
/// derived from the request, so no retry can recreate an id.
fn random_staged_id() -> String {
    use std::fmt::Write as _;
    let bytes: [u8; 16] = rand::random();
    bytes.iter().fold(String::from("stg-"), |mut id, byte| {
        let _ = write!(id, "{byte:02x}");
        id
    })
}

/// Consume `claim` in a widget write's transaction, its expiry judged now
/// (at the statement, after the write's locks); `false` when it is gone
/// (expired, aborted, consumed, cleared, or another grant's).
macro_rules! consume_stage {
    ($tx:expr, $session:expr, $generation:expr, $claim:expr) => {{
        let claim: &$crate::store::session_widgets::html_stages::StagedClaim = $claim;
        let consumed = sqlx::query($crate::store::session_widgets::html_stages::CONSUME)
            .bind($session)
            .bind(&claim.staged_id)
            .bind(&claim.grant_id)
            .bind($generation)
            .bind(&claim.sha256)
            .bind($crate::store::session_widgets::html_stages::wall_clock_ms())
            .execute(&mut *$tx)
            .await?
            .rows_affected()
            == 1;
        if consumed {
            sqlx::query($crate::store::session_widgets::html_stages::DELETE_CHUNKS)
                .bind($session)
                .bind(&claim.staged_id)
                .execute(&mut *$tx)
                .await?;
        }
        consumed
    }};
}
pub(super) use consume_stage;

impl Store {
    /// Begin an upload for `owner` as `operation`. A retried begin of the
    /// same operation answers the upload it began (or that it is gone)
    /// while its receipt lasts, and never creates another.
    #[allow(clippy::too_many_lines)]
    pub async fn begin_html_stage(
        &self,
        owner: StageOwner<'_>,
        operation: &str,
        clock: StageClock<'_>,
    ) -> Result<StageBegin> {
        let StageOwner {
            session_id,
            grant_id,
            generation: admitted,
        } = owner;
        macro_rules! begin {
            ($db:expr, $begin:expr, $lock_session:expr) => {{
                let mut tx = $db.pool.begin().await?;
                sqlx::query($begin).execute(&mut *tx).await?;
                let Some(generation) = lock_generation!(tx, $lock_session, session_id) else {
                    anyhow::bail!("session {session_id} does not exist");
                };
                if generation != admitted {
                    tx.rollback().await?;
                    return Ok(StageBegin::Cleared);
                }
                let now_ms = clock();
                let receipt: Option<(String, String)> = sqlx::query_as(
                    "SELECT staged_id, grant_id FROM session_widget_html_stage_begins \
                     WHERE session_id = $1 AND operation_id = $2 AND expires_at_ms > $3",
                )
                .bind(session_id)
                .bind(operation)
                .bind(now_ms)
                .fetch_optional(&mut *tx)
                .await?;
                let outcome = if let Some((staged_id, grant)) = receipt {
                    let row: Option<(i64, Option<String>, i64)> = if grant == grant_id {
                        sqlx::query_as(
                            "SELECT bytes, sha256, expires_at_ms FROM session_widget_html_stages \
                             WHERE session_id = $1 AND staged_id = $2 AND grant_id = $3 \
                             AND generation = $4 AND expires_at_ms > $5",
                        )
                        .bind(session_id)
                        .bind(&staged_id)
                        .bind(grant_id)
                        .bind(generation)
                        .bind(now_ms)
                        .fetch_optional(&mut *tx)
                        .await?
                    } else {
                        None
                    };
                    match row {
                        Some((bytes, sha256, expires_at_ms)) => StageBegin::Existing {
                            staged_id,
                            bytes,
                            sealed: sha256.is_some(),
                            expires_at_ms,
                        },
                        None => StageBegin::Gone { staged_id },
                    }
                } else {
                    let (count, _): (i64, i64) = sqlx::query_as(SESSION_STAGES)
                        .bind(session_id)
                        .bind(now_ms)
                        .fetch_one(&mut *tx)
                        .await?;
                    if count >= HTML_STAGES_PER_SESSION {
                        StageBegin::Limit
                    } else {
                        let staged_id = random_staged_id();
                        let expires = now_ms + HTML_STAGE_TTL_MS;
                        sqlx::query(
                            "INSERT INTO session_widget_html_stages (session_id, staged_id, grant_id, \
                             generation, bytes, content, sha256, created_at_ms, expires_at_ms) \
                             VALUES ($1, $2, $3, $4, 0, $5, NULL, $6, $7)",
                        )
                        .bind(session_id)
                        .bind(&staged_id)
                        .bind(grant_id)
                        .bind(generation)
                        .bind(Vec::<u8>::new())
                        .bind(now_ms)
                        .bind(expires)
                        .execute(&mut *tx)
                        .await?;
                        // An expired receipt of the same operation is replaced.
                        sqlx::query(
                            "INSERT INTO session_widget_html_stage_begins (session_id, operation_id, \
                             staged_id, grant_id, expires_at_ms) VALUES ($1, $2, $3, $4, $5) \
                             ON CONFLICT (session_id, operation_id) DO UPDATE SET \
                             staged_id = excluded.staged_id, grant_id = excluded.grant_id, \
                             expires_at_ms = excluded.expires_at_ms",
                        )
                        .bind(session_id)
                        .bind(operation)
                        .bind(&staged_id)
                        .bind(grant_id)
                        .bind(expires)
                        .execute(&mut *tx)
                        .await?;
                        StageBegin::Begun {
                            staged_id,
                            expires_at_ms: expires,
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
    /// the offset must be where the upload ends, except that a chunk the
    /// upload already holds at that offset (a retried append) is reported,
    /// neither stored nor charged again. `charge` takes the chunk's bytes
    /// from the session's budget once every other check passed, under the
    /// upload's lock; its refusal stores nothing. `controller_bytes` is the
    /// live `widgets.html_bytes_total`.
    #[allow(clippy::too_many_arguments, clippy::too_many_lines)]
    pub async fn append_html_stage<R: Send>(
        &self,
        owner: StageOwner<'_>,
        staged_id: &str,
        offset: i64,
        chunk: &[u8],
        controller_bytes: i64,
        clock: StageClock<'_>,
        charge: impl FnOnce(i64) -> Result<(), R> + Send,
    ) -> Result<StageAppend<R>> {
        let StageOwner {
            session_id,
            grant_id,
            generation: admitted,
        } = owner;
        let length = i64::try_from(chunk.len()).unwrap_or(i64::MAX);
        let mut charge = Some(charge);
        macro_rules! append {
            ($db:expr, $begin:expr, $lock_session:expr, $owned:expr, $total_lock:expr) => {{
                let mut tx = $db.pool.begin().await?;
                sqlx::query($begin).execute(&mut *tx).await?;
                let Some(generation) = lock_generation!(tx, $lock_session, session_id) else {
                    tx.rollback().await?;
                    return Ok(StageAppend::Unknown);
                };
                if generation != admitted {
                    tx.rollback().await?;
                    return Ok(StageAppend::Cleared);
                }
                let now_ms = clock();
                let row: Option<(i64, Option<String>)> = sqlx::query_as($owned)
                    .bind(session_id)
                    .bind(staged_id)
                    .bind(grant_id)
                    .bind(generation)
                    .bind(now_ms)
                    .fetch_optional(&mut *tx)
                    .await?;
                let Some((bytes, sealed)) = row else {
                    tx.rollback().await?;
                    return Ok(StageAppend::Unknown);
                };
                let held: Option<(Vec<u8>,)> = sqlx::query_as(
                    "SELECT content FROM session_widget_html_stage_chunks \
                     WHERE session_id = $1 AND staged_id = $2 AND chunk_offset = $3",
                )
                .bind(session_id)
                .bind(staged_id)
                .bind(offset)
                .fetch_optional(&mut *tx)
                .await?;
                let decided = match held {
                    Some((held,)) if held == chunk => Some(StageAppend::Repeated { bytes }),
                    Some(_) => Some(StageAppend::Offset { bytes }),
                    None if sealed.is_some() => Some(StageAppend::Sealed),
                    None if offset != bytes => Some(StageAppend::Offset { bytes }),
                    None => None,
                };
                if let Some(decided) = decided {
                    tx.rollback().await?;
                    return Ok(decided);
                }
                let (chunks,): (i64,) = sqlx::query_as(
                    "SELECT COUNT(*) FROM session_widget_html_stage_chunks \
                     WHERE session_id = $1 AND staged_id = $2",
                )
                .bind(session_id)
                .bind(staged_id)
                .fetch_one(&mut *tx)
                .await?;
                let (_, staged): (i64, i64) = sqlx::query_as(SESSION_STAGES)
                    .bind(session_id)
                    .bind(now_ms)
                    .fetch_one(&mut *tx)
                    .await?;
                let bound = if chunks >= HTML_STAGE_CHUNKS {
                    Some(StageBound::Chunks)
                } else if bytes + length > HTML_STAGE_BYTES {
                    Some(StageBound::Upload)
                } else if staged + length > HTML_STAGED_BYTES_PER_SESSION {
                    Some(StageBound::Session)
                } else {
                    sqlx::query($total_lock).execute(&mut *tx).await?;
                    let (total,): (i64,) =
                        sqlx::query_as(super::html_versions::TOTAL_HTML_BYTES)
                            .fetch_one(&mut *tx)
                            .await?;
                    (total.saturating_add(length) > controller_bytes)
                        .then_some(StageBound::Controller)
                };
                if let Some(bound) = bound {
                    tx.rollback().await?;
                    return Ok(StageAppend::Limit(bound));
                }
                if let Some(charge) = charge.take()
                    && let Err(refusal) = charge(length)
                {
                    tx.rollback().await?;
                    return Ok(StageAppend::Charge(refusal));
                }
                sqlx::query(
                    "INSERT INTO session_widget_html_stage_chunks \
                     (session_id, staged_id, chunk_offset, content) VALUES ($1, $2, $3, $4)",
                )
                .bind(session_id)
                .bind(staged_id)
                .bind(offset)
                .bind(chunk)
                .execute(&mut *tx)
                .await?;
                sqlx::query(
                    "UPDATE session_widget_html_stages SET bytes = $1 \
                     WHERE session_id = $2 AND staged_id = $3",
                )
                .bind(bytes + length)
                .bind(session_id)
                .bind(staged_id)
                .execute(&mut *tx)
                .await?;
                tx.commit().await?;
                StageAppend::Appended {
                    bytes: bytes + length,
                }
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
    /// `sha256` and `validate` accepts them as a source; sealing again with
    /// the same digest repeats the answer. Bytes `validate` refuses are
    /// deleted in the same transaction and never sealed.
    pub async fn seal_html_stage(
        &self,
        owner: StageOwner<'_>,
        staged_id: &str,
        bytes: i64,
        sha256: &str,
        clock: StageClock<'_>,
        validate: impl FnOnce(&[u8]) -> Result<(), String> + Send,
    ) -> Result<StageSeal> {
        let StageOwner {
            session_id,
            grant_id,
            generation: admitted,
        } = owner;
        let mut validate = Some(validate);
        macro_rules! seal {
            ($db:expr, $begin:expr, $lock_session:expr, $owned:expr) => {{
                let mut tx = $db.pool.begin().await?;
                sqlx::query($begin).execute(&mut *tx).await?;
                let Some(generation) = lock_generation!(tx, $lock_session, session_id) else {
                    tx.rollback().await?;
                    return Ok(StageSeal::Unknown);
                };
                if generation != admitted {
                    tx.rollback().await?;
                    return Ok(StageSeal::Cleared);
                }
                let row: Option<(i64, Option<String>)> = sqlx::query_as($owned)
                    .bind(session_id)
                    .bind(staged_id)
                    .bind(grant_id)
                    .bind(generation)
                    .bind(clock())
                    .fetch_optional(&mut *tx)
                    .await?;
                let Some((stored, sealed)) = row else {
                    tx.rollback().await?;
                    return Ok(StageSeal::Unknown);
                };
                let content: Vec<u8> = sqlx::query_as::<_, (Vec<u8>,)>(CHUNKS)
                    .bind(session_id)
                    .bind(staged_id)
                    .fetch_all(&mut *tx)
                    .await?
                    .into_iter()
                    .flat_map(|(chunk,)| chunk)
                    .collect();
                let outcome = if stored != bytes || sha256_hex(&content) != sha256 {
                    StageSeal::Mismatch {
                        bytes: stored,
                        sealed: sealed.is_some(),
                    }
                } else if sealed.is_some() {
                    StageSeal::Sealed { content }
                } else if let Some(Err(message)) =
                    validate.take().map(|validate| validate(&content))
                {
                    sqlx::query(DELETE_CHUNKS)
                        .bind(session_id)
                        .bind(staged_id)
                        .execute(&mut *tx)
                        .await?;
                    sqlx::query(
                        "DELETE FROM session_widget_html_stages WHERE session_id = $1 AND staged_id = $2",
                    )
                    .bind(session_id)
                    .bind(staged_id)
                    .execute(&mut *tx)
                    .await?;
                    StageSeal::Invalid {
                        message,
                        bytes: stored,
                    }
                } else {
                    sqlx::query(
                        "UPDATE session_widget_html_stages SET sha256 = $1 \
                         WHERE session_id = $2 AND staged_id = $3",
                    )
                    .bind(sha256)
                    .bind(session_id)
                    .bind(staged_id)
                    .execute(&mut *tx)
                    .await?;
                    StageSeal::Sealed { content }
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

    /// A sealed upload's bytes for `owner`, when it is still staged with
    /// digest `sha256` at `now_ms`, read in one statement. The publish that
    /// reads it consumes it in its own transaction ([`StagedClaim`]).
    pub async fn sealed_html_stage(
        &self,
        owner: StageOwner<'_>,
        staged_id: &str,
        sha256: &str,
        now_ms: i64,
    ) -> Result<Option<Vec<u8>>> {
        let sql = "SELECT c.content FROM session_widget_html_stage_chunks c \
             JOIN session_widget_html_stages s \
               ON s.session_id = c.session_id AND s.staged_id = c.staged_id \
             WHERE s.session_id = $1 AND s.staged_id = $2 AND s.grant_id = $3 \
               AND s.generation = $4 AND s.expires_at_ms > $5 AND s.sha256 = $6 \
             ORDER BY c.chunk_offset";
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, (Vec<u8>,)>(sql)
                    .bind(owner.session_id)
                    .bind(staged_id)
                    .bind(owner.grant_id)
                    .bind(owner.generation)
                    .bind(now_ms)
                    .bind(sha256)
                    .fetch_all(&$db.pool)
                    .await?
            };
        }
        let rows = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        // A sealed upload holds at least one byte: no chunk, no upload.
        Ok((!rows.is_empty()).then(|| rows.into_iter().flat_map(|(chunk,)| chunk).collect()))
    }

    /// Abort upload `staged_id` of `owner`'s grant: the bytes it held,
    /// `None` when there was none. Ids are never reused, so a delayed abort
    /// can only ever name the upload it was sent for.
    pub async fn abort_html_stage(
        &self,
        owner: StageOwner<'_>,
        staged_id: &str,
    ) -> Result<Option<i64>> {
        let sql = "DELETE FROM session_widget_html_stages \
                   WHERE session_id = $1 AND staged_id = $2 AND grant_id = $3 RETURNING bytes";
        macro_rules! abort {
            ($db:expr) => {{
                let mut tx = $db.pool.begin().await?;
                let row = sqlx::query_as::<_, (i64,)>(sql)
                    .bind(owner.session_id)
                    .bind(staged_id)
                    .bind(owner.grant_id)
                    .fetch_optional(&mut *tx)
                    .await?;
                if row.is_some() {
                    sqlx::query(DELETE_CHUNKS)
                        .bind(owner.session_id)
                        .bind(staged_id)
                        .execute(&mut *tx)
                        .await?;
                }
                tx.commit().await?;
                row
            }};
        }
        let row = match &self.backend {
            StorageBackend::Postgres(db) => abort!(db),
            StorageBackend::Sqlite(db) => abort!(db),
        };
        Ok(row.map(|(bytes,)| bytes))
    }

    /// The one expiry path: delete every upload expired at `now_ms` with its
    /// chunks, chunks no upload owns (left by a predecessor Controller), and
    /// expired begin receipts, in one transaction. Returns the bytes each
    /// session's deleted uploads held, for refunding.
    pub async fn expire_html_stages(&self, now_ms: i64) -> Result<Vec<(String, i64)>> {
        const EXPIRED_CHUNKS: &str = "DELETE FROM session_widget_html_stage_chunks WHERE EXISTS (\
             SELECT 1 FROM session_widget_html_stages s \
             WHERE s.session_id = session_widget_html_stage_chunks.session_id \
               AND s.staged_id = session_widget_html_stage_chunks.staged_id \
               AND s.expires_at_ms <= $1)";
        const EXPIRED: &str = "DELETE FROM session_widget_html_stages \
             WHERE expires_at_ms <= $1 RETURNING session_id, bytes";
        const ORPHANS: &str = "DELETE FROM session_widget_html_stage_chunks WHERE NOT EXISTS (\
             SELECT 1 FROM session_widget_html_stages s \
             WHERE s.session_id = session_widget_html_stage_chunks.session_id \
               AND s.staged_id = session_widget_html_stage_chunks.staged_id)";
        const RECEIPTS: &str =
            "DELETE FROM session_widget_html_stage_begins WHERE expires_at_ms <= $1";
        macro_rules! expire {
            ($db:expr) => {{
                let mut tx = $db.pool.begin().await?;
                sqlx::query(EXPIRED_CHUNKS)
                    .bind(now_ms)
                    .execute(&mut *tx)
                    .await?;
                let rows: Vec<(String, i64)> = sqlx::query_as(EXPIRED)
                    .bind(now_ms)
                    .fetch_all(&mut *tx)
                    .await?;
                sqlx::query(ORPHANS).execute(&mut *tx).await?;
                sqlx::query(RECEIPTS).bind(now_ms).execute(&mut *tx).await?;
                tx.commit().await?;
                rows
            }};
        }
        let rows = match &self.backend {
            StorageBackend::Postgres(db) => expire!(db),
            StorageBackend::Sqlite(db) => expire!(db),
        };
        let mut freed: Vec<(String, i64)> = Vec::new();
        for (session, bytes) in rows {
            match freed.iter_mut().find(|(seen, _)| *seen == session) {
                Some((_, total)) => *total += bytes,
                None => freed.push((session, bytes)),
            }
        }
        Ok(freed)
    }
}
