//! Session-scoped execution IPC. Transport identities never select a new target.
//!
//! The Machine owns the launch contract and its private capability. An Agent
//! receives a local transport through its worker, never these credentials or an
//! arbitrary destination. Backend JSON-RPC is opaque to Controller routing.

use crate::execution_environment::BindingV1;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const SCHEMA: u16 = 1;
// Leave envelope headroom below the enrolled WebSocket's 16 MiB frame bound.
// This carries ordinary multi-megabyte screenshots without another tool turn.
pub const MAX_FRAME_BYTES: usize = 14 * 1024 * 1024;
pub const MAX_WAIT_MS: u64 = 20_000;

/// Private worker-to-Service request. Only the enrolled runtime Machine may
/// forward it, and both brokers validate the original session and worker epoch.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuntimeRequest {
    pub session_id: String,
    pub worker_epoch: String,
    pub request_id: String,
    pub binding: BindingV1,
    pub command: Command,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuntimeReply {
    pub session_id: String,
    pub worker_epoch: String,
    pub request_id: String,
    pub scope: Scope,
    pub response: crate::machine_protocol::execution::Response,
}

impl std::fmt::Debug for RuntimeRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ExecutionRequest([private])")
    }
}

impl std::fmt::Debug for RuntimeReply {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ExecutionReply([private])")
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LaunchContract {
    pub schema: u16,
    pub session_id: String,
    pub binding: BindingV1,
    pub executor: Executor,
    /// Exact default CLI admitted with this incarnation; absent on legacy keepers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_cli: Option<Executor>,
    pub capability: String,
    /// Closed target-owned environment; no Agent credentials are inherited.
    pub environment: BTreeMap<String, String>,
    /// Machine-owned managed-call context path for this session. The keeper
    /// adds it to native process starts after admission; it is never part of
    /// the operator environment or an admitted invocation's parameters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub call_context: Option<String>,
    /// Machine-owned constraint of a managed child's environment. The keeper,
    /// never the Provider, enforces it on every native request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub managed: Option<ManagedExecution>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManagedExecution {
    pub profile: cowboy_provider_sdk::ManagedRuntimeProfile,
    /// Machine-written round marker; a Provider reads its turn constraint.
    pub round_path: String,
}

/// Target-verified CLI identity, not an MCP capability or permission.
pub const AGENT_CLI_INITIALIZATION_KEY: &str = "cowboyAgentCli";

/// Key a managed keeper adds to its native initialization so the Provider
/// learns its constraint from the target, not from its own arguments.
pub const MANAGED_INITIALIZATION_KEY: &str = "cowboyManaged";

/// Name of the private variable that locates a session's call context.
pub const CALL_CONTEXT_ENV: &str = "COWBOY_CALL_CONTEXT";

/// Add the session call context to one native process start. Applied to the
/// outbound native frame only, so ledger replay compares the original params.
#[must_use]
pub fn with_call_context(
    method: &str,
    params: &serde_json::Value,
    context: Option<&str>,
) -> serde_json::Value {
    let mut params = params.clone();
    if method == "process/start"
        && let Some(context) = context
        && let Some(env) = params
            .as_object_mut()
            .and_then(|params| params.get_mut("env"))
            .and_then(serde_json::Value::as_object_mut)
    {
        // A new shim gives the Matrix spelling precedence. Do not let a
        // caller's env map shadow the keeper's trusted legacy context.
        env.remove("MATRIX_CALL_CONTEXT");
        env.insert(
            CALL_CONTEXT_ENV.to_owned(),
            serde_json::Value::String(context.to_owned()),
        );
    }
    params
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Executor {
    pub command: String,
    pub sha256: String,
    pub version: String,
}

/// Validate the recorded CLI identity without inferring MCP compatibility.
///
/// # Errors
/// Rejects malformed identities and paths that cannot be a PATH entry.
pub fn agent_cli_directory(cli: &Executor) -> Result<&str, &'static str> {
    let path = std::path::Path::new(&cli.command);
    let directory = path.parent().and_then(std::path::Path::to_str);
    if !path.is_absolute()
        || path.file_name().and_then(std::ffi::OsStr::to_str) != Some("cowboy")
        || cli.command.len() > 4096
        || cli.command.contains(['\0', ':'])
        || path
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
        || cli.sha256.len() != 64
        || !cli
            .sha256
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
        || cli.version.is_empty()
        || cli.version.len() > 64
        || cli.version.contains('\0')
    {
        return Err("invalid agent CLI identity");
    }
    directory.ok_or("invalid agent CLI directory")
}

/// Preserve the target search path behind the admitted default CLI.
///
/// # Errors
/// Rejects an invalid CLI identity or an oversized or invalid resulting PATH.
pub fn prepend_agent_cli(
    cli: &Executor,
    environment: &mut BTreeMap<String, String>,
) -> Result<(), &'static str> {
    let directory = agent_cli_directory(cli)?;
    let path = match environment.get("PATH").filter(|value| !value.is_empty()) {
        Some(path) => format!("{directory}:{path}"),
        None => directory.to_owned(),
    };
    if path.len() > 8192 || path.contains('\0') {
        return Err("invalid agent CLI search path");
    }
    environment.insert("PATH".to_owned(), path);
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Scope {
    pub binding_id: String,
    pub revision: u64,
    pub incarnation: String,
}

impl Scope {
    pub fn from_binding(binding: &BindingV1) -> Self {
        Self {
            binding_id: binding.id.clone(),
            revision: binding.revision,
            incarnation: binding.environment.incarnation.clone(),
        }
    }
}

// Deliberately no Debug: this local request includes a capability and may carry
// private source or command output. Logs must contain only bounded reason codes.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub schema: u16,
    pub scope: Scope,
    pub capability: String,
    pub command: Command,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    Describe,
    Shutdown,
    Invoke {
        invocation: Invocation,
        wait_ms: u64,
    },
    Observe {
        operation_id: String,
        wait_ms: u64,
    },
    Events {
        after: u64,
        wait_ms: u64,
    },
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Invocation {
    /// Caller retains this identity through disconnects. Transport correlation
    /// IDs and native JSON-RPC IDs are not effect identities.
    pub operation_id: String,
    pub method: String,
    pub params: serde_json::Value,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Response {
    Closed,
    Ready {
        scope: Scope,
        initialization: serde_json::Value,
        event_cursor: u64,
    },
    Operation {
        outcome: Outcome,
    },
    Events {
        events: Vec<Event>,
        through: u64,
    },
    Refused {
        reason: Refusal,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case", deny_unknown_fields)]
pub enum Outcome {
    Pending,
    /// Backend result or error, with its private correlation ID removed.
    Completed {
        reply: serde_json::Value,
    },
    /// The keeper admitted the call, but cannot prove its final effect. Never
    /// replay it. Loss of retained bytes is distinct from a missing operation.
    Unknown,
    ResultExpired,
    Missing,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Event {
    pub sequence: u64,
    pub message: serde_json::Value,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    Unauthorized,
    InvalidRequest,
    EnvironmentLost,
    WorkspaceChanged,
    OperationConflict,
    Capacity,
    CursorExpired,
}

/// Operation IDs ending with this ask the keeper to report, in the reply,
/// the milliseconds between admission and the backend's answer. Callers that
/// predate it never use the suffix and never see the extra reply member.
pub const TIMED_SUFFIX: &str = "-t";
/// Reply member carrying that duration. The worker removes it before the
/// reply reaches its client.
pub const EXECUTED_MS: &str = "cowboy_executed_ms";

pub fn valid_operation_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

impl Invocation {
    pub fn validate(&self) -> bool {
        valid_operation_id(&self.operation_id)
            && !self.method.is_empty()
            && self.method.len() <= 128
            && self
                .method
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"/_".contains(&byte))
            && !matches!(self.method.as_str(), "initialize" | "initialized")
            && self.params.is_object()
            && serde_json::to_vec(self).is_ok_and(|bytes| bytes.len() <= MAX_FRAME_BYTES / 2)
    }
}

#[cfg(test)]
mod matrix_namespace_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn trusted_context_cannot_be_shadowed_by_canonical_alias() {
        let input = json!({"env": {"MATRIX_CALL_CONTEXT": "/untrusted",
                                  "COWBOY_CALL_CONTEXT": "/old",
                                  "OTHER": "preserved"}});
        let actual = with_call_context("process/start", &input, Some("/trusted"));
        assert_eq!(
            actual["env"],
            json!({"COWBOY_CALL_CONTEXT": "/trusted", "OTHER": "preserved"})
        );
        assert_eq!(input["env"]["MATRIX_CALL_CONTEXT"], "/untrusted");
        assert_eq!(
            with_call_context("process/read", &input, Some("/trusted")),
            input
        );
    }
}
