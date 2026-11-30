//! User Clear, ordered with widget writes (docs/widget-html.md §12.2).
use super::*;

/// Commit a user Clear durably, then apply it to the Hub. Nothing changes when
/// the store refuses or fails the combined write.
///
/// Held under the session's widget write order from before the durable
/// commit until the Hub has reset: a widget write commits and enqueues its
/// transcript notice under the same order, so a notice is either written
/// before this Clear deletes the transcript (and goes with it) or after the
/// reset, for a widget the cleared transcript no longer tombstones. Nothing
/// can commit before Clear and push its notice into the new transcript: a
/// write admitted before this Clear is refused in its transaction by the
/// transcript generation Clear's commit advances. The order is per session,
/// so waiting for the store's ack never holds another session's widget
/// writes. The HTML versions Clear drops are deleted, with their bytes, in
/// its own transaction.
pub(super) async fn clear_conversation(state: &AppState, session_id: &str) -> Result<(), String> {
    // The worker this Clear discards never acts for the session again, even
    // when its replacement is refused; a Clear that does not commit lifts it.
    let fence = super::super::managed_calls::fence_cleared_worker(state, session_id);
    let result = clear_conversation_with(&state.hub, session_id).await;
    if result.is_err()
        && let Some(fence) = fence
    {
        fence.lift(state, session_id);
    }
    result
}

/// The Hub side of a user Clear. The store writer settles the outcome of
/// the durable write itself (`background_jobs::clear_settlement`): a Clear
/// whose commit reply was lost is acknowledged as committed, with the
/// writer's own state of the old transcript reset first, so a reported
/// failure here is definite and leaves everything as it was.
pub(in crate::server) async fn clear_conversation_with(
    hub: &crate::core::Hub,
    session_id: &str,
) -> Result<(), String> {
    let _order = crate::store::session_widgets::order::order_session_clear(session_id).await;
    let commit = match hub.begin_clear_conversation(session_id)? {
        None => None,
        Some((ack, commit)) => match ack.await {
            Ok(Ok(_)) => Some(commit),
            failed => {
                hub.end_clear_conversation(session_id);
                return Err(match failed {
                    Ok(Err(error)) => format!("Clear was not saved: {error}"),
                    _ => "Clear was not saved: the store writer stopped".to_owned(),
                });
            }
        },
    };
    crate::subagent_transcripts::fence(session_id);
    hub.finish_clear_conversation(session_id, commit);
    Ok(())
}
