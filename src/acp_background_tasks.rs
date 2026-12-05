//! Native background activity a Provider reports for its own session:
//! Claude SDK background tasks and Codex unified-exec processes. The
//! combined level guards hibernation and reclaim (see
//! docs/claude-autonomous-activity.md).

use super::{ClaudeSdkMessageNotification, ClientState, SessionActivity, SessionNotification};

/// The SDK replaces its whole live background-task set on every membership
/// change. Ambient tasks (housekeeping, live-update watchers) are excluded by
/// the SDK's own contract; a Monitor or backgrounded shell the agent waits on
/// is activity.
pub(super) fn handle_native_background_tasks(
    state: &ClientState,
    notif: &ClaudeSdkMessageNotification,
) {
    let Some(tasks) = notif.message["tasks"].as_array() else {
        return;
    };
    let count = tasks
        .iter()
        .filter(|task| task["ambient"].as_bool() != Some(true))
        .count();
    let count = u32::try_from(count).unwrap_or(u32::MAX);
    set_native_background_tasks(state, &notif.session_id, count);
}

fn set_native_background_tasks(state: &ClientState, native_session: &str, count: u32) {
    let mut activity = state.activity.lock();
    if activity.native_session_id.as_deref() != Some(native_session) {
        return;
    }
    activity.native_background_tasks = count;
    report_background_tasks(state, &mut activity);
}

/// Publish the combined background level when it changed.
pub(super) fn report_background_tasks(state: &ClientState, activity: &mut SessionActivity) {
    let count = activity.reported_background_tasks();
    if activity.background_tasks != count {
        activity.background_tasks = count;
        state.sink.set_background_tasks(&state.session_id, count);
    }
}

/// Project a Codex adapter's live native background-process count
/// (`session_info_update._meta.cowboyBackgroundTasks`) onto the session's
/// background activity, and strip it from the stored update. Returns true
/// when nothing else remains to record.
pub(super) fn take_codex_background_tasks(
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
