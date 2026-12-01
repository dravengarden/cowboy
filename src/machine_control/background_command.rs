//! Controller RPC for `MachineCommand::BackgroundCommand` (Machine 57+),
//! with split 16-permit control and wait concurrency lanes independent of
//! `execution_calls`.

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Semaphore;

use super::{ConnectionToken, MachineControl, Reply, ReplyKind};
use crate::machine_protocol::background_command::{Capability, Command, Response};
use crate::machine_protocol::{BACKGROUND_COMMANDS_PROTOCOL_VERSION, MachineCommand};

/// Dedicated concurrency permits for fast control commands (`Start`, `Stop`,
/// `StopScope`, `Reconcile`, `Purge`, and instant `Read(wait_ms=0)`).
pub(super) const BG_CONTROL_LANE_PERMITS: usize = 16;
/// Dedicated concurrency permits for long-polling `Read(wait_ms>0)` calls.
pub(super) const BG_WAIT_LANE_PERMITS: usize = 16;
/// Timeout waiting for a concurrency permit on the chosen lane.
const LANE_ACQUIRE_TIMEOUT: Duration = Duration::from_secs(5);

/// Typed RPC error distinguishing a provable pre-dispatch refusal from an
/// uncertain post-dispatch failure (timeout, disconnect, or dropped reply).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BackgroundCommandRpcError {
    NotDispatched(String),
    Uncertain(String),
}

impl MachineControl {
    /// Record the background-command capability reported by `token`.
    pub fn set_background_commands_capability(
        &self,
        token: &ConnectionToken,
        capability: Option<Capability>,
    ) {
        let mut live = self.live.write();
        if live.is_current(token)
            && let Some(conn) = live.connections.get_mut(token.machine_id())
        {
            conn.background_commands = capability;
        }
    }

    /// Whether `machine` currently speaks Machine 57+ and advertised
    /// `background_commands.ready == true`.
    #[must_use]
    pub fn background_commands_ready(&self, machine: &str) -> bool {
        let live = self.live.read();
        live.connections.get(machine).is_some_and(|conn| {
            conn.protocol >= BACKGROUND_COMMANDS_PROTOCOL_VERSION
                && conn
                    .background_commands
                    .as_ref()
                    .is_some_and(|cap| cap.ready)
        })
    }

    /// Current background-command capability of `machine`, if connected.
    #[must_use]
    pub fn background_commands_capability(
        &self,
        machine: &str,
    ) -> Option<(u16, Option<Capability>)> {
        let live = self.live.read();
        live.connections
            .get(machine)
            .map(|conn| (conn.protocol, conn.background_commands.clone()))
    }

    /// Send one `MachineCommand::BackgroundCommand` over the appropriate split
    /// concurrency lane (`bg_wait_lane` for `Read(wait_ms > 0)`,
    /// `bg_control_lane` for `Start`/`Stop`/`StopScope`/`Reconcile`/`Purge`/instant `Read`).
    pub async fn background_command(
        &self,
        machine: &str,
        command: Command,
        timeout: Duration,
    ) -> Result<Response, BackgroundCommandRpcError> {
        let lane: Arc<Semaphore> = {
            let live = self.live.read();
            let Some(conn) = live.connections.get(machine) else {
                return Err(BackgroundCommandRpcError::NotDispatched(
                    "machine_offline".into(),
                ));
            };
            if conn.protocol < BACKGROUND_COMMANDS_PROTOCOL_VERSION {
                return Err(BackgroundCommandRpcError::NotDispatched(
                    "machine_upgrade_required".into(),
                ));
            }
            if command.is_wait_lane() {
                Arc::clone(&conn.bg_wait_lane)
            } else {
                Arc::clone(&conn.bg_control_lane)
            }
        };
        let _permit = tokio::time::timeout(LANE_ACQUIRE_TIMEOUT, lane.acquire_owned())
            .await
            .map_err(|_| BackgroundCommandRpcError::NotDispatched("machine_lane_busy".into()))?
            .map_err(|_| BackgroundCommandRpcError::NotDispatched("machine_offline".into()))?;

        let request_id = format!("bg-cmd-rpc-{}", uuid::Uuid::new_v4());
        let (rx, _pending) = self
            .begin_request(
                machine,
                &request_id,
                MachineCommand::BackgroundCommand {
                    request_id: request_id.clone(),
                    request: Box::new(command),
                },
                ReplyKind::BackgroundCommand,
                None,
            )
            .map_err(BackgroundCommandRpcError::NotDispatched)?;

        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Reply::BackgroundCommand(response))) => Ok(*response),
            _ => Err(BackgroundCommandRpcError::Uncertain(
                "background_command_rpc_unconfirmed".into(),
            )),
        }
    }
}
