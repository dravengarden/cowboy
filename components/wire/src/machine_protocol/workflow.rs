//! Wire contract for Stage 4 Target-hosted `run_workflow`
//! (`docs/antigravity-stage4-run-workflow-design.md`, Machine protocol 60+).

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::background_command::Scope;

/// Prefix for every workflow identifier.
pub const WORKFLOW_ID_PREFIX: &str = "wf-";
/// Prefix for every workflow child agent identifier.
pub const WORKFLOW_AGENT_ID_PREFIX: &str = "wfag-";
/// Maximum inline script size (256 KiB).
pub const MAX_INLINE_SCRIPT_BYTES: usize = 256 * 1024;
/// Maximum Target `ScriptPath` file size (512 KiB).
pub const MAX_SCRIPT_PATH_FILE_BYTES: usize = 512 * 1024;
/// Maximum `Args` JSON object size (256 KiB).
pub const MAX_ARGS_JSON_BYTES: usize = 256 * 1024;
/// Maximum one-line `Description` size (512 bytes).
pub const MAX_DESCRIPTION_BYTES: usize = 512;
/// Maximum single RPC frame size over local bridge and Machine WSS (2 MiB).
pub const MAX_RPC_FRAME_BYTES: usize = 2 * 1024 * 1024;
/// Default workflow TTL in seconds (30 minutes).
pub const DEFAULT_TIMEOUT_SECONDS: u64 = 1_800;
/// Maximum workflow TTL in seconds (4 hours).
pub const MAX_TIMEOUT_SECONDS: u64 = 14_400;
/// Relative heartbeat lease TTL enforced inside the workflow unit (180 s).
pub const DEFAULT_LEASE_TTL_MS: u64 = 180_000;
/// Maximum retained output buffer per workflow (256 KiB).
pub const MAX_OUTPUT_BYTES: usize = 256 * 1024;

/// Validate a workflow identifier before using it in wire, SQL, systemd unit
/// names, or filesystem paths.
#[must_use]
pub fn valid_workflow_id(id: &str) -> bool {
    id.starts_with(WORKFLOW_ID_PREFIX)
        && id.len() > WORKFLOW_ID_PREFIX.len()
        && id.len() <= 96
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Validate a workflow child agent identifier.
#[must_use]
pub fn valid_workflow_agent_id(id: &str) -> bool {
    id.starts_with(WORKFLOW_AGENT_ID_PREFIX)
        && id.len() > WORKFLOW_AGENT_ID_PREFIX.len()
        && id.len() <= 96
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Target / Runtime Machine capability advertisement for Stage 4 workflows.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Capability {
    pub ready: bool,
    pub max_concurrent: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub python_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// True iff this Machine's active worker binary verified `--workflow-agent-policy`
    /// support so workflow child agents can be launched/adopted safely.
    #[serde(default)]
    pub worker_policy_supported: bool,
}

/// Controller-to-Target Machine workflow RPC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
#[allow(clippy::large_enum_variant)]
pub enum Command {
    /// Start a contained Python workflow unit and return synchronously once
    /// the unit is verified running (or refused pre-spawn).
    Start {
        workflow_id: String,
        run_incarnation: String,
        session_id: String,
        #[serde(default)]
        account_id: String,
        workspace_root: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        source_path: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cwd: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        script: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        script_path: Option<String>,
        args_json: String,
        description: String,
        #[serde(default)]
        workspaces: Vec<String>,
        conversation_id: String,
        step_index: i64,
        /// Hard workflow TTL relative to Target Machine start (ms).
        timeout_ms: u64,
        /// Initial relative Controller heartbeat lease TTL (ms).
        lease_ttl_ms: u64,
    },
    /// Stop one workflow and confirm its delegated cgroup/unit exit (writing an
    /// atomic tombstone if absent so a delayed `Start` can never run after `Stop`).
    Stop { workflow_id: String, reason: String },
    /// Stop every active workflow matching `scope`.
    StopScope { scope: Scope, reason: String },
    /// Reconcile expected Controller workflow IDs (writing tombstones for absent
    /// expected IDs) and optionally sweep all local non-purged manifests.
    Reconcile {
        #[serde(default)]
        expected_ids: Vec<String>,
        #[serde(default)]
        include_all_manifests: bool,
    },
    /// Confirm Controller persisted terminal state so Target Machine may delete
    /// the terminal manifest and spool files.
    Purge { workflow_id: String },
    /// Renew the Target-local relative heartbeat lease so PID-1 init inside the
    /// unit knows the Controller link is alive.
    HeartbeatLease {
        workflow_id: String,
        run_incarnation: String,
        lease_ttl_ms: u64,
    },
    /// Reply from Controller to a Target-initiated `MachineEvent::WorkflowRpc`.
    RpcReply {
        workflow_id: String,
        run_incarnation: String,
        rpc_id: String,
        response: Box<RpcResponse>,
    },
}

/// RPC initiated by a running Python workflow over its authenticated local bridge
/// socket and forwarded by Target Machine to Controller.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum RpcRequest {
    Log {
        body: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        phase_name: Option<String>,
    },
    Phase {
        name: String,
    },
    AgentRun {
        prompt: String,
        schema: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        role: Option<String>,
        #[serde(default = "default_type_name")]
        type_name: String,
        #[serde(default = "default_workspace_mode")]
        workspace: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        phase_name: Option<String>,
    },
    AgentTurn {
        /// Empty on the first turn of a lazy multi-turn handle (created using
        /// `create_rpc_id`); populated with `wfag-...` on subsequent turns.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent_id: Option<String>,
        create_rpc_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        standing_prompt: Option<String>,
        prompt: String,
        schema: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        role: Option<String>,
        #[serde(default = "default_type_name")]
        type_name: String,
        #[serde(default = "default_workspace_mode")]
        workspace: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        phase_name: Option<String>,
    },
    AgentClose {
        #[serde(default)]
        agent_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        create_rpc_id: Option<String>,
    },
    CancelRpc {
        target_rpc_id: String,
    },
    Trajectory {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        last: Option<usize>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        types: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tools: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        min_index: Option<i64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        max_index: Option<i64>,
    },
    CowboyRead {
        code: String,
    },
}

fn default_type_name() -> String {
    "self".to_owned()
}

fn default_workspace_mode() -> String {
    "inherit".to_owned()
}

impl RpcRequest {
    /// Control-lane RPCs (`CancelRpc`, `AgentClose`, `Log`) use a dedicated
    /// semaphore so a workflow saturated on `AgentRun`/`AgentTurn` remains
    /// immediately cancellable and loggable.
    #[must_use]
    pub const fn is_control_lane(&self) -> bool {
        matches!(
            self,
            Self::CancelRpc { .. } | Self::AgentClose { .. } | Self::Log { .. }
        )
    }
}

/// Controller reply to one `RpcRequest`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RpcResponse {
    Ok {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        seq: Option<i64>,
    },
    AgentTurnOk {
        agent_id: String,
        result: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        branch_name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        head_commit: Option<String>,
    },
    Trajectory {
        steps: Vec<Value>,
    },
    CowboyRead {
        output: String,
    },
    Error {
        code: String,
        message: String,
        #[serde(default)]
        denied: bool,
    },
}

/// Terminal state of a Target Machine workflow unit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TerminalStatus {
    Completed,
    Failed,
    Expired,
    Stopped,
    Interrupted,
}

impl TerminalStatus {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Expired => "expired",
            Self::Stopped => "stopped",
            Self::Interrupted => "interrupted",
        }
    }
}

/// Authoritative terminal observation reported by Target Machine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TerminalReport {
    pub workflow_id: String,
    pub run_incarnation: String,
    pub session_id: String,
    pub status: TerminalStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_line: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub cleanup_confirmed: bool,
    #[serde(default)]
    pub output_tail: String,
    #[serde(default)]
    pub output_total_bytes: u64,
    #[serde(default)]
    pub output_truncated: bool,
    pub finished_at_ms: i64,
}

/// One reconciled workflow entry returned by `Command::Reconcile`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum ReconcileEntry {
    Running {
        workflow_id: String,
        run_incarnation: String,
        session_id: String,
        started_at_ms: i64,
        output_total_bytes: u64,
    },
    Terminal(Box<TerminalReport>),
    NotFoundTombstoned {
        workflow_id: String,
    },
}

/// Target Machine reply to one `MachineCommand::Workflow`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Response {
    Started {
        workflow_id: String,
        run_incarnation: String,
        started_at_ms: i64,
        cwd: String,
    },
    Stopped {
        workflow_id: String,
        cleanup_confirmed: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        terminal: Option<Box<TerminalReport>>,
    },
    ScopeStopped {
        stopped_ids: Vec<String>,
        all_confirmed: bool,
    },
    Reconciled {
        entries: Vec<ReconcileEntry>,
        #[serde(default)]
        all_manifests: Vec<ReconcileEntry>,
    },
    Purged {
        workflow_id: String,
    },
    LeaseRenewed {
        workflow_id: String,
    },
    Ack,
    Refused {
        code: String,
        message: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workflow_id_validation_rejects_bad_prefixes_and_traversal() {
        assert!(valid_workflow_id("wf-1234abcd_5678"));
        assert!(!valid_workflow_id("wf-"));
        assert!(!valid_workflow_id("bg-1234"));
        assert!(!valid_workflow_id("wf-../escape"));
        assert!(!valid_workflow_id("wf-a/b"));
        assert!(valid_workflow_agent_id("wfag-1234abcd"));
        assert!(!valid_workflow_agent_id("wfag-"));
        assert!(!valid_workflow_agent_id("wf-1234"));
    }

    #[test]
    fn control_lane_separates_cancel_close_and_log_from_admissions() {
        assert!(
            RpcRequest::CancelRpc {
                target_rpc_id: "r1".into()
            }
            .is_control_lane()
        );
        assert!(
            RpcRequest::AgentClose {
                agent_id: "wfag-1".into(),
                create_rpc_id: None,
            }
            .is_control_lane()
        );
        assert!(
            RpcRequest::Log {
                body: "hi".into(),
                phase_name: None
            }
            .is_control_lane()
        );
        assert!(
            !RpcRequest::AgentRun {
                prompt: "p".into(),
                schema: serde_json::json!({"type": "string"}),
                role: None,
                type_name: "self".into(),
                workspace: "inherit".into(),
                model: None,
                phase_name: None,
            }
            .is_control_lane()
        );
    }
}
