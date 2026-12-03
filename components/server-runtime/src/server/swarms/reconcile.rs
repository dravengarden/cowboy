//! Post-commit TurnEnd hook, write-fence watcher, 30 s Swarm reconciler,
//! 180 s Stall Watchdog, and non-circular confirmed member cleanup
//! (`docs/antigravity-stage3-swarm-design.md` Revision 5).

use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use tokio::sync::{mpsc, watch};

use crate::acp::AgentCommand;
use crate::agent_model::{Event, Status};
use crate::core::Outbound;
use crate::store::NoticeDeliveryState;
use crate::store::swarms::{
    COORDINATOR_PARTICIPANT_ID, SwarmCleanupState, SwarmMemberRecord, SwarmMemberState, SwarmState,
};

use super::super::AppState;
use super::{
    drain_deferred_swarm_wakes, now_ms, on_coordinator_config_updated,
    submit_swarm_notice_if_enqueued, try_wake_coordinator, try_wake_member, try_wake_targets,
};

const RECONCILE_INTERVAL: Duration = Duration::from_secs(30);
const STALE_STARTING_AGE_MS: i64 = 90_000;
const STALE_WORKING_NO_WORKER_MS: i64 = 10 * 60 * 1000;
const STALE_NOTICE_RELEASE_MS: i64 = 120_000;
const STALL_WATCHDOG_MS: i64 = 180_000;
const NOTICE_PAGE_SIZE: i64 = 100;

static POST_COMMIT_TURN_END_TX: Mutex<Option<mpsc::UnboundedSender<(String, String)>>> =
    Mutex::new(None);

/// Called strictly AFTER `upsert_event_batch_with_anchors` commits in
/// `store_writer.rs` so `swarm_notices` (`consumed`/`turn_completed`) and
/// `delivered_seq` are already durable before re-wake admission runs.
pub fn notify_turn_ends_committed(turn_ends: Vec<(String, String)>) {
    if turn_ends.is_empty() {
        return;
    }
    let tx = POST_COMMIT_TURN_END_TX.lock().clone();
    if let Some(tx) = tx {
        for item in turn_ends {
            let _ = tx.send(item);
        }
    }
}

/// Main Controller background task for Stage 3 Cowboy-Hosted Swarm:
/// 1. Consumes post-commit `TurnEnd` notifications from `store_writer.rs`.
/// 2. Watches Hub `ConfigOptions` changes to enforce coordinator `write_fence`.
/// 3. Runs startup & 30 s periodic reconciliation + 180 s Stall Watchdog.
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
                        on_turn_end_committed(&st, &session_id, &stop_reason).await;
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
                                let cid = session_id.clone();
                                tokio::spawn(async move {
                                    on_coordinator_config_updated(&st, &cid).await;
                                });
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                            let st = Arc::clone(&cfg_state);
                            tokio::spawn(async move {
                                sync_all_active_write_fences(&st).await;
                            });
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
                    }
                }
            }
        }
    });

    reconcile_once(&state).await;

    let mut ticker = tokio::time::interval(RECONCILE_INTERVAL);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = shutdown.changed() => {
                if *shutdown.borrow() {
                    break;
                }
            }
            _ = ticker.tick() => {
                reconcile_once(&state).await;
            }
        }
    }
    *POST_COMMIT_TURN_END_TX.lock() = None;
    turn_worker.abort();
    cfg_watcher.abort();
}

/// Returns true when a `NoticeDeliveryState::Unknown` reason is still in-doubt
/// and may be promoted to `consumed` (late `TurnEnd` via `projection.rs`) or
/// reopened to `enqueued` (`UndeliveredPrompt`).
pub(crate) fn is_in_doubt_unknown_reason(reason: Option<&str>) -> bool {
    matches!(
        reason,
        Some("worker_stopped" | "turn_unconfirmed" | "dispatch_unconfirmed")
    )
}

/// Returns true only when a durable swarm notice has reached a FINAL settled
/// state (`consumed` or a non-in-doubt `unknown` reason such as
/// `turn_not_completed`, `superseded_by_user_turn`, `dispatch_abandoned`, or
/// `reconcile_turn_abandoned`).
pub(crate) fn is_notice_final_settled(state: NoticeDeliveryState, reason: Option<&str>) -> bool {
    match state {
        NoticeDeliveryState::Consumed => true,
        NoticeDeliveryState::Unknown => !is_in_doubt_unknown_reason(reason),
        NoticeDeliveryState::Enqueued
        | NoticeDeliveryState::PendingSync
        | NoticeDeliveryState::Accepted => false,
    }
}

/// Handle a durably committed `TurnEnd` for either a Swarm worker or a Swarm
/// Coordinator (zero race against `store_writer.rs`!).
pub async fn on_turn_end_committed(state: &Arc<AppState>, session_id: &str, _stop_reason: &str) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    if let Ok(Some(member)) = store.swarm_member_by_session_id(session_id).await {
        if member.state == SwarmMemberState::Working {
            // Guard against a late TurnEnd from an older turn settling a newer
            // wake_generation whose notice is still enqueued/accepted/in-doubt!
            let turn_cid = crate::store::swarms::completion_id_for_swarm_wake(
                &member.swarm_id,
                &member.member_id,
                member.wake_generation,
            );
            if let Ok(Some(notice)) = store.swarm_notice(session_id, &turn_cid).await
                && !is_notice_final_settled(notice.state, notice.reason.as_deref())
            {
                let echoed_done = matches!(
                    store.call_notice_echo_outcome(session_id, &turn_cid).await,
                    Ok(crate::store::NoticeEchoEvidence::Echoed {
                        turn_completed: Some(_),
                        ..
                    })
                );
                if !echoed_done {
                    return;
                }
            }
            let preview = extract_last_assistant_preview(state, session_id).await;
            if let Ok(Some((settled, silent_note))) = store
                .settle_swarm_member_turn(
                    &member.member_id,
                    member.active_turn_seq,
                    preview.as_deref(),
                    now_ms(),
                )
                .await
            {
                if let Ok(Some(sw)) = store.swarm_by_id(&settled.swarm_id).await {
                    state
                        .hub
                        .broadcast_swarm_updated(&sw.coordinator_session_id, &sw.swarm_id);
                }
                if let Some(_note) = silent_note {
                    let mut targets = vec![COORDINATOR_PARTICIPANT_ID.to_owned()];
                    if !settled.spawned_by_id.is_empty()
                        && settled.spawned_by_id != COORDINATOR_PARTICIPANT_ID
                    {
                        targets.insert(0, settled.spawned_by_id.clone());
                    }
                    try_wake_targets(state, &settled.swarm_id, &targets).await;
                }
                // An active machine slot opened up — drain FIFO deferred wakes FIRST
                // across all swarms on this runtime Machine before re-waking self!
                drain_deferred_swarm_wakes(state, &settled.runtime_machine_id).await;
                try_wake_member(state, &settled.swarm_id, &settled.member_id).await;
            }
        }
        return;
    }

    // Not a worker — check if this session is an active Swarm Coordinator!
    if let Ok(Some(swarm)) = store.active_swarm_for_coordinator(session_id).await {
        try_wake_coordinator(state, &swarm.swarm_id).await;
    }
}

async fn extract_last_assistant_preview(state: &AppState, session_id: &str) -> Option<String> {
    let events = if let Some((evs, _, _)) = state.hub.history_page(session_id, u64::MAX)
        && !evs.is_empty()
    {
        evs
    } else if let Some(store) = state.store.as_ref()
        && let Ok((evs, _, _)) = store.history_page(session_id, u64::MAX, 64).await
    {
        evs
    } else {
        return None;
    };
    let mut chunks = Vec::new();
    for env in events.iter().rev() {
        match &env.event {
            Event::TurnEnd { .. } if !chunks.is_empty() => break,
            Event::Update { update } => {
                let kind = update.get("sessionUpdate").and_then(|v| v.as_str());
                if kind == Some("user_message_chunk") && !chunks.is_empty() {
                    break;
                }
                if kind == Some("agent_message_chunk")
                    && let Some(text) = update.pointer("/content/text").and_then(|v| v.as_str())
                {
                    chunks.push(text.to_owned());
                }
            }
            _ => {}
        }
    }
    if chunks.is_empty() {
        return None;
    }
    chunks.reverse();
    let joined = chunks.concat();
    let trimmed = joined.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.chars().take(400).collect())
    }
}

async fn sync_all_active_write_fences(state: &Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    if let Ok(swarms) = store.non_closed_swarms().await {
        for sw in swarms {
            if sw.state == SwarmState::Active {
                on_coordinator_config_updated(state, &sw.coordinator_session_id).await;
            }
        }
    }
}

pub async fn reconcile_once(state: &Arc<AppState>) {
    // Recompute write_fence BEFORE recovering notices or draining wakes so a
    // Coordinator in plan/restricted mode fences writable workers immediately.
    sync_all_active_write_fences(state).await;
    recover_unsettled_notices(state).await;
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let now = now_ms();

    let mut active_machines = BTreeSet::new();
    if let Ok(members) = store.non_terminal_or_unconfirmed_swarm_members().await {
        for rec in members {
            active_machines.insert(rec.runtime_machine_id.clone());
            if state.hub.has_swarm_start_in_flight(&rec.session_id) {
                continue;
            }
            match rec.state {
                SwarmMemberState::Starting => {
                    if now.saturating_sub(rec.updated_at_ms) >= STALE_STARTING_AGE_MS {
                        cleanup_aborted_start(
                            state,
                            &rec.member_id,
                            &rec.session_id,
                            "swarm worker startup timed out or interrupted before launch",
                        )
                        .await;
                    }
                }
                SwarmMemberState::Working => {
                    reconcile_working_member(state, &rec, now).await;
                }
                SwarmMemberState::Waiting => {
                    // Retry pending wakes (e.g. after cooldown elapsed).
                    try_wake_member(state, &rec.swarm_id, &rec.member_id).await;
                }
                SwarmMemberState::Stopping => {
                    cleanup_stopping_member(state, &rec).await;
                }
                SwarmMemberState::Killed if rec.cleanup_state != SwarmCleanupState::Confirmed => {
                    cleanup_stopping_member(state, &rec).await;
                }
                SwarmMemberState::Failed if rec.cleanup_state != SwarmCleanupState::Confirmed => {
                    cleanup_aborted_start(
                        state,
                        &rec.member_id,
                        &rec.session_id,
                        rec.last_error.as_deref().unwrap_or("swarm worker failed"),
                    )
                    .await;
                }
                SwarmMemberState::Killed | SwarmMemberState::Failed => {}
            }
        }
    }

    if let Ok(swarms) = store.non_closed_swarms().await {
        for sw in swarms {
            active_machines.insert(sw.runtime_machine_id.clone());
            match sw.state {
                SwarmState::Closing => {
                    if store
                        .try_mark_swarm_closed(&sw.swarm_id, now)
                        .await
                        .unwrap_or(false)
                    {
                        state
                            .hub
                            .broadcast_swarm_updated(&sw.coordinator_session_id, &sw.swarm_id);
                    }
                }
                SwarmState::Active => {
                    // Try coordinator wake (cooldown elapsed or backlog remaining).
                    try_wake_coordinator(state, &sw.swarm_id).await;
                    // 180 s Stall Watchdog (runs even when Coordinator is hibernated).
                    check_stall_watchdog(state, &sw, now).await;
                }
                SwarmState::Closed => {}
            }
        }
    }

    for machine_id in active_machines {
        drain_deferred_swarm_wakes(state, &machine_id).await;
    }
}

async fn check_stall_watchdog(
    state: &Arc<AppState>,
    sw: &crate::store::swarms::SwarmRecord,
    now: i64,
) {
    if now.saturating_sub(sw.last_activity_at_ms) < STALL_WATCHDOG_MS {
        return;
    }
    let latest_seq = sw.next_message_seq;
    if latest_seq <= 0 || sw.last_stall_notified_seq >= latest_seq {
        return;
    }
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(members) = store.list_swarm_members(&sw.swarm_id).await else {
        return;
    };
    let live: Vec<&SwarmMemberRecord> = members.iter().filter(|m| !m.state.is_terminal()).collect();
    if live.is_empty() {
        return;
    }
    if live.iter().any(|m| {
        matches!(
            m.state,
            SwarmMemberState::Starting | SwarmMemberState::Working
        )
    }) {
        return;
    }
    let names: Vec<&str> = live.iter().map(|m| m.name.as_str()).collect();
    let body = format!(
        "@coordinator Swarm stalled: no board activity for 3+ minutes while all live workers ({}) are waiting. \
         Review board messages, assign next steps, or close the swarm.",
        names.join(", ")
    );
    if let Ok(Some(_msg)) = store
        .try_record_stall_and_post(&sw.swarm_id, latest_seq, &body, now)
        .await
    {
        state
            .hub
            .broadcast_swarm_updated(&sw.coordinator_session_id, &sw.swarm_id);
        try_wake_coordinator(state, &sw.swarm_id).await;
    }
}

async fn reconcile_working_member(state: &Arc<AppState>, rec: &SwarmMemberRecord, now: i64) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let session_info = state.hub.session_info(&rec.session_id);
    let session_gone = session_info.is_none();
    let live = state.supervisor.has_live_worker(&rec.session_id);
    let status = session_info.as_ref().map(|i| i.meta.status);
    let stuck_no_worker =
        !live && now.saturating_sub(rec.updated_at_ms) >= STALE_WORKING_NO_WORKER_MS;

    // Reboot/lost-hook convergence: settle `working -> waiting` ONLY when the
    // current turn's notice has reached a FINAL settled state (`consumed`, or
    // non-in-doubt `unknown` such as `turn_not_completed`), its echoed TurnEnd
    // is durably committed, or the worker is idle with no active/in-doubt notice.
    // In-doubt `unknown` reasons (`worker_stopped`, `turn_unconfirmed`,
    // `dispatch_unconfirmed`) wait for TurnEnd resolution or the conservative
    // dead-worker safety valves (`session_gone`, `Crashed|Exited && !live`,
    // 10-minute `stuck_no_worker`).
    let turn_cid = crate::store::swarms::completion_id_for_swarm_wake(
        &rec.swarm_id,
        &rec.member_id,
        rec.wake_generation,
    );
    let notice_settled = match store.swarm_notice(&rec.session_id, &turn_cid).await {
        Ok(Some(n)) => is_notice_final_settled(n.state, n.reason.as_deref()),
        _ => false,
    };
    let echo_finished = if !notice_settled {
        matches!(
            store
                .call_notice_echo_outcome(&rec.session_id, &turn_cid)
                .await,
            Ok(crate::store::NoticeEchoEvidence::Echoed {
                turn_completed: Some(_),
                ..
            })
        )
    } else {
        false
    };
    let idle_without_active_notice = status != Some(Status::Busy)
        && store
            .active_swarm_notice_for_participant(&rec.swarm_id, &rec.member_id)
            .await
            .ok()
            .flatten()
            .is_none();
    let conservative_dead_worker = session_gone
        || (matches!(status, Some(Status::Crashed | Status::Exited)) && !live)
        || stuck_no_worker;

    if conservative_dead_worker || notice_settled || echo_finished || idle_without_active_notice {
        if conservative_dead_worker && !notice_settled {
            // Finalize any lingering in-doubt notice on an abandoned/dead turn
            // so future wakes are not blocked by `has_active_swarm_notice_tx`.
            let _ = store
                .release_stuck_swarm_notice(
                    &rec.swarm_id,
                    &turn_cid,
                    false,
                    "reconcile_turn_abandoned",
                    now,
                )
                .await;
        }
        let preview = extract_last_assistant_preview(state, &rec.session_id).await;
        if let Ok(Some((settled, silent_note))) = store
            .settle_swarm_member_turn(&rec.member_id, rec.active_turn_seq, preview.as_deref(), now)
            .await
        {
            if let Ok(Some(sw)) = store.swarm_by_id(&settled.swarm_id).await {
                state
                    .hub
                    .broadcast_swarm_updated(&sw.coordinator_session_id, &sw.swarm_id);
            }
            if let Some(_note) = silent_note {
                let mut targets = vec![COORDINATOR_PARTICIPANT_ID.to_owned()];
                if !settled.spawned_by_id.is_empty()
                    && settled.spawned_by_id != COORDINATOR_PARTICIPANT_ID
                {
                    targets.insert(0, settled.spawned_by_id.clone());
                }
                try_wake_targets(state, &settled.swarm_id, &targets).await;
            }
            drain_deferred_swarm_wakes(state, &settled.runtime_machine_id).await;
            try_wake_member(state, &settled.swarm_id, &settled.member_id).await;
        }
    }
}

async fn recover_unsettled_notices(state: &Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let mut after: Option<(i64, String)> = None;
    loop {
        let cursor = after.as_ref().map(|(ts, id)| (*ts, id.as_str()));
        let Ok(page) = store
            .unsettled_swarm_notices_page(cursor, NOTICE_PAGE_SIZE)
            .await
        else {
            return;
        };
        if page.is_empty() {
            return;
        }
        for notice in &page {
            match notice.state {
                NoticeDeliveryState::Enqueued if notice.dispatch_started_at_ms.is_none() => {
                    submit_swarm_notice_if_enqueued(
                        state,
                        &notice.parent_session_id,
                        &notice.completion_id,
                    )
                    .await;
                }
                NoticeDeliveryState::Enqueued
                | NoticeDeliveryState::Accepted
                | NoticeDeliveryState::Unknown => {
                    reconcile_in_flight_notice(state, notice).await;
                }
                NoticeDeliveryState::Consumed | NoticeDeliveryState::PendingSync => {}
            }
        }
        if i64::try_from(page.len()).unwrap_or(0) < NOTICE_PAGE_SIZE {
            return;
        }
        let last = page.last().expect("non-empty page");
        after = Some((last.created_at_ms, last.completion_id.clone()));
    }
}

async fn reconcile_in_flight_notice(
    state: &Arc<AppState>,
    notice: &crate::store::swarms::SwarmNoticeRecord,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(evidence) = store
        .call_notice_echo_outcome(&notice.parent_session_id, &notice.completion_id)
        .await
    else {
        return;
    };
    match evidence {
        crate::store::NoticeEchoEvidence::Echoed {
            echo_seq,
            turn_completed: Some(true),
            ..
        } => {
            let _ = store
                .mark_call_notice_consumed(
                    &notice.parent_session_id,
                    &notice.completion_id,
                    "turn_completed",
                    Some(echo_seq),
                    now_ms(),
                )
                .await;
        }
        crate::store::NoticeEchoEvidence::Echoed {
            echo_seq,
            turn_completed: Some(false),
            ..
        } => {
            let _ = store
                .mark_call_notice_unknown(
                    &notice.parent_session_id,
                    &notice.completion_id,
                    "turn_not_completed",
                    Some(echo_seq),
                    now_ms(),
                )
                .await;
        }
        crate::store::NoticeEchoEvidence::Echoed {
            echo_seq,
            superseded_by_user_turn: true,
            ..
        } => {
            let _ = store
                .mark_call_notice_unknown(
                    &notice.parent_session_id,
                    &notice.completion_id,
                    "superseded_by_user_turn",
                    Some(echo_seq),
                    now_ms(),
                )
                .await;
        }
        crate::store::NoticeEchoEvidence::Echoed { .. } => {}
        crate::store::NoticeEchoEvidence::Absent => {
            // Release stuck stamped/accepted notices that never echoed after
            // grace period when the target session is absent or idle so the
            // unique active-notice index cannot wedge future wakes forever.
            let now = now_ms();
            let age_ms = now.saturating_sub(notice.updated_at_ms);
            let session_info = state.hub.session_info(&notice.parent_session_id);
            let target_gone_or_crashed = session_info.as_ref().is_none_or(|i| {
                i.meta.closing || matches!(i.meta.status, Status::Crashed | Status::Exited)
            });
            let target_busy = session_info
                .as_ref()
                .is_some_and(|i| i.meta.status == Status::Busy);
            if target_gone_or_crashed || (!target_busy && age_ms >= STALE_NOTICE_RELEASE_MS) {
                let revert_member = notice.target_participant_id != COORDINATOR_PARTICIPANT_ID;
                let _ = store
                    .release_stuck_swarm_notice(
                        &notice.swarm_id,
                        &notice.completion_id,
                        revert_member,
                        "dispatch_abandoned",
                        now,
                    )
                    .await;
            }
        }
    }
}

/// Non-circular confirmed cleanup for a `stopping` or unconfirmed `killed`
/// Swarm worker: Machine `Close`/`AbandonPreparation` -> durable `deleted_at`
/// -> `confirm_swarm_member_killed` (`cleanup_state = 'confirmed'`).
pub async fn cleanup_stopping_member(state: &Arc<AppState>, rec: &SwarmMemberRecord) {
    if state.hub.has_swarm_start_in_flight(&rec.session_id) {
        return;
    }
    let _ = state.supervisor.send(&rec.session_id, AgentCommand::Cancel);
    if !super::super::execution::sessions::close_and_delete_confirmed(state, &rec.session_id).await
    {
        return;
    }
    if let Some(store) = state.store.as_ref() {
        let now = now_ms();
        let _ = store.confirm_swarm_member_killed(&rec.member_id, now).await;
        let _ = store.try_mark_swarm_closed(&rec.swarm_id, now).await;
        if let Ok(Some(sw)) = store.swarm_by_id(&rec.swarm_id).await {
            state
                .hub
                .broadcast_swarm_updated(&sw.coordinator_session_id, &sw.swarm_id);
        }
    }
}

/// Non-circular cleanup for a Swarm worker that failed during startup.
pub async fn cleanup_aborted_start(
    state: &Arc<AppState>,
    member_id: &str,
    worker_session_id: &str,
    error: &str,
) {
    let _ = state
        .supervisor
        .send(worker_session_id, AgentCommand::Cancel);
    let confirmed =
        super::super::execution::sessions::close_and_delete_confirmed(state, worker_session_id)
            .await;
    if let Some(store) = state.store.as_ref()
        && confirmed
    {
        let _ = store
            .confirm_swarm_member_failed(member_id, error, now_ms())
            .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn in_doubt_unknown_notices_are_not_treated_as_settled() {
        assert!(is_notice_final_settled(
            NoticeDeliveryState::Consumed,
            Some("turn_completed")
        ));
        assert!(is_notice_final_settled(
            NoticeDeliveryState::Unknown,
            Some("turn_not_completed")
        ));
        assert!(is_notice_final_settled(
            NoticeDeliveryState::Unknown,
            Some("superseded_by_user_turn")
        ));
        assert!(is_notice_final_settled(
            NoticeDeliveryState::Unknown,
            Some("dispatch_abandoned")
        ));
        assert!(is_notice_final_settled(
            NoticeDeliveryState::Unknown,
            Some("reconcile_turn_abandoned")
        ));
        for in_doubt in ["worker_stopped", "turn_unconfirmed", "dispatch_unconfirmed"] {
            assert!(
                !is_notice_final_settled(NoticeDeliveryState::Unknown, Some(in_doubt)),
                "{in_doubt} must remain in-doubt, never prematurely settled"
            );
        }
        assert!(!is_notice_final_settled(
            NoticeDeliveryState::Enqueued,
            None
        ));
        assert!(!is_notice_final_settled(
            NoticeDeliveryState::Accepted,
            None
        ));
    }
}
