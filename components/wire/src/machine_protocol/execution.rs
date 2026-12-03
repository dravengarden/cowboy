//! Enrolled Machine execution control. Local keeper capabilities stay on the
//! target; a Controller routes only session-bound commands and exact identities.

use crate::execution_environment::{BindingV1, PreparationV1, RuntimeLocation};
use crate::execution_protocol::{Command, Response as KeeperResponse};
use serde::{Deserialize, Serialize};

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub service_id: String,
    pub machine_id: String,
    pub action: Action,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Inventory,
    Recover {
        session_id: String,
        intent: Box<crate::execution_environment::RecoveryV1>,
    },
    PrepareRuntime {
        session_id: String,
    },
    Prepare {
        session_id: String,
        workspace_id: String,
        runtime: RuntimeLocation,
        /// A fork starts its worktree from this session's worktree state.
        /// Machines before `NATIVE_FORK_PROTOCOL_VERSION` refuse the field.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        base_session_id: Option<String>,
        /// When `Some(false)`, branch from `base_session_id`'s committed HEAD
        /// without copying staged/unstaged/untracked files (`FORK_WORKSPACE_MODE_PROTOCOL_VERSION`).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        include_uncommitted: Option<bool>,
    },
    Call {
        session_id: String,
        binding: Box<BindingV1>,
        command: Command,
    },
    Close {
        session_id: String,
        binding: Box<BindingV1>,
    },
    AbandonPreparation {
        session_id: String,
        preparation: Box<PreparationV1>,
    },
    /// Install the private call ingress for one parent on its execution
    /// Machine. Re-sending the same grant is idempotent; a different grant
    /// for the same parent replaces and revokes the previous one.
    InstallCallGateway {
        grant: crate::managed_calls::protocol::Grant,
    },
    RevokeCallGateway {
        grant: crate::managed_calls::protocol::Grant,
    },
    /// Capture one immutable round snapshot into the child's owned workspace.
    PrepareManagedRound {
        round: Box<crate::managed_calls::protocol::ChildRound>,
    },
    DeliverManagedArtifact {
        delivery: Box<crate::managed_calls::media::Delivery>,
    },
    /// Remove a terminal managed child's owned snapshot directory.
    CloseManagedChild {
        child_session_id: String,
    },
    /// Start the read-only environment of a managed child whose Agent runtime
    /// is on `runtime`'s Machine. Its workspace is the child's existing round
    /// snapshot; repeating the request observes the same environment.
    PrepareManagedEnvironment {
        child_session_id: String,
        runtime: RuntimeLocation,
    },
    /// Materialize an approved Automation context bundle on the target Machine,
    /// initialize `CoW` state staging, optionally execute bounded preflight, and
    /// persist the Machine-owned `automation-run.json` launch marker (Machine 60+).
    PrepareAutomationRun {
        spec: Box<AutomationRunPrepareV1>,
    },
    /// Fence and confirm worker quiescence for a stopping Automation run (Machine 60+).
    StopAutomationRun {
        automation_id: String,
        run_id: String,
        session_id: Option<String>,
    },
    /// Commit or discard a quiesced Automation run's `CoW` state checkpoint (Machine 60+).
    CommitAutomationCheckpoint {
        automation_id: String,
        run_id: String,
        base_state_version: i64,
        commit_state: bool,
    },
    /// Reconcile durable checkpoint authorship and worker liveness for crash recovery (Machine 60+).
    ReconcileAutomationRun {
        automation_id: String,
        run_id: String,
        session_id: Option<String>,
    },
    /// Capture an Automation context bundle beneath a validated enrolled workspace
    /// or worktree root on the execution Machine (Machine 60+).
    CaptureAutomationBundle {
        base_cwd: String,
        relative_dir: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutomationRunPrepareV1 {
    pub binding: crate::execution_environment::AutomationRunV1,
    pub context_tree_digest: String,
    pub context_files: std::collections::BTreeMap<String, String>,
    pub base_state_version: i64,
    pub preflight_enabled: bool,
    pub preflight_runtime: Option<String>,
    pub preflight_script: Option<String>,
    pub preflight_args: Vec<String>,
    pub preflight_timeout_ms: u64,
    pub preflight_quiet_exit_code: i32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum AutomationPreflightOutcomeV1 {
    Skipped,
    Quiet {
        summary: Option<String>,
    },
    Proceed {
        summary: Option<String>,
        context_payload: Option<serde_json::Value>,
    },
    Failed {
        code: String,
        detail: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutomationPreparedV1 {
    pub cwd: String,
    pub staged_context_dir: String,
    pub workspace_incarnation_id: String,
    pub target_executor_digest: String,
    pub base_state_version: i64,
    pub preflight: AutomationPreflightOutcomeV1,
}

impl Action {
    /// Managed-call actions require a Machine that understands them.
    #[must_use]
    pub fn managed_call(&self) -> bool {
        matches!(
            self,
            Self::InstallCallGateway { .. }
                | Self::RevokeCallGateway { .. }
                | Self::PrepareManagedRound { .. }
                | Self::DeliverManagedArtifact { .. }
                | Self::CloseManagedChild { .. }
                | Self::PrepareManagedEnvironment { .. }
        )
    }

    /// Automation execution actions require Machine 60+.
    #[must_use]
    pub fn automation_execution(&self) -> bool {
        matches!(
            self,
            Self::PrepareAutomationRun { .. }
                | Self::StopAutomationRun { .. }
                | Self::CommitAutomationCheckpoint { .. }
                | Self::ReconcileAutomationRun { .. }
                | Self::CaptureAutomationBundle { .. }
        )
    }
}

impl std::fmt::Debug for Request {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self.action {
            Action::Inventory => "ExecutionInventory",
            Action::Recover { .. } => "ExecutionRecovery",
            Action::PrepareRuntime { .. } => "ExecutionRuntimePrepare",
            Action::Prepare { .. } => "ExecutionPrepare",
            Action::Call { .. } => "ExecutionCall",
            Action::Close { .. } => "ExecutionClose",
            Action::AbandonPreparation { .. } => "ExecutionAbandonPreparation",
            Action::InstallCallGateway { .. } => "ManagedCallGatewayInstall",
            Action::RevokeCallGateway { .. } => "ManagedCallGatewayRevoke",
            Action::PrepareManagedRound { .. } => "ManagedRoundPrepare",
            Action::DeliverManagedArtifact { .. } => "ManagedArtifactDeliver",
            Action::CloseManagedChild { .. } => "ManagedChildClose",
            Action::PrepareManagedEnvironment { .. } => "ManagedEnvironmentPrepare",
            Action::PrepareAutomationRun { .. } => "AutomationRunPrepare",
            Action::StopAutomationRun { .. } => "AutomationRunStop",
            Action::CommitAutomationCheckpoint { .. } => "AutomationCheckpointCommit",
            Action::ReconcileAutomationRun { .. } => "AutomationRunReconcile",
            Action::CaptureAutomationBundle { .. } => "AutomationBundleCapture",
        })
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Response {
    Inventory {
        executor: Option<ExecutorInventory>,
    },
    Prepared {
        binding: BindingV1,
    },
    RuntimePrepared {
        runtime: RuntimeLocation,
    },
    Closed,
    Call {
        response: KeeperResponse,
    },
    CallGateway,
    ManagedRound {
        prepared: crate::managed_calls::protocol::ChildPrepared,
    },
    ManagedArtifact {
        path: String,
    },
    /// A typed, content-free refusal for managed round preparation.
    ManagedRoundRefused {
        code: String,
    },
    AutomationPrepared {
        prepared: AutomationPreparedV1,
    },
    AutomationRefused {
        code: String,
    },
    AutomationStopped {
        quiesced: bool,
        worker_exited: bool,
    },
    AutomationCheckpoint {
        disposition: String,
        state_version: i64,
        digest: String,
    },
    AutomationReconciled {
        worker_alive: bool,
        checkpoint_disposition: Option<String>,
        state_version: i64,
        state_digest: String,
    },
    AutomationBundle {
        files: std::collections::BTreeMap<String, String>,
    },
    Refused {
        reason: Refusal,
    },
}

impl std::fmt::Debug for Response {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Inventory { .. } => "ExecutionInventory",
            Self::Prepared { .. } => "ExecutionPrepared",
            Self::RuntimePrepared { .. } => "ExecutionRuntimePrepared",
            Self::Closed => "ExecutionClosed",
            Self::Call { .. } => "ExecutionResult",
            Self::CallGateway => "ManagedCallGateway",
            Self::ManagedRound { .. } => "ManagedRoundPrepared",
            Self::ManagedArtifact { .. } => "ManagedArtifactDelivered",
            Self::ManagedRoundRefused { .. } => "ManagedRoundRefused",
            Self::AutomationPrepared { .. } => "AutomationRunPrepared",
            Self::AutomationRefused { .. } => "AutomationRunRefused",
            Self::AutomationStopped { .. } => "AutomationRunStopped",
            Self::AutomationCheckpoint { .. } => "AutomationCheckpoint",
            Self::AutomationReconciled { .. } => "AutomationRunReconciled",
            Self::AutomationBundle { .. } => "AutomationBundleCaptured",
            Self::Refused { .. } => "ExecutionRefused",
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExecutorInventory {
    pub protocol: u16,
    pub digest: String,
    pub version: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    Unavailable,
    InvalidRequest,
    IdentityMismatch,
    WorkspaceUnavailable,
    EnvironmentLost,
    PreparationFailed,
    Capacity,
}
