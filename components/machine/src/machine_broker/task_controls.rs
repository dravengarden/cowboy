use super::{Broker, Frame, WorkerCommand};

pub(super) fn stop(broker: &Broker, session_id: String, command: WorkerCommand) {
    let (id, rejection) = match &command {
        WorkerCommand::CancelSubagent { command_id, .. } => (
            command_id.clone(),
            "this worker cannot stop a single subagent",
        ),
        WorkerCommand::CancelAcpTerminal { command_id, .. } => {
            (command_id.clone(), "the terminal's worker is unavailable")
        }
        _ => unreachable!("task stop command"),
    };
    // A task belongs to its live worker. Never queue a task stop for a
    // different worker or send the variant to a decoder that predates it.
    let sent = broker
        .workers
        .lock()
        .get(&session_id)
        .is_some_and(|worker| {
            let supports = match &command {
                WorkerCommand::CancelSubagent { .. } => worker.snapshot.supports_subagent_cancel,
                WorkerCommand::CancelAcpTerminal { target, .. } => {
                    worker.negotiated_protocol
                        >= crate::runtime_wire::ACP_TERMINAL_CANCEL_PROTOCOL_VERSION
                        && worker.welcomed
                        && !worker.crashed_drain_fenced
                        && worker.snapshot.has_connected_owner()
                        && !worker.snapshot.drain_requested
                        && worker.epoch == target.worker_epoch
                }
                _ => false,
            };
            supports
                && worker
                    .tx
                    .send(Frame::WorkerCommand {
                        session_id: session_id.clone(),
                        command,
                    })
                    .is_ok()
        });
    if !sent {
        broker.send_controller(Frame::CommandAck {
            busy: None,
            session_id,
            command_id: id,
            accepted: false,
            reason: Some(rejection.into()),
        });
    }
}
