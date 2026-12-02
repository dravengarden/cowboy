//! Swarm worker spawning (`swarm.add`), fork transcript snapshot (`<= 48 KiB`),
//! model updates (`swarm.model`), and worker termination (`swarm.kill`).

use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::json;

use crate::acp::AgentCommand;
use crate::agent_model::{Event, Status};
use crate::core::{SessionMeta, SessionOrigin};
use crate::execution_environment::{BindingV1, ExecutionBinding, PreparationV1};
use crate::machine_protocol::MachineWorkspace;
use crate::machine_protocol::execution::{Action, Request, Response};
use crate::runtime_wire::{SwarmLaunchPolicy, is_valid_swarm_member_name};
use crate::store::swarms::{
    AdmitSwarmAdd, AdmitSwarmAddOutcome, COORDINATOR_PARTICIPANT_ID, EnsureSwarmRequest,
    MAX_SHARDS_PER_ADD, PostSwarmMessage, StartSwarmMemberOutcome, SwarmMemberRecord,
    SwarmMemberState, SwarmSenderKind, SwarmShardSpec, SwarmWorkspaceMode,
};
use crate::supervisor::SessionOwner;

use super::super::AppState;
use super::super::subagents::confirmed_session_mode;
use super::{
    SwarmActor, SwarmError, drain_deferred_swarm_wakes, is_unrestricted_mode, now_ms, reconcile,
    resolve_actor, session_supports_swarm,
};

const PREPARE_OBSERVE_TIMEOUT: Duration = Duration::from_secs(60);
const POLL_INTERVAL: Duration = Duration::from_millis(200);
const MAX_BRIEF_BYTES: usize = 32_768;
const MAX_FORK_SNAPSHOT_BYTES: usize = 48 * 1024;
const FORK_HISTORY_PAGE_SIZE: usize = 200;

#[derive(Debug, Clone, Deserialize)]
pub struct AddWorkerRequest {
    pub name: String,
    pub brief: String,
    #[serde(default = "default_workspace")]
    pub workspace: String,
    #[serde(default)]
    pub n: Option<usize>,
    #[serde(default)]
    pub tasks: Option<Vec<String>>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub fork: Option<String>,
    #[serde(default)]
    pub channel: Option<String>,
    #[serde(default)]
    pub enable_write_tools: Option<bool>,
    #[serde(default)]
    pub enable_mcp_tools: Option<bool>,
}

fn default_workspace() -> String {
    "inherit".to_owned()
}

fn collect_valid_models<'a>(items: &'a [serde_json::Value], out: &mut Vec<&'a str>) {
    for item in items {
        if let Some(value) = item.get("value").and_then(|v| v.as_str()) {
            out.push(value);
        }
        if let Some(nested) = item.get("options").and_then(|v| v.as_array()) {
            collect_valid_models(nested, out);
        }
    }
}

pub(crate) fn validate_model_against_coordinator(
    state: &AppState,
    coord_session_id: &str,
    requested: Option<&str>,
) -> Result<Option<String>, SwarmError> {
    let Some(raw) = requested.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let Some(options) = state.hub.persisted_config_options(coord_session_id) else {
        return Ok(Some(raw.to_owned()));
    };
    let mut allowed = Vec::new();
    if let Some(arr) = options.as_array() {
        for opt in arr {
            if opt.get("id").and_then(|v| v.as_str()) == Some("model")
                && let Some(items) = opt.get("options").and_then(|v| v.as_array())
            {
                collect_valid_models(items, &mut allowed);
            }
        }
    }
    if !allowed.is_empty() && !allowed.contains(&raw) {
        return Err(SwarmError::new(
            "invalid_model",
            format!("model {raw:?} is not available on this session"),
        ));
    }
    Ok(Some(raw.to_owned()))
}

fn validate_channel_name(raw: &str) -> Result<String, SwarmError> {
    let ch = raw.trim();
    if ch.is_empty()
        || ch.len() > 32
        || !ch
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
    {
        return Err(SwarmError::new(
            "invalid_channel",
            "channel must be 1..32 lowercase ASCII chars [a-z0-9-_]",
        ));
    }
    Ok(ch.to_owned())
}

struct SpawnContext {
    swarm_id: String,
    coord_session_id: String,
    coord_meta: SessionMeta,
    coord_binding: BindingV1,
    spawned_by_id: String,
    spawned_by_name: String,
    depth: i16,
    default_channel: String,
    caller_allowed_channels: Option<BTreeSet<String>>,
    caller_allow_mcp: bool,
}

async fn resolve_spawn_context(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    caller_session_id: &str,
) -> Result<SpawnContext, SwarmError> {
    match resolve_actor(state, caller_session_id).await? {
        SwarmActor::Coordinator { session_id, meta } => {
            if !session_supports_swarm(state, &session_id) {
                return Err(SwarmError::new(
                    "swarm_unavailable",
                    "Swarm requires target Machine >= 54 and runtime Machine >= 59",
                ));
            }
            let binding = meta
                .execution_binding
                .as_ref()
                .and_then(|b| b.decode().ok())
                .ok_or_else(|| SwarmError::new("swarm_unavailable", "missing execution binding"))?;
            let clear_gen = store
                .session_widget_generation(&session_id)
                .await
                .unwrap_or(0);
            let swarm = store
                .ensure_active_swarm(EnsureSwarmRequest {
                    swarm_id: format!("swm-{:032x}", rand::random::<u128>()),
                    coordinator_session_id: session_id.clone(),
                    owner_user_id: meta
                        .owner_user_id
                        .clone()
                        .unwrap_or_else(|| "system".to_owned()),
                    provider_account_id: meta.provider_account_id.as_str().to_owned(),
                    runtime_machine_id: meta.machine_id.clone(),
                    target_machine_id: binding.environment.machine_id.clone(),
                    title: if meta.title.trim().is_empty() {
                        "Swarm".to_owned()
                    } else {
                        meta.title.clone()
                    },
                    clear_generation: clear_gen,
                    now_ms: now_ms(),
                })
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
            Ok(SpawnContext {
                swarm_id: swarm.swarm_id,
                coord_session_id: session_id,
                coord_meta: *meta,
                coord_binding: binding,
                spawned_by_id: COORDINATOR_PARTICIPANT_ID.to_owned(),
                spawned_by_name: COORDINATOR_PARTICIPANT_ID.to_owned(),
                depth: 1,
                default_channel: "main".to_owned(),
                caller_allowed_channels: None,
                caller_allow_mcp: true,
            })
        }
        SwarmActor::Worker { member, swarm } => {
            if member.depth >= 2 {
                return Err(SwarmError::new(
                    "depth_limit_exceeded",
                    "depth-2 helper workers cannot spawn further helpers",
                ));
            }
            let coord_meta = state
                .hub
                .session_info(&swarm.coordinator_session_id)
                .ok_or_else(|| {
                    SwarmError::new("session_not_found", "coordinator session not found")
                })?
                .meta;
            let coord_binding = coord_meta
                .execution_binding
                .as_ref()
                .and_then(|b| b.decode().ok())
                .ok_or_else(|| SwarmError::new("swarm_unavailable", "missing execution binding"))?;
            let default_channel = member
                .channels
                .first()
                .cloned()
                .unwrap_or_else(|| "main".to_owned());
            let caller_allowed_channels: BTreeSet<String> =
                member.channels.iter().cloned().collect();
            Ok(SpawnContext {
                swarm_id: swarm.swarm_id,
                coord_session_id: swarm.coordinator_session_id,
                coord_meta,
                coord_binding,
                spawned_by_id: member.member_id,
                spawned_by_name: member.name,
                depth: 2,
                default_channel,
                caller_allowed_channels: Some(caller_allowed_channels),
                caller_allow_mcp: member.enable_mcp_tools,
            })
        }
    }
}

fn build_shard_specs(
    state: &AppState,
    req: &AddWorkerRequest,
    channel: &str,
) -> Result<(Vec<Option<String>>, Vec<SwarmShardSpec>), SwarmError> {
    let base_name = req.name.trim();
    let shard_tasks: Vec<Option<String>> = if let Some(tasks) = req.tasks.clone() {
        if tasks.is_empty() || tasks.len() > MAX_SHARDS_PER_ADD {
            return Err(SwarmError::new(
                "invalid_argument",
                "tasks must contain 1..=6 entries",
            ));
        }
        tasks.into_iter().map(Some).collect()
    } else if let Some(n) = req.n {
        if n == 0 || n > MAX_SHARDS_PER_ADD {
            return Err(SwarmError::new("invalid_argument", "n must be 1..=6"));
        }
        vec![None; n]
    } else {
        vec![None]
    };
    let multi = shard_tasks.len() > 1 || req.n.is_some() || req.tasks.is_some();
    let mut shards = Vec::with_capacity(shard_tasks.len());
    for (idx, shard_task) in shard_tasks.iter().enumerate() {
        let shard_name = if multi {
            format!("{base_name}-{}", idx + 1)
        } else {
            base_name.to_owned()
        };
        if !is_valid_swarm_member_name(&shard_name) {
            return Err(SwarmError::new(
                "invalid_name",
                format!("invalid swarm worker name {shard_name:?}"),
            ));
        }
        let task_id = shard_task
            .as_ref()
            .map(|_| format!("task-{:016x}", rand::random::<u64>()));
        let task_title = shard_task
            .as_ref()
            .map(|t| t.chars().take(120).collect::<String>());
        shards.push(SwarmShardSpec {
            member_id: format!("smem-{:032x}", rand::random::<u128>()),
            name: shard_name,
            session_id: state.supervisor.reserve_session_id(),
            shard_index: i32::try_from(idx).unwrap_or(0),
            channel: channel.to_owned(),
            task_title,
            task_body: shard_task.clone(),
            task_id,
        });
    }
    Ok((shard_tasks, shards))
}

fn map_admit_outcome(
    outcome: AdmitSwarmAddOutcome,
) -> Result<(Vec<SwarmMemberRecord>, bool), SwarmError> {
    match outcome {
        AdmitSwarmAddOutcome::Admitted(rows) => Ok((rows, false)),
        AdmitSwarmAddOutcome::Replayed(rows) => Ok((rows, true)),
        AdmitSwarmAddOutcome::OperationConflict => Err(SwarmError::new(
            "operation_conflict",
            "operation id used with different arguments",
        )),
        AdmitSwarmAddOutcome::SwarmNotActive => {
            Err(SwarmError::new("swarm_not_active", "swarm is not active"))
        }
        AdmitSwarmAddOutcome::WriteFenced => Err(SwarmError::new(
            "write_fenced",
            "writable workers blocked while coordinator is write-fenced",
        )),
        AdmitSwarmAddOutcome::AccountUnavailable => Err(SwarmError::new(
            "account_unavailable",
            "provider account is disabled, suspended, or revoking",
        )),
        AdmitSwarmAddOutcome::NameConflict(dup) => Err(SwarmError::new(
            "name_conflict",
            format!("live swarm member named {dup:?} already exists"),
        )),
        AdmitSwarmAddOutcome::SwarmActiveLimit => Err(SwarmError::new(
            "swarm_active_limit",
            "maximum active workers in this swarm reached",
        )),
        AdmitSwarmAddOutcome::SwarmTotalLimit => Err(SwarmError::new(
            "swarm_total_limit",
            "maximum non-killed members in this swarm reached",
        )),
        AdmitSwarmAddOutcome::MachineActiveLimit => Err(SwarmError::new(
            "machine_active_limit",
            "maximum 8 active durable children on runtime Machine reached",
        )),
        AdmitSwarmAddOutcome::MachineTotalLimit => Err(SwarmError::new(
            "machine_total_limit",
            "maximum 32 non-killed durable children on runtime Machine reached",
        )),
    }
}

#[allow(clippy::too_many_arguments)]
async fn launch_admitted_member(
    state: &Arc<AppState>,
    store: &crate::store::Store,
    ctx: &SpawnContext,
    channel: &str,
    brief: &str,
    operation_id: &str,
    idx: usize,
    member: SwarmMemberRecord,
    shard_task: Option<&str>,
    fork_text: Option<&str>,
) -> Result<SwarmMemberRecord, SwarmError> {
    let lease = state.hub.acquire_swarm_start_lease(&member.session_id);
    let prepared =
        match prepare_worker_session(state, &ctx.coord_meta, &ctx.coord_binding, &member).await {
            Ok(binding) => binding,
            Err(err) => {
                reconcile::cleanup_aborted_start(
                    state,
                    &member.member_id,
                    &member.session_id,
                    &err.message,
                )
                .await;
                drop(lease);
                return Err(err);
            }
        };
    let assignment_brief = match shard_task {
        Some(t) => format!("@{}: {brief}\n\nAssigned slice:\n{t}", member.name),
        None => format!("@{}: {brief}", member.name),
    };
    let outcome = store
        .mark_swarm_member_started(
            &member.member_id,
            &prepared.workspace.cwd,
            None,
            &assignment_brief,
            now_ms(),
        )
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
    let result = match outcome {
        StartSwarmMemberOutcome::Running(running) => {
            let _ = store
                .post_swarm_message(PostSwarmMessage {
                    swarm_id: ctx.swarm_id.clone(),
                    channel: channel.to_owned(),
                    sender_participant_id: ctx.spawned_by_id.clone(),
                    sender_name: ctx.spawned_by_name.clone(),
                    sender_kind: if ctx.depth == 1 {
                        SwarmSenderKind::Coordinator
                    } else {
                        SwarmSenderKind::Worker
                    },
                    body: assignment_brief,
                    mentions: vec![running.name.clone()],
                    target_participant_ids: Vec::new(),
                    screenshot_json: None,
                    operation_id: Some(format!("add-brief:{operation_id}:{idx}")),
                    is_non_coordinator_all_mention: false,
                    clear_held_on_targets: false,
                    now_ms: now_ms(),
                })
                .await;
            let init_prompt =
                build_worker_turn1_prompt(&running, channel, brief, shard_task, fork_text);
            state.hub.submit_automatic(
                &running.session_id,
                init_prompt,
                format!("swarm-init:{}", running.member_id),
                "swarm",
            );
            Ok(*running)
        }
        StartSwarmMemberOutcome::ParkedWaiting { member: parked, .. } => Ok(*parked),
        StartSwarmMemberOutcome::NotStarting => {
            reconcile::cleanup_aborted_start(
                state,
                &member.member_id,
                &member.session_id,
                "swarm worker was stopped before launch completed",
            )
            .await;
            Err(SwarmError::new(
                "worker_aborted",
                "swarm worker was stopped before launch completed",
            ))
        }
    };
    drop(lease);
    result
}

fn validate_write_tools_eligibility(
    state: &AppState,
    ctx: &SpawnContext,
    workspace_mode: SwarmWorkspaceMode,
    requested: Option<bool>,
) -> Result<bool, SwarmError> {
    let enable_write_tools = match workspace_mode {
        SwarmWorkspaceMode::Inherit => false,
        SwarmWorkspaceMode::Share | SwarmWorkspaceMode::Branch => requested.unwrap_or(true),
    };
    if enable_write_tools {
        if !ctx
            .coord_binding
            .workspace
            .is_isolated_for(&ctx.coord_session_id)
        {
            return Err(SwarmError::new(
                "workspace_not_isolated",
                "writable Swarm workers require an isolated Git worktree workspace",
            ));
        }
        let mode = confirmed_session_mode(&state.hub, &ctx.coord_session_id);
        if !is_unrestricted_mode(&ctx.coord_meta.provider, mode.as_deref()) {
            return Err(SwarmError::new(
                "write_fenced",
                "writable Swarm workers are blocked while coordinator is in restricted/plan mode",
            ));
        }
    }
    Ok(enable_write_tools)
}

/// Spawn one or more Swarm workers (single, `n: 1..=6`, or `tasks: [...]`).
/// Coordinator spawns depth-1 workers; depth-1 workers may spawn depth-2 helpers.
pub async fn swarm_add(
    state: &Arc<AppState>,
    caller_session_id: &str,
    operation_id: &str,
    req: AddWorkerRequest,
) -> Result<(Vec<SwarmMemberRecord>, bool), SwarmError> {
    let brief = req.brief.trim();
    if brief.is_empty() || brief.len() > MAX_BRIEF_BYTES {
        return Err(SwarmError::new(
            "invalid_argument",
            "brief must be 1..32768 bytes",
        ));
    }
    if req.n.is_some() && req.tasks.is_some() {
        return Err(SwarmError::new(
            "invalid_argument",
            "cannot specify both n and tasks",
        ));
    }
    let workspace_mode = SwarmWorkspaceMode::parse(&req.workspace).map_err(|_| {
        SwarmError::new(
            "invalid_workspace",
            "workspace must be \"inherit\", \"share\", or \"branch\"",
        )
    })?;
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let ctx = resolve_spawn_context(state, store, caller_session_id).await?;
    let channel = match req.channel.as_deref() {
        Some(raw) => validate_channel_name(raw)?,
        None => ctx.default_channel.clone(),
    };
    if let Some(allowed) = &ctx.caller_allowed_channels
        && !allowed.contains(&channel)
    {
        return Err(SwarmError::new(
            "permission_denied",
            "worker cannot spawn helpers into an unsubscribed channel",
        ));
    }
    let enable_write_tools =
        validate_write_tools_eligibility(state, &ctx, workspace_mode, req.enable_write_tools)?;
    let enable_mcp_tools = req.enable_mcp_tools.unwrap_or(false) && ctx.caller_allow_mcp;
    let validated_model =
        validate_model_against_coordinator(state, &ctx.coord_session_id, req.model.as_deref())?;
    let (shard_tasks, shards) = build_shard_specs(state, &req, &channel)?;
    let fork_info =
        if let Some(fork_target) = req.fork.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(
                resolve_and_snapshot_fork(
                    state,
                    &ctx.swarm_id,
                    &ctx.coord_session_id,
                    &ctx.spawned_by_id,
                    ctx.depth,
                    ctx.caller_allowed_channels.as_ref(),
                    fork_target,
                )
                .await?,
            )
        } else {
            None
        };
    let clear_gen = store
        .session_widget_generation(&ctx.coord_session_id)
        .await
        .unwrap_or(0);
    let args_hash = crate::managed_calls::canonical_digest(&json!({
        "name": req.name.trim(),
        "brief": brief,
        "workspace": workspace_mode.as_str(),
        "n": req.n,
        "tasks": req.tasks,
        "model": validated_model,
        "fork": req.fork,
        "channel": channel,
        "enable_write_tools": enable_write_tools,
        "enable_mcp_tools": enable_mcp_tools,
    }));
    let outcome = store
        .admit_swarm_add(AdmitSwarmAdd {
            swarm_id: ctx.swarm_id.clone(),
            coordinator_session_id: ctx.coord_session_id.clone(),
            owner_user_id: ctx
                .coord_meta
                .owner_user_id
                .clone()
                .unwrap_or_else(|| "system".to_owned()),
            provider_account_id: ctx.coord_meta.provider_account_id.as_str().to_owned(),
            runtime_machine_id: ctx.coord_meta.machine_id.clone(),
            target_machine_id: ctx.coord_binding.environment.machine_id.clone(),
            operation_id: operation_id.to_owned(),
            args_hash,
            spawned_by_id: ctx.spawned_by_id.clone(),
            spawned_by_name: ctx.spawned_by_name.clone(),
            depth: ctx.depth,
            workspace_mode,
            model: validated_model,
            enable_write_tools,
            enable_mcp_tools,
            forked_from_participant_id: fork_info.as_ref().map(|f| f.participant_id.clone()),
            forked_from_session_id: fork_info.as_ref().map(|f| f.session_id.clone()),
            forked_before_seq: fork_info.as_ref().map(|f| f.before_seq),
            fork_mode: fork_info.as_ref().map(|_| "transcript_snapshot".to_owned()),
            clear_generation: clear_gen,
            shards,
            now_ms: now_ms(),
        })
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
    let (admitted, replayed) = map_admit_outcome(outcome)?;
    if replayed {
        return Ok((admitted, true));
    }
    let fork_text = fork_info.as_ref().map(|f| f.snapshot_text.as_str());
    let mut started_members = Vec::with_capacity(admitted.len());
    for (idx, member) in admitted.into_iter().enumerate() {
        let shard_task = shard_tasks.get(idx).and_then(|t| t.as_deref());
        started_members.push(
            launch_admitted_member(
                state,
                store,
                &ctx,
                &channel,
                brief,
                operation_id,
                idx,
                member,
                shard_task,
                fork_text,
            )
            .await?,
        );
    }
    state
        .hub
        .broadcast_swarm_updated(&ctx.coord_session_id, &ctx.swarm_id);
    Ok((started_members, false))
}

struct ForkSnapshot {
    participant_id: String,
    session_id: String,
    before_seq: i64,
    snapshot_text: String,
}

async fn resolve_and_snapshot_fork(
    state: &AppState,
    swarm_id: &str,
    coord_session_id: &str,
    caller_participant_id: &str,
    spawn_depth: i16,
    caller_channels: Option<&BTreeSet<String>>,
    target_name: &str,
) -> Result<ForkSnapshot, SwarmError> {
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let (participant_id, source_session_id) = if target_name == COORDINATOR_PARTICIPANT_ID {
        if spawn_depth > 1 {
            return Err(SwarmError::new(
                "permission_denied",
                "workers cannot fork the coordinator transcript",
            ));
        }
        (
            COORDINATOR_PARTICIPANT_ID.to_owned(),
            coord_session_id.to_owned(),
        )
    } else if target_name == "self" && spawn_depth > 1 {
        let Some(m) = store
            .swarm_member_by_id(caller_participant_id)
            .await
            .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
        else {
            return Err(SwarmError::new("member_not_found", "caller member missing"));
        };
        (m.member_id, m.session_id)
    } else {
        let members = store
            .list_swarm_members(swarm_id)
            .await
            .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
        let Some(target) = members
            .into_iter()
            .find(|m| m.name == target_name && !m.state.is_terminal())
        else {
            return Err(SwarmError::new(
                "fork_target_not_found",
                format!("live swarm member {target_name:?} not found for fork"),
            ));
        };
        if let Some(allowed) = caller_channels
            && target.member_id != caller_participant_id
            && !target.channels.iter().any(|c| allowed.contains(c))
        {
            return Err(SwarmError::new(
                "permission_denied",
                "cannot fork a worker outside your visible channels",
            ));
        }
        (target.member_id, target.session_id)
    };

    let events = if let Some((evs, _, _)) = state.hub.history_page(&source_session_id, u64::MAX)
        && !evs.is_empty()
    {
        evs
    } else if let Ok((evs, _, _)) = store
        .history_page(&source_session_id, u64::MAX, FORK_HISTORY_PAGE_SIZE)
        .await
    {
        evs
    } else {
        Vec::new()
    };

    let before_seq = events
        .last()
        .map_or(0, |e| i64::try_from(e.seq).unwrap_or(i64::MAX));
    let mut lines = Vec::new();
    for env in &events {
        if let Event::Update { update } = &env.event {
            let kind = update
                .get("sessionUpdate")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            match kind {
                "user_message_chunk" | "agent_message_chunk" => {
                    if let Some(text) = update
                        .pointer("/content/text")
                        .and_then(|v| v.as_str())
                        .filter(|t| !t.trim().is_empty())
                    {
                        let speaker = if kind == "user_message_chunk" {
                            "user"
                        } else {
                            "assistant"
                        };
                        lines.push(format!("[{speaker}] {text}"));
                    }
                }
                "tool_call" | "tool_call_update" => {
                    // Redact MCP / tool output payloads so cross-channel or MCP secrets never leak.
                    if let Some(title) = update.get("title").and_then(|v| v.as_str()) {
                        lines.push(format!("[tool] {title} ([redacted tool output])"));
                    }
                }
                _ => {}
            }
        }
    }
    let mut snapshot = String::new();
    for line in lines.into_iter().rev() {
        let needed = line.len() + 1;
        if snapshot.len() + needed > MAX_FORK_SNAPSHOT_BYTES {
            break;
        }
        if snapshot.is_empty() {
            snapshot = line;
        } else {
            snapshot = format!("{line}\n{snapshot}");
        }
    }

    Ok(ForkSnapshot {
        participant_id,
        session_id: source_session_id,
        before_seq,
        snapshot_text: snapshot,
    })
}

fn build_worker_turn1_prompt(
    member: &SwarmMemberRecord,
    channel: &str,
    brief: &str,
    shard_task: Option<&str>,
    fork_snapshot: Option<&str>,
) -> String {
    let mut out = String::from("<cowboy_swarm_member>\n");
    out.push_str(&format!(
        "Swarm ID: {}\nMember name: {}\nMember ID: {}\nDepth: {}\nChannel: {}\nSpawned by: {}\n",
        member.swarm_id,
        member.name,
        member.member_id,
        member.depth,
        channel,
        member.spawned_by_name
    ));
    out.push_str(&format!(
        "Workspace mode: {} (path: {})\n",
        member.workspace_mode.as_str(),
        member.workspace_path
    ));
    if !member.enable_write_tools {
        out.push_str("Permissions: STRICT READ-ONLY (no file writes or shell mutations).\n");
    }
    out.push_str(
        "Communication rule: Always report progress, findings, or blockers on the Swarm board \
         using SwarmBoard(action: \"post\", channel, body) and @mention the recipient \
         (e.g. @coordinator or @<spawner>). Ending a turn without posting triggers a silent-turn note.\n",
    );
    out.push_str("</cowboy_swarm_member>\n\n");
    if let Some(snap) = fork_snapshot.filter(|s| !s.trim().is_empty()) {
        out.push_str("<fork_transcript_snapshot>\n");
        out.push_str(snap);
        out.push_str("\n</fork_transcript_snapshot>\n\n");
    }
    out.push_str("Assignment brief:\n");
    out.push_str(brief);
    if let Some(t) = shard_task {
        out.push_str("\n\nYour assigned slice:\n");
        out.push_str(t);
    }
    out
}

async fn prepare_worker_session(
    state: &Arc<AppState>,
    coord_meta: &SessionMeta,
    coord_binding: &BindingV1,
    member: &SwarmMemberRecord,
) -> Result<BindingV1, SwarmError> {
    let Response::RuntimePrepared { runtime: location } = state
        .machine_control
        .execution_request(
            &coord_meta.machine_id,
            Request {
                service_id: state.service_id.clone(),
                machine_id: coord_meta.machine_id.clone(),
                action: Action::PrepareRuntime {
                    session_id: member.session_id.clone(),
                },
            },
        )
        .await
        .map_err(|e| SwarmError::new("runtime_prepare_failed", e))?
    else {
        return Err(SwarmError::new(
            "runtime_prepare_failed",
            "runtime Machine could not prepare private swarm worker entry",
        ));
    };

    let intent = PreparationV1 {
        schema: 1,
        phase: "preparing".to_owned(),
        runtime: location,
        machine_id: coord_binding.environment.machine_id.clone(),
        workspace_id: coord_binding.workspace.id.clone(),
        source_path: coord_binding.workspace.source_path.clone(),
        executor_digest: coord_binding.environment.executor_digest.clone(),
    };
    intent
        .validate()
        .map_err(|e| SwarmError::new("invalid_preparation", e))?;
    let prep_binding = ExecutionBinding::from_record(
        serde_json::to_value(&intent)
            .map_err(|e| SwarmError::new("invalid_preparation", e.to_string()))?,
    );

    let ctx = crate::session_context::Context {
        workspace_base: Some(coord_meta.id.clone()),
        workspace_include_uncommitted: Some(member.workspace_mode == SwarmWorkspaceMode::Branch),
        ..Default::default()
    };
    if let Ok(val) = serde_json::to_value(&ctx) {
        state.hub.set_setting(
            format!(
                "{}{}",
                cowboy::core::settings_keys::SESSION_CONTEXT_PREFIX,
                member.session_id
            ),
            val,
        );
    }

    let ws_ref = MachineWorkspace {
        id: coord_binding.workspace.id.clone(),
        display_name: coord_meta
            .workspace_name
            .clone()
            .unwrap_or_else(|| coord_binding.workspace.id.clone()),
        canonical_path: coord_binding.workspace.source_path.clone(),
    };
    let owner = coord_meta
        .owner_user_id
        .as_deref()
        .map(|user_id| SessionOwner {
            user_id,
            username: coord_meta.owner_username.as_deref(),
        });
    let registration = state
        .supervisor
        .prepare_session_on_with_id(
            &member.session_id,
            &coord_meta.provider,
            Some(intent.runtime.cwd.clone()),
            SessionOrigin::Api,
            false,
            crate::supervisor::SessionPlacement {
                machine_id: &coord_meta.machine_id,
                workspace: Some(&ws_ref),
                execution_binding: Some(&prep_binding),
            },
            crate::supervisor::ProviderGeneration {
                account_id: Some(&coord_meta.provider_account_id),
                version: &coord_meta.provider_version,
                digest: &coord_meta.provider_generation_digest,
                auth_generation: coord_meta.provider_auth_generation,
                behavior: coord_meta.provider_behavior.as_ref(),
            },
            owner,
        )
        .map_err(|e| SwarmError::new("worker_registration_failed", e))?;

    let scheduling_gen = coord_meta.provider_auth_generation;
    super::super::provider_accounts::registration::register(
        &state.accounts,
        registration,
        scheduling_gen,
    )
    .await
    .map_err(|e| SwarmError::new("worker_registration_failed", e))?;

    let policy = SwarmLaunchPolicy {
        swarm_id: member.swarm_id.clone(),
        coordinator_session_id: coord_meta.id.clone(),
        member_id: member.member_id.clone(),
        member_name: member.name.clone(),
        depth: u8::try_from(member.depth).unwrap_or(1),
        enable_write_tools: member.enable_write_tools,
        enable_mcp_tools: member.enable_mcp_tools,
    };
    state.hub.set_swarm_identity(&member.session_id, policy);

    if let Some(model) = member.model.as_deref().filter(|m| !m.trim().is_empty()) {
        state
            .hub
            .set_config_preference(
                &member.session_id,
                "model".to_owned(),
                serde_json::Value::String(model.to_owned()),
            )
            .map_err(|e| SwarmError::new("invalid_model", e))?;
    }

    if let Some(store) = state.store.as_ref() {
        let still_starting = store
            .swarm_member_by_id(&member.member_id)
            .await
            .ok()
            .flatten()
            .is_some_and(|rec| rec.state == SwarmMemberState::Starting);
        if !still_starting {
            return Err(SwarmError::new(
                "worker_aborted",
                "swarm worker was stopped before workspace preparation started",
            ));
        }
    }

    super::super::execution::sessions::schedule(state, &member.session_id);
    await_worker_binding(state, &member.session_id).await
}

async fn await_worker_binding(state: &AppState, session_id: &str) -> Result<BindingV1, SwarmError> {
    let deadline = Instant::now() + PREPARE_OBSERVE_TIMEOUT;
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
                return Err(SwarmError::new(
                    "workspace_prepare_failed",
                    "swarm worker workspace preparation failed",
                ));
            }
        }
        if Instant::now() >= deadline {
            return Err(SwarmError::new(
                "workspace_prepare_timeout",
                "timed out waiting for swarm worker workspace preparation",
            ));
        }
        tokio::time::sleep(POLL_INTERVAL).await;
    }
}

/// Switch a waiting worker's model (or caller worker's own model for next turn).
pub async fn swarm_model(
    state: &Arc<AppState>,
    caller_session_id: &str,
    target_name: Option<&str>,
    model: &str,
) -> Result<SwarmMemberRecord, SwarmError> {
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let (swarm_id, coord_id, target_member, is_self) = match resolve_actor(state, caller_session_id)
        .await?
    {
        SwarmActor::Coordinator { session_id, .. } => {
            let swarm = store
                .active_swarm_for_coordinator(&session_id)
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
                .ok_or_else(|| SwarmError::new("swarm_not_found", "no active swarm for session"))?;
            let name = target_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    SwarmError::new("invalid_argument", "target worker name is required")
                })?;
            let members = store
                .list_swarm_members(&swarm.swarm_id)
                .await
                .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
            let target = members
                .into_iter()
                .find(|m| (m.name == name || m.member_id == name) && !m.state.is_terminal())
                .ok_or_else(|| {
                    SwarmError::new("member_not_found", "live swarm member not found")
                })?;
            (swarm.swarm_id, session_id, target, false)
        }
        SwarmActor::Worker { member, swarm } => {
            let target_spec = target_name.map(str::trim).filter(|s| !s.is_empty());
            match target_spec {
                None | Some("self") => {
                    (swarm.swarm_id, swarm.coordinator_session_id, *member, true)
                }
                Some(name) if name == member.name => {
                    (swarm.swarm_id, swarm.coordinator_session_id, *member, true)
                }
                Some(name) => {
                    let members = store
                        .list_swarm_members(&swarm.swarm_id)
                        .await
                        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
                    let target = members
                        .into_iter()
                        .find(|m| (m.name == name || m.member_id == name) && !m.state.is_terminal())
                        .ok_or_else(|| {
                            SwarmError::new("member_not_found", "live swarm member not found")
                        })?;
                    if target.spawned_by_id != member.member_id {
                        return Err(SwarmError::new(
                            "permission_denied",
                            "workers can only switch the model of themselves or helpers they spawned",
                        ));
                    }
                    (swarm.swarm_id, swarm.coordinator_session_id, target, false)
                }
            }
        }
    };

    let Some(valid_model) = validate_model_against_coordinator(state, &coord_id, Some(model))?
    else {
        return Err(SwarmError::new("invalid_model", "model cannot be empty"));
    };
    let require_waiting = !is_self;
    let updated = store
        .update_swarm_member_model(
            &swarm_id,
            &target_member.member_id,
            &valid_model,
            require_waiting,
            now_ms(),
        )
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
        .ok_or_else(|| {
            SwarmError::new(
                "member_not_waiting",
                "target worker must be waiting to change its model",
            )
        })?;
    let _ = state.hub.set_config_preference(
        &updated.session_id,
        "model".to_owned(),
        serde_json::Value::String(valid_model),
    );
    state.hub.broadcast_swarm_updated(&coord_id, &swarm_id);
    Ok(updated)
}

/// Kill one Swarm worker by name or immutable `member_id`.
/// Coordinator/Owner can kill any live worker; depth-1 worker can kill ONLY
/// helpers where `target.spawned_by_id == caller.member_id`.
pub async fn swarm_kill(
    state: &Arc<AppState>,
    caller_session_id: &str,
    target_name_or_id: &str,
) -> Result<SwarmMemberRecord, SwarmError> {
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SwarmError::new("storage_unavailable", "durable storage unavailable"))?;
    let target_key = target_name_or_id.trim();
    if target_key.is_empty() {
        return Err(SwarmError::new(
            "invalid_argument",
            "member name or id is required",
        ));
    }
    let (swarm_id, coord_id, caller_member_id) =
        match resolve_actor(state, caller_session_id).await? {
            SwarmActor::Coordinator { session_id, .. } => {
                let swarm = store
                    .latest_swarm_for_coordinator(&session_id)
                    .await
                    .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
                    .ok_or_else(|| SwarmError::new("swarm_not_found", "no swarm for session"))?;
                (swarm.swarm_id, session_id, None)
            }
            SwarmActor::Worker { member, swarm, .. } => {
                if member.depth >= 2 {
                    return Err(SwarmError::new(
                        "permission_denied",
                        "depth-2 helper workers cannot kill workers",
                    ));
                }
                (
                    swarm.swarm_id,
                    swarm.coordinator_session_id,
                    Some(member.member_id),
                )
            }
        };

    let members = store
        .list_swarm_members(&swarm_id)
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?;
    let target = members
        .into_iter()
        .find(|m| {
            (m.member_id == target_key || m.name == target_key)
                && !(m.state.is_terminal()
                    && m.cleanup_state == crate::store::swarms::SwarmCleanupState::Confirmed)
        })
        .ok_or_else(|| SwarmError::new("member_not_found", "live swarm member not found"))?;
    if let Some(caller_id) = caller_member_id
        && target.spawned_by_id != caller_id
    {
        return Err(SwarmError::new(
            "permission_denied",
            "workers can only kill helpers they spawned",
        ));
    }

    let stopping = store
        .mark_swarm_member_stopping(&swarm_id, &target.member_id, None, now_ms())
        .await
        .map_err(|e| SwarmError::new("storage_error", e.to_string()))?
        .unwrap_or(target);
    let _ = state
        .supervisor
        .send(&stopping.session_id, AgentCommand::Cancel);
    let st = Arc::clone(state);
    let m = stopping.clone();
    tokio::spawn(async move {
        reconcile::cleanup_stopping_member(&st, &m).await;
        drain_deferred_swarm_wakes(&st, &m.runtime_machine_id).await;
    });
    state.hub.broadcast_swarm_updated(&coord_id, &swarm_id);
    Ok(stopping)
}
