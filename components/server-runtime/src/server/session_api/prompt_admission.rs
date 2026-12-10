use super::*;

pub(super) async fn reject_prompt_target(state: &AppState, session_id: &str) -> Option<Response> {
    if state.hub.is_orchestrated_child(session_id) {
        return Some(
            (
                StatusCode::CONFLICT,
                "orchestrated child sessions reject external prompts",
            )
                .into_response(),
        );
    }
    if crate::session_context::pending(&state.hub, session_id) {
        return Some(
            (
                StatusCode::CONFLICT,
                "Context changes are pending; use sessions.context_send with its revision",
            )
                .into_response(),
        );
    }
    if let Err(error) = state
        .hub
        .ensure_resident(session_id, "session_prompt")
        .await
    {
        tracing::warn!(%error, "prompt hydration failed");
        return Some(
            (
                StatusCode::SERVICE_UNAVAILABLE,
                "session history temporarily unavailable",
            )
                .into_response(),
        );
    }
    None
}
