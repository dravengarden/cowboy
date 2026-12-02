//! Cowboy MCP `automations` domain and closed `automation_run` grant
//! enforcement (`docs/automations.md` §4.4, §6).
//!
//! Default-deny policy for sessions with `ExecutionBinding::automation_run()`:
//! - `cowboy_read`: denied unless explicitly granted via the approved revision's
//!   `agent.cowboy_read_scopes` (`"session"`, `"models"`, `"usage"`, `"machines"`)
//!   or `api.help("automations")`.
//! - `cowboy_execute`: denied except `automations.report_outcome` (bound to own
//!   `run_id` + `active_turn_id`) and `receipts.get(domain = "automations")`.
//!
//! Ordinary sessions may inspect Automations, validate specs, stage
//! `pending_approval` revisions (never auto-approve), pause, trigger same-Machine
//! `run_now` (rate-limited), and `mark_seen`.

use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};

use super::super::AppState;
use super::super::automations::{ServicePolicy, api, now_ms};
use super::actions::document_owner;
use crate::automations::spec::AutomationSpecV1;
use crate::automations::{AutomationOutcomeV1, sha256_prefixed};
use crate::core::SessionMeta;
use crate::execution_environment::AutomationRunV1;

fn automation_run_binding(meta: &SessionMeta) -> Option<AutomationRunV1> {
    meta.execution_binding
        .as_ref()
        .and_then(|b| b.automation_run())
}

/// Default-deny `cowboy_read` gate for `automation_run` sessions.
/// Returns `Ok(())` for ordinary sessions or when the requested read op is
/// explicitly granted by the approved revision's `cowboy_read_scopes`.
pub(super) async fn enforce_read_scope(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    op: &str,
    args: &Value,
) -> Result<(), String> {
    let Some(binding) = automation_run_binding(meta) else {
        return Ok(());
    };
    if op == "api.help" {
        let topic = args.get("topic").and_then(Value::as_str).unwrap_or("");
        if topic == "automations" || topic.starts_with("automations.") {
            return Ok(());
        }
    }
    let Some(store) = state.store.as_ref() else {
        return Err("automation_scope_denied".to_owned());
    };
    let revision = store
        .get_automation_revision(&binding.revision_id)
        .await
        .map_err(|_| "automation_scope_denied".to_owned())?
        .ok_or_else(|| "automation_scope_denied".to_owned())?;
    let spec: AutomationSpecV1 = serde_json::from_str(&revision.canonical_config_json)
        .map_err(|_| "automation_scope_denied".to_owned())?;

    let allowed = match op {
        "api.help" => {
            let topic = args.get("topic").and_then(Value::as_str).unwrap_or("");
            (topic == "models" || topic.starts_with("models."))
                && spec.agent.cowboy_read_scopes.iter().any(|s| s == "models")
        }
        "session.info" | "session.usage" | "session.events" | "session.history" => {
            spec.agent.cowboy_read_scopes.iter().any(|s| s == "session")
        }
        "accounts.usage" => {
            spec.agent.cowboy_read_scopes.iter().any(|s| s == "usage")
                && revision.provider_account_id.as_deref()
                    == args.get("account_id").and_then(Value::as_str)
        }
        "machines.read" => {
            let requested = args
                .get("id")
                .or_else(|| args.get("machine"))
                .or_else(|| args.get("machine_id"))
                .and_then(Value::as_str);
            spec.agent
                .cowboy_read_scopes
                .iter()
                .any(|s| s == "machines")
                && requested.is_some_and(|m| {
                    m == binding.execution_machine_id || m == binding.runtime_machine_id
                })
        }
        _ => false,
    };
    if allowed {
        Ok(())
    } else {
        Err("automation_scope_denied".to_owned())
    }
}

/// Default-deny `cowboy_execute` gate for `automation_run` sessions.
pub(super) fn enforce_action_scope(
    meta: &SessionMeta,
    action: &str,
    args: &Value,
) -> Result<(), &'static str> {
    if automation_run_binding(meta).is_none() {
        return Ok(());
    }
    let allowed = action == "automations.report_outcome"
        || (action == "receipts.get"
            && args.get("domain").and_then(Value::as_str) == Some("automations"));
    if allowed {
        Ok(())
    } else {
        Err("automation_scope_denied")
    }
}

/// Read operations for `cowboy.automations.*`.
pub(super) async fn read(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    op: &str,
    args: &Value,
) -> Result<Value, String> {
    let owner = meta
        .owner_user_id
        .as_deref()
        .ok_or_else(|| "permission_denied".to_owned())?;
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| "unavailable".to_owned())?;
    match op {
        "automations.list" => {
            let include_archived = args
                .get("include_archived")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let policy = ServicePolicy::from_state(state);
            let list = store
                .list_automations(owner, include_archived)
                .await
                .map_err(|_| "unavailable".to_owned())?;
            Ok(json!({
                "enabled": policy.enabled,
                "colocated_trusted_unattended_enabled": state.allow_colocated_trusted_unattended,
                "automations": list,
            }))
        }
        "automations.get" => {
            let id = args
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| "invalid_argument: id is required".to_owned())?;
            let auto = store
                .get_automation(owner, id)
                .await
                .map_err(|_| "unavailable".to_owned())?
                .ok_or_else(|| "not_found".to_owned())?;
            let active_revision = match auto.active_revision_id.as_deref() {
                Some(rev_id) => store.get_automation_revision(rev_id).await.ok().flatten(),
                None => None,
            };
            let pending_revision = match auto.pending_revision_id.as_deref() {
                Some(rev_id) => store.get_automation_revision(rev_id).await.ok().flatten(),
                None => None,
            };
            let recent_runs = store
                .list_automation_runs(&auto.id, 10)
                .await
                .unwrap_or_default();
            Ok(json!({
                "automation": auto,
                "active_revision": active_revision,
                "pending_revision": pending_revision,
                "recent_runs": recent_runs,
            }))
        }
        "automations.runs" => {
            let id = args
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| "invalid_argument: id is required".to_owned())?;
            let limit = args.get("limit").and_then(Value::as_i64).unwrap_or(20);
            let auto = store
                .get_automation(owner, id)
                .await
                .map_err(|_| "unavailable".to_owned())?
                .ok_or_else(|| "not_found".to_owned())?;
            let runs = store
                .list_automation_runs(&auto.id, limit)
                .await
                .map_err(|_| "unavailable".to_owned())?;
            Ok(json!({ "automation_id": auto.id, "runs": runs }))
        }
        "automations.run_detail" => {
            let run_id = args
                .get("run_id")
                .and_then(Value::as_str)
                .ok_or_else(|| "invalid_argument: run_id is required".to_owned())?;
            let run = store
                .get_automation_run(run_id)
                .await
                .map_err(|_| "unavailable".to_owned())?
                .filter(|r| r.owner_user_id == owner)
                .ok_or_else(|| "not_found".to_owned())?;
            Ok(json!({ "run": run }))
        }
        "automations.triage" => {
            let limit = args.get("limit").and_then(Value::as_i64).unwrap_or(25);
            let items = store
                .list_automation_triage_runs(owner, limit)
                .await
                .map_err(|_| "unavailable".to_owned())?;
            Ok(json!({ "items": items, "unread_count": items.len() }))
        }
        _ => Err("unknown_operation".to_owned()),
    }
}

/// Read-only `automations.check` action (no operation ID required).
pub(super) fn execute_check(state: &Arc<AppState>, args: Value) -> Result<Value, &'static str> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct CheckInput {
        spec: AutomationSpecV1,
    }
    let input: CheckInput = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    let policy = ServicePolicy::from_state(state);
    let diags = input.spec.validate(policy.validation_policy());
    Ok(json!({
        "schema": 1,
        "state": "ok",
        "value": {
            "valid": diags.is_empty(),
            "diagnostics": diags,
        }
    }))
}

/// Mutating `automations.*` actions (require validated `operation` ID).
pub(super) async fn execute(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    action: &str,
    args: Value,
    operation: &str,
) -> Result<Value, &'static str> {
    if action == "automations.report_outcome" {
        return execute_report_outcome(state, meta, args).await;
    }
    let owner = document_owner(&state.hub, state.store.as_ref(), meta).await?;
    let scoped_op = format!("mcp:{}:{operation}", meta.id);
    match action {
        "automations.stage" => execute_stage(state, &owner, &meta.id, args, scoped_op).await,
        "automations.pause" => {
            #[derive(Deserialize)]
            #[serde(deny_unknown_fields)]
            struct PauseInput {
                automation: String,
            }
            let input: PauseInput = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
            let (auto, replayed) = api::pause_inner(state, &owner, &input.automation, &scoped_op)
                .await
                .map_err(|(_, code, _)| code)?;
            Ok(json!({
                "schema": 1,
                "state": "ok",
                "value": { "status": "committed", "replayed": replayed, "automation": auto }
            }))
        }
        "automations.run_now" => {
            #[derive(Deserialize)]
            #[serde(deny_unknown_fields)]
            struct RunNowInput {
                automation: String,
            }
            let input: RunNowInput =
                serde_json::from_value(args).map_err(|_| "invalid_argument")?;
            let caller_machine = caller_execution_machine(meta);
            let value = api::run_now_inner(
                state,
                &owner,
                &input.automation,
                &scoped_op,
                Some(caller_machine.as_str()),
            )
            .await
            .map_err(|(_, code, _)| code)?;
            Ok(json!({ "schema": 1, "state": "ok", "value": value }))
        }
        "automations.mark_seen" => {
            #[derive(Deserialize)]
            #[serde(deny_unknown_fields)]
            struct MarkSeenInput {
                automation: String,
                run_id: String,
            }
            let input: MarkSeenInput =
                serde_json::from_value(args).map_err(|_| "invalid_argument")?;
            let run = api::mark_seen_inner(state, &owner, &input.automation, &input.run_id)
                .await
                .map_err(|(_, code, _)| code)?;
            Ok(json!({ "schema": 1, "state": "ok", "value": { "run": run } }))
        }
        _ => Err("unknown_operation"),
    }
}

async fn execute_stage(
    state: &Arc<AppState>,
    owner: &str,
    session_id: &str,
    args: Value,
    scoped_op: String,
) -> Result<Value, &'static str> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct McpStageInput {
        #[serde(default)]
        automation: Option<String>,
        spec: AutomationSpecV1,
        prompt_text: String,
        #[serde(default)]
        files: std::collections::BTreeMap<String, String>,
        #[serde(default)]
        runtime_machine_id: Option<String>,
        #[serde(default)]
        workspace_id: Option<String>,
        #[serde(default)]
        workspace_canonical_path: Option<String>,
    }
    let input: McpStageInput = serde_json::from_value(args).map_err(|_| "invalid_argument")?;
    let target = input.automation.unwrap_or_else(|| input.spec.slug.clone());
    let req = api::StageRequest {
        operation_id: scoped_op,
        slug: Some(input.spec.slug.clone()),
        spec: input.spec,
        prompt_text: input.prompt_text,
        files: input.files,
        pinned_files: Default::default(),
        definition_digest: None,
        context_tree_digest: None,
        canonical_config_json: None,
        bundle_bytes: None,
        runtime_machine_id: input.runtime_machine_id,
        workspace_id: input.workspace_id,
        workspace_canonical_path: input.workspace_canonical_path,
    };
    let result = api::stage_inner(state, owner, &target, req, Some(session_id.to_owned()))
        .await
        .map_err(|(_, code, _)| code)?;
    Ok(json!({
        "schema": 1,
        "state": "ok",
        "value": {
            "status": "pending_approval",
            "automation_id": result.automation.id,
            "revision_id": result.revision.id,
            "definition_digest": result.revision.definition_digest,
            "context_tree_digest": result.revision.context_tree_digest,
            "replayed": result.replayed,
        }
    }))
}

async fn execute_report_outcome(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
) -> Result<Value, &'static str> {
    let binding = automation_run_binding(meta).ok_or("automation_run_required")?;
    let raw_bytes = serde_json::to_vec(&args).map_err(|_| "invalid_argument")?;
    let outcome =
        AutomationOutcomeV1::parse_bounded(&raw_bytes).map_err(|_| "malformed_outcome_payload")?;
    let store = state.store.as_ref().ok_or("unavailable")?;
    let run = store
        .get_automation_run(&binding.run_id)
        .await
        .map_err(|_| "unavailable")?
        .ok_or("not_found")?;
    if run.session_id.as_deref() != Some(meta.id.as_str()) {
        return Err("automation_scope_denied");
    }
    let turn_id = run.active_turn_id.as_deref().ok_or("invalid_state")?;
    let outcome_json = serde_json::to_string(&outcome).map_err(|_| "invalid_argument")?;
    let artifacts_json = if outcome.artifacts.is_empty() {
        None
    } else {
        serde_json::to_string(&outcome.artifacts).ok()
    };
    let summary = (!outcome.summary_md.is_empty()).then_some(outcome.summary_md.as_str());
    let recorded = store
        .record_automation_run_report(&crate::store::automations::RecordRunReportInput {
            run_id: &binding.run_id,
            turn_id,
            headline: &outcome.headline,
            summary_md: summary,
            outcome_json: &outcome_json,
            artifacts_json: artifacts_json.as_deref(),
            now_ms: now_ms(),
        })
        .await
        .map_err(|_| "unavailable")?;
    if !recorded {
        return Err("invalid_state");
    }
    Ok(json!({
        "schema": 1,
        "state": "ok",
        "value": {
            "status": "recorded",
            "run_id": binding.run_id,
            "outcome": outcome.outcome,
            "digest": sha256_prefixed(outcome_json.as_bytes()),
        }
    }))
}

pub(super) async fn receipt(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    operation: &str,
) -> Result<Value, &'static str> {
    let owner = meta.owner_user_id.as_deref().ok_or("permission_denied")?;
    let store = state.store.as_ref().ok_or("unavailable")?;
    let scoped_op = format!("mcp:{}:{operation}", meta.id);
    let rec = store
        .get_automation_operation_receipt(owner, &scoped_op)
        .await
        .map_err(|_| "unavailable")?;
    let value = match rec {
        Some(r) => json!({
            "status": r.status,
            "action": r.action,
            "response": serde_json::from_str::<Value>(&r.response_json).unwrap_or(Value::Null),
        }),
        None => json!({ "status": "unknown" }),
    };
    Ok(json!({ "schema": 1, "state": "ok", "value": value }))
}

fn caller_execution_machine(meta: &SessionMeta) -> String {
    if let Some(binding) = meta.execution_binding.as_ref()
        && let Ok(decoded) = binding.decode()
    {
        return decoded.environment.machine_id;
    }
    meta.machine_id.clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::SessionOrigin;
    use crate::execution_environment::{AUTOMATION_RUN_BINDING_PHASE, ExecutionBinding};
    use cowboy_provider_sdk::AutomationRuntimeProfile;

    fn sample_automation_meta() -> SessionMeta {
        use crate::core::{Hub, SessionRegistration};
        let binding = AutomationRunV1 {
            schema: 1,
            phase: AUTOMATION_RUN_BINDING_PHASE.to_owned(),
            automation_id: "auto_1".to_owned(),
            run_id: "arun_1".to_owned(),
            revision_id: "arev_1".to_owned(),
            session_id: "asess_1".to_owned(),
            execution_machine_id: "hawk".to_owned(),
            runtime_machine_id: "hawk".to_owned(),
            workspace_id: None,
            workspace_incarnation_id: "winc_1".to_owned(),
            cwd: "/srv/workspace".to_owned(),
            profile: AutomationRuntimeProfile::ReadOnlyV1,
            provider_generation_digest:
                "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".to_owned(),
            target_executor_digest:
                "sha256:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210".to_owned(),
        };
        let hub = Hub::new();
        hub.create_session(SessionRegistration {
            id: "asess_1".to_owned(),
            provider: "codex".to_owned(),
            provider_version: String::new(),
            provider_generation_digest: String::new(),
            provider_account_id: Default::default(),
            provider_auth_generation: None,
            provider_behavior: None,
            machine_id: "hawk".to_owned(),
            workspace_id: None,
            workspace_name: None,
            workspace_source_path: None,
            execution_binding: Some(ExecutionBinding::from_record(
                serde_json::to_value(binding).unwrap(),
            )),
            cwd: "/srv/workspace".to_owned(),
            title: "[Auto] test".to_owned(),
            origin: SessionOrigin::Api,
            system: false,
            owner_user_id: Some("u-1".to_owned()),
            owner_username: Some("draven".to_owned()),
        });
        hub.session_info("asess_1").unwrap().meta
    }

    #[test]
    fn automation_run_action_scope_is_strictly_default_deny() {
        let meta = sample_automation_meta();
        assert!(enforce_action_scope(&meta, "automations.report_outcome", &json!({})).is_ok());
        assert!(
            enforce_action_scope(&meta, "receipts.get", &json!({ "domain": "automations" }))
                .is_ok()
        );
        // Every other action and receipt domain is denied.
        assert_eq!(
            enforce_action_scope(&meta, "automations.stage", &json!({})),
            Err("automation_scope_denied")
        );
        assert_eq!(
            enforce_action_scope(&meta, "automations.run_now", &json!({})),
            Err("automation_scope_denied")
        );
        assert_eq!(
            enforce_action_scope(&meta, "calls.start", &json!({})),
            Err("automation_scope_denied")
        );
        assert_eq!(
            enforce_action_scope(&meta, "control.apply", &json!({})),
            Err("automation_scope_denied")
        );
        assert_eq!(
            enforce_action_scope(&meta, "receipts.get", &json!({ "domain": "calls" })),
            Err("automation_scope_denied")
        );
    }
}
