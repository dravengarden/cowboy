use crate::machine_protocol::{
    COLOCATED_WORKSPACE_PROTOCOL_VERSION, MachineEvent, MachineWorkspace,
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
    if protocol < COLOCATED_WORKSPACE_PROTOCOL_VERSION {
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
