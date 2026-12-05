//! Controller RPC for `MachineCommand::BackgroundCommand` (Machine 57+),
//! with split 16-permit control and wait concurrency lanes independent of
//! `execution_calls`.

use std::collections::{BTreeSet, HashSet};
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Semaphore;

use super::{ConnectionToken, MachineControl, Reply, ReplyKind};
use crate::machine_protocol::background_command::{
    Capability, Command, ReconcileEntry, Response, Scope, TerminalStatus,
};
use crate::machine_protocol::{BACKGROUND_COMMANDS_PROTOCOL_VERSION, MachineCommand};
use crate::store::Store;
use crate::store::background_commands::{
    BackgroundCleanupState, BackgroundCommandRecord, BackgroundCommandState,
    SettleBackgroundCommand,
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
            let required = if matches!(command, Command::WatchProgress { .. }) {
                crate::machine_protocol::BACKGROUND_COMMAND_PROGRESS_PROTOCOL_VERSION
            } else {
                BACKGROUND_COMMANDS_PROTOCOL_VERSION
            };
            if conn.protocol < required {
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

async fn settle_stopped_row(
    store: &Store,
    row: &BackgroundCommandRecord,
    state: BackgroundCommandState,
    cleanup_state: BackgroundCleanupState,
    exit_code: Option<i32>,
    reason: Option<String>,
    finished_at_ms: i64,
) {
    let now_ms = chrono::Utc::now().timestamp_millis();
    let _ = store
        .settle_background_command(SettleBackgroundCommand {
            command_id: row.command_id.clone(),
            state,
            cleanup_state,
            exit_code,
            reason,
            output_preview: None,
            output_total_bytes: row.output_total_bytes,
            output_truncated: row.output_truncated,
            finished_at_ms,
            now_ms,
            enqueue_notice: false,
            notice_text: None,
        })
        .await;
}

/// Stop every active/unconfirmed row in `machine_rows` on `machine_id`,
/// reconciling and tombstoning any row absent from `StopScope`'s `stopped_ids`
/// (such as an in-flight `Start` that has not yet created its manifest) so a
/// late `Start` can never race past Clear/Close/Delete/Revocation.
async fn stop_rows_on_machine(
    store: &Store,
    machine_control: &MachineControl,
    machine_id: &str,
    scope: Scope,
    machine_rows: &[&BackgroundCommandRecord],
    reason: &str,
) -> bool {
    let Ok(Response::ScopeStopped { stopped_ids, .. }) = machine_control
        .background_command(
            machine_id,
            Command::StopScope {
                scope,
                reason: reason.to_owned(),
            },
            Duration::from_secs(20),
        )
        .await
    else {
        return false;
    };
    let stopped_set: HashSet<&str> = stopped_ids.iter().map(String::as_str).collect();
    let now_ms = chrono::Utc::now().timestamp_millis();
    let mut any_confirmed = false;
    let mut missing_rows: Vec<&BackgroundCommandRecord> = Vec::new();
    for row in machine_rows {
        if stopped_set.contains(row.command_id.as_str()) {
            settle_stopped_row(
                store,
                row,
                BackgroundCommandState::Stopped,
                BackgroundCleanupState::Confirmed,
                None,
                Some(reason.to_owned()),
                now_ms,
            )
            .await;
            any_confirmed = true;
            let _ = machine_control
                .background_command(
                    machine_id,
                    Command::Purge {
                        command_id: row.command_id.clone(),
                    },
                    Duration::from_secs(10),
                )
                .await;
        } else {
            missing_rows.push(*row);
        }
    }
    if missing_rows.is_empty() {
        return any_confirmed;
    }
    let expected_ids: Vec<String> = missing_rows.iter().map(|r| r.command_id.clone()).collect();
    let Ok(Response::Reconciled { entries, .. }) = machine_control
        .background_command(
            machine_id,
            Command::Reconcile {
                expected_ids,
                include_all_manifests: false,
            },
            Duration::from_secs(20),
        )
        .await
    else {
        return any_confirmed;
    };
    let by_id: std::collections::HashMap<&str, &BackgroundCommandRecord> = missing_rows
        .into_iter()
        .map(|r| (r.command_id.as_str(), r))
        .collect();
    for entry in entries {
        if settle_missing_reconcile_entry(store, machine_control, machine_id, &by_id, entry, reason)
            .await
        {
            any_confirmed = true;
        }
    }
    any_confirmed
}

async fn settle_missing_reconcile_entry(
    store: &Store,
    machine_control: &MachineControl,
    machine_id: &str,
    by_id: &std::collections::HashMap<&str, &BackgroundCommandRecord>,
    entry: ReconcileEntry,
    reason: &str,
) -> bool {
    let now_ms = chrono::Utc::now().timestamp_millis();
    match entry {
        ReconcileEntry::NotFoundTombstoned { command_id } => {
            let Some(row) = by_id.get(command_id.as_str()) else {
                return false;
            };
            // Target Machine atomically tombstoned `command_id` via
            // `renameat2(RENAME_NOREPLACE)`, so any late `Start` will be refused.
            settle_stopped_row(
                store,
                row,
                BackgroundCommandState::Stopped,
                BackgroundCleanupState::Confirmed,
                None,
                Some(reason.to_owned()),
                now_ms,
            )
            .await;
            true
        }
        ReconcileEntry::Terminal(report) => {
            let Some(row) = by_id.get(report.command_id.as_str()) else {
                return false;
            };
            settle_missing_terminal(store, machine_control, machine_id, row, *report, reason).await
        }
        ReconcileEntry::Running { command_id, .. } => {
            let Some(row) = by_id.get(command_id.as_str()) else {
                return false;
            };
            settle_missing_running(store, machine_control, machine_id, row, command_id, reason)
                .await
        }
    }
}

async fn settle_missing_terminal(
    store: &Store,
    machine_control: &MachineControl,
    machine_id: &str,
    row: &BackgroundCommandRecord,
    report: crate::machine_protocol::background_command::TerminalReport,
    reason: &str,
) -> bool {
    let mut confirmed = report.cleanup_confirmed;
    if !confirmed
        && let Ok(Response::Stopped {
            cleanup_confirmed: true,
            ..
        }) = machine_control
            .background_command(
                machine_id,
                Command::Stop {
                    command_id: report.command_id.clone(),
                    reason: reason.to_owned(),
                },
                Duration::from_secs(20),
            )
            .await
    {
        confirmed = true;
    }
    let cleanup_state = if confirmed {
        BackgroundCleanupState::Confirmed
    } else {
        BackgroundCleanupState::Unconfirmed
    };
    settle_stopped_row(
        store,
        row,
        terminal_status_to_state(report.status),
        cleanup_state,
        report.exit_code,
        report.reason.or_else(|| Some(reason.to_owned())),
        report.finished_at_ms,
    )
    .await;
    if confirmed {
        let _ = machine_control
            .background_command(
                machine_id,
                Command::Purge {
                    command_id: report.command_id,
                },
                Duration::from_secs(10),
            )
            .await;
    }
    confirmed
}

async fn settle_missing_running(
    store: &Store,
    machine_control: &MachineControl,
    machine_id: &str,
    row: &BackgroundCommandRecord,
    command_id: String,
    reason: &str,
) -> bool {
    let now_ms = chrono::Utc::now().timestamp_millis();
    // A `Start` raced in between `StopScope` and `Reconcile`; stop it explicitly.
    let Ok(Response::Stopped {
        cleanup_confirmed: true,
        terminal,
        ..
    }) = machine_control
        .background_command(
            machine_id,
            Command::Stop {
                command_id: command_id.clone(),
                reason: reason.to_owned(),
            },
            Duration::from_secs(20),
        )
        .await
    else {
        return false;
    };
    let (state, exit_code, term_reason, finished_at) = match terminal {
        Some(report) => (
            terminal_status_to_state(report.status),
            report.exit_code,
            report.reason.or_else(|| Some(reason.to_owned())),
            report.finished_at_ms,
        ),
        None => (
            BackgroundCommandState::Stopped,
            None,
            Some(reason.to_owned()),
            now_ms,
        ),
    };
    settle_stopped_row(
        store,
        row,
        state,
        BackgroundCleanupState::Confirmed,
        exit_code,
        term_reason,
        finished_at,
    )
    .await;
    let _ = machine_control
        .background_command(
            machine_id,
            Command::Purge { command_id },
            Duration::from_secs(10),
        )
        .await;
    true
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
    for _ in 0..2 {
        let Ok(rows) = store
            .active_or_unconfirmed_background_commands_for_session(session_id)
            .await
        else {
            return false;
        };
        if rows.is_empty() {
            return true;
        }
        let machines: BTreeSet<String> = rows
            .iter()
            .map(|row| row.target_machine_id.clone())
            .collect();
        let mut any_confirmed = false;
        for machine_id in machines {
            let machine_rows: Vec<&BackgroundCommandRecord> = rows
                .iter()
                .filter(|r| r.target_machine_id == machine_id)
                .collect();
            if stop_rows_on_machine(
                store,
                machine_control,
                &machine_id,
                Scope::Session(session_id.to_owned()),
                &machine_rows,
                reason,
            )
            .await
            {
                any_confirmed = true;
            }
        }
        if !any_confirmed {
            break;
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
        let machines: BTreeSet<String> = rows
            .iter()
            .map(|row| row.target_machine_id.clone())
            .collect();
        let mut any_confirmed = false;
        for machine_id in machines {
            let machine_rows: Vec<&BackgroundCommandRecord> = rows
                .iter()
                .filter(|r| r.target_machine_id == machine_id)
                .collect();
            if stop_rows_on_machine(
                store,
                machine_control,
                &machine_id,
                Scope::Account(account_id.to_owned()),
                &machine_rows,
                reason,
            )
            .await
            {
                any_confirmed = true;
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
