use super::{Hub, Outbound, Session, Status};
use crate::runtime_wire::{WorkerSnapshot, WorkerState};

#[derive(Debug, Default)]
pub(super) struct WorkerBackground {
    pub(super) level: Option<u32>,
    live_worker: bool,
    reports_pins: bool,
    pins: Option<u32>,
    rows: u32,
    worker_rows: u32,
    passive_rows: u32,
    watermark: u64,
}

impl WorkerBackground {
    pub(super) fn restored(worker: Option<&WorkerSnapshot>, meta: &mut super::SessionMeta) -> Self {
        let mut background = Self::default();
        if let Some(worker) = worker {
            background.apply_snapshot(worker);
        }
        meta.background_tasks = background.count();
        meta.passive_background_tasks = background.passive_count();
        meta.worker_pinned = background.worker_pinned();
        background
    }

    fn apply_snapshot(&mut self, worker: &WorkerSnapshot) {
        self.live_worker = worker.has_connected_owner()
            && !matches!(worker.state, WorkerState::Exited | WorkerState::Crashed);
        self.reports_pins = worker.reports_worker_pins;
        self.pins = worker.effective_worker_pins(worker.reports_worker_pins);
        if worker.state == WorkerState::Exited {
            self.level = Some(0);
            self.pins = Some(0);
        } else if let Some(level) = worker.background_tasks {
            self.level = Some(level);
        }
    }

    pub(super) fn worker_pins(&self) -> Option<u32> {
        self.pins
    }

    pub(super) fn worker_pinned(&self) -> bool {
        self.live_worker && self.pins != Some(0)
    }

    pub(super) fn set_live_worker(&mut self, live: bool) {
        self.live_worker = live;
    }

    fn count(&self) -> u32 {
        self.rows.saturating_add(
            self.level
                .unwrap_or_default()
                .saturating_sub(self.worker_rows),
        )
    }

    fn passive_count(&self) -> u32 {
        self.passive_rows.min(self.count())
    }
}

impl Session {
    pub(super) fn reset_worker_background(&mut self, exited: bool) -> bool {
        self.worker_background.level = Some(0);
        self.worker_background.pins = exited.then_some(0);
        if exited {
            self.worker_background.live_worker = false;
        }
        self.refresh_background_state()
    }

    pub(super) fn sync_worker_background_for_status(&mut self, status: Status) -> bool {
        match status {
            Status::Starting => self.reset_worker_background(false),
            Status::Exited | Status::Interrupted => self.reset_worker_background(true),
            Status::Crashed => {
                self.worker_background.set_live_worker(false);
                self.refresh_background_state()
            }
            Status::Running | Status::Busy => false,
        }
    }

    pub(super) fn refresh_background_state(&mut self) -> bool {
        let count = self.worker_background.count();
        let passive = self.worker_background.passive_count();
        let pinned = self.worker_background.worker_pinned();
        let count_changed = std::mem::replace(&mut self.meta.background_tasks, count) != count;
        let passive_changed =
            std::mem::replace(&mut self.meta.passive_background_tasks, passive) != passive;
        let pinned_changed = std::mem::replace(&mut self.meta.worker_pinned, pinned) != pinned;
        count_changed || passive_changed || pinned_changed
    }
}

impl Hub {
    /// Pin evidence for the exact worker currently projected by the Hub.
    #[must_use]
    pub fn worker_pins(&self, session_id: &str) -> Option<u32> {
        self.inner
            .sessions
            .lock()
            .get(session_id)?
            .worker_background
            .worker_pins()
    }

    /// The level from a retained worker may include entities represented in the
    /// task ledger; count only the part that the rows have not described.
    #[must_use]
    pub fn worker_background_level(&self, session_id: &str) -> u32 {
        self.inner
            .sessions
            .lock()
            .get(session_id)
            .and_then(|session| session.worker_background.level)
            .unwrap_or_default()
    }

    pub fn set_background_tasks(&self, session_id: &str, count: u32) {
        self.observe_worker_background_level(session_id, count, None);
    }

    pub fn observe_worker_background_level(
        &self,
        session_id: &str,
        count: u32,
        reported_pins: Option<Option<u32>>,
    ) {
        self.mutate_background(session_id, |background| {
            background.level = Some(count);
            background.pins = if background.reports_pins {
                reported_pins.flatten()
            } else {
                Some(count)
            };
        });
    }

    pub fn observe_worker_background_snapshot(&self, snapshot: &WorkerSnapshot) {
        self.mutate_background(&snapshot.session_id, |background| {
            background.apply_snapshot(snapshot);
        });
    }

    #[must_use]
    pub fn task_watermark(&self, session_id: &str) -> u64 {
        self.inner
            .sessions
            .lock()
            .get(session_id)
            .map_or(0, |session| session.worker_background.watermark)
    }

    pub fn project_unified_background_tasks(
        &self,
        session_id: &str,
        rows: u32,
        worker_rows: u32,
        passive_rows: u32,
        changed: bool,
    ) {
        let (watermark, meta_changed) = {
            let mut sessions = self.inner.sessions.lock();
            let Some(session) = sessions.get_mut(session_id) else {
                return;
            };
            let background = &mut session.worker_background;
            background.rows = rows;
            background.worker_rows = worker_rows;
            background.passive_rows = passive_rows;
            if changed {
                background.watermark = background.watermark.saturating_add(1);
            }
            let watermark = background.watermark;
            (watermark, session.refresh_background_state())
        };
        if meta_changed {
            self.broadcast_session(session_id);
        }
        if changed {
            self.fanout(Outbound::SessionTasksUpdated {
                session_id: session_id.to_owned(),
                controller_boot_epoch: self.boot_epoch().to_owned(),
                controller_watermark_seq: watermark,
            });
        }
    }

    pub fn task_output_available(
        &self,
        session: String,
        task_id: String,
        total_bytes: u64,
        output_evicted: bool,
    ) {
        self.fanout(Outbound::SessionTaskOutputAvailable {
            session_id: session,
            task_id,
            total_bytes,
            output_evicted,
        });
    }

    fn mutate_background(&self, session_id: &str, update: impl FnOnce(&mut WorkerBackground)) {
        let changed = self
            .inner
            .sessions
            .lock()
            .get_mut(session_id)
            .is_some_and(|session| {
                update(&mut session.worker_background);
                session.refresh_background_state()
            });
        if changed {
            self.broadcast_session(session_id);
        }
    }
}

pub(super) fn restore_native_thread(
    meta: &mut super::SessionMeta,
    worker: Option<&WorkerSnapshot>,
) {
    if let Some(id) = worker.and_then(|worker| worker.agent_session_id.as_ref()) {
        meta.agent_session_id = Some(id.clone());
    }
}

#[cfg(test)]
mod tests {
    use super::super::runtime_reconciliation_tests::{restored_busy, worker_snapshot};
    use super::*;

    #[test]
    fn restored_worker_background_does_not_assume_passive_rows() {
        let mut meta = restored_busy("s1").meta;
        let mut snapshot = worker_snapshot("s1", "epoch");
        snapshot.background_tasks = Some(2);
        meta.background_tasks = 2;
        meta.passive_background_tasks = 1;

        let background = WorkerBackground::restored(Some(&snapshot), &mut meta);
        assert_eq!(meta.background_tasks, 2);
        assert_eq!(meta.passive_background_tasks, 0);
        assert_eq!(background.passive_count(), 0);
    }

    #[test]
    fn worker_background_passive_count_is_bounded_by_total() {
        let mut background = WorkerBackground {
            rows: 1,
            passive_rows: 2,
            ..WorkerBackground::default()
        };
        assert_eq!(background.passive_count(), 1);
        background.rows = 0;
        assert_eq!(background.passive_count(), 0);
    }
}
