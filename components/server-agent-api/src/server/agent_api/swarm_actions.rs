//! Agent API surface for Stage 3 Cowboy-Hosted Swarm
//! (`docs/antigravity-stage3-swarm-design.md` Revision 5).

use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};

use super::super::AppState;
use super::super::swarms::{
    AddWorkerRequest, PlanTaskInput, PostMessageRequest, ReadBoardRequest, SwarmError, close_swarm,
    resume_swarm_member, session_supports_swarm, stop_swarm_member, swarm_add, swarm_claim,
    swarm_complete_task, swarm_kill, swarm_model, swarm_models, swarm_plan, swarm_post, swarm_read,
    swarm_status, swarm_title,
};
use super::only_keys;
use crate::core::SessionMeta;

fn success(value: Value) -> Value {
    json!({"schema": 1, "state": "ok", "value": value})
}

fn refused(err: SwarmError) -> Value {
    json!({"schema": 1, "state": "error", "error": {"code": err.code, "message": err.message}})
}

/// Whether `meta` may host a Stage 3 Cowboy-hosted Swarm as Coordinator.
#[must_use]
pub(super) fn swarm_enabled(state: &AppState, meta: &SessionMeta) -> bool {
    session_supports_swarm(state, &meta.id)
}

/// Read-only Swarm status snapshot (`cowboy_read`, worker-scoped).
pub(super) async fn read_status(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
) -> Result<Value, String> {
    only_keys(args, &[])?;
    let view = swarm_status(state, &meta.id)
        .await
        .map_err(|e| e.code.to_owned())?;
    serde_json::to_value(view).map_err(|_| "unavailable".to_owned())
}

/// Read-only valid model list for the Swarm (`cowboy_read`).
pub(super) async fn read_models(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
) -> Result<Value, String> {
    only_keys(args, &[])?;
    swarm_models(state, &meta.id)
        .await
        .map_err(|e| e.code.to_owned())
}

/// Strictly read-only, side-effect-free board peek (`cowboy_read`, never
/// advances `last_read_seq`).
pub(super) async fn read_board_peek(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
) -> Result<Value, String> {
    only_keys(args, &["channel", "since", "limit"])?;
    let mut req: ReadBoardRequest =
        serde_json::from_value(args.clone()).map_err(|_| "invalid_argument".to_owned())?;
    req.peek = true;
    let out = swarm_read(state, &meta.id, req)
        .await
        .map_err(|e| e.code.to_owned())?;
    Ok(json!({
        "messages": out.messages,
        "effective_since": out.effective_since,
        "highest_returned_seq": out.highest_returned_seq,
        "cursors_advanced": out.cursors_advanced,
    }))
}

/// Stateful board read via `cowboy_execute` (`swarm.read`), advancing caller's
/// `last_read_seq` contiguously unless `peek: true`.
pub(super) async fn execute_read(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    let req: ReadBoardRequest = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match swarm_read(state, &meta.id, req).await {
        Ok(out) => Ok(success(json!({
            "messages": out.messages,
            "effective_since": out.effective_since,
            "highest_returned_seq": out.highest_returned_seq,
            "cursors_advanced": out.cursors_advanced,
        }))),
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_add(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, &'static str> {
    let req: AddWorkerRequest = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match swarm_add(state, &meta.id, operation, req).await {
        Ok((members, replayed)) => Ok(success(json!({
            "members": members,
            "replayed": replayed,
        }))),
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_post(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, &'static str> {
    let req: PostMessageRequest = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match swarm_post(state, &meta.id, Some(operation), req).await {
        Ok(out) => Ok(success(json!({
            "message": out.message,
            "replayed": out.replayed,
            "all_mention_throttled": out.all_mention_throttled,
        }))),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Deserialize)]
struct ClaimArgs {
    #[serde(default)]
    channel: Option<String>,
}

pub(super) async fn execute_claim(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    let req: ClaimArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match swarm_claim(state, &meta.id, req.channel.as_deref()).await {
        Ok(task) => Ok(success(json!({"task": task}))),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Deserialize)]
struct CompleteTaskArgs {
    task_id: String,
    #[serde(default)]
    summary: String,
}

pub(super) async fn execute_complete_task(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    let req: CompleteTaskArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match swarm_complete_task(state, &meta.id, &req.task_id, &req.summary).await {
        Ok((task, message)) => Ok(success(json!({"task": task, "message": message}))),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Deserialize)]
struct ModelArgs {
    #[serde(default)]
    name: Option<String>,
    model: String,
}

pub(super) async fn execute_model(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    let req: ModelArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match swarm_model(state, &meta.id, req.name.as_deref(), &req.model).await {
        Ok(member) => Ok(success(json!({"member": member}))),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Deserialize)]
struct TargetMemberArgs {
    #[serde(alias = "member_id")]
    name: String,
}

pub(super) async fn execute_kill(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    let req: TargetMemberArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match swarm_kill(state, &meta.id, &req.name).await {
        Ok(member) => Ok(success(json!({"member": member}))),
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_stop(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    if meta.swarm_member_id.is_some() {
        return Ok(refused(SwarmError::new(
            "permission_denied",
            "only the swarm coordinator can stop/hold members",
        )));
    }
    let req: TargetMemberArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    let member_id = resolve_member_id_for_coord(state, &meta.id, &req.name).await?;
    match stop_swarm_member(state, &meta.id, &member_id).await {
        Ok(member) => Ok(success(json!({"member": member}))),
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_resume(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    if meta.swarm_member_id.is_some() {
        return Ok(refused(SwarmError::new(
            "permission_denied",
            "only the swarm coordinator can resume members",
        )));
    }
    let req: TargetMemberArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    let member_id = resolve_member_id_for_coord(state, &meta.id, &req.name).await?;
    match resume_swarm_member(state, &meta.id, &member_id).await {
        Ok(member) => Ok(success(json!({"member": member}))),
        Err(err) => Ok(refused(err)),
    }
}

async fn resolve_member_id_for_coord(
    state: &AppState,
    coord_session_id: &str,
    name_or_id: &str,
) -> Result<String, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    let Ok(Some(swarm)) = store.latest_swarm_for_coordinator(coord_session_id).await else {
        return Ok(name_or_id.to_owned());
    };
    let Ok(members) = store.list_swarm_members(&swarm.swarm_id).await else {
        return Ok(name_or_id.to_owned());
    };
    if let Some(m) = members
        .into_iter()
        .find(|m| m.member_id == name_or_id || (m.name == name_or_id && !m.state.is_terminal()))
    {
        return Ok(m.member_id);
    }
    Ok(name_or_id.to_owned())
}

#[derive(Deserialize)]
struct TitleArgs {
    title: String,
}

pub(super) async fn execute_title(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    let req: TitleArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match swarm_title(state, &meta.id, &req.title).await {
        Ok(swarm) => Ok(success(json!({"swarm": swarm}))),
        Err(err) => Ok(refused(err)),
    }
}

#[derive(Deserialize)]
struct PlanArgs {
    #[serde(default)]
    plan: Value,
    #[serde(default)]
    tasks: Vec<PlanTaskInput>,
}

pub(super) async fn execute_plan(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    let req: PlanArgs = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    match swarm_plan(state, &meta.id, req.plan, req.tasks).await {
        Ok(swarm) => Ok(success(json!({"swarm": swarm}))),
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_close(
    state: &Arc<AppState>,
    meta: &SessionMeta,
) -> Result<Value, &'static str> {
    if meta.swarm_member_id.is_some() {
        return Ok(refused(SwarmError::new(
            "permission_denied",
            "only the swarm coordinator can close the swarm",
        )));
    }
    match close_swarm(state, &meta.id).await {
        Ok(swarm) => Ok(success(json!({"swarm": swarm}))),
        Err(err) => Ok(refused(err)),
    }
}
