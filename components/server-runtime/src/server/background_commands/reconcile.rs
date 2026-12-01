//! Online reconciliation (30 s active sweep + 10 m full-manifest sweep +
//! reconnect sweep) and startup unsettled-notice recovery for background commands.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::watch;

use super::{
    AppState, format_completion_notice, handle_terminal_report, now_ms,
    submit_bg_notice_if_enqueued,
};
use crate::machine_protocol::background_command::{Command, ReconcileEntry, Response};
use crate::store::background_commands::{
    BackgroundCleanupState, BackgroundCommandRecord, BackgroundCommandState,
    SettleBackgroundCommand,
};
use crate::store::{NoticeDeliveryState, NoticeEchoEvidence};

const RECONCILE_INTERVAL: Duration = Duration::from_secs(30);
const FULL_MANIFEST_EVERY_TICKS: u64 = 20; // 20 * 30s = 10 minutes
const RECONCILE_RPC_TIMEOUT: Duration = Duration::from_secs(20);
const PURGE_RPC_TIMEOUT: Duration = Duration::from_secs(10);
const NOTICE_PAGE_SIZE: i64 = 200;

/// Spawn an immediate full-manifest reconcile pass when a Machine 57+ connects.
pub fn on_machine_connected(state: &Arc<AppState>, machine_id: String) {
    let state = Arc::clone(state);
    tokio::spawn(async move {
        reconcile_machine(&state, &machine_id, true).await;
    });
}

/// Long-running Controller loop: recovers unsettled `background_command_notices`
/// on startup, reconciles all active/unconfirmed rows every 30 s, and sweeps
/// full Target Machine manifests (`include_all_manifests: true`) every 10 m.
pub async fn run_reconciler(state: Arc<AppState>, mut shutdown: watch::Receiver<bool>) {
    recover_unsettled_notices(&state).await;
    let mut tick_count: u64 = 0;
    loop {
        tokio::select! {
            () = tokio::time::sleep(RECONCILE_INTERVAL) => {}
            changed = shutdown.changed() => {
                if changed.is_err() || *shutdown.borrow() {
                    break;
                }
            }
        }
        if *shutdown.borrow() {
            break;
        }
        tick_count = tick_count.saturating_add(1);
        let include_all = tick_count.is_multiple_of(FULL_MANIFEST_EVERY_TICKS);
        let machines = state
            .machine_control
            .connected_background_command_machines();
        for machine_id in machines {
            reconcile_machine(&state, &machine_id, include_all).await;
        }
    }
}

/// Reconcile active/unconfirmed Controller rows against Target Machine state.
pub async fn reconcile_machine(
    state: &Arc<AppState>,
    machine_id: &str,
    include_all_manifests: bool,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(rows) = store
        .active_or_unconfirmed_background_commands_for_machine(machine_id)
        .await
    else {
        return;
    };
    let mut by_id: HashMap<String, BackgroundCommandRecord> = HashMap::new();
    let mut expected_ids = Vec::new();
    for row in rows {
        // Never tombstone a `starting` command whose detached `Start` RPC is still in flight.
        if row.state == BackgroundCommandState::Starting
            && state.background_commands.is_inflight(&row.command_id)
        {
            continue;
        }
        expected_ids.push(row.command_id.clone());
        by_id.insert(row.command_id.clone(), row);
    }
    if expected_ids.is_empty() && !include_all_manifests {
        return;
    }

    let Ok(Response::Reconciled {
        entries,
        all_manifests,
    }) = state
        .machine_control
        .background_command(
            machine_id,
            Command::Reconcile {
                expected_ids,
                include_all_manifests,
            },
            RECONCILE_RPC_TIMEOUT,
        )
        .await
    else {
        return;
    };

    let known_ids: HashSet<String> = by_id.keys().cloned().collect();
    for entry in entries.into_iter().chain(all_manifests) {
        apply_reconcile_entry(state, machine_id, &by_id, &known_ids, entry).await;
    }
}

async fn apply_reconcile_entry(
    state: &Arc<AppState>,
    machine_id: &str,
    by_id: &HashMap<String, BackgroundCommandRecord>,
    known_ids: &HashSet<String>,
    entry: ReconcileEntry,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let now = now_ms();
    match entry {
        ReconcileEntry::Running {
            command_id,
            started_at_ms,
            deadline_ms,
            ..
        } => {
            if let Some(row) = by_id.get(&command_id) {
                match row.state {
                    BackgroundCommandState::Starting => {
                        let _ = store
                            .mark_background_command_running(
                                &command_id,
                                started_at_ms,
                                deadline_ms,
                                now,
                            )
                            .await;
                    }
                    BackgroundCommandState::Stopping => {
                        let _ = state
                            .machine_control
                            .background_command(
                                machine_id,
                                Command::Stop {
                                    command_id,
                                    reason: "reconcile_stopping".into(),
                                },
                                PURGE_RPC_TIMEOUT,
                            )
                            .await;
                    }
                    _ => {}
                }
            } else if !known_ids.contains(&command_id)
                && store
                    .background_command_by_id(&command_id)
                    .await
                    .ok()
                    .flatten()
                    .is_none()
            {
                // Orphan running unit with no Controller row (e.g., deleted during rollback):
                // stop it and immediately purge its manifest.
                let _ = state
                    .machine_control
                    .background_command(
                        machine_id,
                        Command::Stop {
                            command_id: command_id.clone(),
                            reason: "orphan_unit".into(),
                        },
                        PURGE_RPC_TIMEOUT,
                    )
                    .await;
                let _ = state
                    .machine_control
                    .background_command(
                        machine_id,
                        Command::Purge { command_id },
                        PURGE_RPC_TIMEOUT,
                    )
                    .await;
            }
        }
        ReconcileEntry::Terminal(report) => {
            let id = report.command_id.clone();
            if store
                .background_command_by_id(&id)
                .await
                .ok()
                .flatten()
                .is_some()
            {
                let _ = handle_terminal_report(state, *report, true).await;
            } else {
                // Orphan terminal manifest with no Controller row: immediately Purge.
                let _ = state
                    .machine_control
                    .background_command(
                        machine_id,
                        Command::Purge { command_id: id },
                        PURGE_RPC_TIMEOUT,
                    )
                    .await;
            }
        }
        ReconcileEntry::NotFoundTombstoned { command_id } => {
            let Some(row) = by_id.get(&command_id) else {
                return;
            };
            let terminal_state = if row.state == BackgroundCommandState::Starting {
                BackgroundCommandState::Failed
            } else {
                BackgroundCommandState::Interrupted
            };
            let reason = if row.state == BackgroundCommandState::Starting {
                "not_found_tombstoned"
            } else {
                "unit_missing_tombstoned"
            };
            let mut preview = row.clone();
            preview.state = terminal_state;
            preview.cleanup_state = BackgroundCleanupState::Confirmed;
            preview.reason = Some(reason.to_owned());
            preview.finished_at_ms = Some(now);
            let notice_text = format_completion_notice(&preview);
            if let Ok(Some(settled)) = store
                .settle_background_command(SettleBackgroundCommand {
                    command_id,
                    state: terminal_state,
                    cleanup_state: BackgroundCleanupState::Confirmed,
                    exit_code: None,
                    reason: Some(reason.to_owned()),
                    output_preview: None,
                    output_total_bytes: row.output_total_bytes,
                    output_truncated: row.output_truncated,
                    finished_at_ms: now,
                    now_ms: now,
                    enqueue_notice: true,
                    notice_text: Some(notice_text),
                })
                .await
            {
                submit_bg_notice_if_enqueued(state, &settled).await;
            }
        }
    }
}

/// Recover unsettled `background_command_notices` on Controller startup
/// (including roll-forward adoption of already-echoed `bg-command-notice:*`).
pub async fn recover_unsettled_notices(state: &Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    if let Ok(active_sessions) = store
        .active_or_unconfirmed_background_command_sessions()
        .await
    {
        for session_id in active_sessions {
            state.background_commands.note_session_active(&session_id);
        }
    }
    let mut cursor: Option<(i64, String)> = None;
    loop {
        let after = cursor.as_ref().map(|(ts, id)| (*ts, id.as_str()));
        let Ok(page) = store
            .unsettled_background_command_notices_page(after, NOTICE_PAGE_SIZE)
            .await
        else {
            return;
        };
        let len = page.len();
        if let Some(last) = page.last() {
            cursor = Some((last.created_at_ms, last.completion_id.clone()));
        }
        for notice in page {
            reconcile_one_bg_notice(state, store, notice).await;
        }
        if i64::try_from(len).unwrap_or(0) < NOTICE_PAGE_SIZE {
            break;
        }
    }
}

async fn reconcile_one_bg_notice(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    notice: crate::store::background_commands::BackgroundCommandNoticeRecord,
) {
    let now = now_ms();
    let parent = &notice.parent_session_id;
    let cid = &notice.completion_id;
    let Ok(evidence) = store.call_notice_echo_outcome(parent, cid).await else {
        return;
    };
    match evidence {
        NoticeEchoEvidence::Echoed {
            echo_seq,
            turn_completed: Some(true),
            ..
        } => {
            let _ = store
                .mark_call_notice_consumed(parent, cid, "turn_completed", Some(echo_seq), now)
                .await;
            let _ = state.hub.remove_queued_by_cmid(parent, cid);
            return;
        }
        NoticeEchoEvidence::Echoed {
            echo_seq,
            turn_completed: Some(false),
            ..
        } => {
            let _ = store
                .mark_call_notice_unknown(parent, cid, "turn_not_completed", Some(echo_seq), now)
                .await;
            let _ = state.hub.remove_queued_by_cmid(parent, cid);
            return;
        }
        NoticeEchoEvidence::Echoed {
            echo_seq,
            superseded_by_user_turn: true,
            ..
        } => {
            let _ = store
                .mark_call_notice_unknown(
                    parent,
                    cid,
                    "superseded_by_user_turn",
                    Some(echo_seq),
                    now,
                )
                .await;
            let _ = state.hub.remove_queued_by_cmid(parent, cid);
            return;
        }
        NoticeEchoEvidence::Echoed { echo_seq, .. } => {
            if notice.state == NoticeDeliveryState::Enqueued {
                let _ = store
                    .mark_call_notice_accepted(parent, cid, echo_seq, now)
                    .await;
            }
            return;
        }
        NoticeEchoEvidence::Absent => {}
    }

    if notice.state == NoticeDeliveryState::Accepted {
        let _ = store
            .mark_call_notice_unknown(parent, cid, "transcript_cleared", notice.echo_seq, now)
            .await;
        return;
    }
    if notice.state != NoticeDeliveryState::Enqueued {
        return;
    }
    if notice.dispatch_started_at_ms.is_some() {
        let _ = store
            .mark_call_notice_unknown(parent, cid, "dispatch_unconfirmed", None, now)
            .await;
        return;
    }
    if state.hub.has_queued_cmid(parent, cid) {
        let _ = state.hub.wake_queued_call_notice(parent, cid);
    } else if let Ok(Some(rec)) = store.background_command(parent, &notice.command_id).await {
        submit_bg_notice_if_enqueued(state, &rec).await;
    }
}
