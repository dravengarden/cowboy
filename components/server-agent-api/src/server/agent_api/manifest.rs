//! Canonical Blitz MCP manifest for Cowboy's Agent API (`cowboy_read`,
//! `cowboy_execute`, `cowboy_receipt`, `cowboy_status`).
//!
//! Unifies every read operation in [`READ_OPERATIONS`] and every action in
//! [`INVOKE_OPERATIONS`] under `blitz-manifest` (`Manifest`) and `blitz-core`
//! (`OperationId`, `validate_domain`), guaranteeing zero drift between the
//! Blitz SDK (`blitz_sdk.js`), runtime dispatch, and manifest metadata.

use std::sync::LazyLock;

use blitz_core::writes::{OperationId, validate_domain};
use blitz_manifest::{Kind, Manifest};
use serde_json::{Value, json};

use crate::agent_api::{INVOKE_OPERATIONS, MAX_CALLS, MAX_REPLY_BYTES, READ_OPERATIONS};

static COWBOY_MANIFEST: LazyLock<Manifest> = LazyLock::new(build_manifest);

/// Cowboy's validated, revisioned Blitz operation manifest.
pub(super) fn manifest() -> &'static Manifest {
    &COWBOY_MANIFEST
}

/// Canonical `sha256:<hex>` revision of Cowboy's Blitz manifest.
pub(super) fn revision() -> &'static str {
    &COWBOY_MANIFEST.revision
}

/// Whether `action` is declared as a `Kind::Action` operation in Cowboy's
/// canonical Blitz manifest.
pub(super) fn is_declared_action(action: &str) -> bool {
    COWBOY_MANIFEST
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
pub(super) fn blitz_help() -> Value {
    let m = manifest();
    json!({
        "api": crate::agent_api::API_VERSION,
        "manifest_revision": m.revision,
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

fn build_manifest() -> Manifest {
    let mut operations = Vec::with_capacity(READ_OPERATIONS.len() + INVOKE_OPERATIONS.len());
    let open_obj = json!({"type": "object", "additionalProperties": true});

    for &name in READ_OPERATIONS {
        let resource = name.split('.').next().unwrap_or("cowboy");
        operations.push(json!({
            "name": name,
            "kind": "read",
            "summary": format!("Read Cowboy {name} state."),
            "input": open_obj,
            "output": open_obj,
            "numeric": {},
            "scope": {"resource": resource},
            "budgets": {
                "max_rows": 2000,
                "max_bytes": MAX_REPLY_BYTES as u64,
                "timeout_ms": 60_000
            }
        }));
    }

    for &name in INVOKE_OPERATIONS {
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
            "revision": crate::agent_api::revision(),
        },
        "operations": operations,
    });
    blitz_manifest::parse(raw.to_string().as_bytes())
        .expect("Cowboy built-in Blitz manifest must be valid")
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
