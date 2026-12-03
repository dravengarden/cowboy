//! Agent API surface for Stage 4 Target-hosted `run_workflow`
//! (`docs/antigravity-stage4-run-workflow-design.md` Revision 4).

use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};

use super::super::AppState;
use super::super::workflows::rpc::submit_agent_finish;
use super::super::workflows::{
    StartWorkflowRequest, WorkflowError, get_workflow_detail_view, list_workflows_view,
    session_supports_workflows, start_workflow, stop_workflow,
};
use super::only_keys;
use crate::core::SessionMeta;

fn success(value: Value) -> Value {
    json!({"schema": 1, "state": "ok", "value": value})
}

fn refused(err: WorkflowError) -> Value {
    json!({"schema": 1, "state": "error", "error": {"code": err.code, "message": err.message}})
}

/// Whether `meta` may host Stage 4 Target-hosted workflows as a root session.
#[must_use]
pub(super) fn workflows_enabled(state: &AppState, meta: &SessionMeta) -> bool {
    session_supports_workflows(state, &meta.id)
}

/// Read-only list of workflows owned by `meta` (`cowboy_read`).
pub(super) async fn read_list(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
) -> Result<Value, String> {
    only_keys(args, &[])?;
    let list = list_workflows_view(state, &meta.id)
        .await
        .map_err(|e| e.code.to_owned())?;
    Ok(json!({ "workflows": list }))
}

/// Read-only detail of one workflow owned by `meta` (`cowboy_read`).
pub(super) async fn read_get(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
) -> Result<Value, String> {
    only_keys(args, &["workflow_id", "id"])?;
    let workflow_id = args
        .get("workflow_id")
        .or_else(|| args.get("id"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "invalid_argument".to_owned())?;
    let detail = get_workflow_detail_view(state, &meta.id, workflow_id)
        .await
        .map_err(|e| e.code.to_owned())?;
    serde_json::to_value(detail).map_err(|_| "unavailable".to_owned())
}

/// Start a Stage 4 Target-hosted workflow (`cowboy_execute`, root session only).
pub(super) async fn execute_start(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, &'static str> {
    if meta.is_orchestrated_child() {
        return Ok(refused(WorkflowError::new(
            "child_session_forbidden",
            "orchestrated child sessions cannot start workflows",
        )));
    }
    let req: StartWorkflowRequest = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match start_workflow(state, &meta.id, req, operation).await {
        Ok(val) => Ok(success(val)),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct StopWorkflowArgs {
    workflow_id: String,
    #[serde(default)]
    reason: Option<String>,
}

/// Stop an active Stage 4 workflow (`cowboy_execute`, root session only).
pub(super) async fn execute_stop(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    if meta.is_orchestrated_child() {
        return Ok(refused(WorkflowError::new(
            "child_session_forbidden",
            "orchestrated child sessions cannot stop workflows",
        )));
    }
    let parsed: StopWorkflowArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match stop_workflow(
        state,
        &meta.id,
        &parsed.workflow_id,
        parsed.reason.as_deref().unwrap_or("stopped"),
    )
    .await
    {
        Ok(val) => Ok(success(val)),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct AgentFinishArgs {
    turn_seq: i32,
    turn_token: String,
    result: Value,
    #[serde(default)]
    head_commit: Option<String>,
}

/// Submit structured output from a Stage 4 workflow child agent (`cowboy_execute`,
/// strictly limited to workflow child sessions).
pub(super) async fn execute_agent_finish(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    worker_epoch: Option<String>,
) -> Result<Value, &'static str> {
    if meta.workflow_agent_id.is_none() {
        return Ok(refused(WorkflowError::new(
            "workflow_agent_only",
            "workflows.agent_finish may only be called by a workflow child agent",
        )));
    }
    let parsed: AgentFinishArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match submit_agent_finish(
        state,
        &meta.id,
        parsed.turn_seq,
        &parsed.turn_token,
        worker_epoch,
        &parsed.result,
        parsed.head_commit,
    )
    .await
    {
        Ok(val) => Ok(success(val)),
        Err(err) => Ok(refused(err)),
    }
}

/// Look up a `workflows.start` receipt by `operation` (`cowboy_receipt`).
pub(super) async fn receipt(
    state: &AppState,
    meta: &SessionMeta,
    operation: &str,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    let maybe = store
        .get_workflow_by_operation(&meta.id, operation)
        .await
        .map_err(|_| "unavailable")?;
    let Some(wf) = maybe else {
        return Ok(success(json!({ "status": "unknown" })));
    };
    let persisted_result =
        if wf.handoff_state == crate::store::workflows::WorkflowHandoffState::SyncReturned {
            wf.handoff_payload_json
                .as_deref()
                .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        } else {
            None
        };
    let mut payload = json!({
        "status": "committed",
        "workflow_id": wf.workflow_id,
        "state": wf.state,
        "handoff_state": wf.handoff_state.code(),
        "cleanup_state": wf.cleanup_state,
        "exit_code": wf.exit_code,
        "error_message": wf.error_message,
        "created_at_ms": wf.created_at_ms,
        "finished_at_ms": wf.finished_at_ms,
    });
    if let Some(res) = persisted_result
        && let Some(obj) = payload.as_object_mut()
    {
        obj.insert("result".to_owned(), res);
    }
    Ok(success(payload))
}
