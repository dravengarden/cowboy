use anyhow::Result;

use super::{PostgresStorage, SqliteStorage, StorageBackend, Store};

impl Store {
    /// Commit the entire reversible move with the same session locks that
    /// protect durable task admission.
    pub async fn trash_idle_sessions(
        &self,
        sessions: &[String],
        folders: &[String],
        pins: &[(String, Option<String>)],
        now: i64,
    ) -> Result<bool> {
        let mut sessions = sessions.to_vec();
        sessions.sort_unstable();
        sessions.dedup();
        match &self.backend {
            StorageBackend::Postgres(db) => {
                db.trash_idle_sessions(&sessions, folders, pins, now).await
            }
            StorageBackend::Sqlite(db) => {
                db.trash_idle_sessions(&sessions, folders, pins, now).await
            }
        }
    }
}

macro_rules! queries {
    ($backend:ty, $begin:literal, $for_update:literal, $deleted:literal, $updated:literal) => {
        impl $backend {
            async fn trash_idle_sessions(
                &self, sessions: &[String], folders: &[String], pins: &[(String, Option<String>)], now: i64,
            ) -> Result<bool> {
                let mut tx = self.pool.begin_with($begin).await?;
                for id in sessions {
                    let found: Option<String> = sqlx::query_scalar(concat!(
                        "SELECT id FROM sessions WHERE id = $1 AND trashed_at_ms IS NULL AND ",
                        $deleted, " IS NULL", $for_update,
                    )).bind(id).fetch_optional(&mut *tx).await?;
                    if found.is_none() { return Ok(false); }
                }
                // PG takes fresh snapshots for these reads after the row lock
                // waits. SQLite serializes all writers via BEGIN IMMEDIATE.
                for id in sessions {
                    let active: bool = sqlx::query_scalar(
                        "SELECT EXISTS(SELECT 1 FROM background_commands
                           WHERE session_id = $1 AND state IN ('starting','running','stopping'))
                         OR EXISTS(SELECT 1 FROM subagent_sessions
                           WHERE parent_session_id = $1 AND state IN ('starting','running','stopping'))
                         OR EXISTS(SELECT 1 FROM managed_agent_calls
                           WHERE parent_session_id = $1 AND state IN ('queued','starting','running','waiting_input','stopping'))
                         OR EXISTS(SELECT 1 FROM workflows WHERE parent_session_id = $1
                           AND (state IN ('starting','running','cancelling') OR cleanup_state <> 'confirmed'))",
                    ).bind(id).fetch_one(&mut *tx).await?;
                    if active { return Ok(false); }
                }
                for id in sessions {
                    sqlx::query(concat!(
                        "UPDATE sessions SET trashed_at_ms = $2, ", $updated, " WHERE id = $1"
                    )).bind(id).bind(now).execute(&mut *tx).await?;
                }
                for (id, folder) in pins {
                    sqlx::query(concat!(
                        "UPDATE sessions SET folder_id = $2, ", $updated, " WHERE id = $1"
                    )).bind(id).bind(folder).execute(&mut *tx).await?;
                }
                for folder in folders {
                    let updated = sqlx::query(concat!(
                        "UPDATE session_folders SET trashed_at_ms = $2, ", $updated,
                        " WHERE id = $1 AND trashed_at_ms IS NULL"
                    )).bind(folder).bind(now).execute(&mut *tx).await?;
                    if updated.rows_affected() != 1 { return Ok(false); }
                }
                tx.commit().await?;
                Ok(true)
            }
        }
    };
}
queries!(
    PostgresStorage,
    "BEGIN",
    " FOR UPDATE",
    "deleted_at",
    "updated_at = now()"
);
queries!(
    SqliteStorage,
    "BEGIN IMMEDIATE",
    "",
    "deleted_at_ms",
    "updated_at_ms = CAST(unixepoch('subsec') * 1000 AS INTEGER)"
);
