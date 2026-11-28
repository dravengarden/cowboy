//! Single-flight teardown settlement and reconnect reconciliation of fenced
//! target process obligations.

use std::sync::Arc;
use std::time::Duration;

use serde_json::json;

use super::{
    Client, Ledger, READINESS_TURN, SERVER_TURN, TERMINATE_BOUND, closed, forgotten_process,
};

/// Ref-counted guard tracking an in-flight termination or background
/// reconciliation for `(process, generation)` so reconnect reconciliation never
/// overlaps an active teardown loop.
pub(super) struct ActiveTerminationGuard {
    ledger: Arc<Ledger>,
    key: (String, u64),
}

impl ActiveTerminationGuard {
    pub(super) fn acquire(ledger: Arc<Ledger>, process: String, generation: u64) -> Self {
        let key = (process, generation);
        *ledger
            .state
            .lock()
            .active_terminations
            .entry(key.clone())
            .or_insert(0) += 1;
        Self { ledger, key }
    }

    fn adopt(ledger: Arc<Ledger>, process: String, generation: u64) -> Self {
        Self {
            ledger,
            key: (process, generation),
        }
    }
}

impl Drop for ActiveTerminationGuard {
    fn drop(&mut self) {
        let mut state = self.ledger.state.lock();
        if let Some(count) = state.active_terminations.get_mut(&self.key) {
            *count = count.saturating_sub(1);
            if *count == 0 {
                state.active_terminations.remove(&self.key);
            }
        }
    }
}

impl Ledger {
    /// Atomically claim every non-server, non-readiness tracked process whose
    /// owning turn is no longer active and that has no active termination or
    /// reconciliation already running.
    fn claim_fenced_unsettled(&self) -> Vec<(String, u64)> {
        let mut state = self.state.lock();
        if state.closed {
            return Vec::new();
        }
        let active = state.active_turn();
        let claimed: Vec<(String, u64)> = state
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
            .collect();
        for key in &claimed {
            *state.active_terminations.entry(key.clone()).or_insert(0) += 1;
        }
        claimed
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
                let (tx, rx) = tokio::sync::watch::channel(false);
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
        // The worker's servers end first: a call still running on one
        // then ends too (its outcome is unknown) instead of holding the
        // shutdown past its deadline. A start in flight is waited for.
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
        // A server whose end was not confirmed above is ended once more,
        // still without parking: the worker's own servers are never a
        // session effect. Only turn processes park.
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

    /// Reconcile non-server processes left tracked after an earlier turn's
    /// termination timed out during a disconnect. Probes read-only first so
    /// already-closed or E1-forgotten processes retire without signalling, and
    /// terminates only processes still alive on the target (best-effort,
    /// without emitting spurious new parks).
    pub fn reconcile_fenced_processes(self: &Arc<Self>) {
        let Some(ledger) = self.ledger().cloned() else {
            return;
        };
        let claimed = ledger.claim_fenced_unsettled();
        if claimed.is_empty() {
            return;
        }
        for (process, generation) in claimed {
            let client = Arc::clone(self);
            let task_ledger = Arc::clone(&ledger);
            ledger.runtime.spawn(async move {
                client
                    .reconcile_claimed_fenced_process(task_ledger, process, generation)
                    .await;
            });
        }
    }

    async fn reconcile_claimed_fenced_process(
        self: &Arc<Self>,
        ledger: Arc<Ledger>,
        process: String,
        generation: u64,
    ) {
        let _guard =
            ActiveTerminationGuard::adopt(Arc::clone(&ledger), process.clone(), generation);
        if !ledger.is_tracked(&process, generation) {
            return;
        }
        let confirmed_gen = ledger.confirmed_start_gen(&process);
        let read = self
            .invoke(
                "process/read".to_owned(),
                json!({"processId": process, "afterSeq": null, "maxBytes": 1, "waitMs": 0}),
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
                self.terminate_with_guard(ledger, process, generation, false)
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

    /// Ask the target to terminate `process` (exact start `generation`) and observe
    /// its full closure, within a bound. Closure notifications (`process/closed`)
    /// complete the wait immediately, and timeout uncertainty is recorded only
    /// if the exact tracked obligation still remains under the ledger lock.
    pub(super) async fn terminate(
        self: &Arc<Self>,
        process: String,
        generation: u64,
        park_on_unconfirmed: bool,
    ) {
        let Some(ledger) = self.ledger().cloned() else {
            return;
        };
        let _guard =
            ActiveTerminationGuard::acquire(Arc::clone(&ledger), process.clone(), generation);
        self.terminate_with_guard(ledger, process, generation, park_on_unconfirmed)
            .await;
    }

    async fn terminate_with_guard(
        self: &Arc<Self>,
        ledger: Arc<Ledger>,
        process: String,
        generation: u64,
        park_on_unconfirmed: bool,
    ) {
        let attempt = async {
            ledger.wait_until(|ledger| !ledger.starting(&process)).await;
            if !ledger.is_tracked(&process, generation) {
                return;
            }
            let _ = self
                .invoke(
                    "process/terminate".to_owned(),
                    json!({"processId": process}),
                )
                .await;
            loop {
                if !ledger.is_tracked(&process, generation) {
                    return;
                }
                let confirmed_gen = ledger.confirmed_start_gen(&process);
                let read = self
                    .invoke(
                        "process/read".to_owned(),
                        json!({"processId": process, "afterSeq": null, "maxBytes": 1, "waitMs": 1000}),
                    )
                    .await;
                match read {
                    Ok(reply) if closed(&reply) => {
                        ledger.closed_gen(&process, generation);
                        return;
                    }
                    Ok(reply)
                        if confirmed_gen == Some(generation)
                            && forgotten_process(&reply, &process) =>
                    {
                        ledger.closed_gen(&process, generation);
                        return;
                    }
                    Ok(_) => {}
                    Err(_) => tokio::time::sleep(Duration::from_millis(250)).await,
                }
            }
        };
        let observed_closed = ledger.wait_until(|ledger| !ledger.is_tracked(&process, generation));
        let finished = tokio::time::timeout(TERMINATE_BOUND, async {
            tokio::select! {
                () = observed_closed => {}
                () = attempt => {}
            }
        })
        .await
        .is_ok();
        if !finished {
            let parked = park_on_unconfirmed
                && ledger.mark_termination_uncertain_if_tracked(&process, generation);
            if parked || ledger.is_tracked(&process, generation) {
                tracing::warn!(event_name = "cowboy.execution.terminate_unconfirmed", session = %self.session, %process, park_on_unconfirmed, parked, "target process end unconfirmed; the keeper's reap is the backstop");
            }
        }
    }
}
