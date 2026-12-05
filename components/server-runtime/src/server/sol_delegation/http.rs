//! Product endpoints. Agent API writes call the same checked durable writer
//! directly so definite refusals can be persisted as operation receipts.
use super::{AppState, SetError, Update, set_for_caller, setting, view};
use crate::server::{AuthenticatedProductRequest, session_is_visible};
use axum::{
    Json,
    extract::{Extension, Path, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::json;
use std::sync::Arc;

pub async fn session(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Path(id): Path<String>,
) -> Response {
    if let crate::prompt_origin::RequestCaller::Agent { session_id } = &auth.caller
        && session_id != &id
    {
        return failure(SetError::NotOwner);
    }
    if !session_is_visible(&state.hub, &auth.principal, &id) {
        return failure(SetError::NotFound);
    }
    let Some(info) = state.hub.session_info(&id) else {
        return failure(SetError::NotFound);
    };
    (
        [(header::CACHE_CONTROL, "no-store")],
        Json(view(
            &state,
            &info.meta,
            setting(&state.hub, &id).unwrap_or_default(),
        )),
    )
        .into_response()
}

pub async fn configure_session(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Path(id): Path<String>,
    Json(update): Json<Update>,
) -> Response {
    // A disconnected editor must not cancel a durable CAS or its projection.
    tokio::spawn(async move {
        let current = match set_for_caller(&state, &id, update, &auth).await {
            Ok(current) => current,
            Err(error) => return failure(error),
        };
        let Some(info) = state.hub.session_info(&id) else {
            return failure(SetError::NotFound);
        };
        Json(view(&state, &info.meta, current)).into_response()
    })
    .await
    .unwrap_or_else(|_| failure(SetError::OutcomeUnknown))
}

fn failure(error: SetError) -> Response {
    let status = match error {
        SetError::NotFound => StatusCode::NOT_FOUND,
        SetError::Conflict(_) => StatusCode::CONFLICT,
        SetError::Unavailable | SetError::OutcomeUnknown => StatusCode::SERVICE_UNAVAILABLE,
        _ => StatusCode::FORBIDDEN,
    };
    let mut body = json!({"error":{"code":error.code(),"message":error.reason()}});
    if let SetError::Conflict(current) = error {
        body["current"] = json!(current);
    }
    (status, Json(body)).into_response()
}
