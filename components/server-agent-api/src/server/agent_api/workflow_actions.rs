//! Agent API surface for Stage 4 Target-hosted `run_workflow`
//! (`docs/antigravity-stage4-run-workflow-design.md` Revision 4).

use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};

use super::super::AppState;
use super::super::capability_exposure::{self, Capability};
use super::super::workflows::rpc::submit_agent_finish;
use super::super::workflows::{
    StartWorkflowRequest, WorkflowError, get_workflow_detail_view, list_workflows_view,
    session_supports_workflows, start_workflow, stop_workflow,
};
use super::{ActionError, only_keys};
use crate::core::SessionMeta;

fn success(value: Value) -> Value {
    json!({"schema": 1, "state": "ok", "value": value})
}

fn refused(err: WorkflowError) -> Value {
    let message = match err.code {
        "storage_error"
        | "invalid_args"
        | "invalid_model"
        | "invalid_policy"
        | "schema_corrupt"
        | "schema_validation_failed"
        | "workflow_start_refused"
        | "workflow_start_uncertain"
        | "runtime_prepare_failed"
        | "invalid_preparation"
        | "worker_registration_failed"
        | "model_switch_failed"
        | "model_switch_unconfirmed"
        | "dispatch_failed" => super::errors::action_hint("workflows", err.code),
        _ => err.message,
    };
    json!({"schema": 1, "state": "error", "error": {"code": err.code, "message": message}})
}

/// Whether `meta` may host Stage 4 Target-hosted workflows as a root session.
#[must_use]
pub(super) fn workflows_ready(state: &AppState, meta: &SessionMeta) -> bool {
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
) -> Result<Value, ActionError> {
    if !capability_exposure::policy(state, meta).workflows {
        let (code, message) = capability_exposure::refusal(Capability::Workflows, meta);
        return Ok(refused(WorkflowError::new(code, message)));
    }
    let req: StartWorkflowRequest = serde_json::from_value(args).map_err(ActionError::from)?;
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
) -> Result<Value, ActionError> {
    if meta.is_orchestrated_child() {
        return Ok(refused(WorkflowError::new(
            "child_session_forbidden",
            "orchestrated child sessions cannot stop workflows",
        )));
    }
    let parsed: StopWorkflowArgs = serde_json::from_value(args).map_err(ActionError::from)?;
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
) -> Result<Value, ActionError> {
    if meta.workflow_agent_id.is_none() {
        return Ok(refused(WorkflowError::new(
            "workflow_agent_only",
            "workflows.agent_finish may only be called by a workflow child agent",
        )));
    }
    let parsed: AgentFinishArgs = serde_json::from_value(args).map_err(ActionError::from)?;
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::capability_exposure::test_support::Fixture;
    use crate::store::workflows::{
        AdmitWorkflow, AdmitWorkflowOutcome, SettleWorkflowTerminal, WorkflowState,
    };

    #[tokio::test]
    async fn capability_exposure_refuses_workflow_start_and_preserves_existing_access() {
        let fixture = Fixture::new(Arc::new(crate::server::agent_api::Bridge)).await;
        let state = &fixture.state;
        let parent = fixture.add("workflow-parent", "antigravity", true).await;
        let started = execute_start(state, &parent, json!({"script":"print('hello')"}), "new")
            .await
            .unwrap();
        assert_eq!(
            started,
            refused(WorkflowError::new(
                "capability_disabled",
                "Workflows are disabled for this session."
            ))
        );
        let store = state.store.as_ref().unwrap();
        let admitted = store
            .admit_workflow(AdmitWorkflow {
                workflow_id: "wf-existing".into(),
                run_incarnation: "inc-existing".into(),
                parent_session_id: parent.id.clone(),
                owner_user_id: parent.owner_user_id.clone().unwrap(),
                provider_account_id: String::new(),
                runtime_machine_id: "ovh".into(),
                target_machine_id: "hawk".into(),
                operation_id: "old".into(),
                args_hash: "hash".into(),
                description: "Existing".into(),
                cwd: parent.cwd.clone(),
                script_path: None,
                admitted_mode_rev: 1,
                parent_cutoff_seq: 0,
                trajectory_snapshot_json: "[]".into(),
                definitions_json: "{}".into(),
                sync_wait_reserved: false,
                sync_wait_owner: None,
                sync_wait_lease_until_ms: None,
                deadline_ms: 2_000_000,
                now_ms: 1_000_000,
            })
            .await
            .unwrap();
        assert!(matches!(admitted, AdmitWorkflowOutcome::Admitted(_)));
        store
            .mark_workflow_running("wf-existing", "inc-existing", 1_001_000)
            .await
            .unwrap();
        store
            .settle_workflow_terminal(SettleWorkflowTerminal {
                workflow_id: "wf-existing".into(),
                terminal_state: WorkflowState::Completed,
                exit_code: Some(0),
                error_line: None,
                error_message: None,
                output_tail: "hello".into(),
                output_total_bytes: 5,
                output_truncated: false,
                target_cleanup_confirmed: true,
                notice_text: String::new(),
                current_boot_id: "boot".into(),
                suppress_notice: true,
                now_ms: 1_002_000,
            })
            .await
            .unwrap();
        let list = read_list(state, &parent, &json!({})).await.unwrap();
        assert_eq!(list["workflows"].as_array().unwrap().len(), 1);
        let detail = read_get(state, &parent, &json!({"workflow_id":"wf-existing"}))
            .await
            .unwrap();
        assert!(detail.is_object());
        let stopped = execute_stop(state, &parent, json!({"workflow_id":"wf-existing"}))
            .await
            .unwrap();
        assert_eq!(stopped["state"], "ok");
        assert_eq!(stopped["value"]["state"], "completed");
    }
}
