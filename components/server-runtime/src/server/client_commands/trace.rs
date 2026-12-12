use super::*;

pub(super) fn bind_submit_trace(
    state: &AppState,
    principal: &ProductPrincipal,
    session_id: &str,
    cmid: Option<&str>,
    trace: Option<&crate::runtime_trace::SpanTimer>,
) {
    let (Some(trace), Some(cmid)) = (trace, cmid) else {
        return;
    };
    if let Some(scope) = state.hub.retained_trace_session(session_id)
        && scope.owner_hash == cowboy::trace_evidence::owner_hash(&principal.user_id)
    {
        state
            .observability
            .bind_scoped_runtime_trace(&principal.user_id, scope, cmid, trace);
    } else if let Some(info) = state.hub.session_info(session_id) {
        state.observability.bind_runtime_trace(
            &principal.user_id,
            &info.meta.machine_id,
            session_id,
            cmid,
            trace,
        );
    }
}
