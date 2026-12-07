use serde::{Deserialize, Serialize};

use crate::execution_environment::{ColocatedWorkspaceMode, WorkspaceLocation};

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
        #[serde(default, skip_serializing_if = "ColocatedWorkspaceMode::is_worktree")]
        mode: ColocatedWorkspaceMode,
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
    assert_eq!(command.minimum_protocol(), 66);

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
    assert_eq!(forked_command.minimum_protocol(), 69);
    assert_eq!(super::COLOCATED_IN_PLACE_WORKSPACE_PROTOCOL_VERSION, 70);
    const {
        assert!(
            super::MACHINE_PROTOCOL_VERSION >= super::COLOCATED_IN_PLACE_WORKSPACE_PROTOCOL_VERSION
        );
    }
}

#[cfg(test)]
#[test]
fn colocated_prepared_outcome_defaults_to_worktree_and_omits_its_mode() {
    let legacy = concat!(
        r#"{"status":"prepared","workspace":{"id":"repo","worktree_id":"session","#,
        r#""source_path":"/source","cwd":"/worktrees/session"},"worktree_incarnation":"incarnation"}"#,
    );
    let worktree: Outcome = serde_json::from_str(legacy).unwrap();
    assert!(matches!(
        worktree,
        Outcome::Prepared {
            mode: ColocatedWorkspaceMode::Worktree,
            ..
        }
    ));
    assert_eq!(serde_json::to_string(&worktree).unwrap(), legacy);
    let mut json = serde_json::to_value(worktree).unwrap();
    json["workspace"]["cwd"] = serde_json::json!("/source");
    json["mode"] = serde_json::json!("in_place_non_git");
    let in_place: Outcome = serde_json::from_value(json.clone()).unwrap();
    assert!(matches!(
        in_place,
        Outcome::Prepared {
            mode: ColocatedWorkspaceMode::InPlaceNonGit,
            ..
        }
    ));
    assert_eq!(serde_json::to_value(in_place).unwrap(), json);
    json["mode"] = serde_json::json!("future");
    assert!(serde_json::from_value::<Outcome>(json).is_err());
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
