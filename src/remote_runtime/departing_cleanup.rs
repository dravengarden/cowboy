//! Departing worker cleanup-only execution authority across graceful stops
//! (hibernation, reset, account quiesce) and Machine reconnect handovers.

use super::{Shared, WorkerSnapshot, WorkerState};

#[derive(Clone, Debug)]
pub(super) struct DepartingCleanupEpoch {
    pub(super) worker_epoch: String,
    pub(super) execution_binding: Option<crate::execution_environment::ExecutionBinding>,
    /// `Some(id)` for a Controller-queued stop/hibernate/quiesce command;
    /// `None` for an authenticated broker-observed connected `Exited` worker
    /// snapshot (re-establishing cleanup authority across Machine reconnect).
    pub(super) command_id: Option<String>,
}

fn broker_observed_departing(worker: &WorkerSnapshot) -> Option<DepartingCleanupEpoch> {
    if !worker.has_connected_owner()
        || worker.state != WorkerState::Exited
        || worker.exit_detail.is_some()
    {
        return None;
    }
    let binding = worker
        .launch
        .as_ref()
        .and_then(|launch| launch.execution_binding.clone())?;
    Some(DepartingCleanupEpoch {
        worker_epoch: worker.worker_epoch.clone(),
        execution_binding: Some(binding),
        command_id: None,
    })
}

#[cfg(any(test, feature = "test-support"))]
pub(super) fn seed_departing_cleanup_epochs(
    workers: &[WorkerSnapshot],
) -> std::collections::HashMap<String, Vec<DepartingCleanupEpoch>> {
    let mut map = std::collections::HashMap::new();
    for worker in workers {
        if let Some(entry) = broker_observed_departing(worker) {
            map.insert(worker.session_id.clone(), vec![entry]);
        }
    }
    map
}

pub(super) fn observe_departing_cleanup_snapshot(shared: &Shared, worker: &WorkerSnapshot) {
    if !worker.has_connected_owner() {
        shared
            .departing_cleanup_epochs
            .lock()
            .remove(&worker.session_id);
        return;
    }
    let mut map = shared.departing_cleanup_epochs.lock();
    if let Some(entries) = map.get_mut(&worker.session_id) {
        entries.retain(|entry| entry.worker_epoch == worker.worker_epoch);
        if worker.exit_detail.is_some() || worker.state == WorkerState::Crashed {
            // Broker published final stop completion (`hibernated`, `account
            // worker stopped`, etc.) or disconnect crash: revoke broker-observed
            // and completed departure grants for this epoch.
            if worker.exit_detail.is_some() {
                entries.clear();
            } else {
                entries.retain(|entry| entry.command_id.is_some());
            }
        } else if worker.state != WorkerState::Exited {
            entries.retain(|entry| entry.command_id.is_some());
        }
        if entries.is_empty() {
            map.remove(&worker.session_id);
        }
    }
    if let Some(entry) = broker_observed_departing(worker) {
        let entries = map.entry(worker.session_id.clone()).or_default();
        entries.retain(|existing| existing.command_id.is_some());
        entries.push(entry);
    }
}

pub(super) fn retain_departing_cleanup_after_welcome(
    shared: &Shared,
    ids: &std::collections::HashSet<String>,
) {
    let mut map = shared.departing_cleanup_epochs.lock();
    map.retain(|session_id, entries| {
        if !ids.contains(session_id) {
            // Broker Welcome omitted this session: no worker is connected.
            return false;
        }
        !entries.is_empty()
    });
}

pub(super) fn capture_departing_cleanup_for_command(
    shared: &Shared,
    command: &crate::runtime_wire::CoreCommand,
) {
    use crate::runtime_wire::CoreCommand;
    let (session_id, command_id, expected_epoch) = match command {
        CoreCommand::HibernateSession {
            session_id,
            command_id,
            expected_worker_epoch,
        } => (
            session_id.as_str(),
            command_id.as_str(),
            expected_worker_epoch.as_deref(),
        ),
        CoreCommand::StopSession {
            session_id,
            command_id,
        }
        | CoreCommand::QuiesceAccountSession {
            session_id,
            command_id,
            ..
        } => (session_id.as_str(), command_id.as_str(), None),

        _ => return,
    };
    let captured = {
        let workers = shared.workers.lock();
        workers.get(session_id).and_then(|worker| {
            if !worker.has_connected_owner()
                || matches!(worker.state, WorkerState::Exited | WorkerState::Crashed)
            {
                return None;
            }
            if expected_epoch.is_some_and(|exp| exp != worker.worker_epoch) {
                return None;
            }
            let binding = worker
                .launch
                .as_ref()
                .and_then(|launch| launch.execution_binding.clone())?;
            Some(DepartingCleanupEpoch {
                worker_epoch: worker.worker_epoch.clone(),
                execution_binding: Some(binding),
                command_id: Some(command_id.to_owned()),
            })
        })
    };
    if let Some(entry) = captured {
        let mut map = shared.departing_cleanup_epochs.lock();
        let entries = map.entry(session_id.to_owned()).or_default();
        entries.retain(|existing| existing.command_id.as_deref() != Some(command_id));
        entries.push(entry);
    }
}

pub(super) fn clear_departing_cleanup_on_ack(
    shared: &Shared,
    session_id: &str,
    command_id: &str,
    accepted: bool,
    command: Option<&crate::runtime_wire::CoreCommand>,
) {
    let mut map = shared.departing_cleanup_epochs.lock();
    let Some(entries) = map.get_mut(session_id) else {
        return;
    };
    let stop_completed = accepted
        && matches!(
            command,
            Some(
                crate::runtime_wire::CoreCommand::HibernateSession { .. }
                    | crate::runtime_wire::CoreCommand::StopSession { .. }
                    | crate::runtime_wire::CoreCommand::QuiesceAccountSession { .. }
            )
        );
    entries.retain(|entry| {
        if entry.command_id.as_deref() == Some(command_id) {
            return false;
        }
        if stop_completed && entry.command_id.is_none() {
            return false;
        }
        true
    });
    if entries.is_empty() {
        map.remove(session_id);
    }
}

pub(super) fn clear_departing_cleanup_by_ids(
    shared: &Shared,
    session_id: &str,
    command_ids: &[String],
) {
    if command_ids.is_empty() {
        return;
    }
    let mut map = shared.departing_cleanup_epochs.lock();
    let Some(entries) = map.get_mut(session_id) else {
        return;
    };
    entries.retain(|entry| {
        entry
            .command_id
            .as_deref()
            .is_none_or(|id| !command_ids.iter().any(|removed| removed == id))
    });
    if entries.is_empty() {
        map.remove(session_id);
    }
}

pub(super) fn clear_departing_cleanup_if_matches(shared: &Shared, session_id: &str, epoch: &str) {
    let mut map = shared.departing_cleanup_epochs.lock();
    let Some(entries) = map.get_mut(session_id) else {
        return;
    };
    entries.retain(|entry| entry.worker_epoch != epoch);
    if entries.is_empty() {
        map.remove(session_id);
    }
}
