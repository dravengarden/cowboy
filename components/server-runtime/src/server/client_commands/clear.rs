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
    clear_conversation_with(&state.hub, state.store.as_ref(), session_id).await
}

/// How long a Clear whose commit reply was lost waits between attempts to
/// learn its outcome, at most.
const SETTLE_RETRY_MAX: std::time::Duration = std::time::Duration::from_secs(5);

pub(in crate::server) async fn clear_conversation_with(
    hub: &crate::core::Hub,
    store: Option<&crate::store::Store>,
    session_id: &str,
) -> Result<(), String> {
    let _order = crate::store::session_widgets::order::order_session_clear(session_id).await;
    // Clear advances the transcript generation in its own transaction, so
    // the generation before it tells a failed Clear from one whose commit
    // reply was lost.
    let before = match store {
        Some(store) => Some(
            store
                .session_widget_generation(session_id)
                .await
                .map_err(|error| format!("Clear was not saved: {error}"))?,
        ),
        None => None,
    };
    let commit = match hub.begin_clear_conversation(session_id)? {
        None => None,
        Some((ack, commit)) => match ack.await {
            Ok(Ok(_)) => Some(commit),
            failed => {
                // The writer's failure is not proof: PostgreSQL may have
                // committed and the reply been lost. The session stays
                // fenced (pending, under its order) until the store settles
                // the outcome, and a committed Clear is applied.
                if let (Some(store), Some(before)) = (store, before)
                    && settle(hub, store, session_id, before).await
                {
                    Some(commit)
                } else {
                    hub.end_clear_conversation(session_id);
                    return Err(match failed {
                        Ok(Err(error)) => format!("Clear was not saved: {error}"),
                        _ => "Clear was not saved: the store writer stopped".to_owned(),
                    });
                }
            }
        },
    };
    crate::subagent_transcripts::fence(session_id);
    hub.finish_clear_conversation(session_id, commit);
    Ok(())
}

/// Whether a Clear whose write was reported failed committed after all:
/// the generation advanced past `before`. Retries until the store answers
/// (or the session is gone), holding the session's order and latch.
async fn settle(
    hub: &crate::core::Hub,
    store: &crate::store::Store,
    session_id: &str,
    before: i64,
) -> bool {
    let mut wait = std::time::Duration::from_millis(100);
    loop {
        match store.settled_widget_generation(session_id).await {
            Ok(generation) => return generation > before,
            Err(error) => {
                tracing::warn!(%error, session = %session_id, "Clear outcome unknown; retrying");
            }
        }
        if hub.session_info(session_id).is_none() {
            return false;
        }
        tokio::time::sleep(wait).await;
        wait = (wait * 2).min(SETTLE_RETRY_MAX);
    }
}
