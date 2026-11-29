//! Single-flight teardown settlement and bounded, coalesced reconnect
//! reconciliation of fenced target process obligations.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use futures::StreamExt;
use serde_json::json;
use tokio::sync::watch;

use super::{
    Client, Ledger, PENDING_CALL_PREFIX, READINESS_TURN, SERVER_TURN, TERMINATE_BOUND, closed,
    forgotten_process,
};

/// Maximum concurrent background reconciliation probes/cleanups per worker so
/// reconnect reconciliation cannot saturate the shared 23-slot transport.
pub(super) const RECONCILE_MAX_CONCURRENCY: usize = 2;
/// Transport slots always reserved atomically for foreground turn calls.
const RECONCILE_FOREGROUND_RESERVE: usize = 8;
/// Short deadline on each background read-only liveness probe.
const RECONCILE_PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const TERMINATE_DEDUP_WINDOW: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone)]
pub(super) struct TerminateOp {
    id: String,
    dispatched_at: Instant,
}

/// Single-atomic reconciliation sweep state machine (Finding #12):
/// eliminates any lost-wakeup window between runner exit and concurrent trigger.
pub(super) const RECONCILE_IDLE: u8 = 0;
const RECONCILE_RUNNING: u8 = 1;
const RECONCILE_RESCAN: u8 = 2;

enum ForegroundSlotClaim {
    AlreadyClosed,
    Spawned(watch::Receiver<bool>),
    Joined(watch::Receiver<bool>, watch::Sender<bool>),
}

#[derive(Clone)]
pub(super) struct ActiveCleanup {
    done_rx: watch::Receiver<bool>,
    /// Sticky cancellation signal across probe and terminate phases.
    cancel_tx: watch::Sender<bool>,
    /// Dynamic foreground reserve: starts at `RECONCILE_FOREGROUND_RESERVE` for
    /// background reconciliation and drops to `0` when foreground teardown joins.
    effective_reserve: Arc<AtomicUsize>,
}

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
    /// Atomically check under the ledger lock whether `(process, generation)` is still
    /// tracked and not yet marked uncertain before recording termination uncertainty.
    pub(in crate::worker_execution) fn mark_termination_uncertain_if_tracked(
        &self,
        process: &str,
        generation: u64,
    ) -> bool {
        let mut state = self.state.lock();
        let start_ob = {
            let Some(entry) = state
                .processes
                .get_mut(process)
                .filter(|entry| entry.generation == generation)
            else {
                return false;
            };
            if entry.termination_uncertain {
                return false;
            }
            entry.termination_uncertain = true;
            entry.start_obligation_id
        };
        if let Some(ob_id) = start_ob {
            state.mark_obligation_reported(ob_id);
        }
        state.reported_cutoff_sentinels.insert(process.to_owned());
        if state.record.active_processes.contains(process) {
            state.record.covered_processes.insert(process.to_owned());
        }
        let sequence = self.record_uncertain_locked(&mut state, "process/terminate");
        drop(state);
        if let Some(observer) = self.observer.get() {
            observer("process/terminate", sequence);
        }
        true
    }

    /// Durably park the session if ANY unreported unclosed turn process tree,
    /// in-flight start, admitted mutation, or open extension call remains when a
    /// SIGTERM cutoff forces exit before `settle_all` completes. Also retries
    /// persisting an earlier unpersisted uncertainty sequence if storage recovered,
    /// without advancing `uncertain_sequence` or emitting a duplicate error.
    pub fn mark_unresolved_effects_uncertain(&self) -> bool {
        let mut state = self.state.lock();
        let has_processes = state.processes.iter().any(|(process, entry)| {
            !state.servers.contains(process) && !entry.termination_uncertain
        }) || state.record.active_processes.iter().any(|entry| {
            !entry.starts_with(PENDING_CALL_PREFIX)
                && !state.reported_cutoff_sentinels.contains(entry)
                && !state
                    .processes
                    .get(entry)
                    .is_some_and(|tracked| tracked.termination_uncertain)
        }) || state.starting.iter().any(|process| {
            !state.servers.contains(process)
                && !state
                    .processes
                    .get(process)
                    .is_some_and(|tracked| tracked.termination_uncertain)
        });
        let has_pending_calls = state.record.active_processes.iter().any(|entry| {
            entry.starts_with(PENDING_CALL_PREFIX)
                && !state.reported_cutoff_sentinels.contains(entry)
        });
        let has_unreported_obligations = state
            .active_obligations
            .iter()
            .any(|id| !state.reported_cutoff_obligations.contains(id));
        let has_effects = has_unreported_obligations || has_pending_calls;
        if !has_processes && !has_effects {
            if state.uncertain_persist_pending {
                if let Err(error) = self.persist(&state.record) {
                    tracing::warn!(%error, "execution ledger cutoff persistence retry failed");
                    state.unwritable = true;
                } else {
                    state.uncertain_persist_pending = false;
                }
            }
            return false;
        }
        let method = if has_processes {
            "process/terminate"
        } else if has_pending_calls || state.calls > 0 {
            "tools/call"
        } else {
            "request"
        };
        let servers = state.servers.clone();
        for (process, entry) in &mut state.processes {
            if !servers.contains(process) {
                entry.termination_uncertain = true;
            }
        }
        let active_obs: Vec<u64> = state.active_obligations.iter().copied().collect();
        for ob_id in active_obs {
            state.mark_obligation_reported(ob_id);
        }
        let active_sentinels: Vec<String> = state.record.active_processes.iter().cloned().collect();
        state
            .record
            .covered_processes
            .extend(active_sentinels.iter().cloned());
        state.reported_cutoff_sentinels.extend(active_sentinels);
        let sequence = self.record_uncertain_locked(&mut state, method);
        drop(state);
        if let Some(observer) = self.observer.get() {
            observer(method, sequence);
        }
        true
    }

    /// Return the stable `operation_id` for `process/terminate` on `(process,
    /// generation)` and whether a dispatch was already attempted, minting one
    /// ID on first call so retries observe instead of reissuing.
    pub(in crate::worker_execution) fn begin_terminate_op(
        &self,
        process: &str,
        generation: u64,
    ) -> Option<(String, bool, bool)> {
        let mut state = self.state.lock();
        let entry = state
            .processes
            .get_mut(process)
            .filter(|entry| entry.generation == generation)?;
        if let Some(op) = &entry.terminate_op {
            let allow_fallback = op.dispatched_at.elapsed() < TERMINATE_DEDUP_WINDOW;
            Some((op.id.clone(), true, allow_fallback))
        } else {
            let op_id = super::super::new_operation_id();
            entry.terminate_op = Some(TerminateOp {
                id: op_id.clone(),
                dispatched_at: Instant::now(),
            });
            Some((op_id, false, true))
        }
    }

    pub(super) fn clear_terminate_op(&self, process: &str, generation: u64, op_id: &str) {
        let mut state = self.state.lock();
        if let Some(entry) = state
            .processes
            .get_mut(process)
            .filter(|entry| entry.generation == generation)
            && entry
                .terminate_op
                .as_ref()
                .is_some_and(|stored| stored.id == op_id)
        {
            entry.terminate_op = None;
        }
    }

    /// Record uncertainty for a specific admitted obligation at most once,
    /// preventing late relay settlement from advancing `uncertain_sequence` a
    /// second time after a cutoff already covered that obligation.
    pub(in crate::worker_execution) fn mark_obligation_uncertain(
        &self,
        obligation_id: Option<u64>,
        method: &str,
    ) {
        let mut state = self.state.lock();
        if let Some(id) = obligation_id {
            if state.reported_cutoff_obligations.contains(&id) {
                if state.uncertain_persist_pending {
                    if let Err(error) = self.persist(&state.record) {
                        tracing::warn!(%error, "execution ledger persistence retry failed");
                        state.unwritable = true;
                    } else {
                        state.uncertain_persist_pending = false;
                    }
                }
                return;
            }
            state.mark_obligation_reported(id);
        }
        state.uncertain_reports_in_flight += 1;
        let sequence = self.record_uncertain_locked(&mut state, method);
        drop(state);
        let _in_flight = self.uncertain_observer_guard();
        if let Some(observer) = self.observer.get() {
            observer(method, sequence);
        }
    }

    /// Mint an unforgeable one-shot receipt bound to `(current_turn,
    /// connection_id, method)`. Remains inactive until `Relays::delivered`
    /// confirms the frame carrying it was written to `connection_id`.
    pub(in crate::worker_execution) fn issue_uncertain_receipt(
        &self,
        connection_id: u64,
        method: &str,
    ) -> String {
        let mut state = self.state.lock();
        let receipt = format!("{:032x}", rand::random::<u128>());
        let entry = super::IssuedUncertainReceipt {
            turn: state.current_turn.clone(),
            connection_id,
            method: method.to_owned(),
            delivered: false,
            execution_consumed: false,
            acp_consumed: false,
        };
        state
            .issued_uncertain_receipts
            .insert(receipt.clone(), entry);
        state.issued_receipt_order.push_back(receipt.clone());
        while state.issued_uncertain_receipts.len() > super::MAX_ISSUED_RECEIPTS {
            let Some(oldest) = state.issued_receipt_order.pop_front() else {
                break;
            };
            state.issued_uncertain_receipts.remove(&oldest);
        }
        receipt
    }

    /// Activate a worker-issued receipt once its reply frame was written to
    /// `connection_id`.
    pub(in crate::worker_execution) fn mark_uncertain_receipt_delivered(
        &self,
        receipt: &str,
        connection_id: u64,
    ) {
        let mut state = self.state.lock();
        if let Some(entry) = state.issued_uncertain_receipts.get_mut(receipt)
            && entry.connection_id == connection_id
        {
            entry.delivered = true;
        }
    }

    /// Revoke an undelivered receipt when the reply write failed or the socket
    /// closed before delivery.
    pub(in crate::worker_execution) fn revoke_uncertain_receipt(&self, receipt: &str) {
        self.state.lock().issued_uncertain_receipts.remove(receipt);
    }

    /// Close execution-socket redemption for all receipts issued on a closed
    /// mutation socket while preserving delivered receipts for the current
    /// turn's terminal ACP fallback reply.
    pub(in crate::worker_execution) fn invalidate_connection_uncertain_receipts(
        &self,
        connection_id: u64,
    ) {
        let mut state = self.state.lock();
        state.issued_uncertain_receipts.retain(|_, entry| {
            if entry.connection_id == connection_id {
                entry.execution_consumed = true;
                entry.delivered && !entry.acp_consumed
            } else {
                true
            }
        });
    }

    /// Record proxy-reported uncertainty from `cowboy/uncertainEffect`.
    /// Suppresses duplicate recording ONLY when the caller presents an exact,
    /// delivered, unconsumed worker-issued receipt bound to this socket, turn,
    /// and method. Legacy (receiptless), unmatched, cross-turn, cross-socket,
    /// cross-method, undelivered, or replayed reports always fail closed and
    /// record new uncertainty.
    pub(in crate::worker_execution) fn mark_proxy_uncertain(
        &self,
        connection_id: u64,
        receipt: Option<&str>,
        method: &str,
    ) {
        let mut state = self.state.lock();
        let current_turn = state.current_turn.clone();
        let matched = receipt.is_some_and(|token| {
            let mut remove = false;
            let ok = if let Some(entry) = state.issued_uncertain_receipts.get_mut(token)
                && entry.delivered
                && !entry.execution_consumed
                && entry.connection_id == connection_id
                && entry.turn == current_turn
                && entry.method == method
            {
                entry.execution_consumed = true;
                remove = entry.acp_consumed;
                true
            } else {
                false
            };
            if remove {
                state.issued_uncertain_receipts.remove(token);
            }
            ok
        });
        if matched {
            if state.uncertain_persist_pending {
                if let Err(error) = self.persist(&state.record) {
                    tracing::warn!(%error, "execution ledger persistence retry failed");
                    state.unwritable = true;
                } else {
                    state.uncertain_persist_pending = false;
                }
            }
            return;
        }
        state.uncertain_reports_in_flight += 1;
        let sequence = self.record_uncertain_locked(&mut state, method);
        drop(state);
        let _in_flight = self.uncertain_observer_guard();
        if let Some(observer) = self.observer.get() {
            observer(method, sequence);
        }
    }

    /// Record proxy-reported uncertainty from the terminal ACP prompt reply
    /// (`cowboy.uncertain_effect`). Suppresses duplicate recording ONLY when
    /// paired with an exact, delivered, unconsumed worker-issued receipt for
    /// the current turn and method; receiptless or unmatched fallbacks always
    /// fail closed and record new uncertainty.
    pub fn mark_acp_proxy_uncertain(&self, receipt: Option<&str>, method: &str) {
        let mut state = self.state.lock();
        let current_turn = state.current_turn.clone();
        let matched = receipt.is_some_and(|token| {
            let mut remove = false;
            let ok = if let Some(entry) = state.issued_uncertain_receipts.get_mut(token)
                && entry.delivered
                && !entry.acp_consumed
                && entry.turn == current_turn
                && entry.method == method
            {
                entry.acp_consumed = true;
                remove = entry.execution_consumed;
                true
            } else {
                false
            };
            if remove {
                state.issued_uncertain_receipts.remove(token);
            }
            ok
        });
        if matched {
            if state.uncertain_persist_pending {
                if let Err(error) = self.persist(&state.record) {
                    tracing::warn!(%error, "execution ledger persistence retry failed");
                    state.unwritable = true;
                } else {
                    state.uncertain_persist_pending = false;
                }
            }
            return;
        }
        state.uncertain_reports_in_flight += 1;
        let sequence = self.record_uncertain_locked(&mut state, method);
        drop(state);
        let _in_flight = self.uncertain_observer_guard();
        if let Some(observer) = self.observer.get() {
            observer(method, sequence);
        }
    }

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

    fn try_claim_fenced_cleanup(
        self: &Arc<Self>,
        process: &str,
        generation: u64,
    ) -> Option<(CleanupSlotGuard, watch::Receiver<bool>, Arc<AtomicUsize>)> {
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
        let (cancel_tx, cancel_rx) = watch::channel(false);
        let effective_reserve = Arc::new(AtomicUsize::new(RECONCILE_FOREGROUND_RESERVE));
        state.active_terminations.insert(
            key.clone(),
            ActiveCleanup {
                done_rx,
                cancel_tx,
                effective_reserve: Arc::clone(&effective_reserve),
            },
        );
        Some((
            CleanupSlotGuard {
                ledger: Arc::clone(self),
                key,
                done_tx,
            },
            cancel_rx,
            effective_reserve,
        ))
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
                !state
                    .starting
                    .iter()
                    .any(|process| state.servers.contains(process))
            })
            .await;
        if let Some(broker) = self.extensions.get() {
            broker.stop_user_servers(self).await;
        }
        self.terminate_all(ledger.server_processes(), false).await;
        ledger
            .wait_until(|ledger| ledger.mutations_drained(None))
            .await;
        let (servers, processes) = ledger.split_servers(ledger.fence(None));
        futures::future::join(
            self.terminate_all(servers, false),
            self.terminate_all(processes, true),
        )
        .await;
        ledger
            .wait_until(|ledger| {
                ledger.drained(None) && ledger.state.lock().uncertain_reports_in_flight == 0
            })
            .await;
    }

    /// Best-effort, coalesced background reconciliation of fenced non-server
    /// target processes whose turn ended while the transport was disrupted.
    /// Enforces `RECONCILE_FOREGROUND_RESERVE` atomically on every transport
    /// call so foreground turns are never starved.
    pub fn reconcile_fenced_processes(self: &Arc<Self>) {
        let Some(ledger) = self.ledger().cloned() else {
            return;
        };
        loop {
            match ledger.reconcile_state.load(Ordering::Acquire) {
                RECONCILE_IDLE => {
                    if ledger
                        .reconcile_state
                        .compare_exchange(
                            RECONCILE_IDLE,
                            RECONCILE_RUNNING,
                            Ordering::AcqRel,
                            Ordering::Acquire,
                        )
                        .is_ok()
                    {
                        break;
                    }
                }
                RECONCILE_RUNNING => {
                    if ledger
                        .reconcile_state
                        .compare_exchange(
                            RECONCILE_RUNNING,
                            RECONCILE_RESCAN,
                            Ordering::AcqRel,
                            Ordering::Acquire,
                        )
                        .is_ok()
                    {
                        return;
                    }
                }
                _ => return,
            }
        }
        let client = Arc::clone(self);
        let runtime = ledger.runtime.clone();
        runtime.spawn(async move {
            loop {
                let candidates = ledger.snapshot_fenced_unsettled();
                if !candidates.is_empty() {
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
                                let Some((slot_guard, cancel_rx, effective_reserve)) =
                                    ledger.try_claim_fenced_cleanup(&process, generation)
                                else {
                                    return;
                                };
                                client
                                    .reconcile_claimed_fenced_process(
                                        ledger,
                                        process,
                                        generation,
                                        slot_guard,
                                        cancel_rx,
                                        effective_reserve,
                                    )
                                    .await;
                            }
                        })
                        .await;
                }
                let rescan = loop {
                    match ledger.reconcile_state.load(Ordering::Acquire) {
                        RECONCILE_RESCAN => {
                            if ledger
                                .reconcile_state
                                .compare_exchange(
                                    RECONCILE_RESCAN,
                                    RECONCILE_RUNNING,
                                    Ordering::AcqRel,
                                    Ordering::Acquire,
                                )
                                .is_ok()
                            {
                                break true;
                            }
                        }
                        RECONCILE_RUNNING => {
                            if ledger
                                .reconcile_state
                                .compare_exchange(
                                    RECONCILE_RUNNING,
                                    RECONCILE_IDLE,
                                    Ordering::AcqRel,
                                    Ordering::Acquire,
                                )
                                .is_ok()
                            {
                                break false;
                            }
                        }
                        _ => break false,
                    }
                };
                if !rescan {
                    break;
                }
            }
        });
    }

    async fn reconcile_claimed_fenced_process(
        self: &Arc<Self>,
        ledger: Arc<Ledger>,
        process: String,
        generation: u64,
        _slot_guard: CleanupSlotGuard,
        mut cancel_rx: watch::Receiver<bool>,
        effective_reserve: Arc<AtomicUsize>,
    ) {
        if *cancel_rx.borrow() || !ledger.is_tracked(&process, generation) {
            return;
        }
        let confirmed_gen = ledger.confirmed_start_gen(&process);
        let read = {
            let mut probe_cancel = cancel_rx.clone();
            tokio::select! {
                _ = probe_cancel.wait_for(|cancelled| *cancelled) => return,
                read = self.invoke_bounded_with_reserve(
                    "process/read".to_owned(),
                    json!({"processId": process, "afterSeq": null, "maxBytes": 1, "waitMs": 0}),
                    Some(&effective_reserve),
                    RECONCILE_PROBE_TIMEOUT,
                ) => read,
            }
        };
        if *cancel_rx.borrow() {
            return;
        }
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
                    .run_terminate_attempt(
                        &ledger,
                        &process,
                        generation,
                        TERMINATE_BOUND,
                        &effective_reserve,
                        &mut cancel_rx,
                    )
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
    /// cleanup task and stable `operation_id` per `(process, generation)` with
    /// any concurrent reconciliation or teardown caller, coordinates
    /// cancellation with guard release on deadline expiry, and preserves this
    /// caller's `park_on_unconfirmed` requirement.
    fn claim_or_spawn_foreground_cleanup(
        self: &Arc<Self>,
        ledger: &Arc<Ledger>,
        process: &str,
        generation: u64,
        remaining: Duration,
    ) -> ForegroundSlotClaim {
        let mut state = ledger.state.lock();
        if !state
            .processes
            .get(process)
            .is_some_and(|entry| entry.generation == generation)
        {
            return ForegroundSlotClaim::AlreadyClosed;
        }
        let key = (process.to_owned(), generation);
        if let Some(existing) = state.active_terminations.get(&key) {
            // Promote any background cleanup to foreground priority (reserve=0)
            // while keeping the shared task and its exact terminate operation_id.
            existing.effective_reserve.store(0, Ordering::Release);
            return ForegroundSlotClaim::Joined(
                existing.done_rx.clone(),
                existing.cancel_tx.clone(),
            );
        }
        let (done_tx, done_rx) = watch::channel(false);
        let (cancel_tx, mut cancel_rx) = watch::channel(false);
        let effective_reserve = Arc::new(AtomicUsize::new(0));
        state.active_terminations.insert(
            key.clone(),
            ActiveCleanup {
                done_rx: done_rx.clone(),
                cancel_tx,
                effective_reserve: Arc::clone(&effective_reserve),
            },
        );
        let slot_guard = CleanupSlotGuard {
            ledger: Arc::clone(ledger),
            key,
            done_tx,
        };
        let client = Arc::clone(self);
        let task_ledger = Arc::clone(ledger);
        let task_process = process.to_owned();
        ledger.runtime.spawn(async move {
            let _guard = slot_guard;
            let _ = client
                .run_terminate_attempt(
                    &task_ledger,
                    &task_process,
                    generation,
                    remaining,
                    &effective_reserve,
                    &mut cancel_rx,
                )
                .await;
        });
        ForegroundSlotClaim::Spawned(done_rx)
    }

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
            let claim =
                self.claim_or_spawn_foreground_cleanup(&ledger, &process, generation, remaining);
            let observed_closed =
                ledger.wait_until(|ledger| !ledger.is_tracked(&process, generation));
            match claim {
                ForegroundSlotClaim::AlreadyClosed => {
                    finished = true;
                    break;
                }
                ForegroundSlotClaim::Spawned(mut rx) => {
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
                }
                ForegroundSlotClaim::Joined(mut rx, cancel_tx) => {
                    enum JoinOutcome {
                        TimedOut,
                        Closed,
                        TaskEnded,
                    }
                    let outcome = tokio::select! {
                        () = tokio::time::sleep(remaining) => JoinOutcome::TimedOut,
                        () = observed_closed => JoinOutcome::Closed,
                        _ = rx.wait_for(|done| *done) => JoinOutcome::TaskEnded,
                    };
                    match outcome {
                        JoinOutcome::TimedOut => {
                            let _ = cancel_tx.send(true);
                            let _ = rx.wait_for(|done| *done).await;
                            break;
                        }
                        JoinOutcome::Closed => {
                            finished = true;
                            break;
                        }
                        JoinOutcome::TaskEnded => {
                            if !ledger.is_tracked(&process, generation) {
                                finished = true;
                                break;
                            }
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

    pub(in crate::worker_execution) async fn run_terminate_attempt(
        self: &Arc<Self>,
        ledger: &Arc<Ledger>,
        process: &str,
        generation: u64,
        bound: Duration,
        effective_reserve: &AtomicUsize,
        cancel_rx: &mut watch::Receiver<bool>,
    ) -> bool {
        if *cancel_rx.borrow() {
            return false;
        }
        let attempt = async {
            ledger.wait_until(|ledger| !ledger.starting(process)).await;
            loop {
                let Some((op_id, observe_first, allow_fallback)) =
                    ledger.begin_terminate_op(process, generation)
                else {
                    return;
                };
                let term_res = self
                    .invoke_operation_with_reserve(
                        op_id.clone(),
                        "process/terminate".to_owned(),
                        json!({"processId": process}),
                        effective_reserve,
                        observe_first,
                        allow_fallback,
                    )
                    .await;
                if matches!(
                    term_res,
                    Ok(_)
                        | Err(super::super::invoke::InvokeError::LocalUnadmitted
                            | super::super::invoke::InvokeError::DefiniteRefusal)
                ) {
                    ledger.clear_terminate_op(process, generation, &op_id);
                }
                if let Err(err) = term_res
                    && err.is_local_refusal()
                {
                    if effective_reserve.load(Ordering::Acquire) > 0 {
                        return;
                    }
                    // Yield asynchronously before retrying on a saturated
                    // transport so the enclosing teardown deadline and
                    // cancellation selector regain control immediately.
                    tokio::time::sleep(Duration::from_millis(25)).await;
                    continue;
                }
                break;
            }
            loop {
                if !ledger.is_tracked(process, generation) {
                    return;
                }
                let confirmed_gen = ledger.confirmed_start_gen(process);
                let read = self
                    .invoke_bounded_with_reserve(
                        "process/read".to_owned(),
                        json!({"processId": process, "afterSeq": null, "maxBytes": 1, "waitMs": 1000}),
                        Some(effective_reserve),
                        bound,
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
                    Err(_) if effective_reserve.load(Ordering::Acquire) > 0 => return,
                    Err(_) => tokio::time::sleep(Duration::from_millis(250)).await,
                }
            }
        };
        let observed_closed = ledger.wait_until(|ledger| !ledger.is_tracked(process, generation));
        tokio::time::timeout(bound, async {
            tokio::select! {
                _ = cancel_rx.wait_for(|cancelled| *cancelled) => {}
                () = observed_closed => {}
                () = attempt => {}
            }
        })
        .await
        .is_ok()
    }
}
