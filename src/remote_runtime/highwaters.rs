//! Per-machine worker event sequence highwater tracking shared across
//! Machine WebSocket reconnects.
//!
//! When a Machine connection drops after the Controller has already projected
//! a worker event into `Hub` but before `Frame::Ack` reaches the Machine, the
//! replacement connection replays those unacknowledged `runtime_seq` values.
//! Keeping a bounded per-machine `(session_id, worker_epoch) -> highwater`
//! table on `RuntimeRouter` lets the replacement `RemoteRuntime` acknowledge
//! already-projected events without duplicating transcript rows or `turn_end`
//! projections.

use std::collections::HashMap;
use std::sync::atomic::Ordering;

use anyhow::Result;
use parking_lot::Mutex;
use tokio::io::AsyncWrite;

use super::{
    Frame, RuntimeEvent, Shared, WorkerState, fail_config_startup, foreign_session,
    idle_snapshot_guard, native_admission, notice_recovery, reject_foreign_frame,
    resolve_steering_update, snapshot, sync_config_for_worker, turn_end,
    update_snapshot_from_event, write_broker_frame,
};
use crate::runtime_trace::SpanRecord;

const MAX_RETAINED_HIGHWATERS: usize = 4096;

#[derive(Default)]
struct HighwaterTable {
    entries: HashMap<(String, String), (u64, u64)>,
    tick: u64,
}

/// Bounded monotonic `(session_id, worker_epoch) -> runtime_seq` table shared
/// across consecutive `RemoteRuntime` connections for one Machine.
#[derive(Default)]
pub struct RuntimeHighwaters {
    inner: Mutex<HighwaterTable>,
}

impl RuntimeHighwaters {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get(&self, key: &(String, String)) -> Option<u64> {
        self.inner.lock().entries.get(key).map(|(seq, _)| *seq)
    }

    pub fn advance(&self, key: (String, String), runtime_seq: u64) {
        self.advance_with_cap(key, runtime_seq, MAX_RETAINED_HIGHWATERS);
    }

    fn advance_with_cap(&self, key: (String, String), runtime_seq: u64, cap: usize) {
        let mut table = self.inner.lock();
        table.tick = table.tick.saturating_add(1);
        let tick = table.tick;
        if let Some((seq, touched)) = table.entries.get_mut(&key) {
            *seq = (*seq).max(runtime_seq);
            *touched = tick;
            return;
        }
        if cap > 0
            && table.entries.len() >= cap
            && let Some(oldest_key) = table
                .entries
                .iter()
                .min_by_key(|(_, (_, touched))| *touched)
                .map(|(entry_key, _)| entry_key.clone())
        {
            table.entries.remove(&oldest_key);
        }
        table.entries.insert(key, (runtime_seq, tick));
    }

    #[cfg(test)]
    pub(super) fn is_empty(&self) -> bool {
        self.inner.lock().entries.is_empty()
    }
}

impl super::RemoteRuntime {
    /// Share a per-machine highwater table across consecutive connections for
    /// that Machine before installing the runtime in `RuntimeRouter`.
    pub fn attach_highwaters(&self, highwaters: std::sync::Arc<RuntimeHighwaters>) {
        *self.shared.highwaters.lock() = highwaters;
    }
}

fn project_admitted_worker_event(
    shared: &Shared,
    key: &(String, String),
    runtime_seq: u64,
    event: &RuntimeEvent,
    diagnostics: &[SpanRecord],
) -> Option<notice_recovery::PendingUndeliveredNotice> {
    let (session_id, worker_epoch) = (&key.0, &key.1);
    let mut undelivered_ack =
        notice_recovery::suppressed_undelivered(key, runtime_seq, event, true);
    // Account signals and uncertain effects of an admitted epoch are observed
    // even while its transcript is not projected (a reset). A turn ending
    // retires its own pending prompt by turn id, also when Clear fences the
    // epoch that ran it.
    turn_end::signal(shared, session_id, event);
    turn_end::ended(shared, session_id, event);
    snapshot::record_uncertain_effect(shared, session_id, worker_epoch, event);
    let _projection = shared.hub.runtime_projection_guard();
    let resetting = shared.resetting.lock().contains(session_id);
    let stale_idle = matches!(
        event,
        RuntimeEvent::Status {
            state: WorkerState::Running | WorkerState::Draining,
            ..
        }
    ) && shared
        .workers
        .lock()
        .get(session_id)
        .is_some_and(|worker| worker.current_turn_id.is_some());
    if stale_idle {
        tracing::warn!(
            session = %session_id,
            runtime_seq,
            "ignoring stale idle status while a newer turn is active"
        );
    } else if !resetting && snapshot::admits_event(shared, session_id, worker_epoch, event) {
        if let Some((machine, telemetry)) = shared.telemetry.lock().as_ref() {
            telemetry.record_runtime_spans(machine, session_id, diagnostics);
        }
        let auto_permission = snapshot::codex_full_access_permission(shared, session_id, event);
        let is_config_options = matches!(event, RuntimeEvent::ConfigOptions { .. });
        resolve_steering_update(shared, session_id, event);
        update_snapshot_from_event(shared, session_id, runtime_seq, event);
        if let RuntimeEvent::Status {
            state: WorkerState::Crashed | WorkerState::Exited,
            detail,
        } = event
        {
            fail_config_startup(
                shared,
                session_id,
                detail
                    .as_deref()
                    .unwrap_or("worker exited before configuration completed"),
            );
        }
        let worker = shared.workers.lock().get(session_id).cloned();
        let idle_guard = worker
            .as_ref()
            .and_then(|worker| idle_snapshot_guard(shared, worker));
        if is_config_options && let Some(worker) = worker.as_ref() {
            sync_config_for_worker(shared, worker);
        }
        undelivered_ack = notice_recovery::project_worker_outcome(
            shared,
            key,
            session_id,
            runtime_seq,
            event.clone(),
            idle_guard,
            auto_permission,
        );
    }
    undelivered_ack
}

pub(super) async fn handle_worker_event<W: AsyncWrite + Unpin + Send>(
    shared: &Shared,
    session_id: String,
    worker_epoch: String,
    runtime_seq: u64,
    event: RuntimeEvent,
    diagnostics: Vec<SpanRecord>,
    writer: &mut W,
) -> Result<()> {
    if foreign_session(shared, &session_id) {
        // Never projected and never acknowledged: an honest worker
        // cannot reach this, and an ACK would claim consumption.
        reject_foreign_frame(shared, &session_id, "worker event");
        return Ok(());
    }
    let highwaters = std::sync::Arc::clone(&shared.highwaters.lock());
    let key = (session_id.clone(), worker_epoch.clone());
    let previous = highwaters.get(&key);
    // After a Cowboy restart the worker has already discarded every
    // ACKed prefix, so the first replayed sequence may be greater than
    // one. Once this controller observes a sequence, gaps are errors.
    if let Some(previous) = previous
        && runtime_seq > previous.saturating_add(1)
    {
        anyhow::bail!(
            "runtime event gap for {session_id}/{worker_epoch}: have {previous}, got {runtime_seq}"
        );
    }
    if previous.is_none_or(|previous| runtime_seq > previous) {
        if shared.shutdown.load(Ordering::Acquire) {
            return Ok(());
        }
        let mut undelivered_ack = None;
        let mut already_seen = false;
        let mut advanced_in_fence = false;
        snapshot::observe_crashed_event(shared, &key, runtime_seq, &event);
        let admitted = native_admission::event(shared, &session_id, &worker_epoch, || {
            // Re-check inside `projection_fence` in case a superseded runtime
            // advanced the shared per-machine highwater right before
            // `disconnect()` released this replacement runtime.
            if highwaters.get(&key).is_some_and(|seen| runtime_seq <= seen) {
                already_seen = true;
                return;
            }
            undelivered_ack =
                project_admitted_worker_event(shared, &key, runtime_seq, &event, &diagnostics);
            if undelivered_ack.is_none() {
                // Record atomically while still holding `projection_fence` so
                // `disconnect()` cannot unblock a replacement runtime before
                // the shared highwater reflects this projection.
                highwaters.advance(key.clone(), runtime_seq);
                advanced_in_fence = true;
            }
        })
        .await;
        if !admitted && shared.shutdown.load(Ordering::Acquire) {
            // Disconnected before projecting this event: do not settle,
            // advance shared highwaters, or ACK so the replacement connection
            // replays and projects it once.
            return Ok(());
        }
        if !already_seen {
            notice_recovery::settle_event_undelivered(
                shared,
                &key,
                runtime_seq,
                &event,
                admitted,
                undelivered_ack,
            )
            .await?;
            if !advanced_in_fence {
                highwaters.advance(key, runtime_seq);
            }
        }
        if shared.shutdown.load(Ordering::Acquire) {
            return Ok(());
        }
    }
    write_broker_frame(
        writer,
        &Frame::Ack {
            session_id,
            worker_epoch,
            runtime_seq,
        },
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::core::{Event, Hub};
    use crate::remote_runtime::{RemoteRuntime, handle_frame};

    #[test]
    fn runtime_highwaters_is_monotonic_and_lru_bounded() {
        let table = RuntimeHighwaters::new();
        let k1 = ("s1".to_owned(), "e1".to_owned());
        let k2 = ("s2".to_owned(), "e2".to_owned());
        let k3 = ("s3".to_owned(), "e3".to_owned());
        table.advance_with_cap(k1.clone(), 10, 2);
        table.advance_with_cap(k1.clone(), 4, 2);
        assert_eq!(table.get(&k1), Some(10));
        table.advance_with_cap(k2.clone(), 5, 2);
        // Touch k1 again so k2 becomes least-recently updated.
        table.advance_with_cap(k1.clone(), 11, 2);
        table.advance_with_cap(k3.clone(), 1, 2);
        assert_eq!(table.get(&k1), Some(11));
        assert_eq!(table.get(&k2), None);
        assert_eq!(table.get(&k3), Some(1));
    }

    #[tokio::test]
    async fn replayed_events_across_reconnect_are_acked_without_duplicating_turn_end() {
        let hub = Hub::new();
        hub.create_local_session(
            "sess-replay".to_owned(),
            "antigravity".to_owned(),
            "/tmp".to_owned(),
            "replay test".to_owned(),
            crate::model::SessionOrigin::Web,
            false,
        );
        let shared_highwaters = Arc::new(RuntimeHighwaters::new());
        let mut snap = super::super::tests::snapshot("sess-replay");
        snap.last_runtime_seq = 0;

        let first = RemoteRuntime::for_test(hub.clone(), vec![snap.clone()]);
        first.attach_highwaters(Arc::clone(&shared_highwaters));
        let mut first_written = Vec::new();
        let turn_ended = Frame::WorkerEvent {
            session_id: "sess-replay".to_owned(),
            worker_epoch: "epoch-1".to_owned(),
            runtime_seq: 1,
            event: RuntimeEvent::TurnEnded {
                turn_id: "turn-1".to_owned(),
                stop_reason: "end_turn".to_owned(),
                usage: None,
            },
            diagnostics: Vec::new(),
        };
        handle_frame(&first.shared, turn_ended.clone(), &mut first_written)
            .await
            .unwrap();
        assert!(!first_written.is_empty(), "first connection ACKs seq 1");
        let after_first = hub.history_page("sess-replay", u64::MAX).unwrap().0;
        let turn_ends_first = after_first
            .iter()
            .filter(|env| matches!(env.event, Event::TurnEnd { .. }))
            .count();
        assert_eq!(turn_ends_first, 1);

        // Simulate disconnect before Ack reached OVH, then replacement runtime
        // receiving a replay of seq 1 followed by fresh seq 2.
        first.disconnect();
        let second = RemoteRuntime::for_test(hub.clone(), vec![snap]);
        second.attach_highwaters(Arc::clone(&shared_highwaters));
        let mut second_written = Vec::new();
        handle_frame(&second.shared, turn_ended, &mut second_written)
            .await
            .unwrap();
        assert!(
            !second_written.is_empty(),
            "replacement connection still ACKs already-projected replay"
        );
        let after_replay = hub.history_page("sess-replay", u64::MAX).unwrap().0;
        let turn_ends_after_replay = after_replay
            .iter()
            .filter(|env| matches!(env.event, Event::TurnEnd { .. }))
            .count();
        assert_eq!(
            turn_ends_after_replay, 1,
            "replayed TurnEnded must not duplicate Hub events"
        );

        let next_event = Frame::WorkerEvent {
            session_id: "sess-replay".to_owned(),
            worker_epoch: "epoch-1".to_owned(),
            runtime_seq: 2,
            event: RuntimeEvent::TurnEnded {
                turn_id: "turn-2".to_owned(),
                stop_reason: "end_turn".to_owned(),
                usage: None,
            },
            diagnostics: Vec::new(),
        };
        handle_frame(&second.shared, next_event, &mut second_written)
            .await
            .unwrap();
        let after_seq2 = hub.history_page("sess-replay", u64::MAX).unwrap().0;
        let turn_ends_after_seq2 = after_seq2
            .iter()
            .filter(|env| matches!(env.event, Event::TurnEnd { .. }))
            .count();
        assert_eq!(turn_ends_after_seq2, 2, "fresh seq 2 projects normally");
    }

    #[tokio::test]
    async fn disconnected_runtime_does_not_advance_shared_highwater_or_ack() {
        let hub = Hub::new();
        hub.create_local_session(
            "sess-fence".to_owned(),
            "antigravity".to_owned(),
            "/tmp".to_owned(),
            "fence test".to_owned(),
            crate::model::SessionOrigin::Web,
            false,
        );
        let shared_highwaters = Arc::new(RuntimeHighwaters::new());
        let mut snap = super::super::tests::snapshot("sess-fence");
        snap.last_runtime_seq = 0;
        let disconnected = RemoteRuntime::for_test(hub.clone(), vec![snap.clone()]);
        disconnected.attach_highwaters(Arc::clone(&shared_highwaters));
        disconnected.disconnect();

        let frame = Frame::WorkerEvent {
            session_id: "sess-fence".to_owned(),
            worker_epoch: "epoch-1".to_owned(),
            runtime_seq: 1,
            event: RuntimeEvent::TurnEnded {
                turn_id: "turn-1".to_owned(),
                stop_reason: "end_turn".to_owned(),
                usage: None,
            },
            diagnostics: Vec::new(),
        };
        let mut stale_written = Vec::new();
        handle_frame(&disconnected.shared, frame.clone(), &mut stale_written)
            .await
            .unwrap();
        assert!(
            stale_written.is_empty(),
            "disconnected runtime must not ACK"
        );
        assert_eq!(
            shared_highwaters.get(&("sess-fence".to_owned(), "epoch-1".to_owned())),
            None,
            "disconnected runtime must not advance shared highwater"
        );

        let replacement = RemoteRuntime::for_test(hub.clone(), vec![snap]);
        replacement.attach_highwaters(Arc::clone(&shared_highwaters));
        let mut live_written = Vec::new();
        handle_frame(&replacement.shared, frame, &mut live_written)
            .await
            .unwrap();
        assert!(!live_written.is_empty());
        assert_eq!(
            shared_highwaters.get(&("sess-fence".to_owned(), "epoch-1".to_owned())),
            Some(1)
        );
        let turn_ends = hub
            .history_page("sess-fence", u64::MAX)
            .unwrap()
            .0
            .into_iter()
            .filter(|env| matches!(env.event, Event::TurnEnd { .. }))
            .count();
        assert_eq!(turn_ends, 1);
    }
}
