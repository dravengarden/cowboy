//! Owner-facing HTTP REST routes for Stage 4 Target-hosted `run_workflow`.

use std::sync::Arc;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::json;

use super::super::AppState;
use super::{WorkflowError, get_workflow_detail_view, list_workflows_view, stop_workflow};

fn error_response(err: WorkflowError) -> Response {
    let status = match err.code {
        "session_not_found" | "workflow_not_found" => StatusCode::NOT_FOUND,
        "permission_denied" | "plan_mode_denied" => StatusCode::FORBIDDEN,
        "invalid_script" | "invalid_args" | "invalid_description" => StatusCode::BAD_REQUEST,
        "storage_unavailable" | "workflows_unavailable" => StatusCode::SERVICE_UNAVAILABLE,
        _ => StatusCode::CONFLICT,
    };
    (
        status,
        Json(json!({"error": {"code": err.code, "message": err.message}})),
    )
        .into_response()
}

fn reject_orchestrated_child(state: &AppState, session_id: &str) -> Option<Response> {
    if state.hub.is_orchestrated_child(session_id) {
        Some(error_response(WorkflowError::new(
            "permission_denied",
            "workflow REST endpoints are only valid on root sessions",
        )))
    } else {
        None
    }
}

async fn api_list_workflows(
    State(state): State<Arc<AppState>>,
    Path(session_id): Path<String>,
) -> Response {
    if let Some(resp) = reject_orchestrated_child(&state, &session_id) {
        return resp;
    }
    match list_workflows_view(&state, &session_id).await {
        Ok(workflows) => Json(json!({ "workflows": workflows })).into_response(),
        Err(err) => error_response(err),
    }
}

async fn api_get_workflow(
    State(state): State<Arc<AppState>>,
    Path((session_id, workflow_id)): Path<(String, String)>,
) -> Response {
    if let Some(resp) = reject_orchestrated_child(&state, &session_id) {
        return resp;
    }
    match get_workflow_detail_view(&state, &session_id, &workflow_id).await {
        Ok(detail) => Json(detail).into_response(),
        Err(err) => error_response(err),
    }
}

async fn api_stop_workflow(
    State(state): State<Arc<AppState>>,
    Path((session_id, workflow_id)): Path<(String, String)>,
) -> Response {
    if let Some(resp) = reject_orchestrated_child(&state, &session_id) {
        return resp;
    }
    match stop_workflow(&state, &session_id, &workflow_id, "owner_stopped").await {
        Ok(out) => Json(out).into_response(),
        Err(err) => error_response(err),
    }
}

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/sessions/{id}/workflows", get(api_list_workflows))
        .route(
            "/api/sessions/{id}/workflows/{workflow_id}",
            get(api_get_workflow),
        )
        .route(
            "/api/sessions/{id}/workflows/{workflow_id}/stop",
            post(api_stop_workflow),
        )
}
