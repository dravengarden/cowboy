//! Workflow child agent spawning, model confirmation, turn prompt dispatch,
//! and independent 3-flag cleanup confirmation.

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde_json::{Value, json};
use tokio::sync::Notify;

use crate::acp::AgentCommand;
use crate::agent_model::Status;
use crate::core::{SessionMeta, SessionOrigin};
use crate::execution_environment::{BindingV1, ExecutionBinding, PreparationV1};
use crate::machine_protocol::MachineWorkspace;
use crate::machine_protocol::execution::{Action, Request, Response};
use crate::runtime_wire::WorkflowAgentLaunchPolicy;
use crate::store::workflows::{
    WorkflowAgentRecord, WorkflowAgentState, WorkflowAgentWorkspaceMode, WorkflowCleanupState,
};
use crate::supervisor::SessionOwner;

use super::super::AppState;
use super::{WorkflowError, now_ms};

const PREPARE_TIMEOUT: Duration = Duration::from_secs(60);
const MODEL_CONFIRM_TIMEOUT: Duration = Duration::from_secs(15);
const POLL_INTERVAL: Duration = Duration::from_millis(200);

static CAPACITY_NOTIFIERS: OnceLock<Mutex<HashMap<String, Arc<Notify>>>> = OnceLock::new();

pub(crate) fn capacity_notify(runtime_machine_id: &str) -> Arc<Notify> {
    let map = CAPACITY_NOTIFIERS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock();
    Arc::clone(
        guard
            .entry(runtime_machine_id.to_owned())
            .or_insert_with(|| Arc::new(Notify::new())),
    )
}

pub(crate) fn notify_machine_capacity(runtime_machine_id: &str) {
    let map = CAPACITY_NOTIFIERS.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(n) = map.lock().get(runtime_machine_id).cloned() {
        n.notify_waiters();
    }
}

pub(crate) fn resolve_child_model(
    state: &AppState,
    parent_session_id: &str,
    requested: Option<&str>,
) -> Result<(String, bool), WorkflowError> {
    if let Some(raw) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        let valid = super::super::swarms::spawn::validate_model_against_coordinator(
            state,
            parent_session_id,
            Some(raw),
        )
        .map_err(|e| WorkflowError::new("invalid_model", e.message))?
        .unwrap_or_else(|| raw.to_owned());
        return Ok((valid, true));
    }
    let inherited = state
        .hub
        .config_preferences(parent_session_id)
        .and_then(|prefs| {
            prefs
                .get("model")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .unwrap_or_default();
    Ok((inherited, false))
}

async fn persist_workflow_agent_policy_before_register(
    state: &AppState,
    store: &crate::store::Store,
    agent: &WorkflowAgentRecord,
) -> Result<WorkflowAgentLaunchPolicy, WorkflowError> {
    let policy = WorkflowAgentLaunchPolicy {
        workflow_id: agent.workflow_id.clone(),
        agent_id: agent.agent_id.clone(),
        parent_session_id: agent.parent_session_id.clone(),
        role: agent.role.clone(),
        type_name: agent.type_name.clone(),
        enable_write_tools: agent.enable_write_tools,
        enable_mcp_tools: agent.enable_mcp_tools,
        system_prompt: agent.system_prompt.clone(),
    };
    policy
        .validate()
        .map_err(|e| WorkflowError::new("invalid_policy", e))?;
    let ident_val = json!({
        "workflow_id": policy.workflow_id,
        "parent_session_id": policy.parent_session_id,
        "agent_id": policy.agent_id,
    });
    let policy_val = serde_json::to_value(&policy)
        .map_err(|e| WorkflowError::new("storage_error", e.to_string()))?;
    store
        .put_setting(
            &format!(
                "{}{}",
                cowboy::core::settings_keys::SESSION_WORKFLOW_AGENT_IDENTITY_PREFIX,
                agent.session_id
            ),
            &ident_val,
        )
        .await
        .map_err(|e| WorkflowError::new("storage_error", e.to_string()))?;
    store
        .put_setting(
            &format!(
                "{}{}",
                cowboy::core::settings_keys::SESSION_WORKFLOW_AGENT_POLICY_PREFIX,
                agent.session_id
            ),
            &policy_val,
        )
        .await
        .map_err(|e| WorkflowError::new("storage_error", e.to_string()))?;
    state
        .hub
        .set_workflow_agent_identity(&agent.session_id, policy.clone());
    Ok(policy)
}

async fn build_child_preparation(
    state: &AppState,
    parent_meta: &SessionMeta,
    parent_binding: &BindingV1,
    agent: &WorkflowAgentRecord,
) -> Result<PreparationV1, WorkflowError> {
    let Response::RuntimePrepared { runtime: location } = state
        .machine_control
        .execution_request(
            &parent_meta.machine_id,
            Request {
                service_id: state.service_id.clone(),
                machine_id: parent_meta.machine_id.clone(),
                action: Action::PrepareRuntime {
                    session_id: agent.session_id.clone(),
                },
            },
        )
        .await
        .map_err(|e| WorkflowError::new("runtime_prepare_failed", e))?
    else {
        return Err(WorkflowError::new(
            "runtime_prepare_failed",
            "runtime Machine could not prepare private workflow child entry",
        ));
    };
    let intent = PreparationV1 {
        schema: 1,
        phase: "preparing".to_owned(),
        runtime: location,
        machine_id: parent_binding.environment.machine_id.clone(),
        workspace_id: parent_binding.workspace.id.clone(),
        source_path: parent_binding.workspace.source_path.clone(),
        executor_digest: parent_binding.environment.executor_digest.clone(),
    };
    intent
        .validate()
        .map_err(|e| WorkflowError::new("invalid_preparation", e))?;
    Ok(intent)
}

fn seed_child_workspace_context(
    state: &AppState,
    parent_meta: &SessionMeta,
    agent: &WorkflowAgentRecord,
) {
    let ws_ctx = crate::session_context::Context {
        workspace_base: Some(parent_meta.id.clone()),
        workspace_include_uncommitted: Some(
            agent.workspace_mode != WorkflowAgentWorkspaceMode::Share,
        ),
        ..Default::default()
    };
    if let Ok(val) = serde_json::to_value(&ws_ctx) {
        state.hub.set_setting(
            format!(
                "{}{}",
                cowboy::core::settings_keys::SESSION_CONTEXT_PREFIX,
                agent.session_id
            ),
            val,
        );
    }
}

pub(crate) async fn prepare_workflow_agent_session(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    parent_meta: &SessionMeta,
    parent_binding: &BindingV1,
    agent: &WorkflowAgentRecord,
    explicit_model_requested: bool,
) -> Result<BindingV1, WorkflowError> {
    let policy = persist_workflow_agent_policy_before_register(state, store, agent).await?;

    let intent = build_child_preparation(state, parent_meta, parent_binding, agent).await?;
    let prep_binding = ExecutionBinding::from_record(
        serde_json::to_value(&intent)
            .map_err(|e| WorkflowError::new("invalid_preparation", e.to_string()))?,
    );
    seed_child_workspace_context(state, parent_meta, agent);

    let ws_ref = MachineWorkspace {
        id: parent_binding.workspace.id.clone(),
        display_name: parent_meta
            .workspace_name
            .clone()
            .unwrap_or_else(|| parent_binding.workspace.id.clone()),
        canonical_path: parent_binding.workspace.source_path.clone(),
    };
    let owner = parent_meta
        .owner_user_id
        .as_deref()
        .map(|user_id| SessionOwner {
            user_id,
            username: parent_meta.owner_username.as_deref(),
        });
    let registration = state
        .supervisor
        .prepare_session_on_with_id(
            &agent.session_id,
            &parent_meta.provider,
            Some(intent.runtime.cwd.clone()),
            SessionOrigin::Api,
            false,
            crate::supervisor::SessionPlacement {
                machine_id: &parent_meta.machine_id,
                workspace: Some(&ws_ref),
                execution_binding: Some(&prep_binding),
            },
            crate::supervisor::ProviderGeneration {
                account_id: Some(&parent_meta.provider_account_id),
                version: &parent_meta.provider_version,
                digest: &parent_meta.provider_generation_digest,
                auth_generation: parent_meta.provider_auth_generation,
                behavior: parent_meta.provider_behavior.as_ref(),
            },
            owner,
        )
        .map_err(|e| WorkflowError::new("worker_registration_failed", e))?;

    super::super::provider_accounts::registration::register(
        &state.accounts,
        registration,
        parent_meta.provider_auth_generation,
    )
    .await
    .map_err(|e| WorkflowError::new("worker_registration_failed", e))?;

    state
        .hub
        .set_workflow_agent_identity(&agent.session_id, policy);

    if !agent.model.trim().is_empty() {
        state
            .hub
            .set_config_preference(
                &agent.session_id,
                "model".to_owned(),
                Value::String(agent.model.clone()),
            )
            .map_err(|e| WorkflowError::new("invalid_model", e))?;
    }

    let still_starting = store
        .workflow_agent_by_id(&agent.agent_id)
        .await
        .ok()
        .flatten()
        .is_some_and(|rec| rec.state == WorkflowAgentState::Starting);
    if !still_starting {
        return Err(WorkflowError::new(
            "agent_aborted",
            "workflow child agent was stopped before workspace preparation started",
        ));
    }

    super::super::execution::sessions::schedule(state, &agent.session_id);
    let binding = await_worker_binding(state, &agent.session_id).await?;

    if explicit_model_requested && !agent.model.trim().is_empty() {
        let _ = state.supervisor.send(
            &agent.session_id,
            AgentCommand::SetConfigOption {
                config_id: "model".to_owned(),
                value: Value::String(agent.model.clone()),
            },
        );
        await_model_confirmed(state, &agent.session_id, &agent.model).await;
    }

    Ok(binding)
}

async fn await_worker_binding(
    state: &AppState,
    session_id: &str,
) -> Result<BindingV1, WorkflowError> {
    let deadline = Instant::now() + PREPARE_TIMEOUT;
    loop {
        if let Some(info) = state.hub.session_info(session_id) {
            if let Some(binding) = info
                .meta
                .execution_binding
                .as_ref()
                .and_then(|b| b.decode().ok())
            {
                return Ok(binding);
            }
            if info.meta.status == Status::Crashed {
                return Err(WorkflowError::new(
                    "workspace_prepare_failed",
                    "workflow child workspace preparation failed",
                ));
            }
        }
        if Instant::now() >= deadline {
            return Err(WorkflowError::new(
                "workspace_prepare_timeout",
                "timed out waiting for workflow child workspace preparation",
            ));
        }
        tokio::time::sleep(POLL_INTERVAL).await;
    }
}

async fn await_model_confirmed(state: &AppState, session_id: &str, target_model: &str) {
    let deadline = Instant::now() + MODEL_CONFIRM_TIMEOUT;
    loop {
        if let Some(options) = state.hub.persisted_config_options(session_id)
            && let Some(arr) = options.as_array()
            && arr.iter().any(|opt| {
                opt.get("id").and_then(Value::as_str) == Some("model")
                    && opt.get("currentValue").and_then(Value::as_str) == Some(target_model)
            })
        {
            return;
        }
        if Instant::now() >= deadline {
            return;
        }
        tokio::time::sleep(POLL_INTERVAL).await;
    }
}

/// Format and dispatch one authenticated turn prompt to a workflow child agent.
pub(crate) async fn dispatch_agent_turn(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    agent: &WorkflowAgentRecord,
    prompt: &str,
    standing_prompt: Option<&str>,
) -> Result<(), WorkflowError> {
    let turn_token = agent
        .active_turn_token
        .as_deref()
        .ok_or_else(|| WorkflowError::new("missing_turn_token", "active turn token missing"))?;
    let mut text = format!(
        "<cowboy_workflow_turn workflow_id=\"{}\" agent_id=\"{}\" turn_seq=\"{}\" token=\"{}\">\n",
        agent.workflow_id, agent.agent_id, agent.active_turn_seq, turn_token
    );
    if let Some(role) = agent.role.as_deref().filter(|s| !s.is_empty()) {
        text.push_str(&format!("Role: {role}\n"));
    }
    if let Some(sp) = standing_prompt.filter(|s| !s.is_empty()) {
        text.push_str("Standing instructions:\n");
        text.push_str(sp);
        text.push('\n');
    }
    if !agent.enable_write_tools {
        text.push_str(
            "Workspace access: READ-ONLY (`workspace=\"inherit\"`). Do not attempt file edits or mutating shell commands.\n",
        );
    } else {
        text.push_str(
            "Workspace access: WRITABLE isolated worktree. Before calling Finish, you MUST commit all changes cleanly to git so your HEAD commit can be handed back to the workflow.\n",
        );
    }
    if let Some(schema_json) = agent.active_schema_json.as_deref() {
        text.push_str(&format!(
            "REQUIRED OUTPUT: You MUST call the `Finish` tool with a `result` value strictly matching this JSON Schema (canonical JSON <= 240 KiB):\n{schema_json}\n"
        ));
    } else {
        text.push_str(
            "Call the `Finish` tool with your structured or text `result` when done (or reply concisely).\n",
        );
    }
    text.push_str("</cowboy_workflow_turn>\n\n");
    text.push_str(prompt);

    let command_id = format!("wf-turn-{}-{}", agent.agent_id, agent.active_turn_seq);
    let _ = store
        .record_workflow_agent_dispatch(
            &agent.agent_id,
            agent.active_turn_seq,
            &command_id,
            None,
            now_ms(),
        )
        .await;

    state
        .supervisor
        .send(
            &agent.session_id,
            AgentCommand::Prompt(
                vec![agent_client_protocol::schema::v1::ContentBlock::from(text)],
                Some(command_id),
                None,
            ),
        )
        .map_err(|e| WorkflowError::new("dispatch_failed", e))?;
    Ok(())
}

/// Independent cleanup confirmation for a stopping/failed workflow child agent.
pub async fn cleanup_workflow_agent(state: &Arc<AppState>, agent: &WorkflowAgentRecord) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    if agent.cleanup_state == WorkflowCleanupState::Confirmed {
        return;
    }
    let _ = state
        .supervisor
        .send(&agent.session_id, AgentCommand::Cancel);
    let confirmed = if state.hub.session_info(&agent.session_id).is_some() {
        super::super::execution::sessions::close_and_delete_confirmed(state, &agent.session_id)
            .await
    } else {
        true
    };
    if !confirmed {
        return;
    }
    if let Ok(Some(out)) = store
        .update_workflow_agent_cleanup_flags(&agent.agent_id, true, true, true, None, now_ms())
        .await
    {
        notify_machine_capacity(&agent.runtime_machine_id);
        if out.workflow_confirmed
            && let Ok(Some(wf)) = store.get_workflow_by_id(&agent.workflow_id).await
        {
            state.hub.broadcast_workflow_updated(
                &wf.parent_session_id,
                &wf.workflow_id,
                wf.state.code(),
            );
        }
    }
}
