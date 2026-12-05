//! Codex unified-exec background activity feeds the owner-scoped worker pins.
//! Keep the projection from the main branch, without duplicating the t5
//! native activity model or its whole-tree liveness authority.

use super::background_pins::{Source, report_background_tasks};
use super::{ClientState, SessionNotification};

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
