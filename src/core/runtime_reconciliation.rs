//! Restart reconciliation of restored Busy turns: a turn without a worker
//! snapshot is reported cut off only after its runtime Machine has had its
//! chance to replay snapshots.
use super::{Event, Hub, Status, WorkerSnapshot};

pub(super) const RESTART_DETAIL: &str = "turn cut off by a cowboy restart — it never finished";

/// Restore the Controller status from an observed runtime, otherwise use
/// the persisted lifecycle and its bounded missing-Busy recovery behavior.
pub(super) fn restored_status(
    persisted: Status,
    runtime: Option<&WorkerSnapshot>,
    defer_missing_busy: bool,
) -> Status {
    use crate::runtime_wire::WorkerState;
    match runtime.map(|worker| worker.state) {
        Some(WorkerState::Starting) => Status::Starting,
        Some(WorkerState::Running) => Status::Running,
        Some(WorkerState::Busy) => Status::Busy,
        Some(WorkerState::Draining) => {
            if runtime.is_some_and(|worker| worker.current_turn_id.is_some()) {
                Status::Busy
            } else {
                Status::Running
            }
        }
        Some(WorkerState::Exited) => Status::Exited,
        Some(WorkerState::Crashed) => Status::Crashed,
        None => match persisted {
            // No detached owner survived: preserve the original
            // restart-recovery behavior unless production startup
            // is still inside its bounded runtime reconnect window.
            Status::Busy if defer_missing_busy => Status::Busy,
            Status::Busy => Status::Interrupted,
            Status::Exited | Status::Crashed | Status::Interrupted => persisted,
            Status::Running | Status::Starting => Status::Exited,
        },
    }
}

impl Hub {
    /// Finalize persisted Busy sessions whose detached owner did not reconnect
    /// within the server's bounded grace period. Returns exactly the sessions
    /// newly marked Interrupted for observability.
    pub fn finalize_runtime_reconciliation(&self) -> Vec<String> {
        self.finalize_settled_runtime_reconciliation(|_| true)
    }

    /// Finalize only restored Busy sessions whose runtime Machine has had
    /// its chance to replay worker snapshots (`settled(machine_id)`). A
    /// Machine that is itself restarting can reconnect long after the
    /// Controller's grace; judging its sessions before then reports turns
    /// whose workers survived as cut off. Unsettled sessions stay pending.
    pub fn finalize_settled_runtime_reconciliation(
        &self,
        settled: impl Fn(&str) -> bool,
    ) -> Vec<String> {
        let pending: Vec<String> = self
            .inner
            .runtime_reconciliation
            .lock()
            .iter()
            .cloned()
            .collect();
        let mut interrupted = Vec::new();
        for id in pending {
            let placement = self.inner.sessions.lock().get(&id).map(|session| {
                (
                    session.meta.status,
                    session.meta.machine_id.clone(),
                    session.lifecycle_epoch,
                )
            });
            let finalize = match &placement {
                Some((Status::Busy, machine_id, _)) => settled(machine_id),
                _ => true,
            };
            // A snapshot claims the pending entry and advances the revision
            // before projecting its state. The conditional write loses to it.
            if !finalize || !self.inner.runtime_reconciliation.lock().contains(&id) {
                continue;
            }
            if let Some((Status::Busy, _, epoch)) = placement
                && self.reconcile_missing_turn_at(&id, Status::Exited, (Status::Busy, epoch))
            {
                interrupted.push(id.clone());
            }
            self.inner.runtime_reconciliation.lock().remove(&id);
        }
        interrupted
    }

    /// Whether this restored session still awaits its runtime's snapshots.
    #[must_use]
    pub fn session_runtime_reconciliation_pending(&self, session_id: &str) -> bool {
        self.inner
            .runtime_reconciliation
            .lock()
            .contains(session_id)
    }

    /// Whether restored Busy sessions still await their Machine's snapshots.
    #[must_use]
    pub fn runtime_reconciliation_pending(&self) -> bool {
        !self.inner.runtime_reconciliation.lock().is_empty()
    }
}

impl Hub {
    pub(super) fn reconcile_missing_turn_at(
        &self,
        id: &str,
        completed_status: Status,
        revision: (Status, u64),
    ) -> bool {
        let completed = self.inner.sessions.lock().get(id).is_some_and(|s| {
            let start = s.log.iter().rev().find(|e| {
                matches!(&e.event,
                Event::Update { update } if update["sessionUpdate"] == "user_message_chunk")
            });
            start.is_some_and(|start| {
                s.log
                    .iter()
                    .rev()
                    .take_while(|e| e.seq > start.seq)
                    .find_map(|e| match &e.event {
                        Event::TurnEnd { stop_reason, .. } => {
                            Some(super::normal_turn_completion(stop_reason))
                        }
                        Event::Lifecycle {
                            status: Status::Busy,
                            ..
                        } => Some(false),
                        Event::Update { update }
                            if update["sessionUpdate"] == crate::context_rollover::CLEAR_UPDATE =>
                        {
                            Some(false)
                        }
                        _ => None,
                    })
                    == Some(true)
            })
        });
        if completed {
            self.set_status_if_revision(id, Some(revision), completed_status, None);
            false
        } else {
            self.record_restart_interruption_at(id, revision)
        }
    }
}

impl Hub {
    /// Decide whether an incoming runtime snapshot may project lifecycle state
    /// into the Hub. A real connected owner atomically settles startup
    /// reconciliation. A broker-only placeholder is ignored while a persisted
    /// Busy turn is still waiting for its owner, so it cannot overwrite Busy
    /// with a speculative Starting/Running state.
    pub fn accept_runtime_snapshot(&self, worker: &WorkerSnapshot) -> bool {
        if !self.accepts_runtime_projection(&worker.session_id)
            || !self.matches_runtime_snapshot_binding(worker)
        {
            return false;
        }
        if worker.has_connected_owner() {
            let (settling, revision) = {
                let mut sessions = self.inner.sessions.lock();
                let settling = self
                    .inner
                    .runtime_reconciliation
                    .lock()
                    .remove(&worker.session_id);
                if let Some(session) = sessions.get_mut(&worker.session_id)
                    && settling
                    && session.meta.status == Status::Busy
                {
                    session.lifecycle_epoch = session.lifecycle_epoch.wrapping_add(1);
                }
                (
                    settling,
                    sessions
                        .get(&worker.session_id)
                        .map(|s| (s.meta.status, s.lifecycle_epoch)),
                )
            };
            if settling {
                if worker.owns_in_flight_turn() {
                    tracing::info!(
                        session = %worker.session_id,
                        worker_epoch = %worker.worker_epoch,
                        "detached worker adopted restored in-flight turn"
                    );
                } else {
                    tracing::warn!(
                        session = %worker.session_id,
                        worker_epoch = %worker.worker_epoch,
                        state = ?worker.state,
                        "detached worker reconnected without the restored turn"
                    );
                    if let Some(revision @ (Status::Busy, _)) = revision {
                        self.reconcile_missing_turn_at(
                            &worker.session_id,
                            Status::Running,
                            revision,
                        );
                    }
                }
            }
            true
        } else {
            !self
                .inner
                .runtime_reconciliation
                .lock()
                .contains(&worker.session_id)
        }
    }
}

pub(crate) fn normal_turn_completion(reason: &str) -> bool {
    matches!(
        reason.to_ascii_lowercase().replace('_', "").as_str(),
        "endturn" | "done"
    )
}

impl Hub {
    pub(super) fn advance_restart_epoch(
        &self,
        session_id: &str,
        s: &mut super::Session,
        was: Status,
        status: Status,
        detail: Option<&str>,
    ) {
        if was != status || status == Status::Interrupted {
            self.inner.restart_interrupted.lock().remove(session_id);
        }
        if was != status || status == Status::Interrupted {
            s.lifecycle_epoch = s.lifecycle_epoch.wrapping_add(1);
        }
        if status == Status::Interrupted && detail == Some(RESTART_DETAIL) {
            self.inner
                .restart_interrupted
                .lock()
                .insert(session_id.to_owned(), s.lifecycle_epoch);
        }
    }
}

#[cfg(test)]
#[test]
fn agent_switch_after_a_completed_turn_is_not_an_interruption() {
    use super::Envelope;
    use super::runtime_reconciliation_tests::restored_busy;
    let hub = Hub::new();
    let mut row = restored_busy("switched");
    row.log = vec![
        Envelope {
            session_id: "switched".into(),
            seq: 0,
            cmid: None,
            event: Event::Update {
                update: serde_json::json!({"sessionUpdate":"user_message_chunk"}),
            },
        },
        Envelope {
            session_id: "switched".into(),
            seq: 1,
            cmid: None,
            event: Event::TurnEnd {
                stop_reason: "end_turn".into(),
                usage: None,
            },
        },
        Envelope {
            session_id: "switched".into(),
            seq: 2,
            cmid: None,
            event: Event::Update {
                update: serde_json::json!({"sessionUpdate":crate::context_rollover::AGENT_SWITCH_UPDATE}),
            },
        },
    ];
    row.next_seq = 3;
    row.event_count = 3;
    hub.restore_reconciling_runtime(vec![row]);
    let revision = {
        let sessions = hub.inner.sessions.lock();
        let s = &sessions["switched"];
        (s.meta.status, s.lifecycle_epoch)
    };
    assert!(!hub.reconcile_missing_turn_at("switched", Status::Running, revision));
}
