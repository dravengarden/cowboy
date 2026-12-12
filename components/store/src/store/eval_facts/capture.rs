//! Bounded, non-blocking Controller capture. Experiment MCP facts use the
//! operational store in every mode. Evals facts use the separate ledger.

mod enrichment;
pub mod observations;

use observations::Observation;
use std::collections::HashSet;
use std::sync::{
    Arc, OnceLock,
    atomic::{AtomicU64, Ordering},
};
use std::time::Duration;

use anyhow::{Result, ensure};
use serde_json::json;
use tokio::sync::{Mutex, mpsc, oneshot, watch};
use tokio::time::{Instant, MissedTickBehavior, interval_at, sleep, sleep_until};

use super::{EvalFact, EvalLane, EvalSessionKey, EvalsMode, Family, now_ms};
use crate::store::Store;
use crate::store::experiments::{ExperimentMcpCallFact, SessionExperimentAssignmentRecord};

const CAPACITY: usize = 8_192;
const BATCH_SIZE: usize = 256;
const BATCH_LATENCY: Duration = Duration::from_secs(1);
const RETRY_BACKOFF: Duration = Duration::from_secs(1);
const HEALTH_INTERVAL: Duration = Duration::from_secs(60);

static CAPTURE: OnceLock<Arc<EvalCapture>> = OnceLock::new();

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ExperimentExposure {
    pub session_id: String,
    pub session_created_at_ms: i64,
    pub experiment_id: String,
}

impl From<&SessionExperimentAssignmentRecord> for ExperimentExposure {
    fn from(assignment: &SessionExperimentAssignmentRecord) -> Self {
        Self {
            session_id: assignment.session_id.clone(),
            session_created_at_ms: assignment.session_created_at_ms,
            experiment_id: assignment.experiment_id.clone(),
        }
    }
}

enum Item {
    Fact(Box<EvalFact>),
    Observation(Box<Observation>),
    Experiment(Box<(ExperimentMcpCallFact, Option<ExperimentExposure>)>),
    Flush(oneshot::Sender<()>),
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct CaptureCounts {
    /// Number of fact items admitted to the capture queue.
    pub emitted: u64,
    /// Queue overflow and final write failures.
    pub dropped: u64,
}

pub struct EvalCapture {
    store: Store,
    mode: EvalsMode,
    tx: mpsc::Sender<Item>,
    rx: Mutex<Option<mpsc::Receiver<Item>>>,
    dirty_tx: mpsc::Sender<EvalSessionKey>,
    dirty_rx: parking_lot::Mutex<Option<mpsc::Receiver<EvalSessionKey>>>,
    hmac_key: tokio::sync::OnceCell<[u8; 32]>,
    inventory: Mutex<enrichment::Inventory>,
    emitted: AtomicU64,
    dropped: AtomicU64,
}

impl EvalCapture {
    #[must_use]
    pub fn new(store: Store, mode: EvalsMode) -> Self {
        let (tx, rx) = mpsc::channel(CAPACITY);
        let (dirty_tx, dirty_rx) = mpsc::channel(CAPACITY);
        Self {
            store,
            mode,
            tx,
            rx: Mutex::new(Some(rx)),
            dirty_tx,
            dirty_rx: parking_lot::Mutex::new(Some(dirty_rx)),
            hmac_key: tokio::sync::OnceCell::new(),
            inventory: Mutex::default(),
            emitted: AtomicU64::new(0),
            dropped: AtomicU64::new(0),
        }
    }

    pub fn install(store: Store, mode: EvalsMode) -> Result<Arc<Self>> {
        let capture = Arc::new(Self::new(store, mode));
        ensure!(
            CAPTURE.set(Arc::clone(&capture)).is_ok(),
            "eval capture is already installed"
        );
        Ok(capture)
    }

    #[must_use]
    pub fn counts(&self) -> CaptureCounts {
        CaptureCounts {
            emitted: self.emitted.load(Ordering::Relaxed),
            dropped: self.dropped.load(Ordering::Relaxed),
        }
    }

    pub fn emit(&self, fact: EvalFact) {
        if self.mode.enabled() {
            self.enqueue(|| Item::Fact(Box::new(fact)));
        }
    }

    pub fn emit_observation(&self, observation: Observation) {
        if self.mode.enabled() {
            self.enqueue(|| Item::Observation(Box::new(observation)));
        }
    }

    pub fn submit_experiment(
        &self,
        fact: ExperimentMcpCallFact,
        exposure: Option<ExperimentExposure>,
    ) {
        self.enqueue(|| Item::Experiment(Box::new((fact, exposure))));
    }

    pub fn mark_session_dirty(&self, session: EvalSessionKey) {
        if self.mode.enabled() && self.dirty_tx.try_send(session).is_err() {
            self.count_drops(1);
        }
    }

    fn enqueue(&self, item: impl FnOnce() -> Item) {
        match self.tx.try_reserve() {
            Ok(permit) => {
                self.emitted.fetch_add(1, Ordering::Relaxed);
                permit.send(item());
            }
            Err(_) => self.count_drops(1),
        }
    }

    fn count_drops(&self, count: usize) {
        self.dropped.fetch_add(count as u64, Ordering::Relaxed);
    }

    /// Flush everything admitted before this barrier. Direct instances can
    /// also be driven manually before a collector task starts.
    pub async fn flush(&self) {
        let mut pending_receiver = self.rx.lock().await;
        if let Some(rx) = pending_receiver.as_mut() {
            let mut batch = Batch::default();
            while let Ok(item) = rx.try_recv() {
                self.receive(&mut batch, item).await;
            }
            self.write_batch(&mut batch).await;
            return;
        }
        drop(pending_receiver);
        let (done, flushed) = oneshot::channel();
        if self.tx.send(Item::Flush(done)).await.is_ok() {
            let _ = flushed.await;
        }
    }

    /// Take sole ownership of the queue, then close admissions and drain on
    /// either an explicit stop or loss of the Controller's shutdown sender.
    pub async fn run(&self, mut shutdown: watch::Receiver<bool>) {
        let Some(mut rx) = self.rx.lock().await.take() else {
            return;
        };
        let mut batch = Batch::default();
        let mut deadline = Instant::now() + BATCH_LATENCY;
        let mut tick = interval_at(Instant::now() + HEALTH_INTERVAL, HEALTH_INTERVAL);
        tick.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut interval = (now_ms(), CaptureCounts::default());

        loop {
            tokio::select! {
                biased;
                () = async { let _ = shutdown.wait_for(|stopping| *stopping).await; } => break,
                _ = tick.tick() => {
                    interval = self.write_health(interval).await;
                }
                () = sleep_until(deadline), if !batch.is_empty() => self.write_batch(&mut batch).await,
                item = rx.recv() => {
                    let Some(item) = item else { break };
                    if batch.is_empty() {
                        deadline = Instant::now() + BATCH_LATENCY;
                    }
                    self.receive(&mut batch, item).await;
                }
            }
        }

        rx.close();
        while let Some(item) = rx.recv().await {
            self.receive(&mut batch, item).await;
        }
        self.write_batch(&mut batch).await;
    }

    async fn receive(&self, batch: &mut Batch, item: Item) {
        match item {
            Item::Fact(fact) if fact.validate().is_ok() => batch.facts.push(*fact),
            Item::Observation(item) if item.fact.validate().is_ok() => {
                batch.observations.push(*item);
            }
            Item::Fact(_) | Item::Observation(_) => self.count_drops(1),
            Item::Experiment(item) => {
                let (fact, exposure) = *item;
                batch.experiments.push(fact);
                batch.exposures.extend(exposure);
            }
            Item::Flush(done) => {
                self.write_batch(batch).await;
                let _ = done.send(());
            }
        }
        if batch.facts.len() + batch.observations.len() + batch.experiments.len() >= BATCH_SIZE {
            self.write_batch(batch).await;
        }
    }

    async fn write_batch(&self, batch: &mut Batch) {
        if !batch.observations.is_empty() {
            batch
                .facts
                .extend(self.enrich_observations(&mut batch.observations).await);
        }
        if !batch.facts.is_empty() && !retry(|| self.store.insert_eval_facts(&batch.facts)).await {
            self.count_drops(batch.facts.len());
        }
        for exposure in batch.exposures.drain() {
            if !retry(|| expose(&self.store, &exposure)).await {
                self.count_drops(1);
            }
        }
        if !batch.experiments.is_empty()
            && !retry(|| {
                self.store
                    .insert_experiment_mcp_call_facts_batch(&batch.experiments)
            })
            .await
        {
            self.count_drops(batch.experiments.len());
        }
        batch.facts.clear();
        batch.experiments.clear();
    }

    async fn write_health(&self, (start, previous): (i64, CaptureCounts)) -> (i64, CaptureCounts) {
        let end = now_ms();
        let current = self.counts();
        let emitted = current.emitted.saturating_sub(previous.emitted);
        let dropped = current.dropped.saturating_sub(previous.dropped);
        if dropped > 0 {
            tracing::warn!(
                target: "cowboy::evidence",
                event_name = signal_codes::SignalCode::CowboyEvalsCaptureLoss.as_str(),
                count = dropped,
                "eval capture lost facts or projection notifications"
            );
        }
        if !self.mode.enabled() {
            return (end, current);
        }
        let fact = EvalFact::new(
            Family::LaneHealth,
            EvalLane::Capture,
            end,
            &("capture", None::<Family>, start),
        );
        if let Ok(mut fact) = fact {
            fact.dims.insert("lane".into(), json!("capture"));
            fact.measures
                .insert("emitted".into(), i64::try_from(emitted).unwrap_or(i64::MAX));
            fact.measures
                .insert("dropped".into(), i64::try_from(dropped).unwrap_or(i64::MAX));
            if !retry(|| self.store.insert_eval_facts(std::slice::from_ref(&fact))).await {
                self.count_drops(1);
            }
        }
        (end, current)
    }
}

#[derive(Default)]
struct Batch {
    facts: Vec<EvalFact>,
    observations: Vec<Observation>,
    experiments: Vec<ExperimentMcpCallFact>,
    exposures: HashSet<ExperimentExposure>,
}

impl Batch {
    fn is_empty(&self) -> bool {
        self.facts.is_empty() && self.observations.is_empty() && self.experiments.is_empty()
    }
}

async fn retry<T, F: std::future::Future<Output = Result<T>>>(
    mut write: impl FnMut() -> F,
) -> bool {
    for _ in 0..2 {
        if write().await.is_ok() {
            return true;
        }
        sleep(RETRY_BACKOFF).await;
    }
    write().await.is_ok()
}

async fn expose(store: &Store, exposure: &ExperimentExposure) -> Result<bool> {
    store
        .mark_session_assignment_exposed(
            &exposure.session_id,
            exposure.session_created_at_ms,
            &exposure.experiment_id,
        )
        .await
}

#[must_use]
pub fn enabled() -> bool {
    CAPTURE.get().is_some_and(|capture| capture.mode.enabled())
}

pub fn emit(fact: EvalFact) {
    if let Some(capture) = CAPTURE.get() {
        capture.emit(fact);
    }
}

pub fn mark_session_dirty(session: EvalSessionKey) {
    if let Some(capture) = CAPTURE.get() {
        capture.mark_session_dirty(session);
    }
}

#[must_use]
pub fn capture_counts() -> CaptureCounts {
    CAPTURE
        .get()
        .map_or_else(CaptureCounts::default, |capture| capture.counts())
}

pub fn take_dirty_sessions() -> Option<mpsc::Receiver<EvalSessionKey>> {
    CAPTURE.get()?.dirty_rx.lock().take()
}

/// The caller supplies an experiment-assigned fact. Existing unit tests and
/// commands without a collector still await exactly the same durable writes.
pub async fn submit_experiment(
    store: &Store,
    fact: ExperimentMcpCallFact,
    exposure: Option<ExperimentExposure>,
) -> Result<()> {
    if let Some(capture) = CAPTURE.get() {
        capture.submit_experiment(fact, exposure);
        return Ok(());
    }

    let mut exposure_result = Ok(());
    if let Some(exposure) = exposure {
        exposure_result = expose(store, &exposure).await.map(|_| ());
    }
    store
        .insert_experiment_mcp_call_facts_batch(std::slice::from_ref(&fact))
        .await?;
    exposure_result
}

#[cfg(test)]
mod tests;

#[cfg(test)]
#[tokio::test]
async fn full_capture_channel_drops_and_counts_without_blocking() {
    let (_dir, store) = super::tests::fixture("sqlite::memory:").await;
    tests::full_channel_contract(&store).await;
}

#[cfg(test)]
#[tokio::test]
async fn mode_off_captures_only_experiment_required_facts() {
    let (_dir, store) = super::tests::fixture("sqlite::memory:").await;
    tests::mode_off_contract(&store).await;
}
