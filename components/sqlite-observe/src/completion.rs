//! A generation-tagged return timestamp per physical connection. A late
//! completion (including a cancelled/reused execution) must not overwrite
//! a newer statement's observation. Callback operations never wait.
use std::sync::atomic::{AtomicU64, Ordering::*};

const WRITING: u64 = 1;
const READY: u64 = 2;
const MASK: u64 = 3;

#[derive(Default)]
pub(crate) struct CompletionSlot {
    state: AtomicU64,
    returned_at: AtomicU64,
}

impl CompletionSlot {
    pub(crate) fn prepare(&self, token: u64) -> bool {
        let old = self.state.load(Acquire);
        old & MASK != WRITING
            && self
                .state
                .compare_exchange(old, token << 2, AcqRel, Relaxed)
                .is_ok()
    }

    pub(crate) fn complete(&self, token: u64, at: u64) {
        let empty = token << 2;
        if self
            .state
            .compare_exchange(empty, empty | WRITING, AcqRel, Relaxed)
            .is_ok()
        {
            self.returned_at.store(at, Relaxed);
            self.state.store(empty | READY, Release);
        }
    }

    pub(crate) fn returned_at(&self, token: u64) -> Option<u64> {
        let ready = (token << 2) | READY;
        if token == 0 || self.state.load(Acquire) != ready {
            return None;
        }
        let at = self.returned_at.load(Relaxed);
        // A newer statement may have taken ownership since our first load.
        (self.state.load(Acquire) == ready).then_some(at)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_observe_stale_completion_cannot_overwrite_newer_statement() {
        let slot = CompletionSlot::default();
        assert!(slot.prepare(1));
        assert!(slot.prepare(2));
        slot.complete(1, 200);
        assert_eq!(slot.returned_at(1), None);
        assert_eq!(slot.returned_at(2), None);
        slot.complete(2, 300);
        slot.complete(1, 400);
        assert_eq!(slot.returned_at(2), Some(300));
        assert!(slot.prepare(3));
        assert_eq!(slot.returned_at(2), None);
        slot.state.store((3 << 2) | WRITING, Release);
        assert!(!slot.prepare(4));
        assert_eq!(slot.returned_at(3), None);
    }
}
