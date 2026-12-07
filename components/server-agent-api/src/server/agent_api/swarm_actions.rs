//! Agent API surface for Stage 3 Cowboy-Hosted Swarm
//! (`docs/antigravity-stage3-swarm-design.md` Revision 5).

use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};

use super::super::AppState;
use super::super::capability_exposure::{self, Capability};
use super::super::swarms::{
    AddWorkerRequest, PlanTaskInput, PostMessageRequest, ReadBoardRequest, SwarmError, close_swarm,
    resume_swarm_member, session_supports_swarm, stop_swarm_member, swarm_add, swarm_claim,
    swarm_complete_task, swarm_kill, swarm_model, swarm_models, swarm_plan, swarm_post, swarm_read,
    swarm_status, swarm_title,
};
use super::{ActionError, only_keys};
use crate::core::SessionMeta;
use crate::store::swarms::{SwarmOperationLookup, SwarmOperationRecord};

fn success(value: Value) -> Value {
    json!({"schema": 1, "state": "ok", "value": value})
}

fn refused(err: SwarmError) -> Value {
    let message = match err.code {
        "storage_error"
        | "invalid_model"
        | "invalid_argument"
        | "runtime_prepare_failed"
        | "invalid_preparation"
        | "worker_registration_failed" => super::errors::action_hint("swarm", err.code),
        _ => err.message,
    };
    json!({"schema": 1, "state": "error", "error": {"code": err.code, "message": message}})
}

async fn check_op_replay(
    state: &AppState,
    caller_session_id: &str,
    operation: &str,
    action: &str,
    args_hash: &str,
) -> Result<Option<Value>, &'static str> {
    let Some(store) = state.store.as_ref() else {
        return Ok(None);
    };
    match store
        .lookup_swarm_operation(caller_session_id, operation, action, args_hash)
        .await
        .map_err(|_| "unavailable")?
    {
        SwarmOperationLookup::Missing => Ok(None),
        SwarmOperationLookup::Found(rec) => {
            let mut val: Value =
                serde_json::from_str(&rec.result_json).unwrap_or_else(|_| json!({}));
            if let Some(obj) = val.as_object_mut() {
                obj.insert("replayed".to_owned(), Value::Bool(true));
            }
            Ok(Some(success(val)))
        }
        SwarmOperationLookup::Conflict => Ok(Some(refused(SwarmError::new(
            "operation_conflict",
            "operation id used with different action or arguments",
        )))),
    }
}

async fn save_op_result(
    state: &AppState,
    caller_session_id: &str,
    operation: &str,
    action: &str,
    args_hash: &str,
    resolved_target_id: Option<String>,
    value: &Value,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let result_json = serde_json::to_string(value).unwrap_or_else(|_| "{}".to_owned());
    let _ = store
        .record_swarm_operation(SwarmOperationRecord {
            caller_session_id: caller_session_id.to_owned(),
            operation_id: operation.to_owned(),
            action: action.to_owned(),
            args_hash: args_hash.to_owned(),
            resolved_target_id,
            result_json,
            created_at_ms: chrono::Utc::now().timestamp_millis(),
        })
        .await;
}

/// Whether `meta` may host a Stage 3 Cowboy-hosted Swarm as Coordinator.
#[must_use]
pub(super) fn swarm_ready(state: &AppState, meta: &SessionMeta) -> bool {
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
    operation: &str,
) -> Result<Value, ActionError> {
    let args_hash = crate::managed_calls::canonical_digest(&args);
    if let Some(replayed) =
        check_op_replay(state, &meta.id, operation, "swarm.read", &args_hash).await?
    {
        return Ok(replayed);
    }
    let req: ReadBoardRequest = serde_json::from_value(args).map_err(ActionError::from)?;
    match swarm_read(state, &meta.id, req).await {
        Ok(out) => {
            let val = json!({
                "messages": out.messages,
                "effective_since": out.effective_since,
                "highest_returned_seq": out.highest_returned_seq,
                "cursors_advanced": out.cursors_advanced,
            });
            save_op_result(
                state,
                &meta.id,
                operation,
                "swarm.read",
                &args_hash,
                None,
                &val,
            )
            .await;
            Ok(success(val))
        }
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_add(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, ActionError> {
    if !capability_exposure::policy(state, meta).swarm {
        let (code, message) = capability_exposure::refusal(Capability::Swarm, meta);
        return Ok(refused(SwarmError::new(code, message)));
    }
    let req: AddWorkerRequest = serde_json::from_value(args).map_err(ActionError::from)?;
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
) -> Result<Value, ActionError> {
    let req: PostMessageRequest = serde_json::from_value(args).map_err(ActionError::from)?;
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
    operation: &str,
) -> Result<Value, ActionError> {
    let args_hash = crate::managed_calls::canonical_digest(&args);
    let req: ClaimArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    match swarm_claim(
        state,
        &meta.id,
        req.channel.as_deref(),
        Some((operation, &args_hash)),
    )
    .await
    {
        Ok((task, replayed)) => Ok(success(json!({"task": task, "replayed": replayed}))),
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
    operation: &str,
) -> Result<Value, ActionError> {
    let args_hash = crate::managed_calls::canonical_digest(&args);
    let req: CompleteTaskArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    match swarm_complete_task(
        state,
        &meta.id,
        &req.task_id,
        &req.summary,
        Some((operation, &args_hash)),
    )
    .await
    {
        Ok((task, message, replayed)) => Ok(success(
            json!({"task": task, "message": message, "replayed": replayed}),
        )),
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
    operation: &str,
) -> Result<Value, ActionError> {
    let args_hash = crate::managed_calls::canonical_digest(&args);
    if let Some(replayed) =
        check_op_replay(state, &meta.id, operation, "swarm.model", &args_hash).await?
    {
        return Ok(replayed);
    }
    let req: ModelArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    match swarm_model(state, &meta.id, req.name.as_deref(), &req.model).await {
        Ok(val) => {
            let target_id = val
                .pointer("/member/member_id")
                .and_then(|v| v.as_str())
                .map(str::to_owned)
                .or_else(|| {
                    val.get("session_id")
                        .and_then(|v| v.as_str())
                        .map(str::to_owned)
                });
            save_op_result(
                state,
                &meta.id,
                operation,
                "swarm.model",
                &args_hash,
                target_id,
                &val,
            )
            .await;
            Ok(success(val))
        }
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
    operation: &str,
) -> Result<Value, ActionError> {
    let args_hash = crate::managed_calls::canonical_digest(&args);
    if let Some(replayed) =
        check_op_replay(state, &meta.id, operation, "swarm.kill", &args_hash).await?
    {
        return Ok(replayed);
    }
    let req: TargetMemberArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    match swarm_kill(state, &meta.id, &req.name).await {
        Ok(member) => {
            let target_id = Some(member.member_id.clone());
            let val = json!({"member": member});
            save_op_result(
                state,
                &meta.id,
                operation,
                "swarm.kill",
                &args_hash,
                target_id,
                &val,
            )
            .await;
            Ok(success(val))
        }
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_stop(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, ActionError> {
    if meta.swarm_member_id.is_some() {
        return Ok(refused(SwarmError::new(
            "permission_denied",
            "only the swarm coordinator can stop/hold members",
        )));
    }
    let args_hash = crate::managed_calls::canonical_digest(&args);
    if let Some(replayed) =
        check_op_replay(state, &meta.id, operation, "swarm.stop", &args_hash).await?
    {
        return Ok(replayed);
    }
    let req: TargetMemberArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    let member_id = resolve_member_id_for_coord(state, &meta.id, &req.name).await?;
    match stop_swarm_member(state, &meta.id, &member_id).await {
        Ok(member) => {
            let target_id = Some(member.member_id.clone());
            let val = json!({"member": member});
            save_op_result(
                state,
                &meta.id,
                operation,
                "swarm.stop",
                &args_hash,
                target_id,
                &val,
            )
            .await;
            Ok(success(val))
        }
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_resume(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
) -> Result<Value, ActionError> {
    if meta.swarm_member_id.is_some() {
        return Ok(refused(SwarmError::new(
            "permission_denied",
            "only the swarm coordinator can resume members",
        )));
    }
    let args_hash = crate::managed_calls::canonical_digest(&args);
    if let Some(replayed) =
        check_op_replay(state, &meta.id, operation, "swarm.resume", &args_hash).await?
    {
        return Ok(replayed);
    }
    let req: TargetMemberArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    let member_id = resolve_member_id_for_coord(state, &meta.id, &req.name).await?;
    match resume_swarm_member(state, &meta.id, &member_id).await {
        Ok(member) => {
            let target_id = Some(member.member_id.clone());
            let val = json!({"member": member});
            save_op_result(
                state,
                &meta.id,
                operation,
                "swarm.resume",
                &args_hash,
                target_id,
                &val,
            )
            .await;
            Ok(success(val))
        }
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
    operation: &str,
) -> Result<Value, ActionError> {
    let args_hash = crate::managed_calls::canonical_digest(&args);
    if let Some(replayed) =
        check_op_replay(state, &meta.id, operation, "swarm.title", &args_hash).await?
    {
        return Ok(replayed);
    }
    let req: TitleArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    match swarm_title(state, &meta.id, &req.title).await {
        Ok(swarm) => {
            let target_id = Some(swarm.swarm_id.clone());
            let val = json!({"swarm": swarm});
            save_op_result(
                state,
                &meta.id,
                operation,
                "swarm.title",
                &args_hash,
                target_id,
                &val,
            )
            .await;
            Ok(success(val))
        }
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
    operation: &str,
) -> Result<Value, ActionError> {
    let args_hash = crate::managed_calls::canonical_digest(&args);
    if let Some(replayed) =
        check_op_replay(state, &meta.id, operation, "swarm.plan", &args_hash).await?
    {
        return Ok(replayed);
    }
    let req: PlanArgs = serde_json::from_value(args).map_err(ActionError::from)?;
    let mut tasks = req.tasks;
    if tasks.is_empty()
        && let Some(nested) = req.plan.get("tasks")
        && let Ok(parsed) = serde_json::from_value::<Vec<PlanTaskInput>>(nested.clone())
    {
        tasks = parsed;
    }
    match swarm_plan(state, &meta.id, req.plan, tasks).await {
        Ok(swarm) => {
            let target_id = Some(swarm.swarm_id.clone());
            let val = json!({"swarm": swarm});
            save_op_result(
                state,
                &meta.id,
                operation,
                "swarm.plan",
                &args_hash,
                target_id,
                &val,
            )
            .await;
            Ok(success(val))
        }
        Err(err) => Ok(refused(err)),
    }
}

pub(super) async fn execute_close(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    operation: &str,
) -> Result<Value, ActionError> {
    if meta.swarm_member_id.is_some() {
        return Ok(refused(SwarmError::new(
            "permission_denied",
            "only the swarm coordinator can close the swarm",
        )));
    }
    let args_hash = crate::managed_calls::canonical_digest(&json!({}));
    if let Some(replayed) =
        check_op_replay(state, &meta.id, operation, "swarm.close", &args_hash).await?
    {
        return Ok(replayed);
    }
    match close_swarm(state, &meta.id).await {
        Ok(swarm) => {
            let target_id = Some(swarm.swarm_id.clone());
            let val = json!({"swarm": swarm});
            save_op_result(
                state,
                &meta.id,
                operation,
                "swarm.close",
                &args_hash,
                target_id,
                &val,
            )
            .await;
            Ok(success(val))
        }
        Err(err) => Ok(refused(err)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::capability_exposure::test_support::Fixture;
    use crate::store::swarms::EnsureSwarmRequest;

    #[tokio::test]
    async fn capability_exposure_refuses_swarm_add_but_existing_swarm_can_be_changed_and_closed() {
        let fixture = Fixture::new(Arc::new(crate::server::agent_api::Bridge)).await;
        let state = &fixture.state;
        let parent = fixture.add("swarm-parent", "antigravity", true).await;
        let add = execute_add(
            state,
            &parent,
            json!({"name":"worker","brief":"Inspect"}),
            "new-add",
        )
        .await
        .unwrap();
        let disabled = refused(SwarmError::new(
            "capability_disabled",
            "Swarm is disabled for this session.",
        ));
        assert_eq!(add, disabled);

        // Title/plan can implicitly create a Swarm. That path needs the
        // creation check only if there is no active Swarm to update.
        assert_eq!(
            execute_title(state, &parent, json!({"title":"New"}), "new-title")
                .await
                .unwrap(),
            disabled
        );
        let store = state.store.as_ref().unwrap();
        store
            .ensure_active_swarm(EnsureSwarmRequest {
                swarm_id: "existing-swarm".into(),
                coordinator_session_id: parent.id.clone(),
                owner_user_id: parent.owner_user_id.clone().unwrap(),
                provider_account_id: String::new(),
                runtime_machine_id: "ovh".into(),
                target_machine_id: "hawk".into(),
                title: "Existing".into(),
                clear_generation: 0,
                now_ms: 1_000_000,
            })
            .await
            .unwrap();
        let status = read_status(state, &parent, &json!({})).await.unwrap();
        assert_eq!(status["swarm"]["swarm_id"], "existing-swarm");
        let updated = execute_title(state, &parent, json!({"title":"Renamed"}), "rename")
            .await
            .unwrap();
        assert_eq!(updated["state"], "ok");
        assert_eq!(updated["value"]["swarm"]["title"], "Renamed");
        let closed = execute_close(state, &parent, "close").await.unwrap();
        assert_eq!(closed["state"], "ok");
    }
}
