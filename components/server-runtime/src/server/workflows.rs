//! Controller-owned Stage 4 Target-hosted `run_workflow` coordinator
//! (`docs/antigravity-stage4-run-workflow-design.md` Revision 4).

pub mod http;
pub mod reconcile;
pub mod rpc;
pub mod schema;
pub mod spawn;

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use chrono::Utc;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use tokio::sync::Notify;

use crate::agent_model::Event;
use crate::machine_protocol::WORKFLOWS_PROTOCOL_VERSION;
use crate::machine_protocol::background_command::Scope;
use crate::machine_protocol::workflow::{
    Command as MachineWorkflowCommand, DEFAULT_LEASE_TTL_MS, DEFAULT_TIMEOUT_SECONDS,
    MAX_ARGS_JSON_BYTES, MAX_DESCRIPTION_BYTES, MAX_INLINE_SCRIPT_BYTES, MAX_TIMEOUT_SECONDS,
    Response as MachineWorkflowResponse, TerminalReport, WORKFLOW_ID_PREFIX,
};
use crate::store::NoticeDeliveryState;
use crate::store::workflows::{
    AdmitWorkflow, AdmitWorkflowOutcome, SYNC_WAIT_LEASE_MS, SettleWorkflowTerminal,
    WorkflowAgentRecord, WorkflowEventRecord, WorkflowRecord, WorkflowState,
    completion_id_for_workflow,
};

use super::AppState;
use super::subagents::confirmed_session_mode;

const MAX_WAIT_MS_BEFORE_ASYNC: u64 = 10_000;
const START_RPC_TIMEOUT: Duration = Duration::from_secs(20);
const STOP_RPC_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_TRAJECTORY_STEPS: usize = 200;
const MAX_TRAJECTORY_BYTES: usize = 1024 * 1024;
const MIN_ANTIGRAVITY_VERSION: (u64, u64, u64) = (0, 2, 59);

static BOOT_ID: OnceLock<String> = OnceLock::new();
static SYNC_WAITERS: OnceLock<Mutex<HashMap<String, Arc<Notify>>>> = OnceLock::new();

#[must_use]
pub fn current_boot_id() -> &'static str {
    BOOT_ID.get_or_init(|| format!("boot-{}", uuid::Uuid::new_v4().simple()))
}

fn sync_waiter_map() -> &'static Mutex<HashMap<String, Arc<Notify>>> {
    SYNC_WAITERS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn register_sync_waiter(workflow_id: &str) -> Arc<Notify> {
    let notify = Arc::new(Notify::new());
    sync_waiter_map()
        .lock()
        .insert(workflow_id.to_owned(), Arc::clone(&notify));
    notify
}

pub(crate) fn notify_sync_waiter(workflow_id: &str) {
    if let Some(notify) = sync_waiter_map().lock().get(workflow_id).cloned() {
        notify.notify_waiters();
    }
}

fn unregister_sync_waiter(workflow_id: &str) {
    sync_waiter_map().lock().remove(workflow_id);
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkflowError {
    pub code: &'static str,
    pub message: String,
}

impl WorkflowError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

pub(crate) fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

fn parse_semver_tuple(raw: &str) -> Option<(u64, u64, u64)> {
    let core = raw
        .trim()
        .trim_start_matches('v')
        .split(['-', '+'])
        .next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    Some((major, minor, patch))
}

fn version_meets_min(raw: Option<&str>) -> bool {
    raw.and_then(parse_semver_tuple)
        .is_some_and(|ver| ver >= MIN_ANTIGRAVITY_VERSION)
}

/// Returns `true` iff `session_id` is an eligible root Antigravity session on
/// Protocol 60+ Target (`workflows_ready`) and Runtime (`>= 60` + `antigravity >= 0.2.59`).
#[must_use]
pub fn session_supports_workflows(state: &AppState, session_id: &str) -> bool {
    let Some(info) = state.hub.session_info(session_id) else {
        return false;
    };
    if info.meta.system
        || info.meta.closing
        || info.meta.trashed_at_ms.is_some()
        || info.meta.is_orchestrated_child()
        || state.hub.is_managed_child(session_id)
        || info.meta.provider != "antigravity"
    {
        return false;
    }
    let pv = info.meta.provider_version.as_str();
    if !version_meets_min((!pv.is_empty()).then_some(pv)) {
        return false;
    }
    let Some(binding) = info
        .meta
        .execution_binding
        .as_ref()
        .and_then(|b| b.decode().ok())
    else {
        return false;
    };
    if binding.managed.is_some() {
        return false;
    }
    state
        .machine_control
        .workflows_ready(&binding.environment.machine_id)
        && state
            .machine_control
            .machine_supports(&info.meta.machine_id, WORKFLOWS_PROTOCOL_VERSION)
}

#[derive(Debug, Clone, Deserialize)]
pub struct StartWorkflowRequest {
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub script: Option<String>,
    #[serde(default)]
    pub script_path: Option<String>,
    #[serde(default)]
    pub args: Option<Value>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub wait_ms_before_async: Option<u64>,
    #[serde(default)]
    pub timeout_seconds: Option<u64>,
}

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

fn sha256_hex(input: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(input);
    format!("{:x}", h.finalize())
}

fn build_trajectory_snapshot(state: &AppState, parent_session_id: &str) -> (i64, String) {
    let Some((events, _)) = state.hub.snapshot(parent_session_id) else {
        return (0, "[]".to_owned());
    };
    let cutoff = events
        .last()
        .map_or(0, |env| i64::try_from(env.seq).unwrap_or(0));
    let mut steps = Vec::new();
    for env in events.iter().rev() {
        let step = match &env.event {
            Event::Update { update } => {
                let kind = update
                    .get("sessionUpdate")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                match kind {
                    "user_message_chunk" => Some(json!({
                        "index": env.seq,
                        "type": "user",
                        "text": update.pointer("/content/text").and_then(Value::as_str).unwrap_or(""),
                    })),
                    "agent_message_chunk" => Some(json!({
                        "index": env.seq,
                        "type": "assistant",
                        "text": update.pointer("/content/text").and_then(Value::as_str).unwrap_or(""),
                    })),
                    "tool_call" | "tool_call_update" => Some(json!({
                        "index": env.seq,
                        "type": "tool",
                        "tool": update.get("title").and_then(Value::as_str).unwrap_or("tool"),
                        "status": update.get("status").and_then(Value::as_str).unwrap_or(""),
                    })),
                    _ => None,
                }
            }
            _ => None,
        };
        if let Some(s) = step {
            steps.push(s);
            if steps.len() >= MAX_TRAJECTORY_STEPS {
                break;
            }
        }
    }
    steps.reverse();
    let mut serialized = serde_json::to_string(&steps).unwrap_or_else(|_| "[]".to_owned());
    while serialized.len() > MAX_TRAJECTORY_BYTES && !steps.is_empty() {
        steps.remove(0);
        serialized = serde_json::to_string(&steps).unwrap_or_else(|_| "[]".to_owned());
    }
    (cutoff, serialized)
}

pub fn format_workflow_completion_notice(wf: &WorkflowRecord) -> String {
    let mut out = format!(
        "[Cowboy] Workflow {} ({}) finished with status={}",
        wf.workflow_id,
        wf.description,
        wf.state.code()
    );
    if let Some(code) = wf.exit_code {
        out.push_str(&format!(" exit_code={code}"));
    }
    if let Some(line) = wf.error_line {
        out.push_str(&format!(" error_line={line}"));
    }
    if let Some(err) = wf.error_message.as_deref().filter(|s| !s.is_empty()) {
        out.push_str(&format!("\nError: {err}"));
    }
    if !wf.output_tail.trim().is_empty() {
        out.push_str("\nOutput:\n");
        out.push_str(&wf.output_tail);
    }
    out
}

fn workflow_terminal_json(wf: &WorkflowRecord) -> Value {
    json!({
        "workflow_id": wf.workflow_id,
        "status": wf.state.code(),
        "synchronous": true,
        "exit_code": wf.exit_code,
        "error_line": wf.error_line,
        "error_message": wf.error_message,
        "output": wf.output_tail,
        "output_total_bytes": wf.output_total_bytes,
        "output_truncated": wf.output_truncated,
        "cleanup_state": wf.cleanup_state.code(),
    })
}

fn workflow_async_json(wf: &WorkflowRecord) -> Value {
    json!({
        "workflow_id": wf.workflow_id,
        "status": "running",
        "synchronous": false,
        "description": wf.description,
        "cwd": wf.cwd,
        "message": "Workflow is running in the background; you will receive a [Cowboy] completion notice when it finishes.",
    })
}

/// Start a Stage 4 Target-hosted workflow for `parent_session_id`.
pub async fn start_workflow(
    state: &Arc<AppState>,
    parent_session_id: &str,
    req: StartWorkflowRequest,
    operation_id: &str,
) -> Result<Value, WorkflowError> {
    if !session_supports_workflows(state, parent_session_id) {
        return Err(WorkflowError::new(
            "workflows_unavailable",
            "Target-hosted workflows require an Antigravity root session with Protocol 60+ Target and Runtime Machines",
        ));
    }
    let Some(store) = state.store.as_ref() else {
        return Err(WorkflowError::new(
            "storage_unavailable",
            "durable storage unavailable",
        ));
    };
    let Some(info) = state.hub.session_info(parent_session_id) else {
        return Err(WorkflowError::new("session_not_found", "session not found"));
    };
    let mode = confirmed_session_mode(&state.hub, parent_session_id);
    if mode.as_deref() != Some("default") {
        return Err(WorkflowError::new(
            "plan_mode_denied",
            "run_workflow is not permitted in Plan mode or before session mode is confirmed as default",
        ));
    }
    let binding = info
        .meta
        .execution_binding
        .as_ref()
        .and_then(|b| b.decode().ok())
        .ok_or_else(|| {
            WorkflowError::new(
                "workspace_binding_missing",
                "session has no Target workspace binding",
            )
        })?;

    let (admitted, sync_notify) = admit_start_workflow_record(
        state,
        store,
        parent_session_id,
        &info,
        &binding,
        &req,
        operation_id,
    )
    .await?;
    if let Some(replayed) = admitted.replayed_response {
        return Ok(replayed);
    }
    let wf = admitted.record;
    dispatch_start_to_target(
        state,
        store,
        parent_session_id,
        &binding,
        &wf,
        req,
        admitted.args_json,
        admitted.description,
        admitted.parent_cutoff_seq,
        admitted.timeout_ms,
    )
    .await?;
    finish_sync_or_async_start(
        state,
        store,
        parent_session_id,
        &wf,
        admitted.wait_ms,
        sync_notify,
        admitted.sync_lease_until,
    )
    .await
}

struct AdmittedStart {
    record: WorkflowRecord,
    replayed_response: Option<Value>,
    args_json: String,
    description: String,
    parent_cutoff_seq: i64,
    timeout_ms: u64,
    wait_ms: u64,
    sync_lease_until: Option<i64>,
}

struct ValidatedStartInputs {
    description: String,
    args_json: String,
    wait_ms: u64,
    timeout_ms: u64,
    canonical_req_hash: String,
}

fn validate_start_inputs(
    req: &StartWorkflowRequest,
) -> Result<ValidatedStartInputs, WorkflowError> {
    match (&req.script, &req.script_path) {
        (Some(s), None) if !s.trim().is_empty() && s.len() <= MAX_INLINE_SCRIPT_BYTES => {}
        (None, Some(p)) if !p.trim().is_empty() => {}
        _ => {
            return Err(WorkflowError::new(
                "invalid_script",
                "provide exactly one non-empty Script (<= 256 KiB) or ScriptPath",
            ));
        }
    }
    let description = req
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Workflow")
        .to_owned();
    if description.len() > MAX_DESCRIPTION_BYTES {
        return Err(WorkflowError::new(
            "invalid_description",
            "Description exceeds 512 bytes",
        ));
    }
    let args_val = req.args.clone().unwrap_or_else(|| json!({}));
    if !args_val.is_object() {
        return Err(WorkflowError::new(
            "invalid_args",
            "Args must be a JSON object",
        ));
    }
    let args_json = serde_json::to_string(&args_val)
        .map_err(|e| WorkflowError::new("invalid_args", e.to_string()))?;
    if args_json.len() > MAX_ARGS_JSON_BYTES {
        return Err(WorkflowError::new(
            "args_too_large",
            "Args JSON exceeds 256 KiB",
        ));
    }
    let wait_ms = req
        .wait_ms_before_async
        .unwrap_or(0)
        .min(MAX_WAIT_MS_BEFORE_ASYNC);
    let timeout_secs = req
        .timeout_seconds
        .unwrap_or(DEFAULT_TIMEOUT_SECONDS)
        .clamp(10, MAX_TIMEOUT_SECONDS);
    let timeout_ms = timeout_secs.saturating_mul(1000);
    let canonical_req_hash = sha256_hex(
        &serde_json::to_vec(&json!({
            "description": description,
            "script": req.script,
            "script_path": req.script_path,
            "args": args_json,
            "cwd": req.cwd,
            "timeout_secs": timeout_secs,
        }))
        .unwrap_or_default(),
    );
    Ok(ValidatedStartInputs {
        description,
        args_json,
        wait_ms,
        timeout_ms,
        canonical_req_hash,
    })
}

async fn admit_start_workflow_record(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    parent_session_id: &str,
    info: &crate::core::SessionInfo,
    binding: &crate::execution_environment::BindingV1,
    req: &StartWorkflowRequest,
    operation_id: &str,
) -> Result<(AdmittedStart, Option<Arc<Notify>>), WorkflowError> {
    let ValidatedStartInputs {
        description,
        args_json,
        wait_ms,
        timeout_ms,
        canonical_req_hash,
    } = validate_start_inputs(req)?;

    let (parent_cutoff_seq, trajectory_snapshot_json) =
        build_trajectory_snapshot(state, parent_session_id);
    let defs = store
        .list_subagent_definitions(parent_session_id)
        .await
        .unwrap_or_default();
    let definitions_json = serde_json::to_string(&defs).unwrap_or_else(|_| "[]".to_owned());

    let now = now_ms();
    let workflow_id = format!(
        "{WORKFLOW_ID_PREFIX}{}",
        &uuid::Uuid::new_v4().simple().to_string()[..16]
    );
    let run_incarnation = format!("inc-{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
    let target_machine_id = binding.environment.machine_id.clone();
    let runtime_machine_id = info.meta.machine_id.clone();
    let sync_wait_reserved = wait_ms > 0;
    let sync_lease_until = sync_wait_reserved.then_some(now.saturating_add(SYNC_WAIT_LEASE_MS));

    let admit = store
        .admit_workflow(AdmitWorkflow {
            workflow_id,
            run_incarnation,
            parent_session_id: parent_session_id.to_owned(),
            owner_user_id: info.meta.owner_user_id.clone().unwrap_or_default(),
            provider_account_id: info.meta.provider_account_id.as_str().to_owned(),
            runtime_machine_id,
            target_machine_id,
            operation_id: operation_id.to_owned(),
            args_hash: canonical_req_hash,
            description: description.clone(),
            cwd: req
                .cwd
                .clone()
                .unwrap_or_else(|| binding.workspace.cwd.clone()),
            script_path: req.script_path.clone(),
            admitted_mode_rev: 1,
            parent_cutoff_seq,
            trajectory_snapshot_json,
            definitions_json,
            sync_wait_reserved,
            sync_wait_owner: sync_wait_reserved.then(|| current_boot_id().to_owned()),
            sync_wait_lease_until_ms: sync_lease_until,
            deadline_ms: now.saturating_add(i64::try_from(timeout_ms).unwrap_or(1_800_000)),
            now_ms: now,
        })
        .await
        .map_err(|e| WorkflowError::new("storage_error", e.to_string()))?;

    let (record, replayed_response) = match admit {
        AdmitWorkflowOutcome::Admitted(w) => (*w, None),
        AdmitWorkflowOutcome::IdempotentReplay(w) => {
            let resp = if w.state.is_terminal() {
                workflow_terminal_json(&w)
            } else {
                workflow_async_json(&w)
            };
            (*w, Some(resp))
        }
        AdmitWorkflowOutcome::OperationConflict => {
            return Err(WorkflowError::new(
                "operation_conflict",
                "operation ID already used with different workflow parameters",
            ));
        }
        AdmitWorkflowOutcome::AccountStopped => {
            return Err(WorkflowError::new(
                "account_stopped",
                "provider account is stopped or revoking",
            ));
        }
        AdmitWorkflowOutcome::ParentMissingOrTrashed => {
            return Err(WorkflowError::new(
                "session_not_found",
                "parent session is missing or trashed",
            ));
        }
        AdmitWorkflowOutcome::SessionConcurrencyLimit => {
            return Err(WorkflowError::new(
                "session_workflow_limit",
                "maximum concurrent workflows per session (2) reached",
            ));
        }
        AdmitWorkflowOutcome::MachineConcurrencyLimit => {
            return Err(WorkflowError::new(
                "machine_workflow_limit",
                "maximum concurrent workflows per Target Machine (4) reached",
            ));
        }
    };
    let sync_notify = (replayed_response.is_none() && sync_wait_reserved)
        .then(|| register_sync_waiter(&record.workflow_id));
    Ok((
        AdmittedStart {
            record,
            replayed_response,
            args_json,
            description,
            parent_cutoff_seq,
            timeout_ms,
            wait_ms,
            sync_lease_until,
        },
        sync_notify,
    ))
}

#[allow(clippy::too_many_arguments)]
async fn dispatch_start_to_target(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    parent_session_id: &str,
    binding: &crate::execution_environment::BindingV1,
    wf: &WorkflowRecord,
    req: StartWorkflowRequest,
    args_json: String,
    description: String,
    parent_cutoff_seq: i64,
    timeout_ms: u64,
) -> Result<(), WorkflowError> {
    let cmd = MachineWorkflowCommand::Start {
        workflow_id: wf.workflow_id.clone(),
        run_incarnation: wf.run_incarnation.clone(),
        session_id: parent_session_id.to_owned(),
        account_id: wf.provider_account_id.clone(),
        workspace_root: binding.workspace.cwd.clone(),
        source_path: Some(binding.workspace.source_path.clone()),
        cwd: req.cwd,
        script: req.script,
        script_path: req.script_path,
        args_json,
        description,
        workspaces: vec![binding.workspace.cwd.clone()],
        conversation_id: parent_session_id.to_owned(),
        step_index: parent_cutoff_seq,
        timeout_ms,
        lease_ttl_ms: DEFAULT_LEASE_TTL_MS,
    };

    match state
        .machine_control
        .workflow_command(&wf.target_machine_id, cmd, START_RPC_TIMEOUT)
        .await
    {
        Ok(MachineWorkflowResponse::Started { .. }) => {
            let _ = store
                .mark_workflow_running(&wf.workflow_id, &wf.run_incarnation, now_ms())
                .await;
            state
                .hub
                .broadcast_workflow_updated(parent_session_id, &wf.workflow_id, "running");
            Ok(())
        }
        Ok(MachineWorkflowResponse::Refused { code, message }) => {
            unregister_sync_waiter(&wf.workflow_id);
            let _ = store
                .settle_workflow_terminal(SettleWorkflowTerminal {
                    workflow_id: wf.workflow_id.clone(),
                    terminal_state: WorkflowState::Failed,
                    exit_code: None,
                    error_line: None,
                    error_message: Some(format!("{code}: {message}")),
                    output_tail: String::new(),
                    output_total_bytes: 0,
                    output_truncated: false,
                    target_cleanup_confirmed: true,
                    notice_text: String::new(),
                    current_boot_id: current_boot_id().to_owned(),
                    suppress_notice: true,
                    now_ms: now_ms(),
                })
                .await;
            Err(WorkflowError::new(
                "workflow_start_refused",
                format!("{code}: {message}"),
            ))
        }
        Ok(other) => {
            unregister_sync_waiter(&wf.workflow_id);
            Err(WorkflowError::new(
                "workflow_start_failed",
                format!("unexpected Target response: {other:?}"),
            ))
        }
        Err(err) => {
            unregister_sync_waiter(&wf.workflow_id);
            let _ = store
                .mark_workflow_cancelling(&wf.workflow_id, false, now_ms())
                .await;
            Err(WorkflowError::new(
                "workflow_start_uncertain",
                format!("Target Machine workflow start unconfirmed: {err:?}"),
            ))
        }
    }
}

async fn finish_sync_or_async_start(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    parent_session_id: &str,
    wf: &WorkflowRecord,
    wait_ms: u64,
    sync_notify: Option<Arc<Notify>>,
    sync_lease_until: Option<i64>,
) -> Result<Value, WorkflowError> {
    if let (Some(notify), Some(lease_until)) = (sync_notify, sync_lease_until) {
        let wait_deadline_ms = (now_ms().saturating_add(i64::try_from(wait_ms).unwrap_or(0)))
            .min(lease_until.saturating_sub(1_000));
        loop {
            if let Ok(Some(cur)) = store.get_workflow_by_id(&wf.workflow_id).await
                && cur.state.is_terminal()
            {
                unregister_sync_waiter(&wf.workflow_id);
                if let Ok(Some(consumed_wf)) = store
                    .try_consume_sync_wait_notice(&wf.workflow_id, current_boot_id(), now_ms())
                    .await
                {
                    return Ok(workflow_terminal_json(&consumed_wf));
                }
                return Ok(workflow_async_json(&cur));
            }
            let remaining = wait_deadline_ms.saturating_sub(now_ms());
            if remaining <= 0 {
                break;
            }
            let _ = tokio::time::timeout(
                Duration::from_millis(u64::try_from(remaining).unwrap_or(0).min(250)),
                notify.notified(),
            )
            .await;
        }
        unregister_sync_waiter(&wf.workflow_id);
        if let Ok(true) = store
            .release_sync_wait_and_enqueue(&wf.workflow_id, current_boot_id(), now_ms())
            .await
        {
            let cmid = completion_id_for_workflow(&wf.workflow_id);
            submit_workflow_notice_if_enqueued(state, parent_session_id, &cmid).await;
        }
    }

    Ok(workflow_async_json(wf))
}

/// Handle a `MachineEvent::WorkflowTerminal` report from Target Machine.
pub async fn handle_terminal_report(
    state: &Arc<AppState>,
    source_machine_id: &str,
    report: TerminalReport,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(Some(wf)) = store.get_workflow_by_id(&report.workflow_id).await else {
        return;
    };
    if wf.target_machine_id != source_machine_id || wf.run_incarnation != report.run_incarnation {
        return;
    }
    let terminal_state = crate::machine_control::workflow::terminal_status_to_state(report.status);
    let mut preview_wf = wf.clone();
    preview_wf.state = terminal_state;
    preview_wf.exit_code = report.exit_code;
    preview_wf.error_line = report.error_line;
    preview_wf.error_message = report.error_message.clone();
    preview_wf.output_tail = report.output_tail.clone();
    let notice_text = format_workflow_completion_notice(&preview_wf);
    let suppress_notice = state
        .hub
        .session_info(&wf.parent_session_id)
        .is_none_or(|i| i.meta.closing || i.meta.trashed_at_ms.is_some());

    let settled = store
        .settle_workflow_terminal(SettleWorkflowTerminal {
            workflow_id: wf.workflow_id.clone(),
            terminal_state,
            exit_code: report.exit_code,
            error_line: report.error_line,
            error_message: report.error_message,
            output_tail: report.output_tail,
            output_total_bytes: i64::try_from(report.output_total_bytes).unwrap_or(i64::MAX),
            output_truncated: report.output_truncated,
            target_cleanup_confirmed: report.cleanup_confirmed,
            notice_text,
            current_boot_id: current_boot_id().to_owned(),
            suppress_notice,
            now_ms: now_ms(),
        })
        .await;

    if let Ok(Some(outcome)) = settled {
        state.hub.broadcast_workflow_updated(
            &outcome.workflow.parent_session_id,
            &outcome.workflow.workflow_id,
            outcome.workflow.state.code(),
        );
        notify_sync_waiter(&outcome.workflow.workflow_id);
        for agent in outcome.stopped_agents {
            let st = Arc::clone(state);
            tokio::spawn(async move {
                spawn::cleanup_workflow_agent(&st, &agent).await;
            });
        }
        if let Some(notice) = outcome.notice
            && notice.state == NoticeDeliveryState::Enqueued
        {
            submit_workflow_notice_if_enqueued(
                state,
                &notice.parent_session_id,
                &notice.completion_id,
            )
            .await;
        }
    }
}

/// Submit a durable `workflow-notice:` prompt to Hub if still unclaimed `enqueued`.
pub async fn submit_workflow_notice_if_enqueued(
    state: &Arc<AppState>,
    parent_session_id: &str,
    completion_id: &str,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let _commit_guard = state.hub.pending_commit_lock(parent_session_id).await;
    let Ok(Some(notice)) = store
        .workflow_notice(parent_session_id, completion_id)
        .await
    else {
        return;
    };
    if notice.state != NoticeDeliveryState::Enqueued || notice.dispatch_started_at_ms.is_some() {
        return;
    }
    if state
        .hub
        .session_info(parent_session_id)
        .is_none_or(|info| info.meta.closing)
    {
        let _ = store
            .mark_call_notice_unknown(
                parent_session_id,
                completion_id,
                "target_unavailable",
                None,
                now_ms(),
            )
            .await;
        return;
    }
    state.hub.submit_automatic(
        parent_session_id,
        notice.notice_text,
        completion_id.to_owned(),
        "workflow",
    );
}

/// Stop a single workflow owned by `parent_session_id`.
pub async fn stop_workflow(
    state: &Arc<AppState>,
    parent_session_id: &str,
    workflow_id: &str,
    reason: &str,
) -> Result<Value, WorkflowError> {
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
    if !wf.state.is_terminal() {
        let _ = store
            .mark_workflow_cancelling(workflow_id, false, now_ms())
            .await;
        state
            .hub
            .broadcast_workflow_updated(parent_session_id, workflow_id, "cancelling");
        let st = Arc::clone(state);
        let wf_clone = wf.clone();
        let reason_str = reason.to_owned();
        tokio::spawn(async move {
            stop_workflow_on_target_and_children(&st, &wf_clone, &reason_str).await;
        });
    }
    Ok(json!({
        "workflow_id": workflow_id,
        "state": if wf.state.is_terminal() { wf.state.code() } else { "cancelling" },
    }))
}

pub(crate) async fn stop_workflow_on_target_and_children(
    state: &Arc<AppState>,
    wf: &WorkflowRecord,
    reason: &str,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    if let Ok(agents) = store.list_workflow_agents(&wf.workflow_id).await {
        for agent in agents {
            if agent.cleanup_state != crate::store::workflows::WorkflowCleanupState::Confirmed {
                spawn::cleanup_workflow_agent(state, &agent).await;
            }
        }
    }
    if let Ok(MachineWorkflowResponse::Stopped {
        cleanup_confirmed,
        terminal,
        ..
    }) = state
        .machine_control
        .workflow_command(
            &wf.target_machine_id,
            MachineWorkflowCommand::Stop {
                workflow_id: wf.workflow_id.clone(),
                reason: reason.to_owned(),
            },
            STOP_RPC_TIMEOUT,
        )
        .await
    {
        if let Some(report) = terminal {
            handle_terminal_report(state, &wf.target_machine_id, *report).await;
        } else if cleanup_confirmed {
            let _ = store
                .settle_workflow_terminal(SettleWorkflowTerminal {
                    workflow_id: wf.workflow_id.clone(),
                    terminal_state: WorkflowState::Stopped,
                    exit_code: None,
                    error_line: None,
                    error_message: Some(reason.to_owned()),
                    output_tail: String::new(),
                    output_total_bytes: 0,
                    output_truncated: false,
                    target_cleanup_confirmed: true,
                    notice_text: format!("[Cowboy] Workflow {} stopped ({reason})", wf.workflow_id),
                    current_boot_id: current_boot_id().to_owned(),
                    suppress_notice: wf.clear_generation > 0,
                    now_ms: now_ms(),
                })
                .await;
            let _ = store
                .mark_workflow_target_cleanup_confirmed(&wf.workflow_id, now_ms())
                .await;
            notify_sync_waiter(&wf.workflow_id);
        }
    }
}

/// Cancel all active workflows for a parent session (used by Cancel, Clear,
/// Trash/Delete, and Plan-mode downgrade fence).
pub async fn cancel_workflows_for_parent(
    state: &Arc<AppState>,
    parent_session_id: &str,
    set_plan_fence: bool,
    reason: &str,
) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(wfs) = store
        .mark_workflows_cancelling_for_parent(parent_session_id, set_plan_fence, now_ms())
        .await
    else {
        return;
    };
    for wf in wfs {
        state
            .hub
            .broadcast_workflow_updated(parent_session_id, &wf.workflow_id, "cancelling");
        let st = Arc::clone(state);
        let r = reason.to_owned();
        tokio::spawn(async move {
            stop_workflow_on_target_and_children(&st, &wf, &r).await;
        });
    }
}

/// Cancel all active workflows for an account (used by Account Stop and Revocation).
pub async fn cancel_workflows_for_account(state: &Arc<AppState>, account_id: &str, reason: &str) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let Ok(wfs) = store
        .mark_workflows_cancelling_for_account(account_id, now_ms())
        .await
    else {
        return;
    };
    for wf in &wfs {
        state
            .hub
            .broadcast_workflow_updated(&wf.parent_session_id, &wf.workflow_id, "cancelling");
    }
    for machine_id in state.machine_control.connected_workflow_machines() {
        let _ = state
            .machine_control
            .workflow_command(
                &machine_id,
                MachineWorkflowCommand::StopScope {
                    scope: Scope::Account(account_id.to_owned()),
                    reason: reason.to_owned(),
                },
                STOP_RPC_TIMEOUT,
            )
            .await;
    }
    for wf in wfs {
        let st = Arc::clone(state);
        let r = reason.to_owned();
        tokio::spawn(async move {
            stop_workflow_on_target_and_children(&st, &wf, &r).await;
        });
    }
}

/// Live Plan-mode downgrade fence: if a root session switches out of confirmed
/// `default` mode, immediately cancel all its active workflows.
pub async fn on_parent_config_updated(state: &Arc<AppState>, parent_session_id: &str) {
    let mode = confirmed_session_mode(&state.hub, parent_session_id);
    if mode.as_deref() != Some("default") {
        cancel_workflows_for_parent(
            state,
            parent_session_id,
            true,
            "parent_switched_to_plan_mode",
        )
        .await;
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
