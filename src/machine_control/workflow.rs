//! Controller RPC for `MachineCommand::Workflow` (Machine 60+), with a
//! dedicated 16-permit control lane independent of `execution_calls` and
//! `background_commands`.

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Semaphore;

use super::{ConnectionToken, MachineControl, Reply, ReplyKind};
use crate::machine_protocol::workflow::{
    Capability, Command, Response, RpcResponse, TerminalStatus,
};
use crate::machine_protocol::{MachineCommand, WORKFLOWS_PROTOCOL_VERSION};
use crate::store::workflows::WorkflowState;

/// Dedicated concurrency permits for workflow control commands (`Start`,
/// `Stop`, `StopScope`, `Reconcile`, `Purge`, `HeartbeatLease`).
pub(super) const WF_CONTROL_LANE_PERMITS: usize = 16;
const LANE_ACQUIRE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WorkflowRpcError {
    NotDispatched(String),
    Uncertain(String),
}

impl MachineControl {
    /// Record the Target-hosted workflow capability reported by `token`.
    pub fn set_workflows_capability(
        &self,
        token: &ConnectionToken,
        capability: Option<Capability>,
    ) {
        let mut live = self.live.write();
        if live.is_current(token)
            && let Some(conn) = live.connections.get_mut(token.machine_id())
        {
            conn.workflows = capability;
        }
    }

    /// Whether `machine` speaks Machine 60+ and advertised `workflows.ready == true`.
    #[must_use]
    pub fn workflows_ready(&self, machine: &str) -> bool {
        let live = self.live.read();
        live.connections.get(machine).is_some_and(|conn| {
            conn.protocol >= WORKFLOWS_PROTOCOL_VERSION
                && conn.workflows.as_ref().is_some_and(|cap| cap.ready)
        })
    }

    /// Current workflow capability of `machine`, if connected.
    #[must_use]
    pub fn workflows_capability(&self, machine: &str) -> Option<(u16, Option<Capability>)> {
        let live = self.live.read();
        live.connections
            .get(machine)
            .map(|conn| (conn.protocol, conn.workflows.clone()))
    }

    /// Whether `machine` currently speaks Machine 60+ (Runtime or Target).
    #[must_use]
    pub fn supports_workflows_protocol(&self, machine: &str) -> bool {
        self.live
            .read()
            .connections
            .get(machine)
            .is_some_and(|conn| conn.protocol >= WORKFLOWS_PROTOCOL_VERSION)
    }

    /// Whether `machine` speaks Machine 60+ and its active worker binary
    /// verified `--workflow-agent-policy` support.
    #[must_use]
    pub fn worker_supports_workflow_policy(&self, machine: &str) -> bool {
        let live = self.live.read();
        live.connections.get(machine).is_some_and(|conn| {
            conn.protocol >= WORKFLOWS_PROTOCOL_VERSION
                && conn
                    .workflows
                    .as_ref()
                    .is_some_and(|cap| cap.worker_policy_supported)
        })
    }

    /// List connected Machines speaking Machine 60+.
    #[must_use]
    pub fn connected_workflow_machines(&self) -> Vec<String> {
        let live = self.live.read();
        live.connections
            .iter()
            .filter(|(_, conn)| conn.protocol >= WORKFLOWS_PROTOCOL_VERSION)
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// Send one `MachineCommand::Workflow` and await its correlated reply.
    pub async fn workflow_command(
        &self,
        machine: &str,
        command: Command,
        timeout: Duration,
    ) -> Result<Response, WorkflowRpcError> {
        let lane: Arc<Semaphore> = {
            let live = self.live.read();
            let Some(conn) = live.connections.get(machine) else {
                return Err(WorkflowRpcError::NotDispatched("machine_offline".into()));
            };
            if conn.protocol < WORKFLOWS_PROTOCOL_VERSION {
                return Err(WorkflowRpcError::NotDispatched(
                    "machine_upgrade_required".into(),
                ));
            }
            Arc::clone(&conn.wf_control_lane)
        };
        let _permit = tokio::time::timeout(LANE_ACQUIRE_TIMEOUT, lane.acquire_owned())
            .await
            .map_err(|_| WorkflowRpcError::NotDispatched("machine_lane_busy".into()))?
            .map_err(|_| WorkflowRpcError::NotDispatched("machine_offline".into()))?;

        let request_id = format!("wf-cmd-rpc-{}", uuid::Uuid::new_v4());
        let (rx, _pending) = self
            .begin_request(
                machine,
                &request_id,
                MachineCommand::Workflow {
                    request_id: request_id.clone(),
                    request: Box::new(command),
                },
                ReplyKind::Workflow,
                None,
            )
            .map_err(WorkflowRpcError::NotDispatched)?;

        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Reply::Workflow(response))) => Ok(*response),
            _ => Err(WorkflowRpcError::Uncertain(
                "workflow_command_rpc_unconfirmed".into(),
            )),
        }
    }

    /// Deliver an asynchronous `RpcReply` back to a Target Machine workflow bridge
    /// without occupying the control semaphore.
    pub fn send_workflow_rpc_reply(
        &self,
        machine: &str,
        workflow_id: String,
        run_incarnation: String,
        rpc_id: String,
        response: RpcResponse,
    ) -> bool {
        let live = self.live.read();
        let Some(conn) = live.connections.get(machine) else {
            return false;
        };
        if conn.protocol < WORKFLOWS_PROTOCOL_VERSION {
            return false;
        }
        let request_id = format!("wf-reply-{}", uuid::Uuid::new_v4());
        conn.tx
            .send(MachineCommand::Workflow {
                request_id,
                request: Box::new(Command::RpcReply {
                    workflow_id,
                    run_incarnation,
                    rpc_id,
                    response: Box::new(response),
                }),
            })
            .is_ok()
    }
}

/// Convert wire [`TerminalStatus`] to durable [`WorkflowState`].
#[must_use]
pub const fn terminal_status_to_state(status: TerminalStatus) -> WorkflowState {
    match status {
        TerminalStatus::Completed => WorkflowState::Completed,
        TerminalStatus::Failed => WorkflowState::Failed,
        TerminalStatus::Expired => WorkflowState::Expired,
        TerminalStatus::Stopped => WorkflowState::Stopped,
        TerminalStatus::Interrupted => WorkflowState::Interrupted,
    }
}
