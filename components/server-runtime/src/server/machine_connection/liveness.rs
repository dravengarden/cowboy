//! Off-loop Machine liveness, inventory persistence, and revocation checking.
//!
//! Keeps SQLite/PostgreSQL writes and revocation polls off the WebSocket read
//! loop so transient database contention (for example `SQLITE_BUSY` during a
//! reconnect replay burst) never freezes frame intake or drops a healthy
//! Machine connection. Only a provably superseded or revoked connection epoch
//! (`Ok(false)`) — or a sustained database failure across the bounded
//! revocation window — fences the connection.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tokio::sync::{Notify, oneshot};

use super::*;
use crate::machine_protocol::PluginInventory;

/// Minimum spacing between plain `last_seen_at` database writes when no
/// inventory change is pending.
const LIVENESS_FLUSH_INTERVAL: Duration = Duration::from_secs(5);
/// Interval between off-loop revocation/epoch-currency checks.
const REVOCATION_CHECK_INTERVAL: Duration = Duration::from_secs(2);
/// Retry backoff after a transient DB error on liveness or inventory writes.
const LIVENESS_RETRY_DELAY: Duration = Duration::from_secs(2);
/// Consecutive transient revocation-check DB errors tolerated before failing
/// closed (~30s at 2s intervals, matching `MACHINE_HEARTBEAT_TIMEOUT`).
const MAX_CONSECUTIVE_REVOCATION_ERRORS: u32 = 15;

#[derive(Clone, Copy)]
struct LivenessTiming {
    flush_interval: Duration,
    revocation_interval: Duration,
    retry_delay: Duration,
    max_revocation_errors: u32,
}

impl Default for LivenessTiming {
    fn default() -> Self {
        Self {
            flush_interval: LIVENESS_FLUSH_INTERVAL,
            revocation_interval: REVOCATION_CHECK_INTERVAL,
            retry_delay: LIVENESS_RETRY_DELAY,
            max_revocation_errors: MAX_CONSECUTIVE_REVOCATION_ERRORS,
        }
    }
}

type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

trait LivenessBackend: Send + Sync + 'static {
    fn machine_seen<'a>(
        &'a self,
        machine_id: &'a str,
        connection_epoch: &'a str,
        inventory: Option<&'a serde_json::Value>,
    ) -> BoxFuture<'a, anyhow::Result<bool>>;

    fn connection_is_current<'a>(
        &'a self,
        machine_id: &'a str,
        connection_epoch: &'a str,
    ) -> BoxFuture<'a, anyhow::Result<bool>>;

    fn on_inventory_persisted<'a>(
        &'a self,
        machine_id: &'a str,
        plugins: Option<Vec<PluginInventory>>,
    ) -> BoxFuture<'a, ()>;
}

struct LiveBackend {
    state: Arc<AppState>,
    store: Store,
}

impl LivenessBackend for LiveBackend {
    fn machine_seen<'a>(
        &'a self,
        machine_id: &'a str,
        connection_epoch: &'a str,
        inventory: Option<&'a serde_json::Value>,
    ) -> BoxFuture<'a, anyhow::Result<bool>> {
        Box::pin(
            self.store
                .machine_seen(machine_id, connection_epoch, inventory),
        )
    }

    fn connection_is_current<'a>(
        &'a self,
        machine_id: &'a str,
        connection_epoch: &'a str,
    ) -> BoxFuture<'a, anyhow::Result<bool>> {
        Box::pin(
            self.store
                .machine_connection_is_current(machine_id, connection_epoch),
        )
    }

    fn on_inventory_persisted<'a>(
        &'a self,
        machine_id: &'a str,
        plugins: Option<Vec<PluginInventory>>,
    ) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            self.state.machine_snapshots.publish().await;
            if let Some(plugins) = plugins {
                provider_auth_flow::reconciler::observe_inventory(
                    &self.state,
                    machine_id,
                    &plugins,
                );
            }
        })
    }
}

struct PendingInventory {
    value: serde_json::Value,
    observe_plugins: Option<Vec<PluginInventory>>,
}

struct PendingLiveness {
    heartbeat_pending: bool,
    inventory: Option<PendingInventory>,
    last_flushed_at: Instant,
    flush_interval: Duration,
}

impl PendingLiveness {
    fn new(now: Instant, flush_interval: Duration) -> Self {
        Self {
            heartbeat_pending: false,
            inventory: None,
            last_flushed_at: now,
            flush_interval,
        }
    }
}

/// Non-blocking handle held by one Machine connection's read loop to enqueue
/// coalesced liveness and inventory persistence.
#[derive(Clone)]
pub struct MachineLivenessHandle {
    pending: Arc<Mutex<PendingLiveness>>,
    notify: Arc<Notify>,
}

impl MachineLivenessHandle {
    /// Record inbound activity (heartbeat or event) for coalesced liveness
    /// persistence without blocking the WebSocket read loop.
    pub fn touch(&self) {
        let should_notify = {
            let mut pending = self.pending.lock();
            let was_pending = std::mem::replace(&mut pending.heartbeat_pending, true);
            !was_pending && pending.last_flushed_at.elapsed() >= pending.flush_interval
        };
        if should_notify {
            self.notify.notify_one();
        }
    }

    /// Enqueue the latest Machine inventory snapshot for immediate off-loop
    /// persistence. Newer snapshots supersede older unflushed ones while
    /// preserving any pending `observe_plugins` reconciler notification.
    pub fn queue_inventory(
        &self,
        value: serde_json::Value,
        observe_plugins: Option<Vec<PluginInventory>>,
    ) {
        {
            let mut pending = self.pending.lock();
            let preserved_plugins = observe_plugins.or_else(|| {
                pending
                    .inventory
                    .take()
                    .and_then(|previous| previous.observe_plugins)
            });
            pending.inventory = Some(PendingInventory {
                value,
                observe_plugins: preserved_plugins,
            });
        }
        self.notify.notify_one();
    }
}

/// Spawn the per-connection liveness/revocation task and return its handle,
/// fence notification channel, and abortable task handle.
pub fn spawn(
    state: Arc<AppState>,
    store: Store,
    machine_id: &str,
    challenge_id: &str,
) -> (
    MachineLivenessHandle,
    oneshot::Receiver<()>,
    tokio::task::JoinHandle<()>,
) {
    spawn_with_backend(
        Arc::new(LiveBackend { state, store }),
        machine_id.to_owned(),
        challenge_id.to_owned(),
        LivenessTiming::default(),
    )
}

fn spawn_with_backend(
    backend: Arc<dyn LivenessBackend>,
    machine_id: String,
    challenge_id: String,
    timing: LivenessTiming,
) -> (
    MachineLivenessHandle,
    oneshot::Receiver<()>,
    tokio::task::JoinHandle<()>,
) {
    let pending = Arc::new(Mutex::new(PendingLiveness::new(
        Instant::now(),
        timing.flush_interval,
    )));
    let notify = Arc::new(Notify::new());
    let handle = MachineLivenessHandle {
        pending: Arc::clone(&pending),
        notify: Arc::clone(&notify),
    };
    let (fenced_tx, fenced_rx) = oneshot::channel();
    let task = tokio::spawn(run_machine_liveness(
        LivenessWorker {
            backend,
            machine_id,
            challenge_id,
            pending,
            notify,
            timing,
            last_verified_at: Instant::now(),
            retry_after: None,
            consecutive_revocation_errors: 0,
        },
        fenced_tx,
    ));
    (handle, fenced_rx, task)
}

struct LivenessWorker {
    backend: Arc<dyn LivenessBackend>,
    machine_id: String,
    challenge_id: String,
    pending: Arc<Mutex<PendingLiveness>>,
    notify: Arc<Notify>,
    timing: LivenessTiming,
    last_verified_at: Instant,
    retry_after: Option<Instant>,
    consecutive_revocation_errors: u32,
}

impl LivenessWorker {
    /// Returns `true` when the connection is fenced and must close.
    async fn flush_inventory(&mut self) -> bool {
        let next = {
            let mut guard = self.pending.lock();
            if self.retry_after.is_some_and(|d| Instant::now() < d) {
                None
            } else {
                guard.inventory.take()
            }
        };
        let Some(inv) = next else {
            return false;
        };
        match self
            .backend
            .machine_seen(&self.machine_id, &self.challenge_id, Some(&inv.value))
            .await
        {
            Ok(true) => {
                let now = Instant::now();
                {
                    let mut guard = self.pending.lock();
                    guard.heartbeat_pending = false;
                    guard.last_flushed_at = now;
                }
                self.last_verified_at = now;
                self.consecutive_revocation_errors = 0;
                self.retry_after = None;
                self.backend
                    .on_inventory_persisted(&self.machine_id, inv.observe_plugins)
                    .await;
                false
            }
            Ok(false) => true,
            Err(error) => {
                tracing::warn!(
                    %error,
                    machine = %self.machine_id,
                    "updating Machine inventory failed; keeping connection and retrying"
                );
                let mut guard = self.pending.lock();
                match &mut guard.inventory {
                    Some(newer) => {
                        if newer.observe_plugins.is_none() {
                            newer.observe_plugins = inv.observe_plugins;
                        }
                    }
                    None => guard.inventory = Some(inv),
                }
                self.retry_after = Some(Instant::now() + self.timing.retry_delay);
                false
            }
        }
    }

    /// Returns `true` when the connection is fenced and must close.
    async fn flush_heartbeat(&mut self) -> bool {
        let due = {
            let mut guard = self.pending.lock();
            if guard.inventory.is_none()
                && guard.heartbeat_pending
                && guard.last_flushed_at.elapsed() >= self.timing.flush_interval
                && self.retry_after.is_none_or(|d| Instant::now() >= d)
            {
                guard.heartbeat_pending = false;
                true
            } else {
                false
            }
        };
        if !due {
            return false;
        }
        match self
            .backend
            .machine_seen(&self.machine_id, &self.challenge_id, None)
            .await
        {
            Ok(true) => {
                let now = Instant::now();
                self.pending.lock().last_flushed_at = now;
                self.last_verified_at = now;
                self.consecutive_revocation_errors = 0;
                self.retry_after = None;
                false
            }
            Ok(false) => true,
            Err(error) => {
                tracing::warn!(
                    %error,
                    machine = %self.machine_id,
                    "refreshing Machine liveness failed; keeping connection"
                );
                self.pending.lock().heartbeat_pending = true;
                self.retry_after = Some(Instant::now() + self.timing.retry_delay);
                false
            }
        }
    }

    /// Returns `true` when the connection is fenced and must close.
    async fn check_revocation(&mut self) -> bool {
        if self.last_verified_at.elapsed() < self.timing.revocation_interval {
            return false;
        }
        match self
            .backend
            .connection_is_current(&self.machine_id, &self.challenge_id)
            .await
        {
            Ok(true) => {
                self.consecutive_revocation_errors = 0;
                self.last_verified_at = Instant::now();
                false
            }
            Ok(false) => true,
            Err(error) => {
                self.consecutive_revocation_errors =
                    self.consecutive_revocation_errors.saturating_add(1);
                tracing::warn!(
                    %error,
                    machine = %self.machine_id,
                    consecutive_errors = self.consecutive_revocation_errors,
                    "checking Machine revocation"
                );
                self.consecutive_revocation_errors >= self.timing.max_revocation_errors
            }
        }
    }
}

async fn run_machine_liveness(mut worker: LivenessWorker, fenced_tx: oneshot::Sender<()>) {
    let mut revocation_tick = tokio::time::interval(worker.timing.revocation_interval);
    revocation_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    revocation_tick.tick().await;
    loop {
        let retry_sleep = worker
            .retry_after
            .map(|d| tokio::time::sleep(d.saturating_duration_since(Instant::now())));
        let woke_by_revocation = tokio::select! {
            () = worker.notify.notified() => false,
            () = async {
                if let Some(sleep) = retry_sleep {
                    sleep.await;
                } else {
                    std::future::pending::<()>().await;
                }
            }, if worker.retry_after.is_some() => {
                worker.retry_after = None;
                false
            }
            _ = revocation_tick.tick() => true,
        };
        if worker.flush_inventory().await
            || worker.flush_heartbeat().await
            || (woke_by_revocation && worker.check_revocation().await)
        {
            let _ = fenced_tx.send(());
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;

    use super::*;

    struct StubBackend {
        seen_results: Mutex<VecDeque<anyhow::Result<bool>>>,
        current_results: Mutex<VecDeque<anyhow::Result<bool>>>,
        persisted_inventories: Mutex<Vec<(serde_json::Value, usize)>>,
        seen_calls: Mutex<Vec<Option<serde_json::Value>>>,
    }

    impl StubBackend {
        fn new() -> Arc<Self> {
            Arc::new(Self {
                seen_results: Mutex::default(),
                current_results: Mutex::default(),
                persisted_inventories: Mutex::default(),
                seen_calls: Mutex::default(),
            })
        }
    }

    impl LivenessBackend for StubBackend {
        fn machine_seen<'a>(
            &'a self,
            _machine_id: &'a str,
            _connection_epoch: &'a str,
            inventory: Option<&'a serde_json::Value>,
        ) -> BoxFuture<'a, anyhow::Result<bool>> {
            self.seen_calls.lock().push(inventory.cloned());
            let next = self.seen_results.lock().pop_front().unwrap_or(Ok(true));
            Box::pin(async move { next })
        }

        fn connection_is_current<'a>(
            &'a self,
            _machine_id: &'a str,
            _connection_epoch: &'a str,
        ) -> BoxFuture<'a, anyhow::Result<bool>> {
            let next = self.current_results.lock().pop_front().unwrap_or(Ok(true));
            Box::pin(async move { next })
        }

        fn on_inventory_persisted<'a>(
            &'a self,
            _machine_id: &'a str,
            plugins: Option<Vec<PluginInventory>>,
        ) -> BoxFuture<'a, ()> {
            let latest = self
                .seen_calls
                .lock()
                .last()
                .cloned()
                .flatten()
                .unwrap_or(serde_json::Value::Null);
            self.persisted_inventories
                .lock()
                .push((latest, plugins.map_or(0, |p| p.len())));
            Box::pin(async {})
        }
    }

    fn fast_timing() -> LivenessTiming {
        LivenessTiming {
            flush_interval: Duration::from_millis(20),
            revocation_interval: Duration::from_millis(25),
            retry_delay: Duration::from_millis(25),
            max_revocation_errors: 3,
        }
    }

    #[test]
    fn queue_inventory_coalesces_payload_and_preserves_pending_plugin_observation() {
        let pending = Arc::new(Mutex::new(PendingLiveness::new(
            Instant::now(),
            LIVENESS_FLUSH_INTERVAL,
        )));
        let handle = MachineLivenessHandle {
            pending: Arc::clone(&pending),
            notify: Arc::new(Notify::new()),
        };
        let plugin: PluginInventory = serde_json::from_value(serde_json::json!({
            "plugin_id": "codex",
            "plugin_version": "1.0.0",
            "generation_digest": "sha256:abc",
            "contract_fingerprint": "fp-1",
            "state": "active"
        }))
        .expect("valid PluginInventory fixture");
        handle.queue_inventory(serde_json::json!({"v": 1}), Some(vec![plugin]));
        handle.queue_inventory(serde_json::json!({"v": 2}), None);
        let stored = pending.lock().inventory.take().expect("queued inventory");
        assert_eq!(stored.value, serde_json::json!({"v": 2}));
        let plugins = stored
            .observe_plugins
            .expect("preserved plugin observation");
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].plugin_id, "codex");
    }

    #[tokio::test]
    async fn transient_liveness_and_inventory_db_errors_keep_connection_and_retry() {
        let backend = StubBackend::new();
        backend
            .seen_results
            .lock()
            .push_back(Err(anyhow::anyhow!("database is locked")));
        backend.seen_results.lock().push_back(Ok(true));
        backend
            .seen_results
            .lock()
            .push_back(Err(anyhow::anyhow!("database is locked")));
        backend.seen_results.lock().push_back(Ok(true));

        let (handle, mut fenced_rx, task) = spawn_with_backend(
            Arc::clone(&backend) as Arc<dyn LivenessBackend>,
            "ovh".into(),
            "epoch-1".into(),
            fast_timing(),
        );

        handle.queue_inventory(serde_json::json!({"v": 1}), None);
        tokio::time::sleep(Duration::from_millis(90)).await;
        assert!(
            fenced_rx.try_recv().is_err(),
            "transient DB error must not fence healthy Machine connection"
        );
        assert_eq!(
            backend.persisted_inventories.lock().len(),
            1,
            "failed inventory write must retry and succeed once DB recovers"
        );

        handle.touch();
        tokio::time::sleep(Duration::from_millis(90)).await;
        assert!(
            fenced_rx.try_recv().is_err(),
            "transient heartbeat DB error must not fence healthy Machine connection"
        );
        assert!(
            backend
                .seen_calls
                .lock()
                .iter()
                .filter(|c| c.is_none())
                .count()
                >= 2,
            "failed heartbeat write must retry cleanly"
        );

        task.abort();
    }

    #[tokio::test]
    async fn stale_epoch_fences_immediately_and_persistent_revocation_errors_fail_closed() {
        // 1. Provably stale epoch (`Ok(false)`) fences immediately.
        let stale_backend = StubBackend::new();
        stale_backend.seen_results.lock().push_back(Ok(false));
        let (handle, fenced_rx, task) = spawn_with_backend(
            Arc::clone(&stale_backend) as Arc<dyn LivenessBackend>,
            "ovh".into(),
            "epoch-stale".into(),
            fast_timing(),
        );
        handle.queue_inventory(serde_json::json!({"v": 1}), None);
        tokio::time::timeout(Duration::from_secs(1), fenced_rx)
            .await
            .expect("stale epoch must fence promptly")
            .expect("fenced signal sent");
        task.abort();

        // 2. Transient revocation-check errors tolerate < max_revocation_errors,
        //    then fail closed on persistent failure.
        let failing_backend = StubBackend::new();
        for _ in 0..5 {
            failing_backend
                .current_results
                .lock()
                .push_back(Err(anyhow::anyhow!("pool timed out")));
        }
        let (_handle2, fenced_rx2, task2) = spawn_with_backend(
            Arc::clone(&failing_backend) as Arc<dyn LivenessBackend>,
            "ovh".into(),
            "epoch-err".into(),
            fast_timing(),
        );
        tokio::time::timeout(Duration::from_secs(1), fenced_rx2)
            .await
            .expect("persistent revocation check failures must fail closed")
            .expect("fenced signal sent");
        task2.abort();
    }
}
