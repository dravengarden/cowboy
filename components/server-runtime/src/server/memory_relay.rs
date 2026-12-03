//! Route one Machine's memory request to the home Machine. Identity comes from
//! this Controller's session record, never from the request. Memory is
//! optional: every failure here answers "unavailable", which clients treat as
//! continuing without memory, and nothing is retried or queued.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use tokio::sync::{OwnedSemaphorePermit, Semaphore, oneshot};

use super::AppState;
use crate::machine_protocol::MachineCommand;
use crate::machine_protocol::memory_relay::{Identity, Request, Response};

/// Slightly beyond the home Machine's own deadlines, so that one answers first.
const TURN_DEADLINE: Duration = Duration::from_secs(9);
const TOOL_DEADLINE: Duration = Duration::from_secs(32);
/// Memory has its own budget: it must never take capacity from execution.
const MAX_IN_FLIGHT: usize = 64;

struct Waiter {
    home: String,
    sender: oneshot::Sender<Response>,
}

pub struct Relay {
    next: AtomicU64,
    pending: Mutex<HashMap<String, Waiter>>,
    capacity: Arc<Semaphore>,
}

impl Default for Relay {
    fn default() -> Self {
        Self {
            next: AtomicU64::default(),
            pending: Mutex::default(),
            capacity: Arc::new(Semaphore::new(MAX_IN_FLIGHT)),
        }
    }
}

impl Relay {
    pub fn try_admit(&self) -> Option<OwnedSemaphorePermit> {
        Arc::clone(&self.capacity).try_acquire_owned().ok()
    }

    /// Complete one request, from the Machine it was sent to only.
    pub fn complete(&self, machine_id: &str, request_id: &str, response: Response) {
        let mut pending = self.pending.lock();
        if pending
            .get(request_id)
            .is_some_and(|waiter| waiter.home == machine_id)
            && let Some(waiter) = pending.remove(request_id)
        {
            let _ = waiter.sender.send(response);
        }
    }
}

/// The identity a Machine may act for: its own, memory-enabled session.
fn identity(
    state: &AppState,
    machine_id: &str,
    session_id: &str,
) -> Result<Identity, &'static str> {
    let meta = state
        .hub
        .session_info(session_id)
        .ok_or("unknown session")?
        .meta;
    if meta.machine_id != machine_id {
        return Err("session runs on another Machine");
    }
    if meta.system {
        return Err("system sessions have no memory");
    }
    let switches = super::launch_extensions(&state.hub, &meta);
    if !switches.memory_tools && !switches.memory_recall {
        return Err("memory is off for this session");
    }
    let binding = meta
        .execution_binding
        .as_ref()
        .map(crate::execution_environment::ExecutionBinding::decode)
        .transpose()
        .map_err(|_| "unreadable execution binding")?;
    let (machine, workspace) = binding.map_or_else(
        || (meta.machine_id.clone(), meta.workspace_id.clone()),
        |binding| (binding.environment.machine_id, Some(binding.workspace.id)),
    );
    Ok(Identity {
        provider: meta.provider,
        session: meta.id,
        machine,
        workspace,
        surface_id: None,
    })
}

pub async fn handle(
    state: &Arc<AppState>,
    machine_id: &str,
    session_id: &str,
    request: Request,
) -> Response {
    let started = std::time::Instant::now();
    let req_is_mcp = request.is_mcp_path();
    let req_body = request.body.clone();
    match relay(state, machine_id, session_id, request).await {
        Ok((response, bound_assignment, effective_path)) => {
            if req_is_mcp {
                record_matrix_relay_telemetry(
                    state,
                    session_id,
                    &effective_path,
                    &req_body,
                    &response,
                    bound_assignment.as_ref(),
                    started.elapsed(),
                )
                .await;
            }
            response
        }
        Err(reason) => {
            if reason == "capability_fenced_safety" {
                return Response {
                    status: 403,
                    body: r#"{"error":"capability_fenced_safety"}"#.to_owned(),
                };
            }
            if reason == "surface_binding_mismatch" {
                return Response {
                    status: 403,
                    body: r#"{"error":"surface_binding_mismatch"}"#.to_owned(),
                };
            }
            tracing::debug!(
                machine = machine_id,
                session = session_id,
                reason,
                "memory relay refused"
            );
            Response::unavailable()
        }
    }
}

async fn record_matrix_relay_telemetry(
    state: &Arc<AppState>,
    session_id: &str,
    req_path: &str,
    req_body: &str,
    response: &Response,
    bound_assignment: Option<&crate::store::experiments::SessionExperimentAssignmentRecord>,
    elapsed: Duration,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let meta = state.hub.session_info(session_id).map(|i| i.meta);
    let provider = meta
        .as_ref()
        .map_or("other", |m| m.provider.as_str())
        .to_owned();
    let msg: serde_json::Value = serde_json::from_str(req_body).unwrap_or_default();
    let rpc_method = msg["method"].as_str().unwrap_or("");
    let (tool_name, mode, inner_op) = match rpc_method {
        "initialize" | "tools/list" | "resources/list" | "server/discover" => (
            "other".to_owned(),
            crate::store::experiments::McpCallMode::Discovery,
            "tools.list".to_owned(),
        ),
        "tools/call" => {
            let tool = msg["params"]["name"].as_str().unwrap_or("other");
            let mode = match tool {
                "memory_read" => {
                    if msg["params"]["arguments"]["help"].is_string() {
                        crate::store::experiments::McpCallMode::Help
                    } else {
                        crate::store::experiments::McpCallMode::Code
                    }
                }
                "memory_execute" => crate::store::experiments::McpCallMode::Execute,
                "memory_receipt" => crate::store::experiments::McpCallMode::Receipt,
                _ => crate::store::experiments::McpCallMode::Direct,
            };
            let op = match tool {
                "memory_search" => "memory.search",
                "memory_get" => {
                    if msg["params"]["arguments"]["ids"].is_array() {
                        "memory.get_batch"
                    } else {
                        "memory.get"
                    }
                }
                "memory_put" => "memory.put",
                "memory_forget" => "memory.forget",
                "memory_read" => "memory.read",
                _ => "other",
            };
            (tool.to_owned(), mode, op.to_owned())
        }
        _ => return,
    };

    if response.status == 200
        && let Some(assign) = bound_assignment
        && assign.exposure_state == crate::store::experiments::ExposureState::AssignedPending
    {
        let _ = store
            .mark_session_assignment_exposed(
                &assign.session_id,
                assign.session_created_at_ms,
                &assign.experiment_id,
            )
            .await;
    }

    let now_ms = chrono::Utc::now().timestamp_millis();
    let session_created_at_ms = bound_assignment.map_or(0, |a| a.session_created_at_ms);
    let rpc_id = msg["id"].to_string();
    let event_id = crate::store::experiments::sha256_hex(&format!(
        "matrix-relay:{session_id}:{req_path}:{rpc_method}:{rpc_id}:{now_ms}"
    ))[..32]
        .to_owned();
    let resp_json: serde_json::Value = serde_json::from_str(&response.body).unwrap_or_default();
    let is_error = response.status >= 400
        || resp_json.get("error").is_some()
        || resp_json
            .pointer("/result/isError")
            .and_then(serde_json::Value::as_bool)
            == Some(true);
    let truncated = response.body.contains("\"truncated\":true");
    let help_topic = if mode == crate::store::experiments::McpCallMode::Help {
        msg["params"]["arguments"]["help"]
            .as_str()
            .map(str::to_owned)
    } else {
        None
    };
    let fact = crate::store::experiments::ExperimentMcpCallFact {
        session_id: session_id.to_owned(),
        session_created_at_ms,
        producer_kind: crate::store::experiments::McpProducerKind::MachineMemoryRelay,
        event_id,
        subagent_id: None,
        occurred_at_ms: now_ms,
        ingested_at_ms: now_ms,
        provider,
        model_bucket: "other".to_owned(),
        server: crate::store::experiments::McpServerKind::Matrix,
        tool_name,
        mode,
        inner_op,
        inner_call_bucket: "1".to_owned(),
        help_topic,
        is_repeat_help: false,
        is_paginated: false,
        discovery_source: if mode == crate::store::experiments::McpCallMode::Discovery {
            Some(crate::store::experiments::McpDiscoverySource::Live)
        } else {
            None
        },
        status: if is_error {
            crate::store::experiments::McpCallStatus::Error
        } else {
            crate::store::experiments::McpCallStatus::Ok
        },
        error_code: is_error.then(|| "unavailable".to_owned()),
        truncated,
        response_bytes: i64::try_from(response.body.len()).unwrap_or(i64::MAX),
        duration_ms: i64::try_from(elapsed.as_millis()).unwrap_or(0),
        safety_flag: None,
    };
    crate::logs::wait_cache::record_mcp_call(&fact);
    if bound_assignment.is_some() {
        let _ = store
            .insert_experiment_mcp_call_facts_batch(std::slice::from_ref(&fact))
            .await;
    }
}

async fn relay(
    state: &Arc<AppState>,
    machine_id: &str,
    session_id: &str,
    mut request: Request,
) -> Result<
    (
        Response,
        Option<crate::store::experiments::SessionExperimentAssignmentRecord>,
        String,
    ),
    &'static str,
> {
    request.validate().map_err(|_| "invalid request")?;
    let mut identity = identity(state, machine_id, session_id)?;
    let mut bound_assignment = None;
    if request.is_mcp_path()
        && let Some(store) = state.store.as_ref()
    {
        // Active safety fence check (C3): fail closed immediately on fenced Matrix experiments.
        if let Ok(fences) = store
            .active_safety_fences_for_session(
                session_id,
                crate::store::experiments::ExperimentLayer::MatrixMcp,
            )
            .await
            && !fences.is_empty()
        {
            return Err("capability_fenced_safety");
        }
        // Session-bound surface enforcement (H6): authoritatively route generic `/mcp`
        // requests from signed adapters to the session's bound surface, while rejecting
        // explicit cross-surface paths fail-closed.
        if let Ok(assignments) = store.list_session_experiment_assignments(session_id).await
            && let Some(assign) = assignments.into_iter().find(|a| {
                a.layer == crate::store::experiments::ExperimentLayer::MatrixMcp
                    && a.arm_id.is_some()
            })
        {
            if let Ok(target) =
                serde_json::from_str::<serde_json::Value>(&assign.resolved_target_json)
            {
                if let Some(expected_path) =
                    target.get("mcp_path").and_then(serde_json::Value::as_str)
                {
                    if request.path == "/mcp" {
                        request.path = expected_path.to_owned();
                    } else if request.path != expected_path {
                        return Err("surface_binding_mismatch");
                    }
                }
                if let Some(sid) = target.get("surface_id").and_then(serde_json::Value::as_str) {
                    identity.surface_id = Some(sid.to_owned());
                }
            }
            bound_assignment = Some(assign);
        }
    }
    let effective_path = request.path.clone();
    let home = state
        .service_config
        .get(&crate::config::schema::MEMORY_HOME_MACHINES)
        .into_iter()
        .next()
        .ok_or("no memory home Machine is configured")?;
    let (connection, _) = state
        .machine_control
        .connection_protocol(&home)
        .ok_or("the memory home Machine is not connected")?;
    let request_id = format!(
        "memory-{}",
        state.extensions.memory.next.fetch_add(1, Ordering::Relaxed)
    );
    let deadline = if request.is_mcp_path() {
        TOOL_DEADLINE
    } else {
        TURN_DEADLINE
    };
    let (sender, receiver) = oneshot::channel();
    state
        .extensions
        .memory
        .pending
        .lock()
        .insert(request_id.clone(), Waiter { home, sender });
    let sent = state.machine_control.send_on_connection(
        &connection,
        MachineCommand::MemoryRelay {
            request_id: request_id.clone(),
            identity,
            request,
        },
    );
    let response = if sent.is_ok() {
        tokio::time::timeout(deadline, receiver)
            .await
            .ok()
            .and_then(Result::ok)
    } else {
        None
    };
    state.extensions.memory.pending.lock().remove(&request_id);
    let response = response.ok_or("the memory home Machine did not answer")?;
    Ok((response, bound_assignment, effective_path))
}
