use super::*;

/// Hydrate only the session the reader actually opened. The WebSocket connect
/// path deliberately carries global metadata only; replaying every transcript,
/// config option and queue state made mobile reconnects multi-megabyte
/// affairs. Live events can overlap this response and are deduplicated by seq.
pub async fn api_session_bootstrap(
    State(state): State<Arc<AppState>>,
    Extension(authenticated): Extension<AuthenticatedProductRequest>,
    Path(session_id): Path<String>,
    Query(query): Query<SessionBootstrapQuery>,
) -> Response {
    match state
        .hub
        .ensure_resident(&session_id, "session_bootstrap")
        .await
    {
        Ok(true) => {}
        Ok(false) => return (StatusCode::NOT_FOUND, "unknown session").into_response(),
        Err(error) => {
            tracing::warn!(%error, "session bootstrap hydration failed");
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                "session history temporarily unavailable",
            )
                .into_response();
        }
    }
    session_configuration::prepare_for_view(&state, &session_id);
    let since_seq = query.since_seq;
    let subagent_state =
        background_tasks::subagent_state(&state.hub, state.store.as_ref(), &session_id, since_seq)
            .await;
    let Some(messages) = focused_session_bootstrap(&state.hub, &session_id) else {
        return (StatusCode::NOT_FOUND, "unknown session").into_response();
    };
    let task_acknowledgements = notifications::acknowledgements(
        state.store.as_ref(),
        &authenticated.principal.user_id,
        &session_id,
    )
    .await;
    (
        [(header::CACHE_CONTROL, "no-store")],
        Json(SessionBootstrapResponse {
            messages,
            subagent_state,
            task_acknowledgements,
        }),
    )
        .into_response()
}
