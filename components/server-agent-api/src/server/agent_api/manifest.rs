//! Canonical Blitz MCP manifest for Cowboy's Agent API (`cowboy_read`,
//! `cowboy_execute`, `cowboy_receipt`, `cowboy_status`).
//!
//! Unifies every read operation in [`READ_OPERATIONS`] and every action in
//! [`INVOKE_OPERATIONS`] under `blitz-manifest` (`Manifest`) and `blitz-core`
//! (`OperationId`, `validate_domain`), guaranteeing zero drift between the
//! Blitz SDK (`blitz_sdk.js`), runtime dispatch, and manifest metadata.

use super::*;
use crate::agent_api::{HelpExposure, disabled_topic};
use std::sync::LazyLock;

use blitz_core::writes::{OperationId, validate_domain};
use blitz_manifest::{Kind, Manifest};
use serde_json::{Value, json};

use crate::agent_api::{INVOKE_OPERATIONS, MAX_CALLS, MAX_REPLY_BYTES, READ_OPERATIONS};

static COWBOY_MANIFEST: LazyLock<Manifest> = LazyLock::new(|| build_manifest(None));

/// Cowboy's validated, revisioned Blitz operation manifest.
pub(super) fn manifest() -> &'static Manifest {
    &COWBOY_MANIFEST
}

fn filtered_manifest(exposure: &HelpExposure) -> Arc<Manifest> {
    static CACHE: LazyLock<
        parking_lot::Mutex<std::collections::HashMap<HelpExposure, Arc<Manifest>>>,
    > = LazyLock::new(|| parking_lot::Mutex::new(std::collections::HashMap::new()));
    CACHE
        .lock()
        .entry(*exposure)
        .or_insert_with(|| Arc::new(build_manifest(Some(exposure))))
        .clone()
}

fn filtered_revision(exposure: &HelpExposure) -> String {
    filtered_manifest(exposure).revision.clone()
}

/// Whether `action` is declared as a `Kind::Action` operation in Cowboy's
/// canonical Blitz manifest.
pub(super) fn is_declared_action(action: &str) -> bool {
    manifest()
        .operations
        .iter()
        .any(|op| op.kind == Kind::Action && op.name == action)
}

/// Validate a Cowboy `operation` identifier using `blitz-core`'s bounded
/// operation ID rules alongside Cowboy's managed-call ID contract.
pub(super) fn validate_operation_id(raw: &str) -> bool {
    OperationId::parse(raw).is_ok() && crate::managed_calls::valid_id(raw)
}

/// Validate a Cowboy `receipt` domain identifier using `blitz-core`'s domain
/// contract.
pub(super) fn validate_receipt_domain(raw: &str) -> bool {
    validate_domain(raw).is_ok()
}

/// Blitz canonical help payload (`help:"blitz"` / `help:"manifest"`).
pub(super) fn blitz_help(exposure: &HelpExposure) -> Value {
    let m = &filtered_manifest(exposure);
    json!({
        "api": crate::agent_api::API_VERSION,
        "manifest_revision": m.revision,
        "revision": crate::agent_api::revision_for(exposure),
        "help": blitz_manifest::help(m),
        "sdk": blitz_manifest::sdk_document(m),
    })
}

fn action_meta(name: &str) -> (&'static str, bool, bool, bool) {
    // (domain, requires_confirmation, long_running, external_effects)
    match name {
        "calls.start" | "review.start" => ("calls", false, true, true),
        "calls.cancel" => ("calls", false, false, true),
        "commands.start" => ("commands", false, true, true),
        "commands.stop" | "commands.read" => ("commands", false, false, true),
        "subagents.start" | "subagents.send" => ("subagents", false, true, true),
        "subagents.define" | "subagents.read" | "subagents.stop" | "subagents.kill" => {
            ("subagents", false, false, true)
        }
        "automations.check" => ("automations", false, false, false),
        "automations.stage"
        | "automations.pause"
        | "automations.run_now"
        | "automations.mark_seen"
        | "automations.report_outcome" => ("automations", false, false, true),
        "swarm.add" => ("swarm", false, true, true),
        op if op.starts_with("swarm.") => ("swarm", false, false, true),
        "workflows.start" => ("workflows", false, true, true),
        op if op.starts_with("workflows.") => ("workflows", false, false, true),
        "control.apply" => ("control", true, false, true),
        "documents.mutate" => ("documents", false, false, false),
        "widgets.publish" | "widgets.update" => ("widgets", false, false, false),
        "preferences.update" => ("preferences", false, false, false),
        "superagent.follow_up" | "superagent.propose" => ("superagent", false, true, true),
        "code.check" | "code.post_edit" => ("code", false, true, true),
        "receipts.get" => ("receipts", false, false, false),
        op if op.starts_with("accounts.") => ("accounts", true, true, true),
        _ => ("default", false, false, false),
    }
}

/// Discovery of these small read operations is useful to callers without
/// loading a workflow itself. All live configuration remains owner scoped.
fn skill_read_input(name: &str) -> Option<Value> {
    let (key, args) = match name {
        "skills.list" => return Some(json!({"type":"object","additionalProperties":false})),
        "skills.get" | "skills.read" => ("uri", false),
        "skills.config" => ("group", false),
        "skills.load" => ("id", false),
        "skills.prompt" => ("name", true),
        _ => return None,
    };
    let mut properties = json!({(key):{"type":"string"}});
    if args {
        properties["args"] = json!({"type":"object","additionalProperties":false,
            "properties":{"request":{"type":"string"}}});
    }
    Some(
        json!({"type":"object","additionalProperties":false,"properties":properties,"required":[key]}),
    )
}

fn build_manifest(exposure: Option<&HelpExposure>) -> Manifest {
    let enabled = |name: &str| {
        exposure.is_none_or(|e| name != "code.post_edit" && disabled_topic(name, e).is_none())
    };
    let mut operations = Vec::with_capacity(READ_OPERATIONS.len() + INVOKE_OPERATIONS.len());
    let open_obj = json!({"type": "object", "additionalProperties": true});

    for &name in READ_OPERATIONS {
        if !enabled(name) {
            continue;
        }
        let resource = name.split('.').next().unwrap_or("cowboy");
        operations.push(json!({
            "name": name,
            "kind": "read",
            "summary": format!("Read Cowboy {name} state."),
            "input": skill_read_input(name).unwrap_or_else(|| open_obj.clone()),
            "output": open_obj,
            "numeric": {},
            "scope": {"resource": resource},
            "budgets": {
                "max_rows": 2000,
                "max_bytes": if name == "skills.load" { crate::store::preferences::skills::catalog::MAX_LOAD_BYTES as u64 } else { MAX_REPLY_BYTES as u64 },
                "timeout_ms": 60_000
            }
        }));
    }

    for &name in INVOKE_OPERATIONS {
        if !enabled(name) {
            continue;
        }
        // `commands.read` is also in READ_OPERATIONS; manifest operation names
        // are globally unique, so skip duplicating an operation already declared
        // as a read (its execute entrypoint is read-only passthrough).
        if READ_OPERATIONS.contains(&name) {
            continue;
        }
        let (domain, requires_confirmation, long_running, external_effects) = action_meta(name);
        operations.push(json!({
            "name": name,
            "kind": "action",
            "summary": format!("Execute scoped Cowboy action {name}."),
            "input": open_obj,
            "output": open_obj,
            "numeric": {},
            "scope": {"resource": domain},
            "budgets": {
                "max_rows": MAX_CALLS as u64,
                "max_bytes": MAX_REPLY_BYTES as u64,
                "timeout_ms": 60_000
            },
            "action": {
                "guarantee": "none",
                "domain": domain,
                "staged": false,
                "requires_confirmation": requires_confirmation,
                "long_running": long_running,
                "external_effects": external_effects
            }
        }));
    }

    let raw = json!({
        "manifest_version": "1",
        "server": {
            "name": "cowboy",
            "revision": exposure.map_or_else(|| crate::agent_api::revision().to_owned(), crate::agent_api::revision_for),
        },
        "operations": operations,
    });
    blitz_manifest::parse(raw.to_string().as_bytes())
        .expect("Cowboy built-in Blitz manifest must be valid")
}

/// The compact status: no program, no runtime start.
pub(in crate::server) fn status(state: &Arc<AppState>, meta: &SessionMeta, grant: &Grant) -> Value {
    let Some(info) = state.hub.session_info(&meta.id) else {
        return error("not_found");
    };
    let meta = &info.meta;
    let exposure = exposure(state, meta);
    let mut value = status_view_exposed(
        &info,
        crate::server::agent_tools::effective(state, meta)
            .calls
            .enabled,
        grant,
        &exposure,
    );
    value["control"] = json!({"writes": control_supported(state,meta),"minimum_execution_protocol":crate::machine_protocol::AGENT_CONTROL_PROTOCOL_VERSION});
    if exposure.commands {
        value["commands"] = json!({"enabled": true});
    }
    if exposure.subagents {
        value["subagents"] = json!({
            "enabled": true,
            "worktrees": subagent_actions::subagents_worktrees(state, meta),
        });
    }
    if exposure.swarm {
        value["swarm"] = json!({"enabled": true});
    }
    if exposure.workflows {
        value["workflows"] = json!({"enabled": true});
    }
    if crate::server::session_configuration::antigravity_orchestrator_accepted(state, meta) {
        value["orchestrator_accepted"] = json!(true);
    }
    if let Some(delegation) = crate::server::sol_delegation::status(state, meta) {
        value["sol_delegation"] = delegation;
    }
    value
}

pub(super) fn control_supported(state: &AppState, meta: &SessionMeta) -> bool {
    state
        .runtime_router
        .runtime(&meta.machine_id)
        .and_then(|runtime| runtime.managed_call_authority(&state.service_id, meta).ok())
        .and_then(|authority| {
            state
                .machine_control
                .connection_protocol(&authority.placement().machine_id)
        })
        .is_some()
}

fn status_view_exposed(
    info: &SessionInfo,
    calls_enabled: bool,
    grant: &Grant,
    exposure: &HelpExposure,
) -> Value {
    json!({
        "schema": 1,
        "state": "ok",
        "api": API_VERSION,
        "revision": crate::agent_api::revision_for(exposure),
        "blitz_manifest_revision": filtered_revision(exposure),
        // The authenticated grant describes the execution Machine. The
        // session's runtime Machine can have a different protocol version.
        "actions": grant.agent_actions,
        "session": session_view(info),
        "calls": {"enabled": calls_enabled},
    })
}

#[cfg(test)]
pub(super) fn status_view(info: &SessionInfo, calls_enabled: bool, grant: &Grant) -> Value {
    status_view_exposed(info, calls_enabled, grant, &HelpExposure::ALL)
}

pub(super) fn exposure(state: &Arc<AppState>, meta: &SessionMeta) -> HelpExposure {
    let policy = crate::server::capability_exposure::policy(state, meta);
    HelpExposure {
        commands: policy.commands && command_actions::commands_ready(state, meta),
        subagents: policy.subagents,
        swarm: policy.swarm && swarm_actions::swarm_ready(state, meta),
        workflows: policy.workflows && workflow_actions::workflows_ready(state, meta),
        code_reads: policy.code_reads,
        code_extras: policy.code_extras,
    }
}

pub(super) fn help(
    args: &Value,
    profile: &str,
    exposure: &HelpExposure,
    meta: &SessionMeta,
) -> Result<Value, String> {
    only_keys(args, &["topic"])?;
    let topic = arg_str(args, "topic")?;
    if let Some(capability) = crate::agent_api::disabled_topic(topic, exposure) {
        use crate::server::capability_exposure::{Capability, refusal};
        let capability = match capability {
            "commands" => Capability::Commands,
            "subagents" => Capability::Subagents,
            "swarm" => Capability::Swarm,
            "workflows" => Capability::Workflows,
            "code_reads" => Capability::CodeReads,
            _ => Capability::CodeExtras,
        };
        let (code, message) = refusal(capability, meta);
        return Err(format!("{code}: {message}"));
    }
    // Model evidence ships with the Controller, not the shared SDK crate.
    if topic == "models" || topic.starts_with("models.") {
        let mut value = crate::server::model_catalog::help();
        value["catalog_revision"] = value["revision"].clone();
        value["revision"] = json!(crate::agent_api::revision_for(exposure));
        return Ok(value);
    }
    if matches!(topic, "blitz" | "manifest") {
        return Ok(blitz_help(exposure));
    }
    let mut value =
        crate::agent_api::help_for_profile(topic, profile, exposure).ok_or("invalid_help")?;
    if topic == "index"
        && let Some(topics) = value["help"].as_array_mut()
    {
        topics.push(Value::from("models"));
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cowboy_blitz_manifest_covers_every_read_and_invoke_operation() {
        let m = manifest();
        assert_eq!(m.server, "cowboy");
        assert!(m.revision.starts_with("sha256:"));
        for &op in READ_OPERATIONS {
            assert!(
                m.operations
                    .iter()
                    .any(|o| o.name == op && o.kind == Kind::Read),
                "missing read op in Blitz manifest: {op}"
            );
        }
        for &op in INVOKE_OPERATIONS {
            if READ_OPERATIONS.contains(&op) {
                continue;
            }
            assert!(
                is_declared_action(op),
                "missing invoke action in Blitz manifest: {op}"
            );
        }
        let sdk = blitz_manifest::sdk_document(m);
        assert!(sdk.contains("calls.start"));
        assert!(sdk.contains("commands.start"));
        assert!(sdk.contains("domain=calls"));
        assert!(sdk.contains("long_running"));
    }

    #[test]
    fn filtered_manifest_preserves_full_dispatch_catalog() {
        let disabled = HelpExposure::default();
        let filtered = filtered_manifest(&disabled);
        assert!(
            filtered
                .operations
                .iter()
                .all(|op| disabled_topic(&op.name, &disabled).is_none())
        );
        assert!(
            !filtered
                .operations
                .iter()
                .any(|op| op.name == "code.post_edit")
        );
        assert!(is_declared_action("commands.start"));
        assert_ne!(filtered.revision, filtered_revision(&HelpExposure::ALL));
        assert_eq!(
            blitz_help(&disabled)["revision"],
            crate::agent_api::revision_for(&disabled)
        );
    }

    #[test]
    fn blitz_sdk_js_covers_every_read_namespace() {
        let sdk_js = include_str!("blitz_sdk.js");
        for &op in READ_OPERATIONS {
            let (ns, method) = op.split_once('.').expect("dotted op");
            assert!(
                sdk_js.contains(&format!("{ns}: namespace(\"{ns}\""))
                    || sdk_js.contains(&format!("{ns}: strict(")),
                "blitz_sdk.js missing namespace {ns} for {op}"
            );
            assert!(
                sdk_js.contains(&format!("{method}:")),
                "blitz_sdk.js missing method {method} for {op}"
            );
        }
    }

    #[test]
    fn blitz_core_operation_and_domain_validators_align_with_cowboy() {
        assert!(validate_operation_id("op-calls-123"));
        assert!(!validate_operation_id(""));
        assert!(!validate_operation_id("bad op with spaces"));
        assert!(validate_receipt_domain("calls"));
        assert!(validate_receipt_domain("commands"));
        assert!(!validate_receipt_domain("BAD DOMAIN"));
    }
}
