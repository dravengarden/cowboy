//! Transcript generations and the reconciliation of HTML versions with
//! cleared widgets (docs/widget-html.md §12.2).
//!
//! Clear increments `session_widget_clears.generation` as the first statement
//! of its widget projection step, so the row lock orders it against a publish
//! that touches the same row inside its own transaction: a publish admitted
//! under an older generation is refused as `cleared` rather than recreating a
//! widget (and an HTML version) in the cleared transcript.
//!
//! A predecessor Controller (rolled back to) clears a transcript by
//! tombstoning its widgets and knows nothing of `session_widget_html_versions`,
//! so it leaves their version rows behind. Those rows never count toward the
//! session's HTML bound, and the collector deletes them before it roots
//! artifacts (at startup and on every sweep), so they neither pin objects nor
//! survive the next sweep.
use super::super::{StorageBackend, Store};
use anyhow::Result;

/// Bump the generation inside Clear; a session row that no longer exists
/// keeps no generation.
pub(super) const BUMP_GENERATION: &str = "INSERT INTO session_widget_clears (session_id, generation) \
     SELECT $1, 1 WHERE EXISTS (SELECT 1 FROM sessions WHERE id = $1) \
     ON CONFLICT (session_id) DO UPDATE SET generation = session_widget_clears.generation + 1";

/// Read the generation inside a widget write, taking the row lock Clear's
/// bump takes, so the two writes are ordered per session.
pub(super) const LOCK_GENERATION: &str = "INSERT INTO session_widget_clears (session_id, generation) VALUES ($1, 0) \
     ON CONFLICT (session_id) DO UPDATE SET generation = session_widget_clears.generation \
     RETURNING generation";

/// The session's stored HTML bytes, counting only versions of widgets that
/// are not cleared.
pub(super) const LIVE_HTML_BYTES: &str = "SELECT CAST(COALESCE(SUM(v.bytes), 0) AS BIGINT) \
     FROM session_widget_html_versions v JOIN session_widgets w \
       ON w.session_id = v.session_id AND w.widget_id = v.widget_id \
     WHERE v.session_id = $1 AND w.cleared = FALSE";

const DELETE_CLEARED_VERSIONS: &str = "DELETE FROM session_widget_html_versions WHERE EXISTS (\
     SELECT 1 FROM session_widgets w WHERE w.session_id = session_widget_html_versions.session_id \
       AND w.widget_id = session_widget_html_versions.widget_id AND w.cleared = TRUE)";

/// Delete version rows of cleared widgets; run by the collector before it
/// roots artifacts.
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

    /// The HTML bytes the session's live widgets hold, for a quota check
    /// before a new object is installed.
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

    /// [`Self::session_html_bytes`] once a write recording `version` of
    /// `widget_id` has dropped that widget's versions beyond the retention
    /// bound, as the write's transaction does.
    pub async fn session_html_bytes_after_retention(
        &self,
        session_id: &str,
        widget_id: &str,
        version: i64,
    ) -> Result<i64> {
        let sql = "SELECT CAST(COALESCE(SUM(bytes), 0) AS BIGINT) FROM session_widget_html_versions \
                   WHERE session_id = $1 AND widget_id = $2 AND version <= $3";
        let floor = version - super::html_versions::HTML_VERSIONS_PER_WIDGET;
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, (i64,)>(sql)
                    .bind(session_id)
                    .bind(widget_id)
                    .bind(floor)
                    .fetch_one(&$db.pool)
                    .await?
            };
        }
        let (dropped,) = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        Ok(self.session_html_bytes(session_id).await? - dropped)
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
