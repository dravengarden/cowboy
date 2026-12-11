//! Only for the dedicated single-handle read reservations. The interval
//! bound runs from the latest traced PROFILE to the pool's after_release
//! callback, *before* SQLx's return ping. It includes caller/driver work
//! and return-task scheduling, not just SQLite execution or scheduler time.
use std::sync::atomic::{AtomicU64, Ordering::*};

#[derive(Default)]
pub(crate) struct ReaderHandoff {
    profile_at: AtomicU64,
    max_ns: AtomicU64,
}

impl ReaderHandoff {
    pub(crate) fn profile(&self, at: u64) {
        self.profile_at.store(at.max(1), Release);
    }

    pub(crate) fn reset_lease(&self) {
        // A single-row SELECT may PROFILE after the return hook but before
        // the normal return ping. Never attribute it to the next checkout,
        // or carry a profile over physical replacement.
        self.profile_at.store(0, Release);
    }

    pub(crate) fn returned(&self, at: u64) {
        let profile = self.profile_at.swap(0, AcqRel);
        if profile != 0 {
            self.max_ns.fetch_max(at.saturating_sub(profile), Relaxed);
        }
    }

    pub(crate) fn drain(&self) -> Option<u64> {
        let max = self.max_ns.swap(0, AcqRel);
        (max != 0).then_some(max)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_observe_reader_late_profile_is_cleared_at_checkout() {
        let handoff = ReaderHandoff::default();
        handoff.returned(100);
        handoff.profile(200); // previous query reset after the return hook
        handoff.reset_lease();
        handoff.returned(1000);
        assert_eq!(handoff.drain(), None);
        handoff.profile(1100);
        handoff.returned(1300);
        handoff.profile(1400);
        handoff.reset_lease(); // replacement, not a returned observation
        assert_eq!(handoff.drain(), Some(200));
        handoff.returned(1600);
        assert_eq!(handoff.drain(), None);
    }
}
