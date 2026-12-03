//! Startup identity reconciliation, post-commit TurnEnd consumer, Plan-mode
//! ConfigOptions watcher, 45 s HeartbeatLease loop, and 10 s Reconciler for
//! Stage 4 Target-hosted workflows.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use tokio::sync::{mpsc, watch};

use crate::acp::AgentCommand;
use crate::core::Outbound;
use crate::machine_protocol::workflow::{
    Command as MachineWorkflowCommand, DEFAULT_LEASE_TTL_MS, ReconcileEntry,
    Response as MachineWorkflowResponse,
};
use crate::runtime_wire::WorkflowAgentLaunchPolicy;
use crate::store::NoticeDeliveryState;
use crate::store::workflows::{
    SettleWorkflowTerminal, WorkflowAgentState, WorkflowCleanupState, WorkflowState,
};

use super::super::AppState;
use super::rpc::on_child_turn_end_committed;
use super::spawn::cleanup_workflow_agent;
use super::{
    current_boot_id, handle_terminal_report, notify_sync_waiter, now_ms, on_parent_config_updated,
    stop_workflow_on_target_and_children, submit_workflow_notice_if_enqueued,
};

const RECONCILE_INTERVAL: Duration = Duration::from_secs(10);
const HEARTBEAT_LEASE_INTERVAL: Duration = Duration::from_secs(45);
const NOTICE_PAGE_SIZE: i64 = 100;

static POST_COMMIT_TURN_END_TX: Mutex<Option<mpsc::UnboundedSender<(String, String)>>> =
    Mutex::new(None);

/// Called strictly AFTER `upsert_event_batch_with_anchors` commits in `store_writer.rs`.
pub fn notify_turn_ends_committed(turn_ends: Vec<(String, String)>) {
    if turn_ends.is_empty() {
        return;
    }
    if let Some(tx) = POST_COMMIT_TURN_END_TX.lock().clone() {
        for item in turn_ends {
            let _ = tx.send(item);
        }
    }
}

/// Fail-closed startup reconciliation of Hub workflow child identities against
/// durable `workflow_agents` rows.
pub async fn reconcile_startup_identities(state: &AppState) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(agents) = store.non_confirmed_workflow_agents().await else {
        return;
    };
    let durable: Vec<(String, WorkflowAgentLaunchPolicy)> = agents
        .into_iter()
        .map(|a| {
            (
                a.session_id,
                WorkflowAgentLaunchPolicy {
                    workflow_id: a.workflow_id,
                    agent_id: a.agent_id,
                    parent_session_id: a.parent_session_id,
                    role: a.role,
                    type_name: a.type_name,
                    enable_write_tools: a.enable_write_tools,
                    enable_mcp_tools: a.enable_mcp_tools,
                    system_prompt: a.system_prompt,
                },
            )
        })
        .collect();
    state.hub.reconcile_workflow_agent_identities(&durable);
}

/// Main Controller background task for Stage 4 Target-hosted workflows.
pub async fn run_reconciler(state: Arc<AppState>, mut shutdown: watch::Receiver<bool>) {
    let (turn_tx, mut turn_rx) = mpsc::unbounded_channel::<(String, String)>();
    *POST_COMMIT_TURN_END_TX.lock() = Some(turn_tx);

    let turn_state = Arc::clone(&state);
    let mut turn_shutdown = shutdown.clone();
    let turn_worker = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = turn_shutdown.changed() => {
                    if *turn_shutdown.borrow() {
                        return;
                    }
                }
                maybe = turn_rx.recv() => {
                    let Some((session_id, stop_reason)) = maybe else {
                        return;
                    };
                    let st = Arc::clone(&turn_state);
                    tokio::spawn(async move {
                        on_child_turn_end_committed(&st, &session_id, &stop_reason).await;
                    });
                }
            }
        }
    });

    let cfg_state = Arc::clone(&state);
    let mut cfg_shutdown = shutdown.clone();
    let cfg_watcher = tokio::spawn(async move {
        let mut events = cfg_state.hub.subscribe();
        loop {
            tokio::select! {
                _ = cfg_shutdown.changed() => {
                    if *cfg_shutdown.borrow() {
                        return;
                    }
                }
                recv = events.recv() => {
                    match recv {
                        Ok(frame) => {
                            if let Outbound::ConfigOptions { session_id, .. } = frame.outbound()
                                && !cfg_state.hub.is_orchestrated_child(session_id)
                            {
                                let st = Arc::clone(&cfg_state);
                                let sid = session_id.clone();
                                tokio::spawn(async move {
                                    on_parent_config_updated(&st, &sid).await;
                                });
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    }
                }
            }
        }
    });

    reconcile_once(&state).await;

    let mut reconcile_tick = tokio::time::interval(RECONCILE_INTERVAL);
    reconcile_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut lease_tick = tokio::time::interval(HEARTBEAT_LEASE_INTERVAL);
    lease_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    loop {
        tokio::select! {
            _ = shutdown.changed() => {
                if *shutdown.borrow() {
                    break;
                }
            }
            _ = reconcile_tick.tick() => {
                reconcile_once(&state).await;
            }
            _ = lease_tick.tick() => {
                heartbeat_active_leases(&state).await;
            }
        }
    }

    *POST_COMMIT_TURN_END_TX.lock() = None;
    turn_worker.abort();
    cfg_watcher.abort();
}

async fn heartbeat_active_leases(state: &Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(wfs) = store.non_terminal_or_unconfirmed_workflows().await else {
        return;
    };
    for wf in wfs {
        if !matches!(wf.state, WorkflowState::Starting | WorkflowState::Running)
            || wf.plan_fence_pending
        {
            continue;
        }
        let _ = state
            .machine_control
            .workflow_command(
                &wf.target_machine_id,
                MachineWorkflowCommand::HeartbeatLease {
                    workflow_id: wf.workflow_id,
                    run_incarnation: wf.run_incarnation,
                    lease_ttl_ms: DEFAULT_LEASE_TTL_MS,
                },
                Duration::from_secs(5),
            )
            .await;
    }
}

pub async fn reconcile_once(state: &Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let now = now_ms();
    reconcile_notices_and_agents(state, store, now).await;
    reconcile_workflows_with_targets(state, store, now).await;
}

async fn reconcile_notices_and_agents(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    now: i64,
) {
    // 1. Notice-driven promotion of orphaned/expired `pending_sync` notices -> `enqueued`.
    if let Ok(promoted) = store
        .promote_orphaned_pending_sync_notices(current_boot_id(), now)
        .await
    {
        for notice in promoted {
            submit_workflow_notice_if_enqueued(
                state,
                &notice.parent_session_id,
                &notice.completion_id,
            )
            .await;
        }
    }

    // 2. Dispatch unsettled `enqueued` workflow notices.
    let mut after: Option<(i64, String)> = None;
    loop {
        let cursor = after.as_ref().map(|(ms, id)| (*ms, id.as_str()));
        let Ok(page) = store
            .unsettled_workflow_notices_page(cursor, NOTICE_PAGE_SIZE)
            .await
        else {
            break;
        };
        if page.is_empty() {
            break;
        }
        for notice in &page {
            if notice.state == NoticeDeliveryState::Enqueued
                && notice.dispatch_started_at_ms.is_none()
            {
                submit_workflow_notice_if_enqueued(
                    state,
                    &notice.parent_session_id,
                    &notice.completion_id,
                )
                .await;
            }
        }
        if i64::try_from(page.len()).unwrap_or(0) < NOTICE_PAGE_SIZE {
            break;
        }
        let last = page.last().expect("non-empty page");
        after = Some((last.created_at_ms, last.completion_id.clone()));
    }

    // 3. Reconcile workflow child agents (stopping cleanup + multi-turn cancel retry).
    if let Ok(agents) = store.non_confirmed_workflow_agents().await {
        for agent in agents {
            if agent.state == WorkflowAgentState::Stopping
                || (agent.state.is_terminal()
                    && agent.cleanup_state != WorkflowCleanupState::Confirmed)
            {
                cleanup_workflow_agent(state, &agent).await;
            } else if agent.cancel_requested_turn_seq == Some(agent.active_turn_seq)
                && matches!(
                    agent.state,
                    WorkflowAgentState::Starting | WorkflowAgentState::Running
                )
            {
                let _ = state
                    .supervisor
                    .send(&agent.session_id, AgentCommand::Cancel);
            }
        }
    }
}

async fn reconcile_workflows_with_targets(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    now: i64,
) {
    let Ok(wfs) = store.non_terminal_or_unconfirmed_workflows().await else {
        return;
    };
    let mut by_machine: BTreeMap<String, Vec<crate::store::workflows::WorkflowRecord>> =
        BTreeMap::new();
    for wf in wfs {
        if wf.state == WorkflowState::Cancelling {
            stop_workflow_on_target_and_children(state, &wf, "reconcile_cancelling").await;
            continue;
        }
        if wf.state.is_active() && now >= wf.deadline_ms.saturating_add(30_000) {
            let _ = store
                .mark_workflow_cancelling(&wf.workflow_id, false, now)
                .await;
            stop_workflow_on_target_and_children(state, &wf, "deadline_expired").await;
            continue;
        }
        if !wf.target_cleanup_confirmed {
            by_machine
                .entry(wf.target_machine_id.clone())
                .or_default()
                .push(wf);
        }
    }

    for (machine_id, rows) in by_machine {
        if !state
            .machine_control
            .supports_workflows_protocol(&machine_id)
        {
            continue;
        }
        let expected_ids: Vec<String> = rows.iter().map(|w| w.workflow_id.clone()).collect();
        let Ok(MachineWorkflowResponse::Reconciled { entries, .. }) = state
            .machine_control
            .workflow_command(
                &machine_id,
                MachineWorkflowCommand::Reconcile {
                    expected_ids,
                    include_all_manifests: false,
                },
                Duration::from_secs(15),
            )
            .await
        else {
            continue;
        };
        for entry in entries {
            match entry {
                ReconcileEntry::Running { .. } => {}
                ReconcileEntry::Terminal(report) => {
                    handle_terminal_report(state, &machine_id, *report).await;
                }
                ReconcileEntry::NotFoundTombstoned { workflow_id } => {
                    if let Some(wf) = rows.iter().find(|r| r.workflow_id == workflow_id) {
                        if !wf.state.is_terminal() {
                            let _ = store
                                .settle_workflow_terminal(SettleWorkflowTerminal {
                                    workflow_id: wf.workflow_id.clone(),
                                    terminal_state: WorkflowState::Interrupted,
                                    exit_code: None,
                                    error_line: None,
                                    error_message: Some(
                                        "workflow unit absent on Target Machine (tombstoned)"
                                            .to_owned(),
                                    ),
                                    output_tail: String::new(),
                                    output_total_bytes: 0,
                                    output_truncated: false,
                                    target_cleanup_confirmed: true,
                                    notice_text: format!(
                                        "[Cowboy] Workflow {} interrupted (Target unit absent)",
                                        wf.workflow_id
                                    ),
                                    current_boot_id: current_boot_id().to_owned(),
                                    suppress_notice: wf.clear_generation > 0,
                                    now_ms: now_ms(),
                                })
                                .await;
                            notify_sync_waiter(&wf.workflow_id);
                        } else {
                            let _ = store
                                .mark_workflow_target_cleanup_confirmed(&wf.workflow_id, now_ms())
                                .await;
                        }
                    }
                }
            }
        }
    }
}
