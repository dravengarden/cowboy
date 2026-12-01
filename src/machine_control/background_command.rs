//! Controller RPC for `MachineCommand::BackgroundCommand` (Machine 57+),
//! with split 16-permit control and wait concurrency lanes independent of
//! `execution_calls`.

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Semaphore;

use super::{ConnectionToken, MachineControl, Reply, ReplyKind};
use crate::machine_protocol::background_command::{
    Capability, Command, Response, Scope, TerminalStatus,
};
use crate::machine_protocol::{BACKGROUND_COMMANDS_PROTOCOL_VERSION, MachineCommand};
use crate::store::Store;
use crate::store::background_commands::{
    BackgroundCleanupState, BackgroundCommandState, SettleBackgroundCommand,
};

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

    /// List connected Machines speaking Machine 57+.
    #[must_use]
    pub fn connected_background_command_machines(&self) -> Vec<String> {
        let live = self.live.read();
        live.connections
            .iter()
            .filter(|(_, conn)| conn.protocol >= BACKGROUND_COMMANDS_PROTOCOL_VERSION)
            .map(|(id, _)| id.clone())
            .collect()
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

/// Convert wire [`TerminalStatus`] to durable [`BackgroundCommandState`].
#[must_use]
pub const fn terminal_status_to_state(status: TerminalStatus) -> BackgroundCommandState {
    match status {
        TerminalStatus::Completed => BackgroundCommandState::Completed,
        TerminalStatus::Failed => BackgroundCommandState::Failed,
        TerminalStatus::Expired => BackgroundCommandState::Expired,
        TerminalStatus::Stopped => BackgroundCommandState::Stopped,
        TerminalStatus::Interrupted => BackgroundCommandState::Interrupted,
    }
}

async fn settle_scope_stopped_rows(
    store: &Store,
    rows: &[crate::store::background_commands::BackgroundCommandRecord],
    machine_id: &str,
    reason: &str,
    all_confirmed: bool,
) {
    let now_ms = chrono::Utc::now().timestamp_millis();
    let cleanup_state = if all_confirmed {
        BackgroundCleanupState::Confirmed
    } else {
        BackgroundCleanupState::Unconfirmed
    };
    for row in rows.iter().filter(|r| r.target_machine_id == machine_id) {
        let _ = store
            .settle_background_command(SettleBackgroundCommand {
                command_id: row.command_id.clone(),
                state: BackgroundCommandState::Stopped,
                cleanup_state,
                exit_code: None,
                reason: Some(reason.to_owned()),
                output_preview: None,
                output_total_bytes: row.output_total_bytes,
                output_truncated: row.output_truncated,
                finished_at_ms: now_ms,
                now_ms,
                enqueue_notice: false,
                notice_text: None,
            })
            .await;
    }
}

/// Stop every active or unconfirmed background command belonging to `session_id`
/// across its Target Machines. Returns `true` ONLY when a fresh store query
/// confirms zero active or unconfirmed rows remain.
pub async fn stop_session_background_commands(
    store: &Store,
    machine_control: &MachineControl,
    session_id: &str,
    reason: &str,
) -> bool {
    let Ok(rows) = store
        .active_or_unconfirmed_background_commands_for_session(session_id)
        .await
    else {
        return false;
    };
    if rows.is_empty() {
        return true;
    }
    let machines: std::collections::BTreeSet<String> = rows
        .iter()
        .map(|row| row.target_machine_id.clone())
        .collect();
    for machine_id in machines {
        if let Ok(Response::ScopeStopped { all_confirmed, .. }) = machine_control
            .background_command(
                &machine_id,
                Command::StopScope {
                    scope: Scope::Session(session_id.to_owned()),
                    reason: reason.to_owned(),
                },
                Duration::from_secs(20),
            )
            .await
        {
            settle_scope_stopped_rows(store, &rows, &machine_id, reason, all_confirmed).await;
        }
    }
    store
        .active_or_unconfirmed_background_commands_for_session(session_id)
        .await
        .is_ok_and(|remaining| remaining.is_empty())
}

/// Stop every active or unconfirmed background command belonging to `account_id`
/// across its Target Machines, repeating up to 3 passes until a fresh store
/// query confirms zero active or unconfirmed rows remain.
pub async fn stop_account_background_commands(
    store: &Store,
    machine_control: &MachineControl,
    account_id: &str,
    reason: &str,
) -> bool {
    if account_id.is_empty() {
        return true;
    }
    for _ in 0..3 {
        let Ok(rows) = store
            .active_or_unconfirmed_background_commands_for_account(account_id)
            .await
        else {
            return false;
        };
        if rows.is_empty() {
            return true;
        }
        let machines: std::collections::BTreeSet<String> = rows
            .iter()
            .map(|row| row.target_machine_id.clone())
            .collect();
        let mut any_confirmed = false;
        for machine_id in machines {
            if let Ok(Response::ScopeStopped { all_confirmed, .. }) = machine_control
                .background_command(
                    &machine_id,
                    Command::StopScope {
                        scope: Scope::Account(account_id.to_owned()),
                        reason: reason.to_owned(),
                    },
                    Duration::from_secs(20),
                )
                .await
            {
                if all_confirmed {
                    any_confirmed = true;
                }
                settle_scope_stopped_rows(store, &rows, &machine_id, reason, all_confirmed).await;
            }
        }
        if !any_confirmed {
            break;
        }
    }
    store
        .active_or_unconfirmed_background_commands_for_account(account_id)
        .await
        .is_ok_and(|remaining| remaining.is_empty())
}
