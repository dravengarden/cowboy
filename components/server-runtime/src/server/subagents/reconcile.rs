//! Live TurnEnd settlement watcher, startup & periodic reconciler, and
//! non-circular confirmed cleanup for durable Tier B subagents
//! (`docs/antigravity-m3-complete-subagents.md` §5.4).

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::watch;

use crate::acp::AgentCommand;
use crate::agent_model::{Event, Status};
use crate::core::Outbound;
use crate::store::NoticeDeliveryState;
use crate::store::subagents::{
    SettleSubagentTurn, SubagentCleanupState, SubagentSessionRecord, SubagentState,
    SubagentTurnState, completion_id_for_subagent_turn,
};
use cowboy::model::Envelope;

use super::super::AppState;
use super::{
    emit_parent_subagent_update, format_subagent_notice, now_ms, submit_subagent_notice_if_enqueued,
};

const RECONCILE_INTERVAL: Duration = Duration::from_secs(30);
const STALE_STARTING_AGE_MS: i64 = 90_000;
const NOTICE_PAGE_SIZE: i64 = 100;

/// Main Controller background task for durable Tier B subagents:
/// 1. Subscribes to Hub `TurnEnd` & mode-change events for immediate settlement.
/// 2. Recovers unsettled `subagent_notices` on boot and every 30 s.
/// 3. Reconciles `starting`, `running`, `stopping`, and unconfirmed `killed` rows.
pub async fn run_reconciler(state: Arc<AppState>, mut shutdown: watch::Receiver<bool>) {
    let watcher_state = Arc::clone(&state);
    let mut watcher_shutdown = shutdown.clone();
    let watcher = tokio::spawn(async move {
        let mut events = watcher_state.hub.subscribe();
        loop {
            tokio::select! {
                _ = watcher_shutdown.changed() => {
                    if *watcher_shutdown.borrow() {
                        return;
                    }
                }
                recv = events.recv() => {
                    match recv {
                        Ok(frame) => match frame.outbound() {
                            Outbound::Event { envelope }
                                if matches!(envelope.event, Event::TurnEnd { .. }) =>
                            {
                                let session_id = envelope.session_id.clone();
                                let stop_reason = match &envelope.event {
                                    Event::TurnEnd { stop_reason, .. } => stop_reason.clone(),
                                    _ => String::new(),
                                };
                                if watcher_state.hub.is_subagent_child(&session_id) {
                                    let st = Arc::clone(&watcher_state);
                                    let seq = envelope.seq;
                                    tokio::spawn(async move {
                                        on_child_turn_end(&st, &session_id, &stop_reason, Some(seq)).await;
                                    });
                                }
                            }
                            Outbound::ConfigOptions { session_id, .. }
                                if super::confirmed_session_mode(
                                    &watcher_state.hub,
                                    session_id,
                                )
                                .is_some_and(|m| m.eq_ignore_ascii_case("plan")) =>
                            {
                                let st = Arc::clone(&watcher_state);
                                let pid = session_id.clone();
                                tokio::spawn(async move {
                                    super::stop_write_subagents_on_plan_mode(&st, &pid).await;
                                });
                            }
                            _ => {}
                        },
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
                    }
                }
            }
        }
    });

    // Initial startup pass.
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
    watcher.abort();
}

async fn reconcile_once(state: &Arc<AppState>) {
    recover_unsettled_notices(state).await;
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(rows) = store.non_terminal_or_unconfirmed_subagents().await else {
        return;
    };
    let now = now_ms();
    for rec in rows {
        if state
            .hub
            .has_subagent_start_in_flight(&rec.child_session_id)
        {
            continue;
        }
        match rec.state {
            SubagentState::Starting => {
                if now.saturating_sub(rec.updated_at_ms) >= STALE_STARTING_AGE_MS {
                    cleanup_failed_start(
                        state,
                        &rec.subagent_id,
                        &rec.child_session_id,
                        "subagent startup timed out or interrupted before launch",
                    )
                    .await;
                }
            }
            SubagentState::Running => {
                if state
                    .hub
                    .session_has_pending_prompt_or_queue(&rec.child_session_id)
                {
                    continue;
                }
                let child_status = state
                    .hub
                    .session_info(&rec.child_session_id)
                    .map(|info| info.meta.status);
                match child_status {
                    Some(Status::Running) => {
                        let history = load_child_recent_history(state, &rec.child_session_id).await;
                        if let Some((stop_reason, seq)) = turn_end_for_active_turn(
                            &history,
                            &rec.subagent_id,
                            rec.active_turn_seq,
                        ) {
                            on_child_turn_end(
                                state,
                                &rec.child_session_id,
                                &stop_reason,
                                Some(seq),
                            )
                            .await;
                        }
                    }
                    Some(Status::Exited) => {
                        let history = load_child_recent_history(state, &rec.child_session_id).await;
                        if let Some((stop_reason, seq)) = turn_end_for_active_turn(
                            &history,
                            &rec.subagent_id,
                            rec.active_turn_seq,
                        ) {
                            on_child_turn_end(
                                state,
                                &rec.child_session_id,
                                &stop_reason,
                                Some(seq),
                            )
                            .await;
                        } else {
                            on_child_turn_end(state, &rec.child_session_id, "exited", None).await;
                        }
                    }
                    Some(Status::Crashed | Status::Interrupted) => {
                        on_child_turn_end(state, &rec.child_session_id, "crashed", None).await;
                    }
                    None => {
                        on_child_turn_end(state, &rec.child_session_id, "missing", None).await;
                    }
                    Some(Status::Starting | Status::Busy) => {}
                }
            }
            SubagentState::Stopping => {
                cleanup_stopping_subagent(state, &rec).await;
            }
            SubagentState::Killed if rec.cleanup_state != SubagentCleanupState::Confirmed => {
                cleanup_stopping_subagent(state, &rec).await;
            }
            SubagentState::Failed if rec.cleanup_state != SubagentCleanupState::Confirmed => {
                cleanup_failed_start(
                    state,
                    &rec.subagent_id,
                    &rec.child_session_id,
                    rec.last_error.as_deref().unwrap_or("subagent failed"),
                )
                .await;
            }
            SubagentState::Idle | SubagentState::Failed | SubagentState::Killed => {}
        }
    }
}

/// Settle a running Tier B child turn on `TurnEnd` or unexpected child failure.
pub async fn on_child_turn_end(
    state: &Arc<AppState>,
    child_session_id: &str,
    stop_reason: &str,
    terminal_seq: Option<u64>,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(Some(rec)) = store.subagent_session_by_child(child_session_id).await else {
        return;
    };
    if rec.state != SubagentState::Running {
        return;
    }
    let report = extract_latest_assistant_reply(state, child_session_id).await;
    let (next_state, turn_state, error) = match stop_reason {
        "end_turn" | "EndTurn" | "max_tokens" | "MaxTokens" => {
            (SubagentState::Idle, SubagentTurnState::Completed, None)
        }
        "cancelled" | "Cancelled" => (SubagentState::Idle, SubagentTurnState::Stopped, None),
        other => (
            SubagentState::Failed,
            SubagentTurnState::Failed,
            Some(format!("subagent turn ended with {other}")),
        ),
    };
    let notice_text = format_subagent_notice(
        &rec,
        rec.active_turn_seq,
        turn_state,
        report.as_deref(),
        error.as_deref(),
    );
    let parent_clear_gen = store
        .session_widget_generation(&rec.parent_session_id)
        .await
        .unwrap_or(0);
    let Ok(Some(settled)) = store
        .settle_subagent_turn(SettleSubagentTurn {
            subagent_id: rec.subagent_id.clone(),
            expected_turn_seq: rec.active_turn_seq,
            next_session_state: next_state,
            turn_state,
            report,
            error,
            notice_text: Some(notice_text),
            current_parent_clear_generation: parent_clear_gen,
            now_ms: now_ms(),
        })
        .await
    else {
        return;
    };
    emit_parent_subagent_update(state, &settled, terminal_seq);
    let cid = completion_id_for_subagent_turn(&settled.subagent_id, settled.active_turn_seq);
    submit_subagent_notice_if_enqueued(state, &settled.parent_session_id, &cid).await;
    if settled.state == SubagentState::Failed {
        let st = Arc::clone(state);
        let sub_id = settled.subagent_id.clone();
        let child_id = settled.child_session_id.clone();
        let err = settled
            .last_error
            .clone()
            .unwrap_or_else(|| "subagent turn failed".to_owned());
        tokio::spawn(async move {
            cleanup_failed_start(&st, &sub_id, &child_id, &err).await;
        });
    }
}

async fn load_child_recent_history(state: &AppState, child_session_id: &str) -> Vec<Envelope> {
    if let Some((evs, _, _)) = state.hub.history_page(child_session_id, u64::MAX)
        && !evs.is_empty()
    {
        return evs;
    }
    if let Some(store) = state.store.as_ref()
        && let Ok((evs, _, _)) = store.history_page(child_session_id, u64::MAX, 200).await
    {
        return evs;
    }
    Vec::new()
}

/// Inspect persisted child transcript events to determine whether `active_turn_seq`
/// already emitted a `TurnEnd` whose live callback was missed (e.g. across restart).
fn turn_end_for_active_turn(
    history: &[Envelope],
    subagent_id: &str,
    active_turn_seq: i64,
) -> Option<(String, u64)> {
    let expected_cmid = format!("subagent-turn:{subagent_id}:{active_turn_seq}");
    if let Some(prompt_idx) = history
        .iter()
        .rposition(|env| env.cmid.as_deref() == Some(expected_cmid.as_str()))
    {
        return history[prompt_idx + 1..].iter().rev().find_map(|env| {
            if let Event::TurnEnd { stop_reason, .. } = &env.event {
                Some((stop_reason.clone(), env.seq))
            } else {
                None
            }
        });
    }
    // Fallback when an adapter did not echo `cmid` on `user_message_chunk`:
    // require at least `active_turn_seq` TurnEnds AND a TurnEnd after the final user prompt.
    let mut turn_ends = 0_i64;
    let mut last_turn_end: Option<(String, u64)> = None;
    let mut saw_user_after_turn_end = false;
    for env in history {
        match &env.event {
            Event::TurnEnd { stop_reason, .. } => {
                turn_ends += 1;
                last_turn_end = Some((stop_reason.clone(), env.seq));
                saw_user_after_turn_end = false;
            }
            Event::Update { update }
                if update.get("sessionUpdate").and_then(|v| v.as_str())
                    == Some("user_message_chunk") =>
            {
                saw_user_after_turn_end = true;
            }
            _ => {}
        }
    }
    if !saw_user_after_turn_end && turn_ends >= active_turn_seq {
        last_turn_end
    } else {
        None
    }
}

async fn extract_latest_assistant_reply(
    state: &AppState,
    child_session_id: &str,
) -> Option<String> {
    let history = load_child_recent_history(state, child_session_id).await;
    let mut chunks = Vec::new();
    for env in history.into_iter().rev() {
        match env.event {
            Event::Update { update } => {
                let kind = update.get("sessionUpdate").and_then(|v| v.as_str());
                if kind == Some("user_message_chunk") {
                    break;
                }
                if kind == Some("agent_message_chunk")
                    && let Some(text) = update
                        .get("content")
                        .and_then(|c| c.get("text"))
                        .and_then(|t| t.as_str())
                {
                    chunks.push(text.to_owned());
                }
            }
            Event::TurnEnd { .. } if !chunks.is_empty() => {
                break;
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
        Some(trimmed.to_owned())
    }
}

/// Non-circular cleanup for a `stopping` Tier B subagent:
/// confirms (a) Machine `Close`/`AbandonPreparation` receipt AND (b) durable
/// child deletion (`deleted_at`) before marking `killed` + `confirmed`.
pub async fn cleanup_stopping_subagent(state: &Arc<AppState>, rec: &SubagentSessionRecord) {
    if state
        .hub
        .has_subagent_start_in_flight(&rec.child_session_id)
    {
        return;
    }
    let _ = state
        .supervisor
        .send(&rec.child_session_id, AgentCommand::Cancel);
    let confirmed =
        super::super::execution::sessions::close_and_delete_confirmed(state, &rec.child_session_id)
            .await;
    if !confirmed {
        return;
    }
    let Some(store) = state.store.as_ref() else {
        return;
    };
    if let Ok(Some(killed)) = store
        .confirm_subagent_killed(&rec.subagent_id, now_ms())
        .await
    {
        emit_parent_subagent_update(state, &killed, None);
    }
}

/// Cleanup invoked by `start_subagent` itself while holding its own start lease
/// (either preparation failed or a concurrent kill/Clear aborted the start).
pub async fn cleanup_aborted_start(
    state: &Arc<AppState>,
    subagent_id: &str,
    child_session_id: &str,
    error: &str,
) {
    let _ = state
        .supervisor
        .send(child_session_id, AgentCommand::Cancel);
    let confirmed =
        super::super::execution::sessions::close_and_delete_confirmed(state, child_session_id)
            .await;
    let Some(store) = state.store.as_ref() else {
        return;
    };
    if !confirmed {
        return;
    }
    let is_stopping = store
        .subagent_session_by_child(child_session_id)
        .await
        .ok()
        .flatten()
        .is_some_and(|rec| matches!(rec.state, SubagentState::Stopping | SubagentState::Killed));
    let updated = if is_stopping {
        store.confirm_subagent_killed(subagent_id, now_ms()).await
    } else {
        store
            .mark_subagent_failed_confirmed(subagent_id, error, now_ms())
            .await
    };
    if let Ok(Some(row)) = updated {
        emit_parent_subagent_update(state, &row, None);
    }
}

/// Cleanup after a failed `subagents.start` or failed turn when no start lease is held.
pub async fn cleanup_failed_start(
    state: &Arc<AppState>,
    subagent_id: &str,
    child_session_id: &str,
    error: &str,
) {
    if state.hub.has_subagent_start_in_flight(child_session_id) {
        return;
    }
    let confirmed =
        super::super::execution::sessions::close_and_delete_confirmed(state, child_session_id)
            .await;
    let Some(store) = state.store.as_ref() else {
        return;
    };
    if confirmed
        && let Ok(Some(failed)) = store
            .mark_subagent_failed_confirmed(subagent_id, error, now_ms())
            .await
    {
        emit_parent_subagent_update(state, &failed, None);
    }
}

/// Recover unsettled `subagent_notices` on startup and every reconcile tick.
pub async fn recover_unsettled_notices(state: &Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let mut after: Option<(i64, String)> = None;
    loop {
        let cursor = after.as_ref().map(|(ts, cid)| (*ts, cid.as_str()));
        let Ok(page) = store
            .unsettled_subagent_notices_page(cursor, NOTICE_PAGE_SIZE)
            .await
        else {
            return;
        };
        if page.is_empty() {
            return;
        }
        for notice in &page {
            if notice.state == NoticeDeliveryState::Enqueued
                && notice.dispatch_started_at_ms.is_none()
            {
                submit_subagent_notice_if_enqueued(
                    state,
                    &notice.parent_session_id,
                    &notice.completion_id,
                )
                .await;
            }
        }
        if let Some(last) = page.last() {
            after = Some((last.created_at_ms, last.completion_id.clone()));
        }
        if (page.len() as i64) < NOTICE_PAGE_SIZE {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn user_chunk(seq: u64, cmid: Option<&str>) -> Envelope {
        Envelope {
            session_id: "child-1".to_owned(),
            seq,
            cmid: cmid.map(str::to_owned),
            event: Event::Update {
                update: json!({
                    "sessionUpdate": "user_message_chunk",
                    "content": { "type": "text", "text": "task" }
                }),
            },
        }
    }

    fn turn_end(seq: u64, reason: &str) -> Envelope {
        Envelope {
            session_id: "child-1".to_owned(),
            seq,
            cmid: None,
            event: Event::TurnEnd {
                stop_reason: reason.to_owned(),
                usage: None,
            },
        }
    }

    #[test]
    fn turn_end_for_active_turn_detects_completed_and_incomplete_turns() {
        let sub = "sub-0001";
        let turn1_done = vec![
            user_chunk(1, Some("subagent-turn:sub-0001:1")),
            turn_end(2, "EndTurn"),
        ];
        assert_eq!(
            turn_end_for_active_turn(&turn1_done, sub, 1),
            Some(("EndTurn".to_owned(), 2))
        );
        // Turn 2 started and exited without TurnEnd -> must return None (so Exited marks failed).
        let turn2_lost = vec![
            user_chunk(1, Some("subagent-turn:sub-0001:1")),
            turn_end(2, "EndTurn"),
            user_chunk(3, Some("subagent-turn:sub-0001:2")),
        ];
        assert_eq!(turn_end_for_active_turn(&turn2_lost, sub, 2), None);
        // Turn 2 completed before restart -> returns EndTurn so Exited settles to Idle cleanly!
        let mut turn2_done = turn2_lost;
        turn2_done.push(turn_end(4, "EndTurn"));
        assert_eq!(
            turn_end_for_active_turn(&turn2_done, sub, 2),
            Some(("EndTurn".to_owned(), 4))
        );
    }
}
