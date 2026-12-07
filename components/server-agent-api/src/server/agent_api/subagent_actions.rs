//! Agent API surface for durable Tier B Antigravity subagents
//! (`docs/antigravity-m3-complete-subagents.md` §6.1).

use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};

use super::super::AppState;
use super::super::capability_exposure::{self, Capability};
use super::super::subagents::{
    DefineSubagentRequest, MAX_SUBAGENT_READ_WAIT_SECS, SendSubagentRequest, StartSubagentRequest,
    SubagentError, define_subagent, kill_subagents, parent_supports_subagent_worktrees,
    read_subagent, send_subagent_message, start_subagent, stop_subagent_turn, subagent_view,
};
use super::{ActionError, arg_str, only_keys};
use crate::core::SessionMeta;

fn success(value: Value) -> Value {
    json!({"schema": 1, "state": "ok", "value": value})
}

fn refused(err: SubagentError) -> Value {
    let message = match err.code {
        "storage_error"
        | "reserved_type_name"
        | "unknown_subagent_type"
        | "invalid_model"
        | "runtime_prepare_failed"
        | "invalid_preparation"
        | "child_registration_failed" => super::errors::action_hint("subagents.start", err.code),
        _ => err.message,
    };
    let mut value =
        json!({"schema": 1, "state": "error", "error": {"code": err.code, "message": message}});
    if err.code == "account_busy" {
        value["error"]["retryable"] = json!(true);
    }
    value
}

fn creation_refusal(state: &AppState, meta: &SessionMeta) -> Option<Value> {
    (!capability_exposure::policy(state, meta).subagents).then(|| {
        let (code, message) = capability_exposure::refusal(Capability::Subagents, meta);
        refused(SubagentError::new(code, message))
    })
}

/// Whether `meta` satisfies all prerequisites for Tier B isolated-worktree
/// subagents (`WorkspaceLocation::is_isolated_for`, target Machine >= 54,
/// runtime Machine >= 58).
#[must_use]
pub(super) fn subagents_worktrees(state: &AppState, meta: &SessionMeta) -> bool {
    parent_supports_subagent_worktrees(state, &meta.id)
}

/// Read-only list of durable subagents and custom definitions (`cowboy_read`).
pub(super) async fn read_list(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
) -> Result<Value, String> {
    only_keys(args, &[])?;
    let store = state.store.as_ref().ok_or("unavailable")?;
    let subagents = store
        .list_subagent_sessions(&meta.id)
        .await
        .map_err(|_| "unavailable".to_owned())?;
    let definitions = store
        .list_subagent_definitions(&meta.id)
        .await
        .map_err(|_| "unavailable".to_owned())?;
    let mut views = Vec::with_capacity(subagents.len());
    for subagent in &subagents {
        views.push(
            subagent_view(store, subagent)
                .await
                .map_err(|_| "unavailable".to_owned())?,
        );
    }
    Ok(json!({ "subagents": views, "definitions": definitions }))
}

/// Strictly read-only, side-effect-free subagent read (`cowboy_read`; never
/// withdraws pending notices).
pub(super) async fn read_one(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
) -> Result<Value, String> {
    only_keys(args, &["subagent_id"])?;
    let subagent_id = arg_str(args, "subagent_id")?;
    let store = state.store.as_ref().ok_or("unavailable")?;
    let rec = store
        .subagent_session(&meta.id, subagent_id)
        .await
        .map_err(|_| "unavailable".to_owned())?
        .ok_or_else(|| "not_found".to_owned())?;
    let view = subagent_view(store, &rec)
        .await
        .map_err(|_| "unavailable".to_owned())?;
    serde_json::to_value(view).map_err(|_| "unavailable".to_owned())
}

pub(super) async fn execute_define(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, ActionError> {
    if let Some(refusal) = creation_refusal(state, meta) {
        return Ok(refusal);
    }
    let req: DefineSubagentRequest = serde_json::from_value(args).map_err(ActionError::from)?;
    match define_subagent(state, &meta.id, req).await {
        Ok(def) => Ok(success(json!({"definition": def}))),
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_start(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, ActionError> {
    if let Some(refusal) = creation_refusal(state, meta) {
        return Ok(refusal);
    }
    let req: StartSubagentRequest = serde_json::from_value(args).map_err(ActionError::from)?;
    match start_subagent(state, &meta.id, operation, req).await {
        Ok((view, replayed)) => Ok(success(json!({"subagent": view, "replayed": replayed}))),
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_send(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, ActionError> {
    if let Some(refusal) = creation_refusal(state, meta) {
        return Ok(refusal);
    }
    let req: SendSubagentRequest = serde_json::from_value(args).map_err(ActionError::from)?;
    match send_subagent_message(state, &meta.id, operation, req).await {
        Ok((view, replayed)) => Ok(success(json!({"subagent": view, "replayed": replayed}))),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadActionArgs {
    subagent_id: String,
    #[serde(default)]
    wait_seconds: Option<u64>,
}

/// Long-polling `subagents.read` (`wait_seconds <= 30`) that withdraws pending
/// `subagent-notice:` rows (`turn_seq <= read_turn_seq`) under settlement fence.
pub(super) async fn execute_read(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, ActionError> {
    let req: ReadActionArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    let wait_secs = req
        .wait_seconds
        .unwrap_or(0)
        .min(MAX_SUBAGENT_READ_WAIT_SECS);
    match read_subagent(state, &meta.id, &req.subagent_id, wait_secs).await {
        Ok(view) => Ok(success(json!({"subagent": view}))),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct StopActionArgs {
    subagent_id: String,
    expected_target: crate::store::subagents::SubagentStopTarget,
    #[serde(default)]
    #[allow(dead_code)]
    reason: Option<String>,
}

pub(super) async fn execute_stop(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, ActionError> {
    let req: StopActionArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    match stop_subagent_turn(
        state,
        &meta.id,
        &req.subagent_id,
        &req.expected_target,
        operation,
    )
    .await
    {
        Ok(view) => Ok(success(json!({"subagent": view}))),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct KillActionArgs {
    #[serde(default)]
    subagent_ids: Option<Vec<String>>,
    #[serde(default)]
    all: bool,
}

pub(super) async fn execute_kill(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, ActionError> {
    let req: KillActionArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    match kill_subagents(state, &meta.id, req.subagent_ids, req.all).await {
        Ok(views) => Ok(success(json!({"subagents": views}))),
        Err(err) => Ok(refused(err)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::capability_exposure::test_support::Fixture;
    use crate::store::subagents::{
        AdmitSubagentStart, AdmitSubagentStartOutcome, SubagentWorkspaceMode, cancel_command_id,
    };

    #[tokio::test]
    async fn capability_exposure_refuses_subagent_creations_and_preserves_existing_access() {
        let fixture = Fixture::new(Arc::new(crate::server::agent_api::Bridge)).await;
        let state = &fixture.state;
        let parent = fixture.add("subagent-parent", "claude-code", false).await;
        let child = fixture.add("subagent-child", "claude-code", false).await;
        for value in [
            execute_define(
                state,
                &parent,
                json!({"name":"reviewer","description":"Inspect","system_prompt":"Inspect"}),
            )
            .await
            .unwrap(),
            execute_start(state, &parent, json!({"prompt":"Inspect"}), "new-start")
                .await
                .unwrap(),
            execute_send(
                state,
                &parent,
                json!({"subagent_id":"sub-existing","prompt":"Inspect"}),
                "new-send",
            )
            .await
            .unwrap(),
        ] {
            assert_eq!(
                value,
                refused(SubagentError::new(
                    "native_subagents_preferred",
                    "Use the native Agent tool for subagents."
                ))
            );
        }

        let store = state.store.as_ref().unwrap();
        let admitted = store
            .admit_subagent_start(AdmitSubagentStart {
                subagent_id: "sub-existing".into(),
                parent_session_id: parent.id.clone(),
                child_session_id: child.id.clone(),
                operation_id: "old-start".into(),
                args_hash: "hash".into(),
                owner_user_id: parent.owner_user_id.clone().unwrap(),
                provider_account_id: String::new(),
                runtime_machine_id: "hawk".into(),
                target_machine_id: "hawk".into(),
                type_name: "research".into(),
                role: "Inspector".into(),
                workspace_mode: SubagentWorkspaceMode::Share,
                model: None,
                enable_write_tools: false,
                enable_mcp_tools: false,
                prompt_preview: "Inspect".into(),
                clear_generation: 0,
                now_ms: 1_000_000,
            })
            .await
            .unwrap();
        assert!(matches!(admitted, AdmitSubagentStartOutcome::Admitted(_)));
        assert!(
            store
                .mark_subagent_running("sub-existing", 1, None, None, 1_000_001)
                .await
                .unwrap()
                .is_some()
        );
        store
            .record_subagent_turn_delivery(
                &child.id,
                "subagent-turn:sub-existing:1",
                "worker-existing",
                "turn-existing",
            )
            .await
            .unwrap();
        assert_eq!(
            read_list(state, &parent, &json!({})).await.unwrap()["subagents"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let existing = read_one(state, &parent, &json!({"subagent_id":"sub-existing"}))
            .await
            .unwrap();
        assert_eq!(existing["subagent_id"], "sub-existing");
        assert_eq!(
            existing["stop_target"],
            json!({"turn_seq":1,"delivery_worker_epoch":"worker-existing","delivery_turn_id":"turn-existing"})
        );
        let stop = json!({"subagent_id":"sub-existing","expected_target":existing["stop_target"]});
        let operation = "old-stop";
        // This Controller-only fixture has no live worker. Policy must allow
        // the Stop to be durably admitted without reporting unconfirmed ACP
        // delivery as success.
        let unconfirmed = execute_stop(state, &parent, stop.clone(), operation)
            .await
            .unwrap();
        assert_eq!(unconfirmed["error"]["code"], "not_delivered");
        let turn = store
            .subagent_turn("sub-existing", 1)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(turn.cancel_operation_id.as_deref(), Some(operation));
        // A confirmed worker receipt makes the identical operation replayable
        // even though native-first policy refuses new subagent work.
        store
            .record_subagent_cancel_outcome(
                &child.id,
                &cancel_command_id(&parent.id, "sub-existing", 1, operation),
                "accepted",
                None,
            )
            .await
            .unwrap();
        assert_eq!(
            execute_stop(state, &parent, stop, operation).await.unwrap()["state"],
            "ok"
        );
        assert_eq!(
            execute_kill(state, &parent, json!({"all":true}))
                .await
                .unwrap()["state"],
            "ok"
        );
    }
}
