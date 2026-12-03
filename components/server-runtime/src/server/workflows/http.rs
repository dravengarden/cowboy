//! Owner-facing HTTP REST routes and view DTOs for Stage 4 Target-hosted `run_workflow`.

use std::sync::Arc;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Serialize;
use serde_json::json;

use crate::store::workflows::{
    WorkflowAgentRecord, WorkflowEventRecord, WorkflowRecord, WorkflowState,
};

use super::super::AppState;
use super::{WorkflowError, stop_workflow};

#[derive(Debug, Clone, Serialize)]
pub struct WorkflowSummaryView {
    pub workflow_id: String,
    pub parent_session_id: String,
    pub description: String,
    pub cwd: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub script_path: Option<String>,
    pub state: WorkflowState,
    pub cleanup_state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_phase: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_line: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
    pub output_tail: String,
    pub output_total_bytes: i64,
    pub output_truncated: bool,
    pub created_at_ms: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at_ms: Option<i64>,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkflowAgentView {
    pub agent_id: String,
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phase_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    pub type_name: String,
    pub workspace_mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_head_commit: Option<String>,
    pub model: String,
    pub enable_write_tools: bool,
    pub single_shot: bool,
    pub state: String,
    pub cleanup_state: String,
    pub turn_count: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkflowDetailView {
    pub workflow: WorkflowSummaryView,
    pub events: Vec<WorkflowEventRecord>,
    pub agents: Vec<WorkflowAgentView>,
}

pub(crate) fn summarize_workflow(rec: &WorkflowRecord) -> WorkflowSummaryView {
    WorkflowSummaryView {
        workflow_id: rec.workflow_id.clone(),
        parent_session_id: rec.parent_session_id.clone(),
        description: rec.description.clone(),
        cwd: rec.cwd.clone(),
        script_path: rec.script_path.clone(),
        state: rec.state,
        cleanup_state: rec.cleanup_state.code().to_owned(),
        current_phase: rec.current_phase.clone(),
        exit_code: rec.exit_code,
        error_line: rec.error_line,
        error_message: rec.error_message.clone(),
        output_tail: rec.output_tail.clone(),
        output_total_bytes: rec.output_total_bytes,
        output_truncated: rec.output_truncated,
        created_at_ms: rec.created_at_ms,
        started_at_ms: rec.started_at_ms,
        finished_at_ms: rec.finished_at_ms,
        updated_at_ms: rec.updated_at_ms,
    }
}

pub(crate) fn summarize_agent(rec: &WorkflowAgentRecord) -> WorkflowAgentView {
    WorkflowAgentView {
        agent_id: rec.agent_id.clone(),
        session_id: rec.session_id.clone(),
        phase_name: rec.phase_name.clone(),
        role: rec.role.clone(),
        type_name: rec.type_name.clone(),
        workspace_mode: rec.workspace_mode.code().to_owned(),
        branch_name: rec.branch_name.clone(),
        last_head_commit: rec.last_head_commit.clone(),
        model: rec.model.clone(),
        enable_write_tools: rec.enable_write_tools,
        single_shot: rec.single_shot,
        state: rec.state.code().to_owned(),
        cleanup_state: rec.cleanup_state.code().to_owned(),
        turn_count: rec.turn_count,
        last_error: rec.last_error.clone(),
        created_at_ms: rec.created_at_ms,
        updated_at_ms: rec.updated_at_ms,
    }
}

pub async fn list_workflows_view(
    state: &AppState,
    parent_session_id: &str,
) -> Result<Vec<WorkflowSummaryView>, WorkflowError> {
    let Some(store) = state.store.as_ref() else {
        return Err(WorkflowError::new(
            "storage_unavailable",
            "storage unavailable",
        ));
    };
    let rows = store
        .list_workflows(parent_session_id)
        .await
        .map_err(|e| WorkflowError::new("storage_error", e.to_string()))?;
    Ok(rows.iter().map(summarize_workflow).collect())
}

pub async fn get_workflow_detail_view(
    state: &AppState,
    parent_session_id: &str,
    workflow_id: &str,
) -> Result<WorkflowDetailView, WorkflowError> {
    let Some(store) = state.store.as_ref() else {
        return Err(WorkflowError::new(
            "storage_unavailable",
            "storage unavailable",
        ));
    };
    let wf = store
        .get_workflow(parent_session_id, workflow_id)
        .await
        .map_err(|e| WorkflowError::new("storage_error", e.to_string()))?
        .ok_or_else(|| WorkflowError::new("workflow_not_found", "workflow not found"))?;
    let events = store
        .list_workflow_events(workflow_id, 200)
        .await
        .map_err(|e| WorkflowError::new("storage_error", e.to_string()))?;
    let agents = store
        .list_workflow_agents(workflow_id)
        .await
        .map_err(|e| WorkflowError::new("storage_error", e.to_string()))?;
    Ok(WorkflowDetailView {
        workflow: summarize_workflow(&wf),
        events,
        agents: agents.iter().map(summarize_agent).collect(),
    })
}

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
