//! Bounded, content-free attribution of a Controller runtime tunnel stall.
//! The pump has one reader, so its current phase and last slow ended phase
//! suffice; no extra timer/task, event queue or frame payload is retained.

use parking_lot::Mutex;
use std::time::{Duration, Instant};

const SLOW_PHASE: Duration = Duration::from_secs(2);
const RECENT_PHASE: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EndedPumpPhase {
    pub phase: &'static str,
    pub duration_ms: u64,
    pub ended_ago_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PumpProgress {
    pub phase: &'static str,
    pub duration_ms: u64,
    pub recent_slow: Option<EndedPumpPhase>,
    pub worker_stage: Option<WorkerStageProgress>,
    pub recent_worker_stage: Option<EndedPumpPhase>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WorkerStageProgress {
    pub phase: &'static str,
    pub duration_ms: u64,
}

pub(super) enum WorkerStage {
    AdvanceGate,
    Hydration,
    TaskDelivery,
    Projection,
    Ack,
}

impl WorkerStage {
    fn label(self) -> &'static str {
        match self {
            Self::AdvanceGate => "advance_gate",
            Self::Hydration => "hydration",
            Self::TaskDelivery => "task_delivery",
            Self::Projection => "projection_settlement",
            Self::Ack => "ack",
        }
    }
}

struct Progress {
    phase: &'static str,
    since: Instant,
    last_slow: Option<(&'static str, Duration, Instant)>,
}

impl Progress {
    fn new(phase: &'static str, now: Instant) -> Self {
        Self {
            phase,
            since: now,
            last_slow: None,
        }
    }

    fn enter(&mut self, phase: &'static str, now: Instant) {
        let elapsed = now.saturating_duration_since(self.since);
        if self.phase != "waiting" && elapsed >= SLOW_PHASE {
            self.last_slow = Some((self.phase, elapsed, now));
        }
        self.phase = phase;
        self.since = now;
    }

    fn duration_ms(&self, now: Instant) -> u64 {
        millis(now.saturating_duration_since(self.since))
    }

    fn recent_slow(&self, now: Instant) -> Option<EndedPumpPhase> {
        self.last_slow.and_then(|(phase, duration, end)| {
            let age = now.saturating_duration_since(end);
            (age <= RECENT_PHASE).then(|| EndedPumpPhase {
                phase,
                duration_ms: millis(duration),
                ended_ago_ms: millis(age),
            })
        })
    }
}

fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

struct Phases {
    pump: Progress,
    worker: Progress,
}

impl Phases {
    fn new(now: Instant) -> Self {
        Self {
            pump: Progress::new("bootstrap", now),
            worker: Progress::new("waiting", now),
        }
    }

    fn snapshot(&self, now: Instant) -> PumpProgress {
        PumpProgress {
            phase: self.pump.phase,
            duration_ms: self.pump.duration_ms(now),
            recent_slow: self.pump.recent_slow(now),
            worker_stage: (self.worker.phase != "waiting").then(|| WorkerStageProgress {
                phase: self.worker.phase,
                duration_ms: self.worker.duration_ms(now),
            }),
            recent_worker_stage: self.worker.recent_slow(now),
        }
    }
}

pub(super) struct PumpObservation(Mutex<Phases>);

#[must_use]
pub(super) struct PhaseGuard<'a> {
    observer: &'a PumpObservation,
    worker: bool,
}

impl Drop for PhaseGuard<'_> {
    fn drop(&mut self) {
        let mut phases = self.observer.0.lock();
        let phase = if self.worker {
            &mut phases.worker
        } else {
            &mut phases.pump
        };
        phase.enter("waiting", Instant::now());
    }
}

impl Default for PumpObservation {
    fn default() -> Self {
        Self(Mutex::new(Phases::new(Instant::now())))
    }
}

impl PumpObservation {
    pub(super) fn enter(&self, phase: &'static str) -> PhaseGuard<'_> {
        self.0.lock().pump.enter(phase, Instant::now());
        PhaseGuard {
            observer: self,
            worker: false,
        }
    }

    pub(super) fn enter_worker(&self, stage: WorkerStage) -> PhaseGuard<'_> {
        self.0.lock().worker.enter(stage.label(), Instant::now());
        PhaseGuard {
            observer: self,
            worker: true,
        }
    }

    pub(super) fn snapshot(&self) -> PumpProgress {
        self.0.lock().snapshot(Instant::now())
    }
}

// Keep the original awaited future in the pump. An async wrapper around it
// duplicates its large coroutine state; a synchronous guard adds no future
// allocation or second frame buffer. Drop also ends an interrupted phase.
macro_rules! observe_phase {
    ($pump:expr, $phase:expr, $work:expr) => {{
        let _phase = $pump.enter($phase);
        $work.await
    }};
}
pub(super) use observe_phase;

pub(super) fn frame_phase(frame: &crate::runtime_wire::Frame) -> &'static str {
    use crate::runtime_wire::Frame;
    match frame {
        Frame::WorkerEvent { .. } => "worker_event",
        Frame::CommandAck { .. } => "command_ack",
        Frame::Snapshot { .. } => "snapshot",
        Frame::Welcome { .. } => "welcome",
        Frame::Heartbeat => "heartbeat",
        _ => "other_frame",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_pump_progress_attributes_pending_and_recent_ended_stall() {
        let start = Instant::now();
        let at = |seconds| start + Duration::from_secs(seconds);
        let mut phases = Phases::new(start);
        phases.pump.enter("send_pending", at(1));
        assert_eq!(
            phases.snapshot(at(16)),
            PumpProgress {
                phase: "send_pending",
                duration_ms: 15_000,
                recent_slow: None,
                worker_stage: None,
                recent_worker_stage: None,
            }
        );
        phases.pump.enter("waiting", at(17));
        phases.pump.enter("worker_event", at(18));
        assert_eq!(
            phases.snapshot(at(19)).recent_slow,
            Some(EndedPumpPhase {
                phase: "send_pending",
                duration_ms: 16_000,
                ended_ago_ms: 2_000,
            })
        );
        phases.pump.enter("waiting", at(19));
        assert_eq!(phases.snapshot(at(48)).recent_slow, None);
        // Ordinary idle/read wait is not a completed processing stall.
        phases.pump.enter("heartbeat", at(58));
        assert_eq!(phases.snapshot(at(58)).recent_slow, None);
    }
    #[test]
    fn runtime_worker_stage_keeps_independent_slow_history() {
        let start = Instant::now();
        let at = |seconds| start + Duration::from_secs(seconds);
        let mut phases = Phases::new(start);
        phases.pump.enter("worker_event", at(1));
        phases.worker.enter(WorkerStage::AdvanceGate.label(), at(1));
        phases.worker.enter("waiting", at(5));
        phases.worker.enter(WorkerStage::Hydration.label(), at(5));
        let current = phases.snapshot(at(8));
        assert_eq!((current.phase, current.duration_ms), ("worker_event", 7000));
        assert_eq!(current.worker_stage.unwrap().phase, "hydration");
        assert_eq!(current.recent_worker_stage.unwrap().phase, "advance_gate");
        phases.worker.enter("waiting", at(8));
        phases.pump.enter("waiting", at(8));
        let ended = phases.snapshot(at(10));
        assert!(ended.worker_stage.is_none());
        assert_eq!(ended.recent_slow.unwrap().duration_ms, 7000);
        assert_eq!(ended.recent_worker_stage.unwrap().duration_ms, 3000);
        assert!(phases.snapshot(at(39)).recent_worker_stage.is_none());
    }
}
