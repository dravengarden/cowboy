//! Permission and elicitation handling shared by the ACP wire versions.
use super::{
    Agent, Arc, ClientState, CreateElicitationRequest, CreateElicitationResponse, ElicitationMode,
    Error, Event, GrokPermissionMode, Ordering, PermissionOptionId, RequestPermissionOutcome,
    RequestPermissionRequest, RequestPermissionResponse, Result, SelectedPermissionOutcome,
    WireConnection, elicitation_permission, elicitation_response, elicitation_session_id,
    forget_url_elicitation, oneshot, permission_auto_approve_enabled, preferred_allow_option,
    tag_subagent_request, track_elicitation_tool, track_permission_tool,
};
use agent_client_protocol::RequestCancellation;

// Keep the Provider's tool-call metadata verbatim, including the deciding
// rule and reason attached by the Claude adapter. Events persist this value.
fn stored_permission_tool_call(req: &RequestPermissionRequest) -> serde_json::Value {
    serde_json::to_value(&req.tool_call).unwrap_or(serde_json::Value::Null)
}

pub(super) fn permission(
    state: &Arc<ClientState>,
    req: &RequestPermissionRequest,
    request_id: String,
    cancellation: RequestCancellation,
    cx: &WireConnection<Agent>,
    respond: impl FnOnce(Result<RequestPermissionResponse, Error>) -> Result<(), Error> + Send + 'static,
) -> Result<(), Error> {
    // System sessions have no human to answer. Also absorb
    // permission requests that survive an explicitly unrestricted
    // Codex/Grok mode. Restricted user sessions continue through
    // the human permission path below.
    let system_session = state.sink.session_is_system(&state.session_id);
    let codex_full_access = state.codex_full_access.load(Ordering::SeqCst);
    let grok_permission_mode = *state.grok_permission_mode.lock();
    let auto_approve = permission_auto_approve_enabled(
        &state.provider_id,
        system_session,
        codex_full_access,
        grok_permission_mode,
    );
    let tool_call = stored_permission_tool_call(req);
    // A permission request proves the turn reached a tool boundary,
    // even when Full Access auto-answers it without a UI event.
    // Never replay that prompt as an empty-stream recovery.
    if let Some(prompt) = state.current_prompt() {
        prompt.visible_update.store(true, Ordering::SeqCst);
    }
    if state.sink.session_is_managed_read_only(&state.session_id) {
        return respond(Ok(RequestPermissionResponse::new(
            RequestPermissionOutcome::Cancelled,
        )));
    }
    if auto_approve {
        let allow = preferred_allow_option(&req.options);
        let outcome = match allow {
            Some(opt) => {
                tracing::info!(
                    option = %opt.name,
                    session = %state.session_id,
                    system_session,
                    codex_full_access,
                    grok_always_approve = crate::provider::uses_xai_session_extensions(&state.provider_id)
                        && grok_permission_mode == GrokPermissionMode::AlwaysApprove,
                    "auto-approving permission"
                );
                RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(
                    opt.option_id.clone(),
                ))
            }
            None => RequestPermissionOutcome::Cancelled,
        };
        return respond(Ok(RequestPermissionResponse::new(outcome)));
    }
    // The SDK exposes the actual JSON-RPC request id. Keep its JSON
    // representation as Cowboy's opaque UI key so numeric `1` and
    // string `"1"` cannot collide and cancellation/response
    // correlation remains tied to the wire request.

    let options = serde_json::to_value(&req.options).unwrap_or(serde_json::Value::Null);
    let mut tool_call = tool_call;
    tag_subagent_request(state, req.session_id.0.as_ref(), &mut tool_call);

    let (tx, rx) = oneshot::channel::<Option<String>>();
    state.pending.lock().insert(request_id.clone(), tx);
    track_permission_tool(state, &request_id, req);
    state.sink.push(
        &state.session_id,
        Event::PermissionRequest {
            request_id: request_id.clone(),
            tool_call,
            options,
        },
    );

    // Defer the actual response: blocking the dispatch loop here
    // would stall every other incoming message (e.g. a concurrent
    // cancel) until the user answers. SDK 2 exposes JSON-RPC
    // request cancellation directly, so an upstream cancellation
    // also clears the pending Cowboy prompt immediately.
    let cancelled_state = Arc::clone(state);
    let cancelled_request_id = request_id;
    cx.spawn(async move {
        let chosen = tokio::select! {
            chosen = rx => chosen.unwrap_or(None),
            () = cancellation.cancelled() => {
                cancelled_state.pending.lock().remove(&cancelled_request_id);
                cancelled_state.pending_tools.lock().remove(&cancelled_request_id);
                cancelled_state.sink.push(
                    &cancelled_state.session_id,
                    Event::PermissionResolved {
                        request_id: cancelled_request_id,
                        option_id: None,
                    },
                );
                respond(Err(Error::request_cancelled()))?;
                return Ok(());
            }
        };
        let outcome = match chosen {
            Some(option_id) => RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(
                PermissionOptionId::new(option_id),
            )),
            None => RequestPermissionOutcome::Cancelled,
        };
        respond(Ok(RequestPermissionResponse::new(outcome)))?;
        Ok(())
    })?;
    Ok(())
}

pub(super) fn elicitation(
    state: &Arc<ClientState>,
    req: &CreateElicitationRequest,
    request_id: String,
    cancellation: RequestCancellation,
    cx: &WireConnection<Agent>,
    respond: impl FnOnce(Result<CreateElicitationResponse, Error>) -> Result<(), Error> + Send + 'static,
) -> Result<(), Error> {
    // Nobody answers a system or managed session, and a managed
    // call must not wait on a person.
    if state.sink.session_is_system(&state.session_id)
        || state.sink.session_is_managed_read_only(&state.session_id)
    {
        return respond(Ok(elicitation_response(None)));
    }
    if let Some(prompt) = state.current_prompt() {
        prompt.visible_update.store(true, Ordering::SeqCst);
    }

    let (mut tool_call, options) = elicitation_permission(&request_id, req);
    if let Some(session) = elicitation_session_id(req) {
        tag_subagent_request(state, session, &mut tool_call);
    }
    let (tx, rx) = oneshot::channel::<Option<String>>();
    state.pending.lock().insert(request_id.clone(), tx);
    state.elicitations.lock().insert(request_id.clone());
    track_elicitation_tool(state, &request_id, req);
    if let ElicitationMode::Url(url) = &req.mode {
        state
            .url_elicitations
            .lock()
            .insert(url.elicitation_id.0.to_string(), request_id.clone());
    }
    state.sink.push(
        &state.session_id,
        Event::PermissionRequest {
            request_id: request_id.clone(),
            tool_call,
            options,
        },
    );
    let cancelled_state = Arc::clone(state);
    cx.spawn(async move {
        let answer = tokio::select! {
            answer = rx => answer.unwrap_or(None),
            () = cancellation.cancelled() => {
                cancelled_state.pending.lock().remove(&request_id);
                cancelled_state.elicitations.lock().remove(&request_id);
                cancelled_state.pending_tools.lock().remove(&request_id);
                forget_url_elicitation(&cancelled_state, &request_id);
                cancelled_state.sink.push(
                    &cancelled_state.session_id,
                    Event::PermissionResolved {
                        request_id,
                        option_id: None,
                    },
                );
                respond(Err(Error::request_cancelled()))?;
                return Ok(());
            }
        };
        respond(Ok(elicitation_response(answer.as_deref())))?;
        Ok(())
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_permission_decision_is_preserved_in_stored_request() {
        let decision = serde_json::json!({
            "source": "native-check",
            "reason": "Native check requested approval"
        });
        // This is the same tool-call shape produced by the v1 adapter and
        // by the v2 subject-to-v1 conversion.
        let req: RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "native",
            "toolCall": {
                "toolCallId": "tool",
                "title": "representative command",
                "_meta": { "claudeCode": { "permissionDecision": decision } }
            },
            "options": []
        }))
        .unwrap();
        let event = Event::PermissionRequest {
            request_id: "1".into(),
            tool_call: stored_permission_tool_call(&req),
            options: serde_json::json!([]),
        };
        let stored = serde_json::to_value(event).unwrap();
        assert_eq!(
            stored.pointer("/tool_call/_meta/claudeCode/permissionDecision"),
            Some(&decision)
        );
        assert!(!permission_auto_approve_enabled(
            "claude-code",
            false,
            false,
            GrokPermissionMode::Default
        ));
    }
}
