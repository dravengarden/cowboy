//! Protocol-73 agent journal commands. Detached command handlers share the
//! broker lifecycle gate, including abort and read-only observation.
use super::*;

pub(super) fn handle(command: MachineCommand, context: MachineCommandContext) {
    tokio::spawn(async move {
        let (request_id, result) = match command {
            MachineCommand::AdvanceSessionAgent {
                request_id,
                session_id,
                operation_id,
                from,
                to,
            } => {
                let result = context
                    .durable_state
                    .advance_session_agent(session_id, operation_id, from, to)
                    .await;
                (
                    request_id,
                    result.and_then(|outcome| Ok(serde_json::to_value(outcome)?)),
                )
            }
            MachineCommand::AbortSessionAgentAdvance {
                request_id,
                session_id,
                operation_id,
            } => {
                let result = context
                    .durable_state
                    .abort_session_agent_advance(session_id, operation_id)
                    .await;
                (
                    request_id,
                    result.and_then(|outcome| Ok(serde_json::to_value(outcome)?)),
                )
            }
            MachineCommand::QuerySessionAgent {
                request_id,
                session_id,
            } => {
                let result = context.durable_state.query_session_agent(session_id).await;
                (
                    request_id,
                    result.and_then(|outcome| Ok(serde_json::to_value(outcome)?)),
                )
            }
            MachineCommand::AttestExistingColocated {
                request_id,
                pending,
                expected_cwd,
                allow_in_place,
            } => {
                let result = if pending.machine_id != context.machine_id {
                    Err(anyhow::anyhow!("colocated attestation Machine mismatch"))
                } else {
                    let workspaces = context.workspaces.snapshot().workspaces;
                    crate::session_workspace::colocated::attest_existing_colocated(
                        pending,
                        &expected_cwd,
                        &context.worktree_roots,
                        &workspaces,
                        allow_in_place,
                    )
                    .await
                    .map_err(|error| anyhow::anyhow!("colocated attestation refused: {error:?}"))
                };
                (
                    request_id,
                    result.and_then(|binding| Ok(serde_json::to_value(binding)?)),
                )
            }
            _ => unreachable!("not a session agent command"),
        };
        let _ = context.events.send(MachineEvent::AdapterResponse {
            request_id,
            accepted: result.is_ok(),
            payload: result.as_ref().ok().cloned(),
            detail: result.err().map(|error| error.to_string()),
            refusal: None,
        });
    });
}
