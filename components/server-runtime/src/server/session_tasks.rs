//! Passive task views and explicitly targeted Stop operations.

mod projection;

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::json;

use crate::core::SessionMeta;
use crate::product_auth::ProductPrincipal;
use crate::store::subagents::SubagentStopTarget;

use self::projection::TaskRow;
use super::{AppState, AuthenticatedProductRequest, background_commands, session_is_visible};

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/sessions/{id}/tasks", get(list))
        .route("/api/sessions/{id}/tasks/{task_id}/output", get(output))
        .route("/api/sessions/{id}/tasks/{task_id}/stop", post(stop))
}

fn private(response: impl IntoResponse) -> Response {
    let mut response = response.into_response();
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    response
}

fn visible(
    state: &AppState,
    principal: &ProductPrincipal,
    id: &str,
) -> Result<SessionMeta, StatusCode> {
    state
        .hub
        .session_info(id)
        .filter(|_| session_is_visible(&state.hub, principal, id))
        .map(|info| info.meta)
        .ok_or(StatusCode::NOT_FOUND)
}

fn redact_child(state: &AppState, principal: &ProductPrincipal, tasks: &mut [TaskRow]) {
    for task in tasks {
        if let Some(child) = task.child_session_id.as_deref()
            && !session_is_visible(&state.hub, principal, child)
        {
            task.child_session_id = None;
            task.stop_capability = "none";
            task.output_capability = "none";
        }
    }
}

fn active(tasks: &[TaskRow]) -> (u32, u32) {
    tasks.iter().filter(|task| task.status.is_active()).fold(
        (0_u32, 0_u32),
        |(any, workers), task| {
            let worker = matches!(
                task.source,
                "native_acp"
                    | "tier_a_subagent"
                    | "direct_native_observed"
                    | "remote_claude_keeper"
            );
            (
                any.saturating_add(1),
                workers.saturating_add(u32::from(worker)),
            )
        },
    )
}

pub async fn list(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Path(id): Path<String>,
) -> Response {
    let meta = match visible(&state, &auth.principal, &id) {
        Ok(meta) => meta,
        Err(status) => return private(status),
    };
    let Ok(mut items) = projection::load(&state, &meta).await else {
        return private(StatusCode::SERVICE_UNAVAILABLE);
    };
    redact_child(&state, &auth.principal, &mut items);
    if !auth.principal.can_mutate(meta.owner_user_id.as_deref()) {
        for task in &mut items {
            task.stop_capability = "none";
        }
    }
    let (active_count, worker_rows) = active(&items);
    let extra = state
        .hub
        .worker_background_level(&id)
        .saturating_sub(worker_rows);
    private(Json(json!({
        "session_id": id,
        "controller_boot_epoch": state.hub.boot_epoch(),
        "controller_watermark_seq": state.hub.task_watermark(&meta.id),
        "complete": state.store.is_some(),
        "active_count": active_count.saturating_add(extra),
        "unobserved_extra_count": extra,
        "items": items,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OutputQuery {
    offset: Option<u64>,
    max_bytes: Option<usize>,
}

async fn owned_command(
    state: &AppState,
    meta: &SessionMeta,
    task_id: &str,
) -> Result<crate::store::background_commands::BackgroundCommandRecord, StatusCode> {
    let command = task_id
        .strip_prefix("target_bg_command:")
        .ok_or(StatusCode::NOT_FOUND)?;
    let store = state
        .store
        .as_ref()
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    store
        .background_command(&meta.id, command)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .filter(|row| row.owner_user_id == meta.owner_user_id.as_deref().unwrap_or("system"))
        .ok_or(StatusCode::NOT_FOUND)
}

pub async fn output(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Path((id, task_id)): Path<(String, String)>,
    Query(query): Query<OutputQuery>,
) -> Response {
    let meta = match visible(&state, &auth.principal, &id) {
        Ok(meta) => meta,
        Err(status) => return private(status),
    };
    let command = match owned_command(&state, &meta, &task_id).await {
        Ok(row) => row,
        Err(status) => return private(status),
    };
    match background_commands::read_command(
        &state,
        &id,
        &command.command_id,
        query.offset.unwrap_or(0),
        query.max_bytes.unwrap_or(32_768),
        0,
        false,
    )
    .await
    {
        Ok(view) => output_response(&task_id, view),
        Err(_) => private(StatusCode::SERVICE_UNAVAILABLE),
    }
}

pub(super) fn output_response(task_id: &str, view: background_commands::ReadResult) -> Response {
    private(Json(json!({
        "task_id": task_id,
        "output": view.output,
        "next_offset": view.next_offset,
        "total_bytes": view.total_bytes,
        "truncated": view.truncated,
        "output_evicted": view.output_evicted,
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StopRequest {
    operation_id: String,
    expected_target: StopTarget,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StopTarget {
    turn_seq: Option<i64>,
    delivery_worker_epoch: Option<String>,
    delivery_turn_id: Option<String>,
    assignment_generation: Option<u64>,
}

pub async fn stop(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Path((id, task_id)): Path<(String, String)>,
    Json(request): Json<StopRequest>,
) -> Response {
    let meta = match visible(&state, &auth.principal, &id) {
        Ok(meta) => meta,
        Err(status) => return private(status),
    };
    if !auth.principal.can_mutate(meta.owner_user_id.as_deref()) {
        return private(StatusCode::FORBIDDEN);
    }
    if !crate::managed_calls::valid_id(&request.operation_id) {
        return private(StatusCode::BAD_REQUEST);
    }
    if task_id.starts_with("native_acp:") || task_id.starts_with("remote_claude_keeper:") {
        return stop_native_terminal(&state, &meta, &task_id, &request).await;
    }
    let stop = request.expected_target;
    if task_id.starts_with("target_bg_command:") {
        let command = match owned_command(&state, &meta, &task_id).await {
            Ok(command) => command,
            Err(status) => return private(status),
        };
        if stop.assignment_generation != Some(1)
            || !command.state.is_active()
            || !state.machine_control.machine_supports(
                &command.target_machine_id,
                crate::machine_protocol::BACKGROUND_COMMANDS_PROTOCOL_VERSION,
            )
        {
            return private(StatusCode::CONFLICT);
        }
        return match background_commands::stop_command(
            &state,
            &id,
            &command.command_id,
            "stopped from Tasks",
        )
        .await
        {
            Ok(record) => private(Json(json!({"status": record.state.as_str()}))),
            Err(_) => private((
                StatusCode::CONFLICT,
                Json(json!({"status":"not_delivered"})),
            )),
        };
    }
    if let Some((subagent_id, seq)) = task_id
        .strip_prefix("tier_b_durable:")
        .and_then(|id| id.rsplit_once(':'))
    {
        let (Some(turn_seq), Some(delivery_worker_epoch), Some(delivery_turn_id)) = (
            stop.turn_seq,
            stop.delivery_worker_epoch,
            stop.delivery_turn_id,
        ) else {
            return private((StatusCode::CONFLICT, Json(json!({"status": "stale"}))));
        };
        if seq.parse::<i64>() != Ok(turn_seq) {
            return private((StatusCode::CONFLICT, Json(json!({"status": "stale"}))));
        }
        let Some(store) = state.store.as_ref() else {
            return private(StatusCode::SERVICE_UNAVAILABLE);
        };
        let Ok(Some(record)) = store.subagent_session(&id, subagent_id).await else {
            return private(StatusCode::NOT_FOUND);
        };
        if record.owner_user_id != meta.owner_user_id.as_deref().unwrap_or("system")
            || !session_is_visible(&state.hub, &auth.principal, &record.child_session_id)
        {
            return private(StatusCode::NOT_FOUND);
        }
        let target = SubagentStopTarget {
            turn_seq,
            delivery_worker_epoch,
            delivery_turn_id,
        };
        return match super::subagents::stop_subagent_turn(
            &state,
            &id,
            subagent_id,
            &target,
            &request.operation_id,
        )
        .await
        {
            Ok(_) => private(Json(json!({"status": "accepted"}))),
            Err(error) => private((
                StatusCode::CONFLICT,
                Json(json!({"status": error.code, "error": error.message})),
            )),
        };
    }
    if let Some(call_id) = task_id.strip_prefix("managed_call:") {
        if stop.assignment_generation != Some(1) || !crate::managed_calls::valid_id(call_id) {
            return private(StatusCode::CONFLICT);
        }
        let Some(store) = &state.store else {
            return private(StatusCode::SERVICE_UNAVAILABLE);
        };
        let Ok(Some(call)) = store.managed_call(&id, call_id).await else {
            return private(StatusCode::NOT_FOUND);
        };
        if call.state != crate::managed_calls::lifecycle::State::Queued
            && !session_is_visible(&state.hub, &auth.principal, &call.child_session_id)
        {
            return private(StatusCode::NOT_FOUND);
        }
        if call.state.terminal() || call.cancel_requested_at_ms.is_some() {
            return private(StatusCode::CONFLICT);
        }
        return match super::managed_calls::cancel_call(&state, &id, call_id).await {
            Some(call) => private(Json(json!({ "status": call.state }))),
            None => private(StatusCode::CONFLICT),
        };
    }
    private(StatusCode::CONFLICT)
}

async fn stop_native_terminal(
    state: &AppState,
    meta: &SessionMeta,
    task_id: &str,
    request: &StopRequest,
) -> Response {
    let Ok(rows) = projection::load(state, meta).await else {
        return private(StatusCode::SERVICE_UNAVAILABLE);
    };
    let Some(target) = rows
        .into_iter()
        .find(|row| row.task_id == task_id)
        .and_then(|row| row.terminal_target)
        .filter(|target| {
            request.expected_target.delivery_worker_epoch.as_ref() == Some(&target.worker_epoch)
                && request.expected_target.assignment_generation
                    == Some(target.assignment_generation)
        })
    else {
        return private((StatusCode::CONFLICT, Json(json!({"status": "stale"}))));
    };
    let Some(runtime) = state.runtime_router.runtime(&meta.machine_id) else {
        return private(StatusCode::CONFLICT);
    };
    let scope = json!([meta.id, task_id, request.operation_id]);
    let command_id = format!(
        "cancel-native-terminal-{}",
        crate::admin::hex_sha256(scope.to_string().as_bytes())
    );
    let Ok(delivery) = runtime.start_cancel_acp_terminal(&meta.id, command_id, target) else {
        return private((
            StatusCode::CONFLICT,
            Json(json!({"status": "not_delivered"})),
        ));
    };
    match delivery.outcome().await.as_str() {
        "delivered" => private(Json(json!({"status": "accepted"}))),
        "not_delivered" => private((
            StatusCode::CONFLICT,
            Json(json!({"status": "not_delivered"})),
        )),
        _ => private((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({"status": "unknown"})),
        )),
    }
}

pub async fn observe(state: Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let mut shutdown = state.shutdown.clone();
    let mut previous: HashMap<String, Vec<TaskRow>> = HashMap::new();
    let mut interval = tokio::time::interval(Duration::from_secs(2));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _ = shutdown.changed() => return,
            _ = interval.tick() => {}
        }
        let Ok(ids) = store.active_task_session_ids().await else {
            continue;
        };
        let live: HashSet<_> = ids.into_iter().collect();
        let candidates: HashSet<_> = live.iter().chain(previous.keys()).cloned().collect();
        for id in candidates {
            let Some(info) = state.hub.session_info(&id) else {
                previous.remove(&id);
                continue;
            };
            let Ok(tasks) = projection::load(&state, &info.meta).await else {
                continue;
            };
            let (active, workers) = active(&tasks);
            let changed = previous.get(&id) != Some(&tasks);
            state
                .hub
                .project_unified_background_tasks(&id, active, workers, changed);
            if live.contains(&id) {
                previous.insert(id, tasks);
            } else {
                previous.remove(&id);
            }
        }
    }
}

pub(super) async fn watch_output(
    state: &AppState,
    principal: &ProductPrincipal,
    session: &str,
    task: &str,
) -> Result<(), String> {
    let meta = visible(state, principal, session).map_err(|_| "unknown session")?;
    let command = owned_command(state, &meta, task)
        .await
        .map_err(|_| "unknown task")?;
    if command.state == crate::store::background_commands::BackgroundCommandState::Running
        && state.machine_control.machine_supports(
            &command.target_machine_id,
            crate::machine_protocol::BACKGROUND_COMMAND_PROGRESS_PROTOCOL_VERSION,
        )
    {
        // A retained Machine remains a passive on-open read. A progress
        // lease is advisory and cannot wake or change the command.
        let _ = state
            .machine_control
            .background_command(
                &command.target_machine_id,
                crate::machine_protocol::background_command::Command::WatchProgress {
                    command_id: command.command_id,
                    session_id: session.to_owned(),
                },
                Duration::from_secs(2),
            )
            .await;
    }
    Ok(())
}

pub(super) async fn report_output(
    state: &AppState,
    machine: &str,
    session: &str,
    command: &str,
    total_bytes: u64,
    output_evicted: bool,
) {
    let Some(info) = state.hub.session_info(session) else {
        return;
    };
    let task = format!("target_bg_command:{command}");
    if let Ok(command) = owned_command(state, &info.meta, &task).await
        && command.target_machine_id == machine
    {
        state
            .hub
            .task_output_available(session.to_owned(), task, total_bytes, output_evicted);
    }
}
