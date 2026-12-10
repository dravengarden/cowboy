//! Fixtures shared by the store's tests and the base crate's Hub tests.

use sqlx::postgres::PgPool;

use super::{StorageBackend, Store};

use crate::agent_model::Status;
use crate::model::{SessionMeta, SessionOrigin};

/// A Web session on Machine `hawk` in workspace `cowboy`.
#[must_use]
pub fn session(id: &str) -> SessionMeta {
    SessionMeta {
        active_agent_no: 1,
        agent_count: 1,
        continued_from: None,
        handoff_resumed: false,
        forked_from: None,
        parent_session_id: None,
        sidebar_parent_id: None,
        trashed_with: None,
        parent_relation: None,
        delegation_task_id: None,
        startup_failed: false,
        sidebar_detached: false,
        trigger: None,
        id: id.to_owned(),
        created_at_ms: None,
        provider: "codex".to_owned(),
        provider_version: String::new(),
        provider_generation_digest: String::new(),
        provider_account_id: crate::provider_account::ProviderAccountId::default(),
        provider_auth_generation: None,
        provider_behavior: None,
        machine_id: "hawk".to_owned(),
        workspace_id: Some("cowboy".to_owned()),
        workspace_name: Some("Cowboy".to_owned()),
        workspace_source_path: Some("/tmp/cowboy".to_owned()),
        execution_binding: None,
        cwd: "/tmp/cowboy-worktree".to_owned(),
        title: "Storage contract".to_owned(),
        status: Status::Starting,
        origin: SessionOrigin::Web,
        agent_session_id: None,
        paused: false,
        closing: false,
        system: false,
        subagent_parent_id: None,
        subagent_policy: None,
        swarm_id: None,
        swarm_coordinator_id: None,
        swarm_member_id: None,
        swarm_member_name: None,
        swarm_policy: None,
        workflow_id: None,
        workflow_parent_id: None,
        workflow_agent_id: None,
        workflow_agent_policy: None,
        context_used: 0,
        context_size: 0,
        usage: None,
        awaiting: None,
        attention: crate::model::SessionAttention::default(),
        background_tasks: 0,
        passive_background_tasks: 0,
        worker_pinned: false,
        supports_current_turn: false,
        wrap_up_steering: false,
        recoverable_live_worker: false,
        provider_update: None,
        provider_update_available: None,
        resource_wait: None,
        next_schedule_ms: None,
        owner_user_id: None,
        owner_username: None,
        trashed_at_ms: None,
    }
}

/// The connection pool behind a store, for crates whose tests seed or inspect
/// rows directly (the base crate's Hub contracts).
pub enum TestPool<'a> {
    Postgres(&'a PgPool),
    Sqlite(&'a sqlx::SqlitePool),
}

impl Store {
    #[must_use]
    pub fn test_pool(&self) -> TestPool<'_> {
        match &self.backend {
            StorageBackend::Postgres(db) => TestPool::Postgres(&db.pool),
            StorageBackend::Sqlite(db) => TestPool::Sqlite(&db.pool),
        }
    }
}

/// Advance a dormant fixture using the R1 journal and confirmed synthetic
/// exit proof. This module is excluded from ordinary product builds.
pub async fn advance_agent(
    store: &Store,
    id: &str,
    agent_no: u32,
    provider: &str,
    account: &str,
    native: Option<&str>,
) {
    try_advance_agent(store, id, agent_no, provider, account, native)
        .await
        .unwrap();
}

pub async fn try_advance_agent(
    store: &Store,
    id: &str,
    agent_no: u32,
    provider: &str,
    account: &str,
    native: Option<&str>,
) -> anyhow::Result<()> {
    use super::session_agents::advance::{AgentRef, ExitProof, Target};
    use crate::session_agent_key::SessionAgentKey;
    let old = store
        .load_restore_index()
        .await
        .unwrap()
        .into_iter()
        .find(|row| row.meta.id == id)
        .unwrap()
        .meta;
    let key = SessionAgentKey::new(id, old.active_agent_no);
    let from = AgentRef {
        agent_no: old.active_agent_no,
        provider: old.provider,
        provider_account_id: old.provider_account_id.as_str().to_owned(),
    };
    let to = AgentRef {
        agent_no,
        provider: provider.into(),
        provider_account_id: account.into(),
    };
    let op = uuid::Uuid::new_v4().to_string();
    store
        .plan_agent_advance(&key, &op, &from, &to)
        .await
        .unwrap();
    store
        .phase_agent_advance(&key, &op, "planned", "stop_requested", None)
        .await
        .unwrap();
    store
        .phase_agent_advance(
            &key,
            &op,
            "stop_requested",
            "machine_advanced",
            Some(&ExitProof {
                tree_exited: true,
                stops_settled: true,
                admission_released: true,
            }),
        )
        .await
        .unwrap();
    store
        .commit_agent_advance(
            &key,
            &op,
            &Target {
                identity: to,
                version: "fixture".into(),
                digest: "fixture-digest".into(),
                auth_generation: Some(2),
                behavior: None,
                preferences: serde_json::json!({}),
                binding: None,
                native: native.map(str::to_owned),
            },
        )
        .await
}
