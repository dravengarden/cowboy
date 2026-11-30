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
/// can commit before Clear and push its notice into the new transcript. The
/// order is per session, so waiting for the store's ack never holds another
/// session's widget writes. The HTML objects of the versions this Clear drops
/// are reclaimed once it committed, under the store's HTML object fence.
pub(super) async fn clear_conversation(state: &AppState, session_id: &str) -> Result<(), String> {
    clear_conversation_with(&state.hub, state.store.as_ref(), session_id).await
}

pub(in crate::server) async fn clear_conversation_with(
    hub: &crate::core::Hub,
    store: Option<&crate::store::Store>,
    session_id: &str,
) -> Result<(), String> {
    let _order = crate::server::agent_api_bridge::WIDGET_WRITES
        .lock(session_id)
        .await;
    let retired = match store {
        Some(store) => store
            .session_html_objects(session_id)
            .await
            .unwrap_or_default(),
        None => Vec::new(),
    };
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
    let committed = commit.is_some();
    hub.finish_clear_conversation(session_id, commit);
    if committed
        && let Some(store) = store
        && let Err(error) = store.reclaim_html_objects(&retired).await
    {
        tracing::warn!(%session_id, %error, "reclaiming cleared widget HTML failed");
    }
    Ok(())
}
