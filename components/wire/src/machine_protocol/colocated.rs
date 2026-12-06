use serde::{Deserialize, Serialize};

use crate::execution_environment::WorkspaceLocation;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    WorkspaceNotConfigured,
    SharedRoot,
    ForeignWorktree,
    CwdOverlapsSource,
    SourceNotCanonical,
    WorktreeConflict,
    IoError,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case", deny_unknown_fields)]
pub enum Outcome {
    Prepared {
        workspace: WorkspaceLocation,
        worktree_incarnation: String,
    },
    Refused {
        code: Refusal,
    },
}

#[cfg(test)]
#[test]
fn colocated_command_requires_its_protocol() {
    let pending: crate::execution_environment::ColocatedPendingV1 =
        serde_json::from_value(serde_json::json!({
            "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "p",
            "session_id": "s", "machine_id": "m", "workspace_id": "w",
            "source_path": "/repo", "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e"
        }))
        .unwrap();
    let command = super::MachineCommand::PrepareColocatedWorkspace {
        request_id: "request".into(),
        pending: pending.clone(),
    };
    assert_eq!(
        command.minimum_protocol(),
        super::COLOCATED_WORKSPACE_PROTOCOL_VERSION
    );

    let mut forked = pending;
    forked.base_session_id = Some("source".into());
    forked.include_uncommitted = Some(false);
    let forked_command = super::MachineCommand::PrepareColocatedWorkspace {
        request_id: "request-fork".into(),
        pending: forked,
    };
    assert_eq!(
        forked_command.minimum_protocol(),
        super::COLOCATED_FORK_WORKSPACE_PROTOCOL_VERSION
    );
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureCode {
    WorkspaceNotConfigured,
    SharedRoot,
    ForeignWorktree,
    CwdOverlapsSource,
    SourceNotCanonical,
    WorktreeConflict,
    IoError,
    CapabilityUnavailable,
    GenerationChanged,
}

impl From<Refusal> for FailureCode {
    fn from(code: Refusal) -> Self {
        match code {
            Refusal::WorkspaceNotConfigured => Self::WorkspaceNotConfigured,
            Refusal::SharedRoot => Self::SharedRoot,
            Refusal::ForeignWorktree => Self::ForeignWorktree,
            Refusal::CwdOverlapsSource => Self::CwdOverlapsSource,
            Refusal::SourceNotCanonical => Self::SourceNotCanonical,
            Refusal::WorktreeConflict => Self::WorktreeConflict,
            Refusal::IoError => Self::IoError,
        }
    }
}
