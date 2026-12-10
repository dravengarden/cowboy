use super::*;

/// Stream compatibility snapshots individually. A legacy connection must not
/// turn its entire visible index into permanent resident history.
pub(super) async fn send_legacy_snapshots(
    state: &AppState,
    principal: &ProductPrincipal,
    sink: &mut futures::stream::SplitSink<WebSocket, Message>,
) -> Result<(), ()> {
    for session in state
        .hub
        .session_list_filtered(|owner| principal.can_see(owner))
    {
        let messages = legacy_session_bootstrap(&state.hub, &session.id)
            .await
            .map_err(|error| {
                tracing::warn!(%error, "legacy bootstrap snapshot unavailable");
            })?;
        for message in messages {
            if !session_is_visible(&state.hub, principal, &session.id) {
                break;
            }
            send_json(sink, &message).await.map_err(|_| ())?;
        }
    }
    Ok(())
}

pub(in crate::server) async fn legacy_session_bootstrap(
    hub: &Hub,
    id: &str,
) -> anyhow::Result<Vec<Outbound>> {
    let Some((events, reached_start)) = hub.read_client_snapshot(id).await? else {
        return Ok(Vec::new());
    };
    let mut messages = vec![Outbound::Snapshot {
        session_id: id.to_owned(),
        events,
        reached_start,
    }];
    if let Some(options) = hub.config_options(id) {
        messages.push(Outbound::ConfigOptions {
            session_id: id.to_owned(),
            options,
        });
    }
    messages.extend(hub.queue_resync(id));
    Ok(messages)
}
