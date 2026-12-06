use crate::machine_protocol::{
    COLOCATED_FORK_WORKSPACE_PROTOCOL_VERSION, COLOCATED_WORKSPACE_PROTOCOL_VERSION, MachineEvent,
    MachineWorkspace,
    colocated::{Outcome, Refusal},
};
use crate::session_workspace::{WorktreeRoots, colocated::prepare_colocated};
use cowboy::execution_environment::ColocatedPendingV1;

pub(crate) async fn prepare(
    protocol: u16,
    machine_id: String,
    request_id: String,
    pending: ColocatedPendingV1,
    roots: WorktreeRoots,
    workspaces: Vec<MachineWorkspace>,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
) {
    let required = if pending.base_session_id.is_some() {
        COLOCATED_FORK_WORKSPACE_PROTOCOL_VERSION
    } else {
        COLOCATED_WORKSPACE_PROTOCOL_VERSION
    };
    if protocol < required {
        return;
    }
    let outcome = if pending.machine_id == machine_id {
        prepare_colocated(&pending, &roots, &workspaces).await
    } else {
        Outcome::Refused {
            code: Refusal::WorkspaceNotConfigured,
        }
    };
    let _ = events.send(MachineEvent::ColocatedWorkspacePrepared {
        request_id,
        preparation_id: pending.preparation_id,
        session_id: pending.session_id,
        outcome,
    });
}

#[cfg(test)]
#[tokio::test]
async fn colocated_machine_only_admits_fork_intent_at_its_protocol() {
    use crate::machine_protocol::ANTIGRAVITY_PORTABLE_PROTOCOL_VERSION;
    let temp = tempfile::tempdir().unwrap();
    let roots = WorktreeRoots::single(temp.path().join("worktrees"));
    let mut pending: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "prep",
        "session_id": "child", "machine_id": "hawk", "workspace_id": "repo",
        "source_path": "/repo", "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e",
        "base_session_id": "parent"
    }))
    .unwrap();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    prepare(
        ANTIGRAVITY_PORTABLE_PROTOCOL_VERSION,
        "hawk".into(),
        "too-old".into(),
        pending.clone(),
        roots.clone(),
        vec![],
        tx.clone(),
    )
    .await;
    assert!(rx.try_recv().is_err());
    prepare(
        COLOCATED_FORK_WORKSPACE_PROTOCOL_VERSION,
        "hawk".into(),
        "fork".into(),
        pending.clone(),
        roots.clone(),
        vec![],
        tx.clone(),
    )
    .await;
    assert!(matches!(
        rx.try_recv().unwrap(),
        MachineEvent::ColocatedWorkspacePrepared { request_id, outcome: Outcome::Refused {
            code: Refusal::WorkspaceNotConfigured
        }, .. } if request_id == "fork"
    ));
    pending.base_session_id = None;
    prepare(
        ANTIGRAVITY_PORTABLE_PROTOCOL_VERSION,
        "hawk".into(),
        "fresh".into(),
        pending,
        roots,
        vec![],
        tx,
    )
    .await;
    assert!(matches!(
        rx.try_recv().unwrap(),
        MachineEvent::ColocatedWorkspacePrepared { request_id, outcome: Outcome::Refused {
            code: Refusal::WorkspaceNotConfigured
        }, .. } if request_id == "fresh"
    ));
}
