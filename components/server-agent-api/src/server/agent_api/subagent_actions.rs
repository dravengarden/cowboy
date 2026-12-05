//! Agent API surface for durable Tier B Antigravity subagents
//! (`docs/antigravity-m3-complete-subagents.md` §6.1).

use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};

use super::super::AppState;
use super::super::subagents::{
    DefineSubagentRequest, MAX_SUBAGENT_READ_WAIT_SECS, SendSubagentRequest, StartSubagentRequest,
    SubagentError, define_subagent, kill_subagents, parent_supports_subagent_worktrees,
    read_subagent, send_subagent_message, start_subagent, stop_subagent_turn, subagent_view,
};
use super::{arg_str, only_keys};
use crate::core::SessionMeta;

fn success(value: Value) -> Value {
    json!({"schema": 1, "state": "ok", "value": value})
}

fn refused(err: SubagentError) -> Value {
    let mut value =
        json!({"schema": 1, "state": "error", "error": {"code": err.code, "message": err.message}});
    if err.code == "account_busy" {
        value["error"]["retryable"] = json!(true);
    }
    value
}

/// Whether `meta` may define/inspect/manage subagents (depth-1: refused for
/// system sessions, managed children, and durable subagent children).
#[must_use]
pub(super) fn subagents_enabled(state: &AppState, meta: &SessionMeta) -> bool {
    !meta.system
        && !meta.closing
        && !meta.is_orchestrated_child()
        && !state.hub.is_managed_child(&meta.id)
}

/// Whether `meta` satisfies all prerequisites for Tier B isolated-worktree
/// subagents (`WorkspaceLocation::is_isolated_for`, target Machine >= 54,
/// runtime Machine >= 58).
#[must_use]
pub(super) fn subagents_worktrees(state: &AppState, meta: &SessionMeta) -> bool {
    subagents_enabled(state, meta) && parent_supports_subagent_worktrees(state, &meta.id)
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
) -> Result<Value, &'static str> {
    let req: DefineSubagentRequest =
        serde_json::from_value(args).map_err(|_| "invalid_argument")?;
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
) -> Result<Value, &'static str> {
    let req: StartSubagentRequest = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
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
) -> Result<Value, &'static str> {
    let req: SendSubagentRequest = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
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
) -> Result<Value, &'static str> {
    let req: ReadActionArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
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
) -> Result<Value, &'static str> {
    let req: StopActionArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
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
) -> Result<Value, &'static str> {
    let req: KillActionArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match kill_subagents(state, &meta.id, req.subagent_ids, req.all).await {
        Ok(views) => Ok(success(json!({"subagents": views}))),
        Err(err) => Ok(refused(err)),
    }
}
