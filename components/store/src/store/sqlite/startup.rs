//! Bounded SQLite startup reads. Keep the exact history counts off the
//! payload B-tree: events is a WITHOUT ROWID table whose primary key includes
//! the multi-gigabyte payload pages.

use super::*;
use futures::{StreamExt as _, TryStreamExt as _};

// The secondary index carries the full primary key (session_id, seq) in
// SQLite. Force the covering scan: without INDEXED BY the planner prefers
// the much larger table because its rows are already grouped by session.
const RESTORE_EVENT_COUNTS: &str =
    "SELECT session_id, count(*) FROM events INDEXED BY events_seq_idx GROUP BY session_id";

impl SqliteStorage {
    pub(in crate::store) async fn load_all(&self) -> Result<Vec<LoadedSession>> {
        let session_rows: Vec<SqliteSessionRow> = sql::query_as(
            "SELECT id, created_at_ms, provider, provider_version, provider_generation_digest, \
             provider_account_id, provider_auth_generation, provider_behavior, machine_id, workspace_id, workspace_name, workspace_source_path, \
             execution_binding, cwd, title, origin, status, agent_session_id, \
             system, next_seq, queue, drafts, \
             config_options, config_preferences, mobile_review_state, folder_id, trashed_at_ms, last_usage, \
             owner_user_id, \
             (SELECT username FROM users WHERE users.id = sessions.owner_user_id) AS owner_username \
             FROM sessions WHERE deleted_at_ms IS NULL \
             ORDER BY position IS NULL, position ASC, created_at_ms ASC",
        )
        .fetch_all(&self.pool)
        .await
        .context("SELECT SQLite sessions")?;

        // Startup is quiescent: collect exact counts once, then fetch the
        // independent bounded tails with limited concurrency. Ordered buffering
        // preserves the sidebar ordering and duplicate-queue-ID repair order.
        let counts: HashMap<String, i64> = sql::query_as(RESTORE_EVENT_COUNTS)
            .fetch_all(&self.pool)
            .await
            .context("SELECT SQLite restore event counts")?
            .into_iter()
            .collect();
        futures::stream::iter(session_rows.into_iter().map(|row| {
            let count = counts.get(&row.id).copied().unwrap_or(0);
            self.load_restored_session(row, u64::try_from(count).unwrap_or(0))
        }))
        .buffered(4)
        .try_filter_map(|session| async { Ok(session) })
        .try_collect()
        .await
    }

    async fn load_restored_session(
        &self,
        row: SqliteSessionRow,
        event_count: u64,
    ) -> Result<Option<LoadedSession>> {
        let id = row.id.clone();
        let Ok(account_id) = row.provider_account_id.clone().try_into() else {
            tracing::warn!(session_id = %id, "Skipping session with invalid Provider account identity");
            return Ok(None);
        };
        // octet_length(column) reads the record's byte length without loading
        // overflow payload pages. Only fetch payloads selected by the budget.
        let event_rows: Vec<EventRow> = sql::query_as(
            "WITH recent AS MATERIALIZED ( \
                 SELECT seq, octet_length(payload) AS bytes FROM events \
                 WHERE session_id = ?1 ORDER BY seq DESC LIMIT ?2 \
             ), sized AS ( \
                 SELECT seq, \
                        row_number() OVER (ORDER BY seq DESC) AS recent_rank, \
                        sum(bytes + ?4) \
                            OVER (ORDER BY seq DESC) AS cumulative_bytes \
                 FROM recent \
             ) \
             SELECT sized.seq, e.payload, 0 AS total_count \
             FROM sized JOIN events e ON e.session_id = ?1 AND e.seq = sized.seq \
             WHERE sized.recent_rank = 1 OR sized.cumulative_bytes <= ?3 \
             ORDER BY sized.seq DESC",
        )
        .bind(&id)
        .bind(i64::try_from(crate::model::HOT_TAIL).unwrap_or(i64::MAX))
        .bind(i64::try_from(crate::model::HOT_TAIL_MAX_BYTES).unwrap_or(i64::MAX))
        .bind(i64::try_from(id.len().saturating_add(64)).unwrap_or(i64::MAX))
        .fetch_all(&self.pool)
        .await
        .with_context(|| format!("SELECT SQLite events for {id}"))?;
        let last_event_at_ms: Option<i64> = sql::query_scalar(&format!(
            "SELECT ts_ms FROM events \
             WHERE session_id = ?1 AND NOT ( \
                 json_extract(payload, '$.kind') = 'lifecycle' \
                 OR (json_extract(payload, '$.kind') = 'update' \
                     AND json_extract(payload, '$.update.sessionUpdate') IN ({})) \
             ) ORDER BY seq DESC LIMIT 1",
            crate::model::NON_ACTIVITY_SESSION_UPDATES_SQL,
        ))
        .bind(&id)
        .fetch_optional(&self.pool)
        .await
        .with_context(|| format!("SELECT SQLite last activity for {id}"))?;
        let mut reached_start = event_count <= u64::try_from(event_rows.len()).unwrap_or(u64::MAX);
        let mut events: Vec<_> = event_rows
            .into_iter()
            .rev()
            .filter_map(|event| decode_event_row(event, &id, "restore"))
            .collect();
        if crate::persistence::bound_restored_hot_log(&mut events) {
            reached_start = false;
        }
        let next_seq = u64::try_from(row.next_seq).unwrap_or(0);
        let queue = serde_json::from_value(row.queue.clone()).unwrap_or_default();
        let drafts = serde_json::from_value(row.drafts.clone()).unwrap_or_default();
        let config_options = row.config_options.clone();
        let config_preferences = if row.config_preferences.is_object() {
            row.config_preferences.clone()
        } else {
            serde_json::json!({})
        };
        let mobile_review_state = row.mobile_review_state.clone();
        let folder_id = row.folder_id.clone();
        Ok(Some(LoadedSession {
            meta: row.into_meta(account_id),
            events,
            event_count,
            reached_start,
            next_seq,
            queue,
            drafts,
            config_options,
            config_preferences,
            mobile_review_state,
            folder_id,
            last_event_at_ms,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn restore_counts_use_covering_index() {
        let dir = tempfile::tempdir().unwrap();
        let storage = SqliteStorage::connect("sqlite::memory:", dir.path().join("artifacts"))
            .await
            .unwrap();
        storage.migrate().await.unwrap();
        let plan: Vec<(i64, i64, i64, String)> =
            sql::query_as(&format!("EXPLAIN QUERY PLAN {RESTORE_EVENT_COUNTS}"))
                .fetch_all(&storage.pool)
                .await
                .unwrap();
        assert!(
            plan.iter()
                .any(|(_, _, _, detail)| detail.contains("COVERING INDEX events_seq_idx")),
            "{plan:?}"
        );
    }
}
