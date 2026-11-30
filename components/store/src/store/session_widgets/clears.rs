//! Transcript generations and the reconciliation of HTML versions with
//! cleared widgets (docs/widget-html.md §12.2).
//!
//! Clear increments `session_widget_clears.generation` as the first statement
//! of its widget projection step. Every widget write takes the same row lock
//! in its own transaction (through `lock_admitted!`) and compares the
//! generation with the one it was admitted under ([`super::order`]), so a
//! write admitted before a Clear that committed since is refused as
//! `cleared` rather than creating or changing a widget (or an HTML version)
//! in the cleared transcript. Clear deletes the session's version rows, and
//! with them their bytes, in its own transaction.
//!
//! A predecessor Controller (rolled back to) clears a transcript by
//! tombstoning its widgets and knows nothing of `session_widget_html_versions`,
//! so it leaves their version rows behind. Those rows never count toward the
//! session's HTML bound, and the collector deletes them (at startup and on
//! every sweep) in one statement.
use super::super::{StorageBackend, Store};
use anyhow::Result;

/// Bump the generation inside Clear; a session row that no longer exists
/// keeps no generation.
pub(super) const BUMP_GENERATION: &str = "INSERT INTO session_widget_clears (session_id, generation) \
     SELECT $1, 1 WHERE EXISTS (SELECT 1 FROM sessions WHERE id = $1) \
     ON CONFLICT (session_id) DO UPDATE SET generation = session_widget_clears.generation + 1";

/// Read the generation inside a widget write, taking the row lock Clear's
/// bump takes, so the two writes are ordered per session (and a session's
/// writes are serialized for its byte bound).
pub(super) const LOCK_GENERATION: &str = "INSERT INTO session_widget_clears (session_id, generation) VALUES ($1, 0) \
     ON CONFLICT (session_id) DO UPDATE SET generation = session_widget_clears.generation \
     RETURNING generation";

/// The session's stored HTML bytes, counting only versions of widgets that
/// are not cleared.
pub(super) const LIVE_HTML_BYTES: &str = "SELECT CAST(COALESCE(SUM(v.bytes + v.frame_css_bytes), 0) AS BIGINT) \
     FROM session_widget_html_versions v JOIN session_widgets w \
       ON w.session_id = v.session_id AND w.widget_id = v.widget_id \
     WHERE v.session_id = $1 AND w.cleared = FALSE";

const DELETE_CLEARED_VERSIONS: &str = "DELETE FROM session_widget_html_versions WHERE EXISTS (\
     SELECT 1 FROM session_widgets w WHERE w.session_id = session_widget_html_versions.session_id \
       AND w.widget_id = session_widget_html_versions.widget_id AND w.cleared = TRUE)";

/// Delete version rows of cleared widgets; run by the collector.
pub(in crate::store) async fn delete_cleared_versions_pg(pool: &sqlx::PgPool) -> Result<u64> {
    Ok(sqlx::query(DELETE_CLEARED_VERSIONS)
        .execute(pool)
        .await?
        .rows_affected())
}

/// [`delete_cleared_versions_pg`] for SQLite.
pub(in crate::store) async fn delete_cleared_versions_sqlite(
    pool: &sqlx::SqlitePool,
) -> Result<u64> {
    Ok(sqlx::query(DELETE_CLEARED_VERSIONS)
        .execute(pool)
        .await?
        .rows_affected())
}

impl Store {
    /// The session's transcript generation: the number of Clears recorded
    /// since this table exists (0 without a row). Captured when a widget
    /// write is admitted.
    pub async fn session_widget_generation(&self, session_id: &str) -> Result<i64> {
        let sql = "SELECT generation FROM session_widget_clears WHERE session_id = $1";
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, (i64,)>(sql)
                    .bind(session_id)
                    .fetch_optional(&$db.pool)
                    .await?
            };
        }
        let row = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        Ok(row.map_or(0, |(generation,)| generation))
    }

    /// The session's transcript generation once no transaction that may
    /// still advance it is in flight: the read takes the generation row's
    /// lock (waiting for a Clear that holds it to commit or roll back), so
    /// its answer tells a Clear whose commit reply was lost from one that
    /// never committed. `None` when the session no longer exists.
    ///
    /// # Errors
    /// The generation cannot be read.
    pub async fn settled_widget_generation(&self, session_id: &str) -> Result<Option<i64>> {
        const LOCK_IF_PRESENT: &str = "INSERT INTO session_widget_clears (session_id, generation) \
             SELECT $1, 0 WHERE EXISTS (SELECT 1 FROM sessions WHERE id = $1) \
             ON CONFLICT (session_id) DO UPDATE SET generation = session_widget_clears.generation \
             RETURNING generation";
        macro_rules! read {
            ($db:expr, $begin:expr) => {{
                let mut tx = $db.pool.begin().await?;
                if let Some(begin) = $begin {
                    sqlx::query(begin).execute(&mut *tx).await?;
                }
                let generation: Option<(i64,)> = sqlx::query_as(LOCK_IF_PRESENT)
                    .bind(session_id)
                    .fetch_optional(&mut *tx)
                    .await?;
                tx.commit().await?;
                generation.map(|(generation,)| generation)
            }};
        }
        Ok(match &self.backend {
            StorageBackend::Postgres(db) => {
                read!(db, Some("SET TRANSACTION ISOLATION LEVEL READ COMMITTED"))
            }
            StorageBackend::Sqlite(db) => read!(db, None::<&str>),
        })
    }

    /// The HTML bytes the session's live widgets hold.
    pub async fn session_html_bytes(&self, session_id: &str) -> Result<i64> {
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, (i64,)>(LIVE_HTML_BYTES)
                    .bind(session_id)
                    .fetch_one(&$db.pool)
                    .await?
            };
        }
        let (bytes,) = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        Ok(bytes)
    }

    /// Delete the version rows of cleared widgets (left by a predecessor's
    /// Clear). Returns how many went.
    pub async fn reconcile_cleared_html_versions(&self) -> Result<u64> {
        match &self.backend {
            StorageBackend::Postgres(db) => delete_cleared_versions_pg(&db.pool).await,
            StorageBackend::Sqlite(db) => delete_cleared_versions_sqlite(&db.pool).await,
        }
    }
}
