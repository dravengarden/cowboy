use super::{AgentCommand, Frame, Shared, WorkerCommand, command_ack, mpsc};

pub(super) fn stop(
    shared: &Shared,
    tx: Option<&mpsc::UnboundedSender<AgentCommand>>,
    command: WorkerCommand,
) -> Frame {
    let (id, command) = match command {
        WorkerCommand::CancelSubagent {
            command_id,
            subagent_session_id,
        } => (
            command_id,
            AgentCommand::CancelSubagent {
                subagent_session_id,
            },
        ),
        WorkerCommand::CancelAcpTerminal { command_id, target } => {
            let snapshot = shared.snapshot();
            if snapshot.worker_epoch != target.worker_epoch
                || snapshot.drain_requested
                || shared.managed_read_only()
                || !shared.workspace_is_current()
            {
                return command_ack(
                    shared,
                    command_id,
                    false,
                    Some("terminal assignment expired".into()),
                );
            }
            (
                command_id.clone(),
                AgentCommand::CancelAcpTerminal { command_id, target },
            )
        }
        _ => unreachable!("task stop command"),
    };
    if !shared.mark_command(&id) {
        return command_ack(shared, id, true, Some("duplicate".into()));
    }
    forward(shared, tx, id, Some(command))
}

pub(super) fn forward(
    shared: &Shared,
    tx: Option<&mpsc::UnboundedSender<AgentCommand>>,
    command_id: String,
    agent_command: Option<AgentCommand>,
) -> Frame {
    let sent = match (agent_command, tx) {
        (Some(command), Some(tx)) => shared.forward(tx, command),
        (Some(_), None) => false,
        (None, _) => true,
    };
    if sent {
        command_ack(shared, command_id, true, None)
    } else {
        // A reconnect may safely retry a command that never reached ACP.
        // TurnStarted is deferred until ACP acquires `prompt_lock`, so a failed
        // forward never leaves a stale Busy state or clobbers a clean recycle.
        shared.unmark_command(&command_id);
        shared.remove_prompt_command_id(&command_id);
        shared.retire_accepted_unstarted_prompt(&command_id);
        command_ack(
            shared,
            command_id,
            false,
            Some("ACP command loop is closed".to_owned()),
        )
    }
}
