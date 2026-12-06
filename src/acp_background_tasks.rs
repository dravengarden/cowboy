//! Native autonomous activity: SDK cycles, background terminals and Codex
//! goals. A native goal's pin is independent of foreground prompt ownership.

use super::background_pins::{
    SessionActivity, Source, handle_native_background_tasks, report_background_tasks,
};
use super::{
    Agent, CancelNotification, ClaudeSdkMessageNotification, ClientState, ContentBlock, Error,
    LaunchSpec, NativeStart, PromptRequest, SessionId, SessionNotification, SessionUpdate,
    WireConnection, parse_provider_backoff,
};
use crate::agent_model::Event;
use crate::runtime_wire::delegation_goal::{
    DelegationGoal, GOAL_META_KEY, GOAL_TURN_META_KEY, GoalReply, GoalStatus, GoalTurnPhase,
    durable_goal_update, goal_status, goal_turn, is_creation_prompt, terminal_delegation_status,
};
use agent_client_protocol::{JsonRpcRequest, JsonRpcResponse};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

fn set_native_background_tasks(state: &ClientState, native_session: &str, count: u32) {
    let mut activity = state.activity.lock();
    if activity.native_session_id.as_deref() != Some(native_session) {
        return;
    }
    activity.native_background_tasks = count;
    activity
        .pins
        .observe(native_session, Source::NativeAcp, Some(count));
    report_background_tasks(state, &mut activity);
}

/// Project a Codex adapter's live native background-process count
/// (`session_info_update._meta.cowboyBackgroundTasks`) onto the session's
/// background activity, and strip it from the stored update. Returns true
/// when nothing else remains to record.
fn take_codex_background_tasks(
    state: &ClientState,
    notif: &SessionNotification,
    update: &mut serde_json::Value,
) -> bool {
    let Some(fields) = update.as_object_mut() else {
        return false;
    };
    let Some(meta) = fields
        .get_mut("_meta")
        .and_then(serde_json::Value::as_object_mut)
    else {
        return false;
    };
    let Some(tasks) = meta.remove("cowboyBackgroundTasks") else {
        return false;
    };
    if let Some(count) = tasks["count"].as_u64()
        && (state.provider_id == "codex" || state.provider_id.starts_with("codex-"))
    {
        let count = u32::try_from(count).unwrap_or(u32::MAX);
        set_native_background_tasks(state, notif.session_id.0.as_ref(), count);
    }
    if meta.is_empty() {
        fields.remove("_meta");
        return fields.len() == 1;
    }
    false
}

pub(super) fn handle_native_activity(state: &ClientState, notif: &ClaudeSdkMessageNotification) {
    if state.suppress_updates.load(Ordering::SeqCst)
        || !crate::provider::uses_stable_preset_system_prompt(&state.provider_id)
        || notif.message["type"] != "system"
        || notif.message["session_id"] != notif.session_id
    {
        return;
    }
    match notif.message["subtype"].as_str() {
        Some("session_state_changed") => handle_native_state(state, notif),
        Some("background_tasks_changed") => handle_native_background_tasks(state, notif),
        Some(NATIVE_CYCLE_SUBTYPE) => handle_native_cycle(state, notif),
        Some("api_error") => handle_native_api_error(state, notif),
        _ => {}
    }
}

fn handle_native_api_error(state: &ClientState, notif: &ClaudeSdkMessageNotification) {
    let model = state.model_label.lock().clone();
    let Some(backoff) = parse_provider_backoff(&notif.message, model.as_deref(), Instant::now())
    else {
        return;
    };
    tracing::warn!(
        session = %state.session_id,
        reason = %backoff.reason,
        "provider scheduled its own retry — the turn is waiting, not wedged"
    );
    *state.backoff.lock() = Some(backoff);
}

fn handle_native_state(state: &ClientState, notif: &ClaudeSdkMessageNotification) {
    let native_busy = match notif.message["state"].as_str() {
        Some("running" | "requires_action") => true,
        Some("idle") => false,
        _ => return,
    };
    let mut activity = state.activity.lock();
    if activity.native_session_id.as_deref() != Some(notif.session_id.as_str()) {
        return;
    }
    let previous = activity.status();
    activity.native_busy = native_busy;
    let status = activity.status();
    if status != previous {
        state.sink.set_status(&state.session_id, status, None);
    }
}

/// The Claude plugin's adapter names each cycle Claude runs on its own (see
/// `plugins/claude-code/runtime/native-cycle.mjs`). An older adapter never
/// sends it, so such cycles stay unsteerable rather than guessed.
const NATIVE_CYCLE_SUBTYPE: &str = "cowboy_native_cycle";

fn handle_native_cycle(state: &ClientState, notif: &ClaudeSdkMessageNotification) {
    let cycle = notif.message["cycle_id"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 128);
    update_native_cycle(state, cycle);
}

pub(super) fn update_native_cycle(state: &ClientState, cycle: Option<&str>) {
    let mut current = state.native_cycle.lock();
    if current.as_deref() == cycle {
        return;
    }
    *current = cycle.map(str::to_owned);
    state.sink.set_native_cycle(&state.session_id, cycle);
}

fn codex(state: &ClientState) -> bool {
    state.provider_id == "codex" || state.provider_id.starts_with("codex-")
}

pub(super) fn launch_activity(spec: &LaunchSpec, start: &NativeStart) -> SessionActivity {
    let mut activity = super::direct_native::session_activity(spec);
    // A resumed Codex goal can report activity before session/resume replies.
    if (spec.id == "codex" || spec.id.starts_with("codex-"))
        && let NativeStart::Resume(id) = start
    {
        activity.native_session_id = Some(id.clone());
    }
    activity
}

pub(super) fn attach_session(
    state: &Arc<ClientState>,
    cx: &WireConnection<Agent>,
    id: &SessionId,
    v1: bool,
) -> Result<(), Error> {
    {
        let mut activity = state.activity.lock();
        if v1 && activity.native_session_id.as_deref() != Some(id.0.as_ref()) {
            activity.native_background_tasks = 0;
        }
        activity.native_session_id = Some(id.0.to_string());
        report_background_tasks(state, &mut activity);
    }
    if codex(state) {
        let state = Arc::clone(state);
        let connection = cx.clone();
        let id = id.clone();
        let control = {
            let activity = state.activity.lock();
            if activity.goal_clear_requested {
                activity.goal_control.notify.notify_one();
            }
            activity.goal_control.clone()
        };
        cx.clone().spawn(async move {
            loop {
                control.notify.notified().await;
                clear_active_goal(&state, &connection, &id, true).await;
                stop_late_goal_turn(&state, &connection, &id);
            }
        })?;
    }
    Ok(())
}

pub(super) fn take_delegation_goal(
    state: &ClientState,
    blocks: &mut [ContentBlock],
    cmid: Option<&str>,
) -> Option<DelegationGoal> {
    let allowed = codex(state)
        && is_creation_prompt(&state.session_id, cmid)
        && !state.sink.session_is_managed_read_only(&state.session_id);
    DelegationGoal::take(blocks, allowed)
}

pub(super) fn prepare_goal_prompt(state: &ClientState, raw_blocks: &mut [ContentBlock]) {
    // The original pending entry kept the carrier until admission, for a
    // possible undelivered requeue. Never echo the internal metadata.
    DelegationGoal::take(raw_blocks, false);
    if codex(state) {
        let mut activity = state.activity.lock();
        activity.goal_reply = GoalReply::default();
        activity.goal_terminal_reported = false;
        activity.goal_clear_requested = false;
        activity.goal_cancelled_turn = None;
    }
}

pub(super) fn goal_prompt_meta(
    request: PromptRequest,
    goal: Option<&DelegationGoal>,
) -> PromptRequest {
    match goal {
        Some(goal) => goal.attach(request),
        None => request,
    }
}

pub(super) fn observe_loading_goal(state: &ClientState, notif: &SessionNotification) {
    if !codex(state) || !matches!(notif.update, SessionUpdate::SessionInfoUpdate(_)) {
        return;
    }
    // session/load suppresses replayed history, not live goal authority.
    let Ok(update) = serde_json::to_value(&notif.update) else {
        return;
    };
    let mut goal = json!({"sessionUpdate":"session_info_update","_meta":{}});
    for key in [GOAL_META_KEY, GOAL_TURN_META_KEY] {
        if let Some(value) = update["_meta"].get(key) {
            goal["_meta"][key] = value.clone();
        }
    }
    if has_goal_metadata(&goal) && !take_goal_activity(state, notif, &mut goal, None) {
        record_goal_evidence(state, &goal);
        state
            .sink
            .push(&state.session_id, Event::Update { update: goal });
    }
}

/// Returns true for a metadata-only update that has been consumed or refused.
pub(super) fn observe_codex_activity(
    state: &ClientState,
    notif: &SessionNotification,
    update: &mut Value,
    v2_foreground: Option<bool>,
) -> bool {
    if matches!(notif.update, SessionUpdate::SessionInfoUpdate(_)) {
        if take_codex_background_tasks(state, notif, update)
            || take_goal_activity(state, notif, update, v2_foreground)
        {
            return true;
        }
        if has_goal_metadata(update) {
            record_goal_evidence(state, update);
        }
        return false;
    }
    if codex(state) {
        let mut activity = state.activity.lock();
        if activity.native_session_id.as_deref() == Some(notif.session_id.0.as_ref())
            && (activity.native_goal_active || activity.native_goal_turn.is_some())
        {
            activity.goal_reply.observe(update);
        }
    }
    false
}

fn has_goal_metadata(update: &Value) -> bool {
    update["_meta"].get(GOAL_META_KEY).is_some()
        || update["_meta"].get(GOAL_TURN_META_KEY).is_some()
}

fn record_goal_evidence(state: &ClientState, update: &Value) {
    if let Some(update) = durable_goal_update(update) {
        state.sink.push(&state.session_id, Event::Update { update });
    }
}

fn take_goal_activity(
    state: &ClientState,
    notif: &SessionNotification,
    update: &mut Value,
    v2_foreground: Option<bool>,
) -> bool {
    if !has_goal_metadata(update) {
        return false;
    }
    let status = goal_status(update);
    let turn = goal_turn(update);
    let Some(fields) = update.as_object_mut() else {
        return false;
    };
    let Some(meta) = fields.get_mut("_meta").and_then(Value::as_object_mut) else {
        return false;
    };
    let mut activity = state.activity.lock();
    let root =
        codex(state) && activity.native_session_id.as_deref() == Some(notif.session_id.0.as_ref());
    if root && let Some(status) = status {
        activity.native_goal_active = status == GoalStatus::Active;
        if !activity.native_goal_active {
            activity.goal_clear_requested = false;
        }
        report_background_tasks(state, &mut activity);
    } else {
        meta.remove(GOAL_META_KEY);
    }
    if root && let Some(turn) = turn {
        let previous = activity.status();
        match turn.phase {
            GoalTurnPhase::Started => {
                if activity.native_goal_turn.as_deref() != Some(&turn.turn_id) {
                    activity.native_goal_turn = Some(turn.turn_id);
                    activity.goal_reply = GoalReply::default();
                }
                // A native continuation can start before the prompted v2
                // run's trailing idle. Its marker is also live activity.
                activity.native_busy = true;
                if activity.goal_terminal_reported {
                    activity.goal_control.notify.notify_one();
                }
            }
            GoalTurnPhase::Completed => {
                if activity
                    .native_goal_turn
                    .as_ref()
                    .is_none_or(|id| *id == turn.turn_id)
                {
                    request_terminal_clear(&mut activity);
                    activity.native_goal_turn = None;
                    activity.goal_reply = GoalReply::default();
                    // On v2, the native completion marker can precede the
                    // foreground idle (e.g. while finishing tool updates).
                    activity.native_busy = v2_foreground.unwrap_or(false);
                }
            }
        }
        if previous != activity.status() {
            state
                .sink
                .set_status(&state.session_id, activity.status(), None);
        }
    } else {
        meta.remove(GOAL_TURN_META_KEY);
    }
    if root {
        activity.goal_control.changed.notify_one();
    }
    if meta.is_empty() {
        fields.remove("_meta");
        return fields.len() == 1;
    }
    false
}

fn request_terminal_clear(activity: &mut SessionActivity) {
    if activity.native_goal_active
        && terminal_delegation_status(activity.goal_reply.text()).is_some()
    {
        activity.goal_clear_requested = true;
        activity.goal_terminal_reported = true;
        activity.goal_control.notify.notify_one();
        activity.goal_control.changed.notify_one();
    }
}

/// The native scheduler can already have started the next continuation
/// before the best-effort clear round trip lands. Interrupt that exact late
/// turn once; do not cancel an ordinary following Cowboy prompt.
fn stop_late_goal_turn(state: &ClientState, cx: &WireConnection<Agent>, id: &SessionId) {
    let mut activity = state.activity.lock();
    if activity.goal_terminal_reported
        && let Some(turn) = activity.native_goal_turn.as_ref()
        && activity.goal_cancelled_turn.as_ref() != Some(turn)
    {
        activity.goal_cancelled_turn = Some(turn.clone());
        let _ = cx.send_notification(CancelNotification::new(id.clone()));
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, JsonRpcRequest)]
#[request(method = "_session/goal", response = ClearGoalResponse)]
#[serde(rename_all = "camelCase")]
struct ClearGoalRequest {
    session_id: SessionId,
    action: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, JsonRpcResponse)]
struct ClearGoalResponse {}

/// Clear a live goal on a terminal executor result or Stop. Do not block
/// permission handling or the notification lane, and never interpret a lost
/// reply as confirmed clear.
pub(super) async fn clear_active_goal(
    state: &ClientState,
    cx: &WireConnection<Agent>,
    id: &SessionId,
    only_requested: bool,
) {
    let control = {
        let activity = state.activity.lock();
        if !activity.native_goal_active {
            return;
        }
        activity.goal_control.clone()
    };
    let _gate = control.rpc.lock().await;
    {
        let activity = state.activity.lock();
        if !activity.native_goal_active || (only_requested && !activity.goal_clear_requested) {
            return;
        }
    }
    let response = tokio::time::timeout(
        Duration::from_secs(3),
        cx.send_request(ClearGoalRequest {
            session_id: id.clone(),
            action: "clear".into(),
        })
        .block_task(),
    )
    .await;
    if !matches!(response, Ok(Ok(_))) {
        tracing::warn!(session = %state.session_id, "could not confirm native goal clear");
        return;
    }
    let mut activity = state.activity.lock();
    if activity.native_goal_active {
        activity.native_goal_active = false;
        activity.goal_clear_requested = false;
        activity.goal_control.changed.notify_one();
        report_background_tasks(state, &mut activity);
        // Normally the adapter's confirmed goal/cleared notification preceded
        // the response. Cover adapters that only acknowledge the RPC.
        let update = json!({"sessionUpdate":"session_info_update","_meta":{"cowboyGoal":{"status":"cleared"}}});
        record_goal_evidence(state, &update);
        state.sink.push(&state.session_id, Event::Update { update });
    }
}

/// The detached execution ledger admits target tools only within a Cowboy
/// turn. Hold the creation turn and its prompt lock across native goal
/// continuations, even after the first ACP prompt RPC returns. Releasing the
/// ledger on that intermediate reply would refuse the next turn's tools.
pub(super) async fn wait_delegated_goal(
    state: &ClientState,
    cancellation: &mut tokio::sync::watch::Receiver<u64>,
    generation: u64,
) -> bool {
    let control = {
        let mut activity = state.activity.lock();
        if activity.native_goal_turn.is_none() && !activity.native_busy {
            request_terminal_clear(&mut activity);
        }
        activity.goal_control.clone()
    };
    loop {
        if *cancellation.borrow_and_update() != generation {
            return true;
        }
        let changed = control.changed.notified();
        {
            let activity = state.activity.lock();
            if activity.goal_terminal_reported
                || (!activity.native_goal_active
                    && activity.native_goal_turn.is_none()
                    && !activity.native_busy)
            {
                return false;
            }
        }
        tokio::select! {
            () = changed => {}
            _ = cancellation.changed() => return true,
        }
    }
}

pub(super) async fn clear_finished_goal(
    state: &ClientState,
    cx: &WireConnection<Agent>,
    id: &SessionId,
    force_clear: bool,
) {
    if !codex(state) {
        return;
    }
    {
        let mut activity = state.activity.lock();
        // A private turn marker normally already requested the clear. Do not
        // mistake a newly started continuation's partial reply for a final one.
        if activity.native_goal_turn.is_none() && !activity.native_busy {
            request_terminal_clear(&mut activity);
        }
    }
    clear_active_goal(state, cx, id, !force_clear).await;
    stop_late_goal_turn(state, cx, id);
}

pub(super) async fn close_goal(state: &ClientState, cx: &WireConnection<Agent>, id: &SessionId) {
    if !codex(state) {
        return;
    }
    clear_active_goal(state, cx, id, false).await;
    let mut activity = state.activity.lock();
    activity.native_goal_turn = None;
    activity.native_busy = false;
    activity.goal_clear_requested = false;
    activity.goal_terminal_reported = false;
    activity.goal_cancelled_turn = None;
    activity.goal_control.changed.notify_one();
    if activity.native_goal_active {
        activity.native_goal_active = false;
        report_background_tasks(state, &mut activity);
    }
}

pub(super) async fn cancel_session(
    state: &ClientState,
    cx: &WireConnection<Agent>,
    id: &SessionId,
    v2: Option<&super::v2_protocol::Session>,
) {
    if let Some(runtime) = v2 {
        runtime.mark_cancel_requested();
    }
    crate::acp_wrap_up::fence_cancel_session(
        state.current_prompt().as_ref().map(|p| &p.wrap_up),
        || state.sink.set_active_turn_nonce(&state.session_id, None),
    );
    state
        .prompt_cancellation
        .send_modify(|generation| *generation = generation.wrapping_add(1));
    let _ = cx.send_notification(CancelNotification::new(id.clone()));
    // Stop means the whole session, including stoppable SDK child work.
    for child in state.subagents.lock().cancellable() {
        let _ = cx.send_notification(CancelNotification::new(SessionId::new(child.as_str())));
    }
    clear_active_goal(state, cx, id, false).await;
}
