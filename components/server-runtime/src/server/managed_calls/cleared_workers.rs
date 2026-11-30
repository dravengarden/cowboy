//! Workers a user Clear discarded (docs/widget-html.md §12.2). Clear replaces
//! its session's worker, but the replacement can be refused, or the
//! Controller can stop before it, and leave the old worker running; its grant
//! must still never act for the cleared transcript.
//!
//! So Clear fences the worker epoch it discards, under its session's widget
//! write order, before it commits ([`ClearedWorkers::fence`]), and persists
//! that epoch in the Clear's own transaction (the Hub's
//! `session_cleared_worker:` setting, [`crate::core::Hub::cleared_workers`]).
//! The gateway refuses every action, and reconciliation issues no grant,
//! whose live authority is a fenced worker, whether or not a replacement
//! ever starts and across Controller restarts. A Clear whose failure is
//! definite lifts the fence it added, still under the same order, so two
//! Clears of one session can never undo each other's fence; a Clear whose
//! outcome is unknown keeps it.

use std::collections::HashMap;

use parking_lot::Mutex;

use super::super::AppState;
use crate::managed_calls::authority::Authority;

/// In-memory fences kept per session, newest last (the persisted list has
/// the same bound).
const MAX_FENCED: usize = 8;

#[derive(Default)]
pub struct ClearedWorkers(Mutex<HashMap<String, Vec<String>>>);

impl ClearedWorkers {
    /// Whether worker `epoch` may act for `parent`: neither fenced here nor
    /// in `persisted`, the epochs committed Clears recorded.
    pub fn admits(&self, parent: &str, epoch: &str, persisted: &[String]) -> bool {
        !persisted.iter().any(|fenced| fenced == epoch)
            && self
                .0
                .lock()
                .get(parent)
                .is_none_or(|fenced| !fenced.iter().any(|fenced| fenced == epoch))
    }

    /// Fence `epoch` for `parent`. Returns whether this call added it: only
    /// a fence a Clear added is lifted when that Clear definitely fails.
    pub fn fence(&self, parent: &str, epoch: &str) -> bool {
        let mut fences = self.0.lock();
        let fenced = fences.entry(parent.to_owned()).or_default();
        if fenced.iter().any(|known| known == epoch) {
            return false;
        }
        fenced.push(epoch.to_owned());
        let excess = fenced.len().saturating_sub(MAX_FENCED);
        fenced.drain(..excess);
        true
    }

    /// Lift the fence of `epoch` a Clear that definitely did not commit added.
    pub fn lift(&self, parent: &str, epoch: &str) {
        let mut fences = self.0.lock();
        if let Some(fenced) = fences.get_mut(parent) {
            fenced.retain(|known| known != epoch);
            if fenced.is_empty() {
                fences.remove(parent);
            }
        }
    }

    /// Forget a removed session.
    pub fn forget(&self, parent: &str) {
        self.0.lock().remove(parent);
    }
}

/// Whether `current`, `parent`'s live authority, may act or be granted
/// ([`ClearedWorkers::admits`] with the persisted fence).
pub(super) fn admitted(state: &AppState, parent: &str, current: &Authority) -> bool {
    state.managed_calls.cleared_workers.admits(
        parent,
        current.worker_epoch(),
        &state.hub.cleared_workers(parent),
    )
}

/// The worker epoch of `parent`'s live authority: the worker a user Clear
/// of `parent` starting now discards.
pub fn current_worker(state: &AppState, parent: &str) -> Option<String> {
    let (_, authority) = super::coordinator::current_authority(state, parent)?;
    Some(authority.worker_epoch().to_owned())
}
