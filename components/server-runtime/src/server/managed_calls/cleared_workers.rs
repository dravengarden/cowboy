//! Workers a user Clear discarded (docs/widget-html.md §12.2). Clear replaces
//! its session's worker, but the replacement can be refused and leave the old
//! worker running; its grant must still never act for the cleared transcript.
//! So Clear fences the worker epoch it discards before it commits, and the
//! gateway refuses every action whose live authority is that worker, whether
//! or not a replacement ever starts. A Clear that does not commit lifts its
//! fence again.

use std::collections::HashMap;

use parking_lot::Mutex;

use super::super::AppState;
use crate::managed_calls::authority::Authority;

#[derive(Default)]
pub struct ClearedWorkers(Mutex<HashMap<String, String>>);

impl ClearedWorkers {
    /// Whether `current`, the parent's live authority, may act: not the
    /// worker its last Clear discarded.
    pub fn admits(&self, parent: &str, current: &Authority) -> bool {
        self.0
            .lock()
            .get(parent)
            .is_none_or(|epoch| epoch != current.worker_epoch())
    }

    /// Fence `discarded` for `parent`; the previous fence, to restore when
    /// the Clear does not commit.
    pub fn fence(&self, parent: &str, discarded: &Authority) -> Option<String> {
        self.0
            .lock()
            .insert(parent.to_owned(), discarded.worker_epoch().to_owned())
    }

    /// Restore the fence a Clear that did not commit replaced.
    pub fn restore(&self, parent: &str, previous: Option<String>) {
        let mut fences = self.0.lock();
        match previous {
            Some(epoch) => fences.insert(parent.to_owned(), epoch),
            None => fences.remove(parent),
        };
    }

    /// Forget a removed session.
    pub fn forget(&self, parent: &str) {
        self.0.lock().remove(parent);
    }
}

/// Whether `current`, `parent`'s live authority, may act ([`ClearedWorkers::admits`]).
pub(super) fn admitted(state: &AppState, parent: &str, current: &Authority) -> bool {
    state.managed_calls.cleared_workers.admits(parent, current)
}

/// Fence the worker a user Clear of `parent` is about to discard: no action
/// of its grant is authorized again, even if replacing it fails. Returns the
/// fence to restore when the Clear does not commit.
pub fn fence_cleared_worker(state: &AppState, parent: &str) -> Option<ClearFence> {
    let (_, discarded) = super::coordinator::current_authority(state, parent)?;
    Some(ClearFence {
        previous: state
            .managed_calls
            .cleared_workers
            .fence(parent, &discarded),
    })
}

/// A Clear's fence of the worker it discards ([`fence_cleared_worker`]).
pub struct ClearFence {
    previous: Option<String>,
}

impl ClearFence {
    /// The Clear did not commit: the worker it would have discarded acts again.
    pub fn lift(self, state: &AppState, parent: &str) {
        state
            .managed_calls
            .cleared_workers
            .restore(parent, self.previous);
    }
}
