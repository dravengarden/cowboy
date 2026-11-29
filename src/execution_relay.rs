//! Execution relay draining and durable process-ledger path helpers shared
//! between the Cowboy Machine broker and direct ACP workers (Antigravity).

use std::path::{Path, PathBuf};
use std::time::Duration;

/// Worker wiring: the Machine-owned durable ledger file of a session with an
/// execution binding. It keeps only the session's uncertain effect across
/// workers.
pub const EXECUTION_LEDGER_ENV: &str = "COWBOY_EXECUTION_LEDGER";
/// Directory of the ledger files under the Machine state root.
pub const EXECUTION_LEDGER_DIR: &str = "execution-ledgers";

/// The ledger file of `session_id` under the Machine state root.
#[must_use]
pub fn execution_ledger_file(state_dir: &Path, session_id: &str) -> Option<PathBuf> {
    (!session_id.is_empty()
        && session_id.len() <= 128
        && session_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte)))
    .then(|| {
        state_dir
            .join(EXECUTION_LEDGER_DIR)
            .join(format!("{session_id}.json"))
    })
}

/// Records effects whose replies the runtime may never have read as uncertain
/// (the session's ledger).
pub type Recorder = Box<dyn Fn(&[String]) + Send + Sync>;
pub type ObligationRecorder = Box<dyn Fn(&[(Option<u64>, String)]) + Send + Sync>;

/// Unproven effects kept while draining; beyond it they are recorded at once.
const MAX_UNPROVEN: usize = 256;

/// Replies written while the runtime drains and what is known of their receipt.
#[derive(Default)]
struct Receipts {
    /// Effects of replies written since the drain began, paired with their
    /// ledger obligation ID when available, not yet proven read.
    unproven: Vec<(Option<u64>, String)>,
    /// The runtime acknowledged its drain: every earlier reply was read.
    acknowledged: bool,
    /// The runtime stopped without that acknowledgement.
    forced: bool,
}

/// Snapshot of a session execution endpoint's drain lifecycle.
///
/// `generation` increments on each `end_drain()` so diagnostic sockets accepted
/// on a previous listener are fenced even after a new runtime starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DrainState {
    pub generation: u64,
    pub draining: bool,
}

/// Relays of one execution endpoint whose reply has not yet been written to
/// the runtime or recorded undelivered, and the runtime's drain at a graceful
/// stop.
pub struct RelayQuiet {
    count: std::sync::atomic::AtomicUsize,
    idle: tokio::sync::Notify,
    /// The runtime is being stopped: only cleanup requests relay.
    draining: std::sync::atomic::AtomicBool,
    drain_state: tokio::sync::watch::Sender<DrainState>,
    receipts: parking_lot::Mutex<Receipts>,
    acknowledged: tokio::sync::Notify,
    recorder: std::sync::OnceLock<Recorder>,
    obligation_recorder: std::sync::OnceLock<ObligationRecorder>,
    /// In-flight unread-effect recording spans reserved before draining
    /// `receipts.unproven`, so cooperative crashed-worker drain cannot issue a
    /// clean receipt while a forced/written recorder is still publishing.
    recording: std::sync::atomic::AtomicUsize,
    on_recording_done: std::sync::OnceLock<Box<dyn Fn() + Send + Sync>>,
}

impl Default for RelayQuiet {
    fn default() -> Self {
        let (drain_state, _) = tokio::sync::watch::channel(DrainState {
            generation: 0,
            draining: false,
        });
        Self {
            count: std::sync::atomic::AtomicUsize::default(),
            idle: tokio::sync::Notify::default(),
            draining: std::sync::atomic::AtomicBool::default(),
            drain_state,
            receipts: parking_lot::Mutex::default(),
            acknowledged: tokio::sync::Notify::default(),
            recorder: std::sync::OnceLock::new(),
            obligation_recorder: std::sync::OnceLock::new(),
            recording: std::sync::atomic::AtomicUsize::default(),
            on_recording_done: std::sync::OnceLock::new(),
        }
    }
}

impl std::fmt::Debug for RelayQuiet {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RelayQuiet")
            .field("in_flight", &self.in_flight())
            .finish_non_exhaustive()
    }
}

/// One relay in flight; dropped once its reply was handled.
#[derive(Debug)]
pub struct RelayGuard(std::sync::Arc<RelayQuiet>);

impl Drop for RelayGuard {
    fn drop(&mut self) {
        if self
            .0
            .count
            .fetch_sub(1, std::sync::atomic::Ordering::SeqCst)
            == 1
        {
            self.0.idle.notify_waiters();
        }
    }
}

struct RecordingGuard<'a>(&'a RelayQuiet);

impl Drop for RecordingGuard<'_> {
    fn drop(&mut self) {
        if self
            .0
            .recording
            .fetch_sub(1, std::sync::atomic::Ordering::SeqCst)
            == 1
        {
            self.0.idle.notify_waiters();
            if let Some(wake) = self.0.on_recording_done.get() {
                wake();
            }
        }
    }
}

/// The runtime's acknowledgement that every reply it awaited arrived; answered
/// by the worker endpoint itself, never forwarded.
pub const DRAINED: &str = "cowboy/drained";
/// The runtime's correlated acknowledgement of a user-MCP extension call reply;
/// answered locally by the worker endpoint and permitted while draining.
pub const EXTENSION_CALL_ACK: &str = "cowboy/extensionCallAck";

/// Requests a draining runtime may still send: reading and stopping what it
/// started, its report of an unknown outcome, correlated user-MCP call
/// acknowledgements, and its drain acknowledgement (answered by the worker).
fn cleanup(method: &str) -> bool {
    matches!(
        method,
        "process/read"
            | "process/terminate"
            | "cowboy/uncertainEffect"
            | DRAINED
            | EXTENSION_CALL_ACK
    )
}

impl RelayQuiet {
    /// Count one relay of `method` until the returned guard is dropped, or
    /// `None` when a draining runtime may not send it. Counting comes first, so
    /// a stop that saw the count at zero after raising the drain refuses every
    /// later request but cleanup.
    #[must_use]
    pub fn try_enter(self: &std::sync::Arc<Self>, method: &str) -> Option<RelayGuard> {
        self.count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let guard = RelayGuard(std::sync::Arc::clone(self));
        (cleanup(method) || !self.draining.load(std::sync::atomic::Ordering::SeqCst))
            .then_some(guard)
    }

    /// The runtime is being stopped: from now on only cleanup requests relay,
    /// and every reply's receipt needs the runtime's acknowledgement.
    pub fn begin_drain(&self) {
        *self.receipts.lock() = Receipts::default();
        self.draining
            .store(true, std::sync::atomic::Ordering::SeqCst);
        self.drain_state.send_modify(|state| state.draining = true);
    }

    /// A new runtime starts: it relays everything again.
    pub fn end_drain(&self) {
        self.draining
            .store(false, std::sync::atomic::Ordering::SeqCst);
        *self.receipts.lock() = Receipts::default();
        self.drain_state.send_modify(|state| {
            state.generation = state.generation.saturating_add(1);
            state.draining = false;
        });
    }

    /// Whether the runtime is being stopped.
    #[must_use]
    pub fn draining(&self) -> bool {
        self.draining.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// Current drain generation (incremented when a new runtime starts).
    #[must_use]
    pub fn drain_generation(&self) -> u64 {
        self.drain_state.borrow().generation
    }

    /// Single atomic snapshot of `{ generation, draining }`.
    #[must_use]
    pub fn drain_state(&self) -> DrainState {
        *self.drain_state.borrow()
    }

    /// Subscribe to drain transitions and generation changes.
    #[must_use]
    pub fn subscribe_drain(&self) -> tokio::sync::watch::Receiver<DrainState> {
        self.drain_state.subscribe()
    }

    /// Where unread effects are recorded.
    pub fn set_recorder(&self, recorder: Recorder) {
        let _ = self.recorder.set(recorder);
    }

    /// Obligation-aware recorder so drain receipts deduplicate against
    /// cutoff/already-recorded uncertainty for the same obligation ID.
    pub fn set_obligation_recorder(&self, recorder: ObligationRecorder) {
        let _ = self.obligation_recorder.set(recorder);
    }

    /// Optional wakeup invoked after an unread-effect recording span finishes.
    pub fn set_recording_wakeup(&self, wake: Box<dyn Fn() + Send + Sync>) {
        let _ = self.on_recording_done.set(wake);
    }

    /// Whether unproven draining replies are still pending acknowledgement
    /// OR an unread-effect `written`/`forced` recording span is in flight.
    #[must_use]
    pub fn recording_in_flight(&self) -> bool {
        let has_unproven = !self.receipts.lock().unproven.is_empty();
        has_unproven || self.recording.load(std::sync::atomic::Ordering::SeqCst) > 0
    }

    fn enter_recording(&self) -> RecordingGuard<'_> {
        self.recording
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        RecordingGuard(self)
    }

    fn record(&self, effects: &[(Option<u64>, String)]) {
        if effects.is_empty() {
            return;
        }
        if let Some(recorder) = self.obligation_recorder.get() {
            recorder(effects);
        } else if let Some(recorder) = self.recorder.get() {
            let names: Vec<String> = effects.iter().map(|(_, effect)| effect.clone()).collect();
            recorder(&names);
        }
    }

    /// A reply leaving `effects` unknown unless read was written to the runtime.
    pub fn written(&self, effects: &[&str]) {
        self.written_obligation(None, effects);
    }

    /// Obligation-bound variant of [`Self::written`] so unread drain receipts
    /// retain their ledger obligation ID and never double-publish uncertainty.
    pub fn written_obligation(&self, obligation_id: Option<u64>, effects: &[&str]) {
        if effects.is_empty() || !self.draining() {
            return;
        }
        let _recording = self.enter_recording();
        let mut receipts = self.receipts.lock();
        if receipts.forced
            || receipts.acknowledged
            || receipts.unproven.len() + effects.len() > MAX_UNPROVEN
        {
            drop(receipts);
            self.record(
                &effects
                    .iter()
                    .map(|effect| (obligation_id, (*effect).to_owned()))
                    .collect::<Vec<_>>(),
            );
        } else {
            receipts.unproven.extend(
                effects
                    .iter()
                    .map(|effect| (obligation_id, (*effect).to_owned())),
            );
        }
    }

    /// The runtime acknowledged its drain: every reply written so far was read.
    pub fn acknowledge(&self) {
        if !self.draining() {
            return;
        }
        let mut receipts = self.receipts.lock();
        let cleared_unproven = if !receipts.forced {
            receipts.acknowledged = true;
            let had = !receipts.unproven.is_empty();
            receipts.unproven.clear();
            had
        } else {
            false
        };
        drop(receipts);
        self.acknowledged.notify_waiters();
        if cleared_unproven && let Some(wake) = self.on_recording_done.get() {
            wake();
        }
    }

    /// The runtime's socket ended: while draining, its unproven replies stay
    /// unproven for good (a later socket cannot acknowledge them).
    pub fn socket_ended(&self) {
        if self.draining() {
            self.forced();
        }
    }

    /// Wait at most `bound` for the runtime's drain acknowledgement.
    pub async fn wait_acknowledged(&self, bound: Duration) -> bool {
        tokio::time::timeout(bound, async {
            loop {
                let acknowledged = self.acknowledged.notified();
                tokio::pin!(acknowledged);
                acknowledged.as_mut().enable();
                if self.receipts.lock().acknowledged {
                    return;
                }
                acknowledged.await;
            }
        })
        .await
        .is_ok()
    }

    /// The runtime stopped without its acknowledgement: every reply written
    /// while draining, also one written from now on, may be unread.
    pub fn forced(&self) {
        let _recording = self.enter_recording();
        let unproven = {
            let mut receipts = self.receipts.lock();
            receipts.forced = true;
            std::mem::take(&mut receipts.unproven)
        };
        self.record(&unproven);
    }

    /// Relays in flight now.
    #[must_use]
    pub fn in_flight(&self) -> usize {
        self.count.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// Wait until no relay is in flight, at most `bound`; `false` when the
    /// bound ended the wait.
    pub async fn drained(&self, bound: Duration) -> bool {
        tokio::time::timeout(bound, async {
            loop {
                let idle = self.idle.notified();
                tokio::pin!(idle);
                idle.as_mut().enable();
                if self.in_flight() == 0 {
                    return;
                }
                idle.await;
            }
        })
        .await
        .is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn execution_ledgers_are_keyed_by_a_plain_session_id() {
        let root = Path::new("/var/lib/cowboy-machine");
        assert_eq!(
            execution_ledger_file(root, "sess-1_a").unwrap(),
            root.join("execution-ledgers/sess-1_a.json")
        );
        for invalid in ["", "../x", "a/b", "a.b", &"x".repeat(129)] {
            assert!(execution_ledger_file(root, invalid).is_none(), "{invalid}");
        }
    }

    #[test]
    fn relay_quiet_tracks_unproven_and_forced_recording_with_wakeup() {
        use std::sync::Arc;
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

        let quiet = Arc::new(RelayQuiet::default());
        let wakeups = Arc::new(AtomicUsize::new(0));
        let observed_in_flight = Arc::new(AtomicBool::new(false));
        let q_rec = Arc::clone(&quiet);
        let obs_rec = Arc::clone(&observed_in_flight);
        quiet.set_recorder(Box::new(move |_effects| {
            obs_rec.store(q_rec.recording_in_flight(), Ordering::SeqCst);
        }));
        let w_cb = Arc::clone(&wakeups);
        quiet.set_recording_wakeup(Box::new(move || {
            w_cb.fetch_add(1, Ordering::SeqCst);
        }));

        quiet.begin_drain();
        assert!(!quiet.recording_in_flight());
        quiet.written(&["effect.write"]);
        assert!(
            quiet.recording_in_flight(),
            "unproven draining reply keeps recording_in_flight true until ack or forced record"
        );
        quiet.forced();
        assert!(
            observed_in_flight.load(Ordering::SeqCst),
            "recording_in_flight must be true while forced() recorder is running"
        );
        assert!(!quiet.recording_in_flight());
        assert!(wakeups.load(Ordering::SeqCst) >= 1);
    }
}
