//! Negotiated Agent API invocation and reply handoff.
use super::*;

fn supports_peer_wait(state: &AppState, connection: &ConnectionToken) -> bool {
    state
        .machine_control
        .connection_protocol(connection.machine_id())
        .is_some_and(|(current, protocol)| {
            current.same(connection)
                && protocol >= crate::managed_calls::protocol::PEER_WAIT_PROTOCOL_VERSION
        })
}

pub(super) async fn dispatch(
    state: &Arc<AppState>,
    connection: &ConnectionToken,
    meta: &crate::core::SessionMeta,
    ledger: &Ledger,
    grant: &Grant,
    action: Action,
    clear_epoch: Option<crate::core::ClearEpoch>,
) -> Value {
    match action {
        Action::AgentStatus {} => {
            let mut status = state.agent_api.status(state, meta, grant);
            status["peer_wait_limit_ms"] = json!(if supports_peer_wait(state, connection) {
                crate::managed_calls::protocol::peer_wait_provider_limit(&meta.provider)
            } else {
                0
            });
            status
        }
        Action::AgentInvoke {
            action,
            arguments,
            operation: Some(operation),
            ..
        } if action == "control.peer_inline_handoff" => {
            if supports_peer_wait(state, connection) && arguments == json!({}) {
                super::super::super::peer_notices::reply_handed_off(state, &meta.id, &operation);
            }
            json!({"schema":1,"state":"ok"})
        }
        Action::AgentInvoke {
            action,
            arguments,
            operation,
            peer_wait_ms,
        } => {
            let mut invocation = super::super::super::agent_api_bridge::Invocation::of(
                clear_epoch,
                grant,
                super::super::cleared_workers::current_worker(state, &meta.id),
            );
            invocation.peer_wait_supported = supports_peer_wait(state, connection);
            if invocation.peer_wait_supported {
                invocation.peer_wait_ms = peer_wait_ms.unwrap_or_default().min(
                    crate::managed_calls::protocol::peer_wait_provider_limit(&meta.provider),
                );
            }
            state
                .agent_api
                .invoke(
                    state,
                    meta,
                    ledger,
                    &action,
                    arguments,
                    operation.as_deref(),
                    invocation,
                )
                .await
        }
        _ => unreachable!("Agent API status and invoke only"),
    }
}
