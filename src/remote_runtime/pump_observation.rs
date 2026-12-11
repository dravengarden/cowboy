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
}

struct Progress {
    phase: &'static str,
    since: Instant,
    last_slow: Option<(&'static str, Duration, Instant)>,
}

impl Progress {
    fn new(now: Instant) -> Self {
        Self {
            phase: "bootstrap",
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

    fn snapshot(&self, now: Instant) -> PumpProgress {
        let millis = |duration: Duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX);
        PumpProgress {
            phase: self.phase,
            duration_ms: millis(now.saturating_duration_since(self.since)),
            recent_slow: self.last_slow.and_then(|(phase, duration, end)| {
                let age = now.saturating_duration_since(end);
                (age <= RECENT_PHASE).then(|| EndedPumpPhase {
                    phase,
                    duration_ms: millis(duration),
                    ended_ago_ms: millis(age),
                })
            }),
        }
    }
}

pub(super) struct PumpObservation(Mutex<Progress>);

#[must_use]
pub(super) struct PhaseGuard<'a>(&'a PumpObservation);

impl Drop for PhaseGuard<'_> {
    fn drop(&mut self) {
        self.0.0.lock().enter("waiting", Instant::now());
    }
}

impl Default for PumpObservation {
    fn default() -> Self {
        Self(Mutex::new(Progress::new(Instant::now())))
    }
}

impl PumpObservation {
    pub(super) fn enter(&self, phase: &'static str) -> PhaseGuard<'_> {
        self.0.lock().enter(phase, Instant::now());
        PhaseGuard(self)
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
        let mut progress = Progress::new(start);
        progress.enter("send_pending", at(1));
        assert_eq!(
            progress.snapshot(at(16)),
            PumpProgress {
                phase: "send_pending",
                duration_ms: 15_000,
                recent_slow: None,
            }
        );
        progress.enter("waiting", at(17));
        progress.enter("worker_event", at(18));
        assert_eq!(
            progress.snapshot(at(19)).recent_slow,
            Some(EndedPumpPhase {
                phase: "send_pending",
                duration_ms: 16_000,
                ended_ago_ms: 2_000,
            })
        );
        progress.enter("waiting", at(19));
        assert_eq!(progress.snapshot(at(48)).recent_slow, None);
        // Ordinary idle/read wait is not a completed processing stall.
        progress.enter("heartbeat", at(58));
        assert_eq!(progress.snapshot(at(58)).recent_slow, None);
    }
}
