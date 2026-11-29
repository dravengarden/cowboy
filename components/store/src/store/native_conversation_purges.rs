//! Durable Controller-authoritative purge outbox for deleted sessions' native
//! conversation artifacts (starting with Antigravity shared-home conversations
//! and their observed native subagents).
//!
//! Enqueued atomically inside `delete_session` (and backfilled during
//! `purge_deleted` before `DELETE FROM sessions`), then drained asynchronously
//! only after re-checking every live, hibernated, trashed, fork-pending, and
//! subagent reference across the database.

use anyhow::{Context as _, Result};
use chrono::Utc;
use sha2::Digest as _;
use sqlx::{Postgres, Sqlite, Transaction};
use std::collections::BTreeSet;

use super::{StorageBackend, Store};
use crate::model::settings_keys::SESSION_FORK_PREFIX;

/// Default retention (days) for settled (`completed` / `retained`) outbox rows.
pub const SETTLED_RETENTION_DAYS: i64 = 7;

/// Durable outbox entry awaiting or recording Machine-side native cleanup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NativeConversationPurgeRecord {
    pub operation_id: String,
    pub machine_id: String,
    pub provider_id: String,
    pub account_id: String,
    pub source_session_id: String,
    pub native_conversation_id: String,
    pub state: String,
    pub attempts: i32,
    pub last_detail: Option<String>,
    pub next_attempt_at_ms: i64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

/// Live reference check outcome for one queued native conversation purge.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NativeConversationReferenceState {
    /// No surviving session, subagent, fork, or active managed call references it.
    Unreferenced,
    /// Another surviving (active, hibernated, trashed, or pending-fork) session
    /// still owns this native conversation ID; never delete on this outbox row.
    RetainedByLiveSession,
    /// The deleted source session still participates in an unfinished managed call;
    /// keep pending and re-check later.
    ActiveManagedCall,
}

/// Canonical lowercase hyphenated UUID check for Antigravity native IDs.
#[must_use]
pub fn canonical_uuid(value: &str) -> Option<String> {
    let parsed = uuid::Uuid::parse_str(value).ok()?;
    let canonical = parsed.hyphenated().to_string();
    (canonical == value).then_some(canonical)
}

/// Deterministic idempotent operation ID for one `(machine, provider, account,
/// source_session, native_conversation)` purge tuple.
#[must_use]
pub fn purge_operation_id(
    machine_id: &str,
    provider_id: &str,
    account_id: &str,
    source_session_id: &str,
    native_conversation_id: &str,
) -> String {
    let scope = serde_json::to_vec(&(
        machine_id,
        provider_id,
        account_id,
        source_session_id,
        native_conversation_id,
    ))
    .expect("native purge scope serializes");
    let digest = sha2::Sha256::digest(scope);
    let mut id = String::from("native-purge-");
    for byte in &digest[..16] {
        use std::fmt::Write as _;
        let _ = write!(id, "{byte:02x}");
    }
    id
}

fn supports_native_conversation_purge(provider_id: &str, account_id: &str) -> bool {
    provider_id == "antigravity" && !account_id.is_empty() && account_id != "default"
}

fn collect_candidate_uuids(
    agent_session_id: Option<String>,
    subagent_children: Vec<String>,
    anchor_keys: Vec<String>,
) -> BTreeSet<String> {
    let mut ids = BTreeSet::new();
    if let Some(root) = agent_session_id.and_then(|value| canonical_uuid(&value)) {
        ids.insert(root);
    }
    for child in subagent_children {
        if let Some(uuid) = canonical_uuid(&child) {
            ids.insert(uuid);
        }
    }
    for key in anchor_keys {
        if let Some(raw) = key.strip_prefix(crate::transcript_anchors::SUBAGENT_PREFIX)
            && let Some(uuid) = canonical_uuid(raw)
        {
            ids.insert(uuid);
        }
    }
    ids
}

/// Atomically enqueue native conversation purge work for a deleted SQLite
/// session (including its parent `agent_session_id` and every observed native
/// subagent UUID). Safe to call both on soft-delete and right before hard purge.
pub(in crate::store) async fn enqueue_for_deleted_session_sqlite(
    tx: &mut Transaction<'_, Sqlite>,
    session_id: &str,
    now_ms: i64,
) -> Result<()> {
    let row: Option<(String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT machine_id, provider, provider_account_id, agent_session_id \
         FROM sessions WHERE id = ?1",
    )
    .bind(session_id)
    .fetch_optional(&mut **tx)
    .await
    .with_context(|| format!("read SQLite session metadata for native purge {session_id}"))?;
    let Some((machine_id, provider_id, account_id, agent_session_id)) = row else {
        return Ok(());
    };
    if !supports_native_conversation_purge(&provider_id, &account_id) {
        return Ok(());
    }
    let subagents: Vec<String> =
        sqlx::query_scalar("SELECT DISTINCT child_id FROM subagent_events WHERE session_id = ?1")
            .bind(session_id)
            .fetch_all(&mut **tx)
            .await
            .with_context(|| {
                format!("read SQLite subagent_events for native purge {session_id}")
            })?;
    let anchors: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT anchor_key FROM transcript_anchors \
         WHERE session_id = ?1 AND anchor_key LIKE 'subagent:%'",
    )
    .bind(session_id)
    .fetch_all(&mut **tx)
    .await
    .with_context(|| format!("read SQLite transcript_anchors for native purge {session_id}"))?;
    for native_id in collect_candidate_uuids(agent_session_id, subagents, anchors) {
        let operation_id = purge_operation_id(
            &machine_id,
            &provider_id,
            &account_id,
            session_id,
            &native_id,
        );
        sqlx::query(
            "INSERT INTO native_conversation_purges \
             (operation_id, machine_id, provider_id, account_id, source_session_id, \
              native_conversation_id, state, attempts, next_attempt_at_ms, created_at_ms, updated_at_ms) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', 0, ?7, ?7, ?7) \
             ON CONFLICT DO NOTHING",
        )
        .bind(&operation_id)
        .bind(&machine_id)
        .bind(&provider_id)
        .bind(&account_id)
        .bind(session_id)
        .bind(&native_id)
        .bind(now_ms)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("enqueue SQLite native purge {operation_id}"))?;
    }
    Ok(())
}

/// Atomically enqueue native conversation purge work for a deleted PostgreSQL
/// session (including its parent `agent_session_id` and every observed native
/// subagent UUID). Safe to call both on soft-delete and right before hard purge.
pub(in crate::store) async fn enqueue_for_deleted_session_pg(
    tx: &mut Transaction<'_, Postgres>,
    session_id: &str,
    now_ms: i64,
) -> Result<()> {
    let row: Option<(String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT machine_id, provider, provider_account_id, agent_session_id \
         FROM sessions WHERE id = $1",
    )
    .bind(session_id)
    .fetch_optional(&mut **tx)
    .await
    .with_context(|| format!("read PG session metadata for native purge {session_id}"))?;
    let Some((machine_id, provider_id, account_id, agent_session_id)) = row else {
        return Ok(());
    };
    if !supports_native_conversation_purge(&provider_id, &account_id) {
        return Ok(());
    }
    let subagents: Vec<String> =
        sqlx::query_scalar("SELECT DISTINCT child_id FROM subagent_events WHERE session_id = $1")
            .bind(session_id)
            .fetch_all(&mut **tx)
            .await
            .with_context(|| format!("read PG subagent_events for native purge {session_id}"))?;
    let anchors: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT anchor_key FROM transcript_anchors \
         WHERE session_id = $1 AND anchor_key LIKE 'subagent:%'",
    )
    .bind(session_id)
    .fetch_all(&mut **tx)
    .await
    .with_context(|| format!("read PG transcript_anchors for native purge {session_id}"))?;
    for native_id in collect_candidate_uuids(agent_session_id, subagents, anchors) {
        let operation_id = purge_operation_id(
            &machine_id,
            &provider_id,
            &account_id,
            session_id,
            &native_id,
        );
        sqlx::query(
            "INSERT INTO native_conversation_purges \
             (operation_id, machine_id, provider_id, account_id, source_session_id, \
              native_conversation_id, state, attempts, next_attempt_at_ms, created_at_ms, updated_at_ms) \
             VALUES ($1, $2, $3, $4, $5, $6, 'pending', 0, $7, $7, $7) \
             ON CONFLICT DO NOTHING",
        )
        .bind(&operation_id)
        .bind(&machine_id)
        .bind(&provider_id)
        .bind(&account_id)
        .bind(session_id)
        .bind(&native_id)
        .bind(now_ms)
        .execute(&mut **tx)
        .await
        .with_context(|| format!("enqueue PG native purge {operation_id}"))?;
    }
    Ok(())
}

type PurgeTuple = (
    String,
    String,
    String,
    String,
    String,
    String,
    String,
    i32,
    Option<String>,
    i64,
    i64,
    i64,
);

fn tuple_to_record(row: PurgeTuple) -> NativeConversationPurgeRecord {
    NativeConversationPurgeRecord {
        operation_id: row.0,
        machine_id: row.1,
        provider_id: row.2,
        account_id: row.3,
        source_session_id: row.4,
        native_conversation_id: row.5,
        state: row.6,
        attempts: row.7,
        last_detail: row.8,
        next_attempt_at_ms: row.9,
        created_at_ms: row.10,
        updated_at_ms: row.11,
    }
}

fn fork_setting_references_native_id(value: &serde_json::Value, native_id: &str) -> bool {
    let matches_id = value
        .get("source_agent_session_id")
        .and_then(serde_json::Value::as_str)
        == Some(native_id);
    let pending_or_staging = matches!(
        value.get("state").and_then(serde_json::Value::as_str),
        Some("staging" | "pending")
    );
    matches_id && pending_or_staging
}

impl Store {
    /// List pending native conversation purges due for execution at `now_ms`.
    pub async fn list_due_native_conversation_purges(
        &self,
        now_ms: i64,
        limit: i64,
    ) -> Result<Vec<NativeConversationPurgeRecord>> {
        let rows: Vec<PurgeTuple> = match &self.backend {
            StorageBackend::Postgres(pg) => sqlx::query_as(
                "SELECT operation_id, machine_id, provider_id, account_id, source_session_id, \
                        native_conversation_id, state, attempts, last_detail, \
                        next_attempt_at_ms, created_at_ms, updated_at_ms \
                 FROM native_conversation_purges \
                 WHERE state = 'pending' AND next_attempt_at_ms <= $1 \
                 ORDER BY next_attempt_at_ms ASC, created_at_ms ASC \
                 LIMIT $2",
            )
            .bind(now_ms)
            .bind(limit)
            .fetch_all(&pg.pool)
            .await
            .context("list due PG native_conversation_purges")?,
            StorageBackend::Sqlite(db) => sqlx::query_as(
                "SELECT operation_id, machine_id, provider_id, account_id, source_session_id, \
                        native_conversation_id, state, attempts, last_detail, \
                        next_attempt_at_ms, created_at_ms, updated_at_ms \
                 FROM native_conversation_purges \
                 WHERE state = 'pending' AND next_attempt_at_ms <= ?1 \
                 ORDER BY next_attempt_at_ms ASC, created_at_ms ASC \
                 LIMIT ?2",
            )
            .bind(now_ms)
            .bind(limit)
            .fetch_all(&db.pool)
            .await
            .context("list due SQLite native_conversation_purges")?,
        };
        Ok(rows.into_iter().map(tuple_to_record).collect())
    }

    /// Re-verify in the durable store whether any surviving (active, hibernated,
    /// trashed, or pending-fork) session or active managed call still references
    /// `native_conversation_id` on `(machine_id, provider_id, account_id)`.
    #[allow(clippy::too_many_lines)]
    pub async fn check_native_conversation_references(
        &self,
        machine_id: &str,
        provider_id: &str,
        account_id: &str,
        source_session_id: &str,
        native_conversation_id: &str,
    ) -> Result<NativeConversationReferenceState> {
        let anchor_key = format!(
            "{}{native_conversation_id}",
            crate::transcript_anchors::SUBAGENT_PREFIX
        );
        let fork_prefix_len = i32::try_from(SESSION_FORK_PREFIX.len()).unwrap_or(13) + 1;
        match &self.backend {
            StorageBackend::Postgres(pg) => {
                let mut tx = pg.pool.begin().await?;
                let live_session_ref: bool = sqlx::query_scalar(
                    "SELECT EXISTS ( \
                       SELECT 1 FROM sessions s \
                       WHERE s.deleted_at IS NULL \
                         AND s.machine_id = $1 \
                         AND s.provider = $2 \
                         AND s.provider_account_id = $3 \
                         AND ( \
                           s.agent_session_id = $4 \
                           OR EXISTS (SELECT 1 FROM subagent_events se WHERE se.session_id = s.id AND se.child_id = $4) \
                           OR EXISTS (SELECT 1 FROM transcript_anchors ta WHERE ta.session_id = s.id AND ta.anchor_key = $5) \
                         ) \
                     )",
                )
                .bind(machine_id)
                .bind(provider_id)
                .bind(account_id)
                .bind(native_conversation_id)
                .bind(&anchor_key)
                .fetch_one(&mut *tx)
                .await
                .context("check PG live native conversation references")?;
                if live_session_ref {
                    return Ok(NativeConversationReferenceState::RetainedByLiveSession);
                }
                let fork_values: Vec<serde_json::Value> = sqlx::query_scalar(
                    "SELECT st.value \
                     FROM settings st \
                     JOIN sessions s ON s.id = substring(st.key FROM $4) \
                     WHERE st.key LIKE 'session_fork:%' \
                       AND s.deleted_at IS NULL \
                       AND s.machine_id = $1 \
                       AND s.provider = $2 \
                       AND s.provider_account_id = $3",
                )
                .bind(machine_id)
                .bind(provider_id)
                .bind(account_id)
                .bind(fork_prefix_len)
                .fetch_all(&mut *tx)
                .await
                .context("check PG pending fork references")?;
                if fork_values
                    .iter()
                    .any(|value| fork_setting_references_native_id(value, native_conversation_id))
                {
                    return Ok(NativeConversationReferenceState::RetainedByLiveSession);
                }
                let active_call: bool = sqlx::query_scalar(
                    "SELECT EXISTS ( \
                       SELECT 1 FROM managed_agent_calls \
                       WHERE (parent_session_id = $1 OR child_session_id = $1) \
                         AND state NOT IN ('completed', 'failed', 'cancelled') \
                     )",
                )
                .bind(source_session_id)
                .fetch_one(&mut *tx)
                .await
                .context("check PG active managed call references")?;
                if active_call {
                    return Ok(NativeConversationReferenceState::ActiveManagedCall);
                }
                Ok(NativeConversationReferenceState::Unreferenced)
            }
            StorageBackend::Sqlite(db) => {
                let mut tx = db.pool.begin().await?;
                let live_session_ref: i64 = sqlx::query_scalar(
                    "SELECT EXISTS ( \
                       SELECT 1 FROM sessions s \
                       WHERE s.deleted_at_ms IS NULL \
                         AND s.machine_id = ?1 \
                         AND s.provider = ?2 \
                         AND s.provider_account_id = ?3 \
                         AND ( \
                           s.agent_session_id = ?4 \
                           OR EXISTS (SELECT 1 FROM subagent_events se WHERE se.session_id = s.id AND se.child_id = ?4) \
                           OR EXISTS (SELECT 1 FROM transcript_anchors ta WHERE ta.session_id = s.id AND ta.anchor_key = ?5) \
                         ) \
                     )",
                )
                .bind(machine_id)
                .bind(provider_id)
                .bind(account_id)
                .bind(native_conversation_id)
                .bind(&anchor_key)
                .fetch_one(&mut *tx)
                .await
                .context("check SQLite live native conversation references")?;
                if live_session_ref != 0 {
                    return Ok(NativeConversationReferenceState::RetainedByLiveSession);
                }
                let fork_values: Vec<serde_json::Value> = sqlx::query_scalar(
                    "SELECT st.value \
                     FROM settings st \
                     JOIN sessions s ON s.id = substr(st.key, ?4) \
                     WHERE st.key LIKE 'session_fork:%' \
                       AND s.deleted_at_ms IS NULL \
                       AND s.machine_id = ?1 \
                       AND s.provider = ?2 \
                       AND s.provider_account_id = ?3",
                )
                .bind(machine_id)
                .bind(provider_id)
                .bind(account_id)
                .bind(fork_prefix_len)
                .fetch_all(&mut *tx)
                .await
                .context("check SQLite pending fork references")?;
                if fork_values
                    .iter()
                    .any(|value| fork_setting_references_native_id(value, native_conversation_id))
                {
                    return Ok(NativeConversationReferenceState::RetainedByLiveSession);
                }
                let active_call: i64 = sqlx::query_scalar(
                    "SELECT EXISTS ( \
                       SELECT 1 FROM managed_agent_calls \
                       WHERE (parent_session_id = ?1 OR child_session_id = ?1) \
                         AND state NOT IN ('completed', 'failed', 'cancelled') \
                     )",
                )
                .bind(source_session_id)
                .fetch_one(&mut *tx)
                .await
                .context("check SQLite active managed call references")?;
                if active_call != 0 {
                    return Ok(NativeConversationReferenceState::ActiveManagedCall);
                }
                Ok(NativeConversationReferenceState::Unreferenced)
            }
        }
    }

    /// Transition one outbox entry to a terminal state (`completed` or `retained`).
    pub async fn settle_native_conversation_purge(
        &self,
        operation_id: &str,
        state: &str,
        detail: Option<&str>,
        now_ms: i64,
    ) -> Result<()> {
        anyhow::ensure!(
            matches!(state, "completed" | "retained"),
            "invalid terminal native_conversation_purges state {state:?}"
        );
        match &self.backend {
            StorageBackend::Postgres(pg) => {
                sqlx::query(
                    "UPDATE native_conversation_purges \
                     SET state = $2, last_detail = $3, updated_at_ms = $4 \
                     WHERE operation_id = $1 AND state = 'pending'",
                )
                .bind(operation_id)
                .bind(state)
                .bind(detail)
                .bind(now_ms)
                .execute(&pg.pool)
                .await
                .with_context(|| format!("settle PG native purge {operation_id}"))?;
            }
            StorageBackend::Sqlite(db) => {
                sqlx::query(
                    "UPDATE native_conversation_purges \
                     SET state = ?2, last_detail = ?3, updated_at_ms = ?4 \
                     WHERE operation_id = ?1 AND state = 'pending'",
                )
                .bind(operation_id)
                .bind(state)
                .bind(detail)
                .bind(now_ms)
                .execute(&db.pool)
                .await
                .with_context(|| format!("settle SQLite native purge {operation_id}"))?;
            }
        }
        Ok(())
    }

    /// Keep a pending outbox row retryable with backoff after `Busy`, offline
    /// Machine, or unconfirmed transport failure.
    pub async fn reschedule_native_conversation_purge(
        &self,
        operation_id: &str,
        next_attempt_at_ms: i64,
        detail: Option<&str>,
        now_ms: i64,
    ) -> Result<()> {
        match &self.backend {
            StorageBackend::Postgres(pg) => {
                sqlx::query(
                    "UPDATE native_conversation_purges \
                     SET attempts = attempts + 1, next_attempt_at_ms = $2, \
                         last_detail = $3, updated_at_ms = $4 \
                     WHERE operation_id = $1 AND state = 'pending'",
                )
                .bind(operation_id)
                .bind(next_attempt_at_ms)
                .bind(detail)
                .bind(now_ms)
                .execute(&pg.pool)
                .await
                .with_context(|| format!("reschedule PG native purge {operation_id}"))?;
            }
            StorageBackend::Sqlite(db) => {
                sqlx::query(
                    "UPDATE native_conversation_purges \
                     SET attempts = attempts + 1, next_attempt_at_ms = ?2, \
                         last_detail = ?3, updated_at_ms = ?4 \
                     WHERE operation_id = ?1 AND state = 'pending'",
                )
                .bind(operation_id)
                .bind(next_attempt_at_ms)
                .bind(detail)
                .bind(now_ms)
                .execute(&db.pool)
                .await
                .with_context(|| format!("reschedule SQLite native purge {operation_id}"))?;
            }
        }
        Ok(())
    }

    /// Prune settled (`completed` / `retained`) outbox rows past retention.
    pub async fn prune_settled_native_conversation_purges(
        &self,
        retention_days: i64,
    ) -> Result<u64> {
        let cutoff = Utc::now()
            .timestamp_millis()
            .saturating_sub(retention_days.saturating_mul(86_400_000));
        let rows = match &self.backend {
            StorageBackend::Postgres(pg) => sqlx::query(
                "DELETE FROM native_conversation_purges \
                 WHERE state <> 'pending' AND updated_at_ms <= $1",
            )
            .bind(cutoff)
            .execute(&pg.pool)
            .await
            .context("prune PG settled native_conversation_purges")?
            .rows_affected(),
            StorageBackend::Sqlite(db) => sqlx::query(
                "DELETE FROM native_conversation_purges \
                 WHERE state <> 'pending' AND updated_at_ms <= ?1",
            )
            .bind(cutoff)
            .execute(&db.pool)
            .await
            .context("prune SQLite settled native_conversation_purges")?
            .rows_affected(),
        };
        Ok(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_model::Status;
    use crate::model::SessionMeta;
    use crate::provider_account::ProviderAccountId;
    use crate::transcript_anchors::AnchorWrite;

    async fn test_sqlite_store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("store.sqlite");
        let url = format!("sqlite://{}?mode=rwc", db.display());
        let store = Store::connect(&url, dir.path().join("artifacts"))
            .await
            .unwrap();
        store.migrate().await.unwrap();
        (dir, store)
    }

    fn agy_session(id: &str, account: &ProviderAccountId) -> SessionMeta {
        SessionMeta {
            id: id.to_owned(),
            provider: "antigravity".to_owned(),
            provider_account_id: account.clone(),
            machine_id: "hawk".to_owned(),
            status: Status::Exited,
            ..crate::store::fixtures::session(id)
        }
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn delete_session_enqueues_parent_and_subagents_and_respects_live_references() {
        let (_dir, store) = test_sqlite_store().await;
        let account: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let parent_uuid = uuid::Uuid::new_v4().to_string();
        let child_uuid = uuid::Uuid::new_v4().to_string();
        let shared_uuid = uuid::Uuid::new_v4().to_string();

        let s1 = agy_session("sess-del-1", &account);
        store.insert_session(&s1).await.unwrap();
        store
            .update_agent_session_id("sess-del-1", Some(&parent_uuid))
            .await
            .unwrap();
        store
            .upsert_subagent_events(&[crate::store::subagent_events::ObservedRow {
                session_id: "sess-del-1".to_owned(),
                child_id: child_uuid.clone(),
                seq: 1,
                ts_ms: 1000,
                worker_epoch: "epoch-1".to_owned(),
                runtime_seq: 1,
                payload: serde_json::json!({"sessionUpdate": "cowboy_subagent"}),
            }])
            .await
            .unwrap();
        store
            .upsert_event_batch_with_anchors(
                &[],
                &std::collections::HashMap::new(),
                &[AnchorWrite {
                    session_id: "sess-del-1".to_owned(),
                    key: format!("subagent:{shared_uuid}"),
                    seq: 2,
                    rebase: false,
                }],
                &[],
            )
            .await
            .unwrap();

        // A second surviving session references `shared_uuid` via pending native fork.
        let s2 = agy_session("sess-fork-2", &account);
        store.insert_session(&s2).await.unwrap();
        store
            .put_setting(
                "session_fork:sess-fork-2",
                &serde_json::json!({
                    "source_session_id": "sess-del-1",
                    "source_agent_session_id": shared_uuid,
                    "operation": "op-1",
                    "state": "pending",
                }),
            )
            .await
            .unwrap();

        store.delete_session("sess-del-1").await.unwrap();
        let due = store
            .list_due_native_conversation_purges(i64::MAX, 32)
            .await
            .unwrap();
        let ids: BTreeSet<_> = due
            .iter()
            .map(|r| r.native_conversation_id.as_str())
            .collect();
        assert_eq!(
            ids,
            BTreeSet::from([
                parent_uuid.as_str(),
                child_uuid.as_str(),
                shared_uuid.as_str()
            ])
        );

        // Parent & subagent are unreferenced; fork-referenced UUID is retained!
        assert_eq!(
            store
                .check_native_conversation_references(
                    "hawk",
                    "antigravity",
                    account.as_str(),
                    "sess-del-1",
                    &parent_uuid,
                )
                .await
                .unwrap(),
            NativeConversationReferenceState::Unreferenced
        );
        assert_eq!(
            store
                .check_native_conversation_references(
                    "hawk",
                    "antigravity",
                    account.as_str(),
                    "sess-del-1",
                    &child_uuid,
                )
                .await
                .unwrap(),
            NativeConversationReferenceState::Unreferenced
        );
        assert_eq!(
            store
                .check_native_conversation_references(
                    "hawk",
                    "antigravity",
                    account.as_str(),
                    "sess-del-1",
                    &shared_uuid,
                )
                .await
                .unwrap(),
            NativeConversationReferenceState::RetainedByLiveSession
        );

        // Once the fork settles (`forked`), the source UUID is no longer pinned by the pending fork.
        store
            .put_setting(
                "session_fork:sess-fork-2",
                &serde_json::json!({
                    "source_session_id": "sess-del-1",
                    "source_agent_session_id": shared_uuid,
                    "operation": "op-1",
                    "state": "forked",
                }),
            )
            .await
            .unwrap();
        assert_eq!(
            store
                .check_native_conversation_references(
                    "hawk",
                    "antigravity",
                    account.as_str(),
                    "sess-del-1",
                    &shared_uuid,
                )
                .await
                .unwrap(),
            NativeConversationReferenceState::Unreferenced
        );
    }
}
