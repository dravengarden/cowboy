//! Finite timing evidence attached to the owning SQLite observation marker.
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;

#[derive(Clone, Copy)]
#[repr(u8)]
pub enum ArtifactCaller {
    EventBatch,
    HubEvent,
    Prompt,
    Widget,
    Pin,
    Collect,
    Delivery,
    Other,
}

impl ArtifactCaller {
    const NAMES: [&str; 8] = [
        "event_batch",
        "hub_event",
        "prompt",
        "widget",
        "pin",
        "collect",
        "delivery",
        "other",
    ];

    pub fn label(code: u8) -> Option<&'static str> {
        Self::NAMES.get(usize::from(code)).copied()
    }
}

#[derive(Clone, Copy)]
#[repr(usize)]
pub enum ArtifactPhase {
    PinWait,
    WriteWait,
    LockHeld,
    FileSync,
    DirectorySync,
}

impl ArtifactPhase {
    pub const NAMES: [&str; 5] = [
        "pin_lock_wait",
        "write_lock_wait",
        "lock_held",
        "file_fsync",
        "directory_fsync",
    ];
}

pub fn duration_ns(duration: Duration) -> u64 {
    u64::try_from(duration.as_nanos()).unwrap_or(u64::MAX)
}

/// One finite phase's count, maximum duration and caller of that maximum.
/// Tuple encoding keeps the existing daily marker budget.
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
pub struct ArtifactPhaseTiming(pub u64, pub u64, pub u8);

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
pub struct ArtifactTiming(pub [ArtifactPhaseTiming; ArtifactPhase::NAMES.len()]);

impl ArtifactTiming {
    pub fn merge(&mut self, other: Self) {
        for (current, next) in self.0.iter_mut().zip(other.0) {
            if next.0 > 0 && (current.0 == 0 || next.1 > current.1) {
                current.1 = next.1;
                current.2 = next.2;
            }
            current.0 = current.0.saturating_add(next.0);
        }
    }
}

/// Instance-local evidence of existing artifact work. The observer drain
/// takes only this accumulator and never acquires an artifact lock.
#[derive(Default)]
pub struct ArtifactTimings(Mutex<ArtifactTiming>);

impl ArtifactTimings {
    pub fn record(&self, phase: ArtifactPhase, caller: ArtifactCaller, elapsed: Duration) {
        let mut timing = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let current = &mut timing.0[phase as usize];
        let elapsed = duration_ns(elapsed);
        if current.0 == 0 || elapsed > current.1 {
            current.1 = elapsed;
            current.2 = caller as u8;
        }
        current.0 = current.0.saturating_add(1);
    }

    pub fn drain(&self) -> ArtifactTiming {
        std::mem::take(
            &mut *self
                .0
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner),
        )
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct RuntimeTicks {
    at_ns: u64,
    workers: u64,
    busy_ns: u64,
    parks: u64,
}

impl RuntimeTicks {
    pub(crate) fn capture(metrics: &tokio::runtime::RuntimeMetrics) -> Self {
        let workers = metrics.num_workers();
        Self {
            at_ns: super::now(),
            workers: workers as u64,
            busy_ns: (0..workers)
                .map(|worker| duration_ns(metrics.worker_total_busy_duration(worker)))
                .fold(0, u64::saturating_add),
            parks: (0..workers)
                .map(|worker| metrics.worker_park_count(worker))
                .fold(0, u64::saturating_add),
        }
    }

    fn after(self, previous: Self) -> bool {
        self.at_ns > previous.at_ns
            && self.workers == previous.workers
            && self.busy_ns >= previous.busy_ns
            && self.parks >= previous.parks
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct RuntimeTiming {
    first: RuntimeTicks,
    last: RuntimeTicks,
}

impl RuntimeTiming {
    pub(crate) fn start(sample: RuntimeTicks) -> Self {
        Self {
            first: sample,
            last: sample,
        }
    }

    pub(crate) fn push(&mut self, sample: RuntimeTicks) {
        self.last = sample;
    }

    pub fn spanning(self, next: Self) -> Option<Self> {
        next.first.after(self.last).then_some(Self {
            first: self.first,
            last: next.last,
        })
    }

    pub fn delta(self) -> Option<RuntimeDelta> {
        self.last.after(self.first).then(|| {
            RuntimeDelta(
                self.first.workers,
                self.last.busy_ns - self.first.busy_ns,
                self.last.parks - self.first.parks,
                self.last.at_ns - self.first.at_ns,
            )
        })
    }
}

/// Worker count, aggregate busy ns, park count, elapsed monotonic ns.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct RuntimeDelta(pub u64, pub u64, pub u64, pub u64);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_execution_timing_preserves_intervals_and_peak_caller() {
        let timings = ArtifactTimings::default();
        timings.record(
            ArtifactPhase::WriteWait,
            ArtifactCaller::HubEvent,
            Duration::from_nanos(21),
        );
        let mut interval = timings.drain();
        timings.record(
            ArtifactPhase::WriteWait,
            ArtifactCaller::Prompt,
            Duration::from_nanos(9),
        );
        timings.record(
            ArtifactPhase::FileSync,
            ArtifactCaller::EventBatch,
            Duration::from_nanos(72),
        );
        interval.merge(timings.drain());
        assert_eq!(
            interval.0[ArtifactPhase::WriteWait as usize],
            ArtifactPhaseTiming(2, 21, ArtifactCaller::HubEvent as u8)
        );
        assert_eq!(
            interval.0[ArtifactPhase::FileSync as usize],
            ArtifactPhaseTiming(1, 72, ArtifactCaller::EventBatch as u8)
        );
        assert_eq!(timings.drain(), ArtifactTiming::default());
        let a = RuntimeTicks {
            at_ns: 10,
            workers: 4,
            busy_ns: 9,
            parks: 3,
        };
        let b = RuntimeTicks {
            at_ns: 20,
            busy_ns: 15,
            parks: 5,
            ..a
        };
        let c = RuntimeTicks {
            at_ns: 30,
            busy_ns: 23,
            parks: 8,
            ..a
        };
        let mut one = RuntimeTiming::start(a);
        one.push(b);
        assert_eq!(one.delta(), Some(RuntimeDelta(4, 6, 2, 10)));
        assert_eq!(
            one.spanning(RuntimeTiming::start(c)).unwrap().delta(),
            Some(RuntimeDelta(4, 14, 5, 20))
        );
        assert!(
            one.spanning(RuntimeTiming::start(RuntimeTicks { workers: 2, ..c }))
                .is_none()
        );
        assert!(
            one.spanning(RuntimeTiming::start(RuntimeTicks { busy_ns: 1, ..c }))
                .is_none()
        );
    }
}
