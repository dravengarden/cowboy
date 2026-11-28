//! Single-flight teardown settlement and bounded reconnect reconciliation of
//! fenced target process obligations.

use std::sync::Arc;
use std::time::{Duration, Instant};

use futures::StreamExt;
use serde_json::json;
use tokio::sync::watch;

use super::{
    Client, Ledger, READINESS_TURN, SERVER_TURN, TERMINATE_BOUND, closed, forgotten_process,
};

/// Maximum concurrent background reconciliation probes/cleanups per worker so
/// reconnect reconciliation cannot saturate the shared 23-slot transport.
pub(super) const RECONCILE_MAX_CONCURRENCY: usize = 2;
/// Transport slots always reserved for foreground turn calls.
const RECONCILE_FOREGROUND_RESERVE: usize = 8;
/// Short deadline on each background read-only liveness probe.
const RECONCILE_PROBE_TIMEOUT: Duration = Duration::from_secs(5);

struct CleanupSlotGuard {
    ledger: Arc<Ledger>,
    key: (String, u64),
    done_tx: watch::Sender<bool>,
}

impl Drop for CleanupSlotGuard {
    fn drop(&mut self) {
        self.ledger
            .state
            .lock()
            .active_terminations
            .remove(&self.key);
        let _ = self.done_tx.send(true);
    }
}

impl Ledger {
    /// Snapshot every non-server, non-readiness tracked process whose owning
    /// turn is no longer active and that has no active cleanup task running.
    fn snapshot_fenced_unsettled(&self) -> Vec<(String, u64)> {
        let state = self.state.lock();
        if state.closed {
            return Vec::new();
        }
        let active = state.active_turn();
        state
            .processes
            .iter()
            .filter(|(process, entry)| {
                !state.servers.contains(*process)
                    && entry.turn != SERVER_TURN
                    && entry.turn != READINESS_TURN
                    && active.as_deref() != Some(entry.turn.as_str())
                    && !state.starting.contains(*process)
                    && !state
                        .active_terminations
                        .contains_key(&((*process).clone(), entry.generation))
            })
            .map(|(process, entry)| (process.clone(), entry.generation))
            .collect()
    }

    /// Atomically claim one fenced process for background reconciliation only
    /// if it is still eligible and has no cleanup task already running.
    fn try_claim_fenced_cleanup(
        self: &Arc<Self>,
        process: &str,
        generation: u64,
    ) -> Option<CleanupSlotGuard> {
        let mut state = self.state.lock();
        if state.closed {
            return None;
        }
        let active = state.active_turn();
        let entry = state.processes.get(process)?;
        if entry.generation != generation
            || state.servers.contains(process)
            || entry.turn == SERVER_TURN
            || entry.turn == READINESS_TURN
            || active.as_deref() == Some(entry.turn.as_str())
            || state.starting.contains(process)
        {
            return None;
        }
        let key = (process.to_owned(), generation);
        if state.active_terminations.contains_key(&key) {
            return None;
        }
        let (done_tx, done_rx) = watch::channel(false);
        state.active_terminations.insert(key.clone(), done_rx);
        Some(CleanupSlotGuard {
            ledger: Arc::clone(self),
            key,
            done_tx,
        })
    }
}

impl Client {
    /// Fence every turn, drain and end every recorded process best-effort:
    /// teardown. Concurrent or repeated callers share the same settlement task.
    pub async fn settle_all(self: &Arc<Self>) {
        let Some(ledger) = self.ledger().cloned() else {
            return;
        };
        let mut done = ledger
            .settlement
            .get_or_init(|| {
                let (tx, rx) = watch::channel(false);
                let client = Arc::clone(self);
                let task_ledger = Arc::clone(&ledger);
                ledger.runtime.spawn(async move {
                    client.run_settle_all(task_ledger).await;
                    let _ = tx.send(true);
                });
                rx
            })
            .clone();
        let _ = done.wait_for(|finished| *finished).await;
    }

    async fn run_settle_all(self: &Arc<Self>, ledger: Arc<Ledger>) {
        ledger.fence(None);
        ledger
            .wait_until(|ledger| {
                let state = ledger.state.lock();
                state
                    .servers
                    .iter()
                    .all(|server| !state.starting.contains(server))
            })
            .await;
        let servers = ledger.server_processes();
        self.terminate_all(servers, false).await;
        ledger
            .wait_until(|ledger| {
                ledger.drained(None) && ledger.state.lock().uncertain_reports_in_flight == 0
            })
            .await;
        let (remaining_servers, processes) = ledger.split_servers(ledger.fence(None));
        tokio::join!(
            self.terminate_all(remaining_servers, false),
            self.terminate_all(processes, true),
        );
    }

    /// Best-effort background reconciliation of fenced non-server target
    /// processes whose turn ended while the execution transport was disrupted.
    /// Bounded below the shared transport limit and reserves slots for
    /// foreground turn calls.
    pub fn reconcile_fenced_processes(self: &Arc<Self>) {
        let Some(ledger) = self.ledger().cloned() else {
            return;
        };
        let candidates = ledger.snapshot_fenced_unsettled();
        if candidates.is_empty() {
            return;
        }
        let client = Arc::clone(self);
        let runtime = ledger.runtime.clone();
        runtime.spawn(async move {
            futures::stream::iter(candidates)
                .for_each_concurrent(RECONCILE_MAX_CONCURRENCY, |(process, generation)| {
                    let client = Arc::clone(&client);
                    let ledger = Arc::clone(&ledger);
                    async move {
                        let Ok(_permit) = Arc::clone(&ledger.reconcile_semaphore)
                            .acquire_owned()
                            .await
                        else {
                            return;
                        };
                        if !client.has_background_capacity(RECONCILE_FOREGROUND_RESERVE) {
                            return;
                        }
                        let Some(slot_guard) =
                            ledger.try_claim_fenced_cleanup(&process, generation)
                        else {
                            return;
                        };
                        client
                            .reconcile_claimed_fenced_process(
                                ledger, process, generation, slot_guard,
                            )
                            .await;
                    }
                })
                .await;
        });
    }

    async fn reconcile_claimed_fenced_process(
        self: &Arc<Self>,
        ledger: Arc<Ledger>,
        process: String,
        generation: u64,
        _slot_guard: CleanupSlotGuard,
    ) {
        if !ledger.is_tracked(&process, generation) {
            return;
        }
        let confirmed_gen = ledger.confirmed_start_gen(&process);
        let read = self
            .invoke_bounded(
                "process/read".to_owned(),
                json!({"processId": process, "afterSeq": null, "maxBytes": 1, "waitMs": 0}),
                RECONCILE_PROBE_TIMEOUT,
            )
            .await;
        match read {
            Ok(reply) if closed(&reply) => {
                ledger.closed_gen(&process, generation);
            }
            Ok(reply)
                if confirmed_gen == Some(generation) && forgotten_process(&reply, &process) =>
            {
                ledger.closed_gen(&process, generation);
            }
            Ok(reply) if reply.get("error").is_none() => {
                let _ = self
                    .run_terminate_attempt(&ledger, &process, generation, TERMINATE_BOUND)
                    .await;
            }
            Ok(_) | Err(_) => {}
        }
    }

    pub(super) async fn terminate_all(
        self: &Arc<Self>,
        processes: Vec<(String, u64)>,
        park_on_unconfirmed: bool,
    ) {
        futures::future::join_all(
            processes.into_iter().map(|(process, generation)| {
                self.terminate(process, generation, park_on_unconfirmed)
            }),
        )
        .await;
    }

    /// Ask the target to terminate `process` (exact start `generation`) and
    /// observe its full closure within `TERMINATE_BOUND`. Shares a single
    /// cleanup task per `(process, generation)` with any concurrent
    /// reconciliation or teardown caller so `process/terminate` is never
    /// duplicated, while preserving this caller's `park_on_unconfirmed`
    /// requirement if the obligation outlives the bound.
    pub(super) async fn terminate(
        self: &Arc<Self>,
        process: String,
        generation: u64,
        park_on_unconfirmed: bool,
    ) {
        let Some(ledger) = self.ledger().cloned() else {
            return;
        };
        let deadline = Instant::now() + TERMINATE_BOUND;
        let mut finished = false;
        while ledger.is_tracked(&process, generation) {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                break;
            }
            let (mut rx, spawned_self) = {
                let mut state = ledger.state.lock();
                if !state
                    .processes
                    .get(&process)
                    .is_some_and(|entry| entry.generation == generation)
                {
                    finished = true;
                    break;
                }
                let key = (process.clone(), generation);
                if let Some(existing) = state.active_terminations.get(&key) {
                    (existing.clone(), false)
                } else {
                    let (done_tx, done_rx) = watch::channel(false);
                    state
                        .active_terminations
                        .insert(key.clone(), done_rx.clone());
                    let slot_guard = CleanupSlotGuard {
                        ledger: Arc::clone(&ledger),
                        key,
                        done_tx,
                    };
                    let client = Arc::clone(self);
                    let task_ledger = Arc::clone(&ledger);
                    let task_process = process.clone();
                    ledger.runtime.spawn(async move {
                        let _guard = slot_guard;
                        let _ = client
                            .run_terminate_attempt(
                                &task_ledger,
                                &task_process,
                                generation,
                                remaining,
                            )
                            .await;
                    });
                    (done_rx, true)
                }
            };
            let observed_closed =
                ledger.wait_until(|ledger| !ledger.is_tracked(&process, generation));
            if spawned_self {
                // Wait for the task we just spawned so its CleanupSlotGuard has
                // already cleared `active_terminations` before `terminate` returns.
                tokio::select! {
                    () = observed_closed => {
                        finished = true;
                        break;
                    }
                    _ = rx.wait_for(|done| *done) => {
                        if !ledger.is_tracked(&process, generation) {
                            finished = true;
                        }
                        break;
                    }
                }
            } else {
                tokio::select! {
                    () = tokio::time::sleep(remaining) => break,
                    () = observed_closed => {
                        finished = true;
                        break;
                    }
                    _ = rx.wait_for(|done| *done) => {
                        if !ledger.is_tracked(&process, generation) {
                            finished = true;
                            break;
                        }
                    }
                }
            }
        }
        if !finished && ledger.is_tracked(&process, generation) {
            let parked = park_on_unconfirmed
                && ledger.mark_termination_uncertain_if_tracked(&process, generation);
            if parked || ledger.is_tracked(&process, generation) {
                tracing::warn!(
                    event_name = "cowboy.execution.terminate_unconfirmed",
                    session = %self.session,
                    %process,
                    park_on_unconfirmed,
                    parked,
                    "target process end unconfirmed; the keeper's reap is the backstop"
                );
            }
        }
    }

    async fn run_terminate_attempt(
        self: &Arc<Self>,
        ledger: &Arc<Ledger>,
        process: &str,
        generation: u64,
        bound: Duration,
    ) -> bool {
        let attempt = async {
            ledger.wait_until(|ledger| !ledger.starting(process)).await;
            if !ledger.is_tracked(process, generation) {
                return;
            }
            let _ = self
                .invoke(
                    "process/terminate".to_owned(),
                    json!({"processId": process}),
                )
                .await;
            loop {
                if !ledger.is_tracked(process, generation) {
                    return;
                }
                let confirmed_gen = ledger.confirmed_start_gen(process);
                let read = self
                    .invoke(
                        "process/read".to_owned(),
                        json!({"processId": process, "afterSeq": null, "maxBytes": 1, "waitMs": 1000}),
                    )
                    .await;
                match read {
                    Ok(reply) if closed(&reply) => {
                        ledger.closed_gen(process, generation);
                        return;
                    }
                    Ok(reply)
                        if confirmed_gen == Some(generation)
                            && forgotten_process(&reply, process) =>
                    {
                        ledger.closed_gen(process, generation);
                        return;
                    }
                    Ok(_) => {}
                    Err(_) => tokio::time::sleep(Duration::from_millis(250)).await,
                }
            }
        };
        let observed_closed = ledger.wait_until(|ledger| !ledger.is_tracked(process, generation));
        tokio::time::timeout(bound, async {
            tokio::select! {
                () = observed_closed => {}
                () = attempt => {}
            }
        })
        .await
        .is_ok()
    }
}
