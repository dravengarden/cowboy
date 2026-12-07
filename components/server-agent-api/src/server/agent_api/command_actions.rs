//! Agent API surface for Target Machine background commands
//! (`docs/antigravity-d3-background-commands.md` §6.1).

use std::sync::Arc;

use cowboy_provider_sdk::PermissionBehavior;
use serde::Deserialize;
use serde_json::{Value, json};

use super::super::AppState;
use super::super::agent_api_bridge::Invocation;
use super::super::background_commands::{
    CommandError, DEFAULT_TIMEOUT_SECONDS, MAX_TIMEOUT_SECONDS, ReadResult, StartOutcome,
    StartParams, read_command, start_command, stop_command,
};
use super::super::capability_exposure::{self, Capability};
use super::{ActionError, arg_str, only_keys};
use crate::core::{Hub, SessionMeta};
use crate::machine_protocol::background_command::{MAX_READ_BYTES, MAX_READ_WAIT_MS};
use crate::store::background_commands::{BackgroundCommandRecord, BackgroundCommandState};

const MAX_COMMAND_BYTES: usize = 64 * 1024;
const DEFAULT_READ_BYTES: usize = 8 * 1024;

#[derive(Debug, Clone)]
struct TargetContext {
    target_machine_id: String,
    workspace_root: String,
    source_path: Option<String>,
}

fn success(value: Value) -> Value {
    json!({"schema": 1, "state": "ok", "value": value})
}

fn refused(code: &str, message: &str) -> Value {
    json!({"schema": 1, "state": "error", "error": {"code": code, "message": message}})
}

fn target_context(meta: &SessionMeta) -> Result<TargetContext, &'static str> {
    if meta.system || meta.closing || meta.is_orchestrated_child() {
        return Err("permission_denied");
    }
    if let Some(binding) = meta.execution_binding.as_ref() {
        if binding.managed().is_some() {
            return Err("permission_denied");
        }
        if binding.is_colocated() {
            let colocated = binding.colocated().ok_or("unavailable")?;
            if !colocated.accepts_launch(
                &meta.provider,
                &meta.id,
                &meta.provider_account_id,
                &meta.cwd,
            ) || colocated.pending.machine_id != meta.machine_id
            {
                return Err("unavailable");
            }
            return Ok(TargetContext {
                target_machine_id: colocated.pending.machine_id,
                workspace_root: colocated.workspace.cwd,
                source_path: (!colocated.workspace.source_path.is_empty())
                    .then_some(colocated.workspace.source_path),
            });
        }
        let decoded = binding.decode().map_err(|_| "unavailable")?;
        return Ok(TargetContext {
            target_machine_id: decoded.environment.machine_id,
            workspace_root: decoded.workspace.cwd,
            source_path: (!decoded.workspace.source_path.is_empty())
                .then_some(decoded.workspace.source_path),
        });
    }
    Ok(TargetContext {
        target_machine_id: meta.machine_id.clone(),
        workspace_root: meta.cwd.clone(),
        source_path: meta.workspace_source_path.clone().filter(|s| !s.is_empty()),
    })
}

fn provider_supports_commands(meta: &SessionMeta) -> bool {
    if meta.provider == "antigravity" {
        return true;
    }
    meta.provider_behavior
        .as_ref()
        .is_some_and(|b| !matches!(b.permission, PermissionBehavior::PortableV1))
}

fn confirmed_config_str(hub: &Hub, session_id: &str, config_id: &str) -> Option<String> {
    if hub.config_option_change_pending(session_id, config_id) {
        return None;
    }
    hub.persisted_config_options(session_id)?
        .as_array()?
        .iter()
        .find(|opt| opt.get("id").and_then(Value::as_str) == Some(config_id))
        .and_then(|opt| opt.get("currentValue").and_then(Value::as_str))
        .map(str::to_owned)
}

/// Enforce `PermissionBehavior` + confirmed session mode for `commands.start`
/// (`docs/antigravity-d3-background-commands.md` §6.1).
pub(super) fn permission_mode_allowed(hub: &Hub, meta: &SessionMeta) -> Result<(), &'static str> {
    let Some(info) = hub.session_info(&meta.id) else {
        return Err("permission_denied");
    };
    if info.meta.system
        || info.meta.closing
        || info.meta.trashed_at_ms.is_some()
        || info.meta.owner_user_id != meta.owner_user_id
    {
        return Err("permission_denied");
    }
    if meta
        .execution_binding
        .as_ref()
        .is_some_and(|binding| binding.managed().is_some())
    {
        return Err("permission_denied");
    }
    if meta.provider == "antigravity" {
        return match confirmed_config_str(hub, &meta.id, "mode").as_deref() {
            Some("default" | "plan") => Ok(()),
            _ => Err("permission_mode_denied"),
        };
    }
    let Some(permission) = meta.provider_behavior.as_ref().map(|b| &b.permission) else {
        return Err("permission_mode_denied");
    };
    let (config_id, required) = match permission {
        PermissionBehavior::AcpConfigFullAccessV1 => ("mode", "agent-full-access"),
        PermissionBehavior::AcpSessionModeBypassPermissionsV1 => ("mode", "bypassPermissions"),
        PermissionBehavior::AcpSessionModeYoloV1 => ("mode", "yolo"),
        PermissionBehavior::XaiSessionV1 => ("permission_mode", "always-approve"),
        PermissionBehavior::PortableV1 => return Err("permission_mode_denied"),
    };
    if confirmed_config_str(hub, &meta.id, config_id).as_deref() == Some(required) {
        Ok(())
    } else {
        Err("permission_mode_denied")
    }
}

/// Whether `cowboy_status` advertises background command support for `meta`.
/// Checked at session/facade initialization so `antigravity-acp` only exposes
/// `RunCommand`'s `background` parameter when Controller and Target Machine 57
/// are both ready.
pub(super) fn commands_ready(state: &AppState, meta: &SessionMeta) -> bool {
    if state.store.is_none() || !provider_supports_commands(meta) {
        return false;
    }
    let Ok(ctx) = target_context(meta) else {
        return false;
    };
    let Some(info) = state.hub.session_info(&meta.id) else {
        return false;
    };
    if info.meta.system || info.meta.closing || info.meta.trashed_at_ms.is_some() {
        return false;
    }
    state
        .machine_control
        .background_commands_ready(&ctx.target_machine_id)
}

fn command_view(record: &BackgroundCommandRecord) -> Value {
    json!({
        "command_id": record.command_id,
        "status": record.state.as_str(),
        "cleanup_state": record.cleanup_state.as_str(),
        "command": record.command_preview,
        "cwd": record.cwd,
        "exit_code": record.exit_code,
        "reason": record.reason,
        "output_total_bytes": record.output_total_bytes,
        "output_truncated": record.output_truncated,
        "created_at_ms": record.created_at_ms,
        "started_at_ms": record.started_at_ms,
        "deadline_ms": record.deadline_ms,
        "finished_at_ms": record.finished_at_ms,
    })
}

fn read_view(res: &ReadResult) -> Value {
    json!({
        "command_id": res.record.command_id,
        "status": res.record.state.as_str(),
        "cleanup_state": res.record.cleanup_state.as_str(),
        "exit_code": res.record.exit_code,
        "reason": res.record.reason,
        "output": res.output,
        "offset": res.next_offset,
        "total_bytes": res.total_bytes,
        "truncated": res.truncated,
        "output_evicted": res.output_evicted,
        "deadline_ms": res.record.deadline_ms,
        "finished_at_ms": res.record.finished_at_ms,
    })
}

fn map_command_error(err: CommandError) -> Result<Value, &'static str> {
    match err {
        CommandError::Refused { code, message } => {
            let message = if matches!(
                code.as_str(),
                "storage_error" | "environment_error" | "spawn_failed"
            ) {
                super::errors::action_hint("commands.start", &code)
            } else {
                message
            };
            Ok(refused(&code, &message))
        }
        CommandError::Uncertain { .. } => Ok(refused(
            "outcome_unknown",
            &super::errors::action_hint("commands.start", "outcome_unknown"),
        )),
        CommandError::Internal(_) => Err("unavailable"),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StartInput {
    command: String,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    timeout_seconds: Option<u64>,
}

pub(super) async fn execute_start(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
    invocation: &Invocation,
) -> Result<Value, ActionError> {
    if !capability_exposure::policy(state, meta).commands {
        let (code, message) = capability_exposure::refusal(Capability::Commands, meta);
        return Ok(refused(code, message));
    }
    let input: StartInput = serde_json::from_value(args).map_err(ActionError::from)?;
    if input.command.trim().is_empty() || input.command.len() > MAX_COMMAND_BYTES {
        return Ok(refused(
            "invalid_argument",
            "command must be non-empty text up to 64 KiB",
        ));
    }
    let timeout_seconds = input.timeout_seconds.unwrap_or(DEFAULT_TIMEOUT_SECONDS);
    if !(1..=MAX_TIMEOUT_SECONDS).contains(&timeout_seconds) {
        return Ok(refused(
            "invalid_argument",
            "timeout_seconds must be between 1 and 14400",
        ));
    }
    let ctx = target_context(meta)?;
    if let Err(code) = permission_mode_allowed(&state.hub, meta) {
        return Ok(refused(
            code,
            "session permission mode does not permit background commands",
        ));
    }
    let owner_user_id = meta
        .owner_user_id
        .as_deref()
        .ok_or("permission_denied")?
        .to_owned();
    if state.hub.clear_epoch(&meta.id) != invocation.clear_epoch {
        return Ok(refused(
            "session_cleared",
            "session transcript was cleared; retry if still needed",
        ));
    }
    if let Some(worker) = super::super::managed_calls::current_worker(state, &meta.id)
        && !state.managed_calls.cleared_workers.admits(
            &meta.id,
            &worker,
            &state.hub.cleared_workers(&meta.id),
        )
    {
        return Err("permission_denied".into());
    }
    let store = state.store.as_ref().ok_or("unavailable")?;
    let expected_clear_generation = store
        .session_widget_generation(&meta.id)
        .await
        .map_err(|_| "unavailable")?;
    if state.hub.clear_epoch(&meta.id) != invocation.clear_epoch {
        return Ok(refused(
            "session_cleared",
            "session transcript was cleared; retry if still needed",
        ));
    }
    let params = StartParams {
        session_id: meta.id.clone(),
        owner_user_id,
        provider_account_id: meta.provider_account_id.as_str().to_owned(),
        target_machine_id: ctx.target_machine_id,
        workspace_root: ctx.workspace_root,
        source_path: ctx.source_path,
        operation_id: operation.to_owned(),
        command: input.command,
        cwd: input.cwd,
        timeout_seconds,
        expected_clear_generation: Some(expected_clear_generation),
    };
    match start_command(state, params).await {
        Ok(StartOutcome::Running(rec)) => Ok(success(json!({
            "command_id": rec.command_id,
            "status": rec.state.as_str(),
            "deadline_ms": rec.deadline_ms,
            "notice_armed": true,
            "replayed": false,
        }))),
        Ok(StartOutcome::Replayed(rec)) => Ok(success(json!({
            "command_id": rec.command_id,
            "status": rec.state.as_str(),
            "deadline_ms": rec.deadline_ms,
            "notice_armed": !rec.state.is_terminal(),
            "replayed": true,
        }))),
        Ok(StartOutcome::Uncertain {
            command_id,
            operation_id,
        }) => Ok(json!({
            "schema": 1,
            "state": "error",
            "error": {
                "code": "outcome_unknown",
                "message": "background command start confirmation timed out; check cowboy_receipt({domain:\"commands\",operation})"
            },
            "command_id": command_id,
            "operation": operation_id,
        })),
        Err(err) => map_command_error(err).map_err(Into::into),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StopInput {
    command_id: String,
    #[serde(default)]
    reason: Option<String>,
}

pub(super) async fn execute_stop(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, ActionError> {
    let _ = target_context(meta)?;
    let input: StopInput = serde_json::from_value(args).map_err(ActionError::from)?;
    if !crate::managed_calls::valid_id(&input.command_id) {
        return Err(ActionError::argument("command_id must be an id string"));
    }
    let reason = input
        .reason
        .as_deref()
        .filter(|r| !r.trim().is_empty())
        .unwrap_or("stopped_by_caller");
    match stop_command(state, &meta.id, &input.command_id, reason).await {
        Ok(rec) => Ok(success(command_view(&rec))),
        Err(err) => map_command_error(err).map_err(Into::into),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExecuteReadInput {
    command_id: String,
    #[serde(default)]
    offset: Option<u64>,
    #[serde(default)]
    max_bytes: Option<usize>,
    #[serde(default)]
    wait_seconds: Option<u64>,
    #[serde(default)]
    wait_ms: Option<u64>,
}

/// Explicit post-terminal/long-poll read over `cowboy_execute` (no `operation`
/// required). Withdraws any still-enqueued completion notice as `result_read`.
pub(super) async fn execute_read(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, ActionError> {
    let _ = target_context(meta)?;
    let input: ExecuteReadInput = serde_json::from_value(args).map_err(ActionError::from)?;
    if !crate::managed_calls::valid_id(&input.command_id) {
        return Err(ActionError::argument("command_id must be an id string"));
    }
    if input.wait_seconds.is_some() && input.wait_ms.is_some() {
        return Ok(refused(
            "invalid_argument",
            "pass wait_seconds or wait_ms, not both",
        ));
    }
    let wait_ms = if let Some(secs) = input.wait_seconds {
        secs.saturating_mul(1000).min(MAX_READ_WAIT_MS)
    } else {
        input.wait_ms.unwrap_or(0).min(MAX_READ_WAIT_MS)
    };
    let max_bytes = input
        .max_bytes
        .unwrap_or(MAX_READ_BYTES)
        .clamp(1, MAX_READ_BYTES);
    match read_command(
        state,
        &meta.id,
        &input.command_id,
        input.offset.unwrap_or(0),
        max_bytes,
        wait_ms,
        true,
    )
    .await
    {
        Ok(res) => Ok(success(read_view(&res))),
        Err(err) => map_command_error(err).map_err(Into::into),
    }
}

pub(super) async fn receipt(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    operation: &str,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    let record = store
        .background_command_by_operation(&meta.id, operation)
        .await
        .map_err(|_| "unavailable")?;
    Ok(success(match record {
        Some(rec) => json!({
            "status": "committed",
            "command": command_view(&rec),
        }),
        None => json!({"status": "unknown"}),
    }))
}

pub(super) async fn read_list(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
) -> Result<Value, String> {
    only_keys(args, &["state", "limit"])?;
    let store = state.store.as_ref().ok_or("unavailable")?;
    let state_filter = match args.get("state") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => {
            Some(BackgroundCommandState::parse(s).map_err(|_| "invalid_argument".to_owned())?)
        }
        Some(_) => return Err("invalid_argument".into()),
    };
    let limit = match args.get("limit") {
        None | Some(Value::Null) => 50,
        Some(v) => {
            let n = v.as_i64().ok_or("invalid_argument")?;
            if !(1..=200).contains(&n) {
                return Err("invalid_argument".into());
            }
            n
        }
    };
    let records = store
        .list_background_commands(&meta.id, state_filter, limit)
        .await
        .map_err(|_| "unavailable".to_owned())?;
    Ok(json!({
        "commands": records.iter().map(command_view).collect::<Vec<_>>(),
    }))
}

/// Strictly read-only, side-effect-free command read for `cowboy_read`
/// (`withdraw_notice = false`, `wait_ms = 0`).
pub(super) async fn read_one(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
) -> Result<Value, String> {
    only_keys(args, &["command_id", "offset", "max_bytes"])?;
    let command_id = arg_str(args, "command_id")?;
    if !crate::managed_calls::valid_id(command_id) {
        return Err("invalid_argument".into());
    }
    let offset = match args.get("offset") {
        None | Some(Value::Null) => 0,
        Some(v) => v.as_u64().ok_or("invalid_argument")?,
    };
    let max_bytes = match args.get("max_bytes") {
        None | Some(Value::Null) => DEFAULT_READ_BYTES,
        Some(v) => {
            let n = v.as_u64().ok_or("invalid_argument")?;
            usize::try_from(n)
                .unwrap_or(MAX_READ_BYTES)
                .clamp(1, MAX_READ_BYTES)
        }
    };
    match read_command(state, &meta.id, command_id, offset, max_bytes, 0, false).await {
        Ok(res) => Ok(read_view(&res)),
        Err(CommandError::Refused { code, .. }) => Err(code),
        Err(CommandError::Uncertain { .. }) => Err("outcome_unknown".into()),
        Err(CommandError::Internal(_)) => Err("unavailable".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{Hub, SessionOrigin, SessionRegistration};
    use cowboy_provider_sdk::{
        ConfigurationBehavior, ManagedRuntimeProfile, ProviderBehaviorContract, SessionBehavior,
        TurnEndBehavior,
    };

    fn behavior(permission: PermissionBehavior) -> ProviderBehaviorContract {
        ProviderBehaviorContract {
            schema_version: 1,
            permission,
            session: SessionBehavior::PortableV1,
            turn_end: TurnEndBehavior::PortableV1,
            configuration: ConfigurationBehavior::PortableV1,
            default_preferences: Default::default(),
            error_rules: Default::default(),
            execution: Default::default(),
        }
    }

    fn register(
        hub: &Hub,
        id: &str,
        provider: &str,
        permission: Option<PermissionBehavior>,
        managed: bool,
    ) -> SessionMeta {
        let execution_binding = if managed {
            let child = crate::execution_environment::ManagedChildV1 {
                schema: 1,
                phase: "managed_child".into(),
                session_id: id.into(),
                parent_session_id: "parent-1".into(),
                machine_id: "hawk".into(),
                workspace_id: "project".into(),
                cwd: "/tmp/work".into(),
                profile: ManagedRuntimeProfile::ReadOnlyV1,
            };
            Some(crate::execution_environment::ExecutionBinding::from_record(
                serde_json::to_value(child).unwrap(),
            ))
        } else {
            None
        };
        hub.create_session(SessionRegistration {
            id: id.into(),
            provider: provider.into(),
            provider_version: "0.2.52".into(),
            provider_generation_digest: "sha256:test".into(),
            provider_account_id: crate::provider_account::ProviderAccountId::default(),
            provider_auth_generation: None,
            provider_behavior: permission.map(behavior),
            machine_id: "hawk".into(),
            workspace_id: None,
            workspace_name: None,
            workspace_source_path: None,
            execution_binding,
            cwd: "/tmp/work".into(),
            title: String::new(),
            origin: SessionOrigin::Web,
            system: false,
            owner_user_id: Some("owner".into()),
            owner_username: None,
        });
        hub.session_info(id).unwrap().meta
    }

    #[test]
    fn permission_mode_gate_enforces_confirmed_modes_and_rejects_managed_children() {
        let hub = Hub::new();
        // Antigravity requires confirmed "default" or "plan".
        let ag = register(
            &hub,
            "s-ag",
            "antigravity",
            Some(PermissionBehavior::PortableV1),
            false,
        );
        assert_eq!(
            permission_mode_allowed(&hub, &ag),
            Err("permission_mode_denied")
        );
        hub.set_config_options("s-ag", json!([{"id": "mode", "currentValue": "default"}]));
        assert_eq!(permission_mode_allowed(&hub, &ag), Ok(()));
        hub.set_config_options("s-ag", json!([{"id": "mode", "currentValue": "plan"}]));
        assert_eq!(permission_mode_allowed(&hub, &ag), Ok(()));
        hub.set_config_options("s-ag", json!([{"id": "mode", "currentValue": "other"}]));
        assert_eq!(
            permission_mode_allowed(&hub, &ag),
            Err("permission_mode_denied")
        );

        // Codex AcpConfigFullAccessV1 requires agent-full-access.
        let codex = register(
            &hub,
            "s-codex",
            "codex",
            Some(PermissionBehavior::AcpConfigFullAccessV1),
            false,
        );
        hub.set_config_options("s-codex", json!([{"id": "mode", "currentValue": "auto"}]));
        assert_eq!(
            permission_mode_allowed(&hub, &codex),
            Err("permission_mode_denied")
        );
        hub.set_config_options(
            "s-codex",
            json!([{"id": "mode", "currentValue": "agent-full-access"}]),
        );
        assert_eq!(permission_mode_allowed(&hub, &codex), Ok(()));

        // Claude AcpSessionModeBypassPermissionsV1 requires bypassPermissions.
        let claude = register(
            &hub,
            "s-claude",
            "claude",
            Some(PermissionBehavior::AcpSessionModeBypassPermissionsV1),
            false,
        );
        hub.set_config_options(
            "s-claude",
            json!([{"id": "mode", "currentValue": "bypassPermissions"}]),
        );
        assert_eq!(permission_mode_allowed(&hub, &claude), Ok(()));

        // Gemini AcpSessionModeYoloV1 requires yolo.
        let gemini = register(
            &hub,
            "s-gemini",
            "gemini",
            Some(PermissionBehavior::AcpSessionModeYoloV1),
            false,
        );
        hub.set_config_options("s-gemini", json!([{"id": "mode", "currentValue": "yolo"}]));
        assert_eq!(permission_mode_allowed(&hub, &gemini), Ok(()));

        // xAI XaiSessionV1 requires permission_mode == always-approve.
        let xai = register(
            &hub,
            "s-xai",
            "xai",
            Some(PermissionBehavior::XaiSessionV1),
            false,
        );
        hub.set_config_options(
            "s-xai",
            json!([{"id": "permission_mode", "currentValue": "always-approve"}]),
        );
        assert_eq!(permission_mode_allowed(&hub, &xai), Ok(()));

        // Other PortableV1 providers are refused.
        let other = register(
            &hub,
            "s-other",
            "other",
            Some(PermissionBehavior::PortableV1),
            false,
        );
        hub.set_config_options(
            "s-other",
            json!([{"id": "mode", "currentValue": "default"}]),
        );
        assert_eq!(
            permission_mode_allowed(&hub, &other),
            Err("permission_mode_denied")
        );

        // Provider support is independent of exposure. A permitted override
        // still needs the Provider's confirmed permission contract.
        let claude_code = register(
            &hub,
            "s-claude-code",
            "claude-code",
            Some(PermissionBehavior::AcpSessionModeBypassPermissionsV1),
            false,
        );
        assert!(provider_supports_commands(&codex));
        assert!(provider_supports_commands(&claude_code));
        assert!(provider_supports_commands(&ag));
        assert!(provider_supports_commands(&xai));
        assert!(!provider_supports_commands(&other));

        // Managed children are refused even with Antigravity default mode.
        let child = register(
            &hub,
            "s-child",
            "antigravity",
            Some(PermissionBehavior::PortableV1),
            true,
        );
        hub.set_config_options(
            "s-child",
            json!([{"id": "mode", "currentValue": "default"}]),
        );
        assert_eq!(
            permission_mode_allowed(&hub, &child),
            Err("permission_denied")
        );
    }

    #[tokio::test]
    async fn capability_exposure_command_defaults_and_existing_records() {
        use crate::server::capability_exposure::test_support::Fixture;
        use crate::store::background_commands::{
            AdmitBackgroundCommand, AdmitBackgroundCommandOutcome, BackgroundCleanupState,
            SettleBackgroundCommand,
        };
        let fixture = Fixture::new(Arc::new(crate::server::agent_api::Bridge)).await;
        let state = &fixture.state;
        for provider in ["grok", "xai"] {
            let meta = register(
                &state.hub,
                provider,
                provider,
                Some(PermissionBehavior::XaiSessionV1),
                false,
            );
            assert!(provider_supports_commands(&meta));
            assert!(!capability_exposure::policy(state, &meta).commands);
        }
        let meta = fixture.add("commands-parent", "codex", false).await;
        let invocation = Invocation {
            clear_epoch: None,
            grant_id: "grant".into(),
            worker_epoch: None,
            peer_wait_ms: 0,
            peer_wait_supported: false,
        };
        let start = execute_start(
            state,
            &meta,
            json!({"command":"echo hello"}),
            "new",
            &invocation,
        )
        .await
        .unwrap();
        assert_eq!(
            start,
            refused(
                "native_background_preferred",
                "Use your native exec_command tool (poll it with write_stdin) for background shell commands."
            )
        );

        let store = state.store.as_ref().unwrap();
        assert!(matches!(
            store
                .admit_background_command(AdmitBackgroundCommand {
                    command_id: "bg-existing".into(),
                    session_id: meta.id.clone(),
                    owner_user_id: meta.owner_user_id.clone().unwrap(),
                    provider_account_id: String::new(),
                    target_machine_id: "hawk".into(),
                    operation_id: "old".into(),
                    args_hash: "hash".into(),
                    expected_clear_generation: Some(0),
                    command_preview: "echo hello".into(),
                    cwd: meta.cwd.clone(),
                    deadline_ms: 2_000_000,
                    now_ms: 1_000_000,
                })
                .await
                .unwrap(),
            AdmitBackgroundCommandOutcome::Admitted(_)
        ));
        store
            .settle_background_command(SettleBackgroundCommand {
                command_id: "bg-existing".into(),
                state: BackgroundCommandState::Completed,
                cleanup_state: BackgroundCleanupState::Confirmed,
                exit_code: Some(0),
                reason: None,
                output_preview: Some("hello".into()),
                output_total_bytes: 5,
                output_truncated: false,
                finished_at_ms: 1_001_000,
                now_ms: 1_001_000,
                enqueue_notice: false,
                notice_text: None,
            })
            .await
            .unwrap()
            .unwrap();
        let list = read_list(state, &meta, &json!({})).await.unwrap();
        assert_eq!(list["commands"][0]["command_id"], "bg-existing");
        let read = read_one(state, &meta, &json!({"command_id":"bg-existing"}))
            .await
            .unwrap();
        assert_eq!(read["output"], "hello");
        let stop = execute_stop(state, &meta, json!({"command_id":"bg-existing"}))
            .await
            .unwrap();
        assert_eq!(stop["state"], "ok");
        assert_eq!(stop["value"]["status"], "completed");
    }

    #[tokio::test]
    async fn capability_exposure_status_omits_disabled_and_unready_capabilities() {
        use crate::machine_protocol::background_command::Capability as CommandCapability;
        use crate::server::capability_exposure::test_support::Fixture;
        let fixture = Fixture::new(Arc::new(crate::server::agent_api::Bridge)).await;
        let state = &fixture.state;
        let ag = fixture.add("ag-remote", "antigravity", true).await;
        let native = fixture.add("codex-native", "codex", false).await;
        let grant = crate::managed_calls::protocol::Grant {
            grant_id: "grant".into(),
            parent_session_id: ag.id.clone(),
            agent_api: true,
            agent_actions: true,
            mcp: false,
        };
        let status = |meta| crate::server::agent_api::status(state, meta, &grant);
        let unavailable = status(&ag);
        for absent in ["commands", "swarm", "workflows", "orchestrator_accepted"] {
            assert!(unavailable.get(absent).is_none(), "{absent}");
        }
        assert_eq!(
            unavailable["subagents"],
            json!({"enabled":true,"worktrees":false})
        );
        let (hawk_tx, _hawk_rx) = tokio::sync::mpsc::unbounded_channel();
        let (ovh_tx, _ovh_rx) = tokio::sync::mpsc::unbounded_channel();
        let hawk =
            state
                .machine_control
                .install("hawk".into(), "hawk-epoch".into(), true, 63, hawk_tx);
        state
            .machine_control
            .install("ovh".into(), "ovh-epoch".into(), false, 63, ovh_tx);
        state.machine_control.set_background_commands_capability(
            &hawk,
            Some(CommandCapability {
                ready: true,
                max_concurrent: 2,
                detail: None,
            }),
        );
        let remote = status(&ag);
        assert_eq!(remote["commands"], json!({"enabled":true}));
        assert_eq!(
            remote["subagents"],
            json!({"enabled":true,"worktrees":true})
        );
        assert!(remote.get("swarm").is_none());
        assert!(remote.get("workflows").is_none());
        let codex = status(&native);
        for absent in [
            "commands",
            "subagents",
            "swarm",
            "workflows",
            "orchestrator_accepted",
        ] {
            assert!(codex.get(absent).is_none(), "{absent}");
        }
        state.hub.set_setting(
            format!(
                "{}{}",
                crate::core::settings_keys::SESSION_CAPABILITIES_PREFIX,
                ag.id
            ),
            json!({"schema":1,"revision":1,"commands":false,"subagents":false,"swarm":true}),
        );
        let overridden = status(&ag);
        assert!(overridden.get("commands").is_none());
        assert!(overridden.get("subagents").is_none());
        assert_eq!(overridden["swarm"], json!({"enabled":true}));
    }

    #[test]
    fn target_context_accepts_finalized_colocated_and_rejects_pending() {
        let account: crate::provider_account::ProviderAccountId =
            "5f5f8e08-c104-4982-be58-717f0be79f01".parse().unwrap();
        let pending = crate::execution_environment::ColocatedPendingV1 {
            schema: 1,
            phase: crate::execution_environment::COLOCATED_PENDING_PHASE.into(),
            preparation_id: "prep-1".into(),
            session_id: "colocated-cmd".into(),
            machine_id: "hawk".into(),
            workspace_id: "columbus".into(),
            source_path: "/source/columbus".into(),
            account_id: account.clone(),
            base_session_id: None,
            include_uncommitted: None,
        };
        let finalized = pending
            .finalize(
                crate::execution_environment::WorkspaceLocation {
                    id: "columbus".into(),
                    worktree_id: "colocated-cmd".into(),
                    source_path: "/source/columbus".into(),
                    cwd: "/worktrees/colocated-cmd".into(),
                },
                "incarnation-1".into(),
            )
            .unwrap();
        let hub = Hub::new();
        hub.create_session(crate::core::SessionRegistration {
            id: "colocated-cmd".into(),
            provider: "antigravity".into(),
            provider_account_id: account,
            provider_version: "0.2.74".into(),
            provider_generation_digest: "sha256:gen".into(),
            provider_auth_generation: Some(17),
            provider_behavior: None,
            machine_id: "hawk".into(),
            workspace_id: Some("columbus".into()),
            workspace_name: None,
            workspace_source_path: Some("/source/columbus".into()),
            execution_binding: Some(crate::execution_environment::ExecutionBinding::from_record(
                serde_json::to_value(&pending).unwrap(),
            )),
            cwd: "/source/columbus".into(),
            title: "Colocated".into(),
            origin: crate::core::SessionOrigin::Web,
            system: false,
            owner_user_id: Some("owner".into()),
            owner_username: None,
        });
        let mut meta = hub.session_info("colocated-cmd").unwrap().meta;
        assert!(target_context(&meta).is_err());

        meta.cwd = "/worktrees/colocated-cmd".into();
        meta.execution_binding = Some(crate::execution_environment::ExecutionBinding::from_record(
            serde_json::to_value(&finalized).unwrap(),
        ));
        let ctx = target_context(&meta).unwrap();
        assert_eq!(ctx.target_machine_id, "hawk");
        assert_eq!(ctx.workspace_root, "/worktrees/colocated-cmd");
        assert_eq!(ctx.source_path.as_deref(), Some("/source/columbus"));
    }
}
