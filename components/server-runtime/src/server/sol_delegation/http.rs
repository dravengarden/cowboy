//! Retired product endpoints: old releases may still read the view, but
//! cannot enable or disable the legacy transition marker.
use super::{AppState, view};
use crate::server::{AuthenticatedProductRequest, session_is_visible};
use axum::{
    Json,
    extract::{Extension, Path, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;

/// Accepted shape of the predecessor Agent API request for receipt replay.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Update {
    pub revision: u64,
    pub enabled: bool,
}

pub async fn session(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Path(id): Path<String>,
) -> Response {
    if let crate::prompt_origin::RequestCaller::Agent { session_id } = &auth.caller
        && session_id != &id
    {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"error":{"code":"not_owner","message":"Agents may only read their own Sol delegation view"}})),
        )
            .into_response();
    }
    if !session_is_visible(&state.hub, &auth.principal, &id) {
        return not_found();
    }
    let Some(info) = state.hub.session_info(&id) else {
        return not_found();
    };
    (
        [(header::CACHE_CONTROL, "no-store")],
        Json(view(&state, &info.meta)),
    )
        .into_response()
}

pub async fn configure_session() -> Response {
    (
        StatusCode::GONE,
        Json(json!({"error":{"code":"operation_retired","message":"The Sol delegation preference is retired"}})),
    )
        .into_response()
}

fn not_found() -> Response {
    (
        StatusCode::NOT_FOUND,
        Json(json!({"error":{"code":"not_found","message":"Session unavailable"}})),
    )
        .into_response()
}
