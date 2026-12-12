//! Observe the main SQLite pool without changing its transaction policy.
//! FFI exception to workspace unsafe_code=deny: raw SQLite hooks are confined
//! to this crate, installed only while SQLx's locked handle owns the database.
#![allow(unsafe_code)]

mod acquisition;
mod action;
mod completion;
mod execution_timing;
mod holder;
use execution_timing::RuntimeTicks;
pub use execution_timing::{
    ArtifactCaller, ArtifactPhase, ArtifactPhaseTiming, ArtifactTiming, ArtifactTimings,
    RuntimeDelta, RuntimeTiming, duration_ns,
};
mod hooks;
mod origin;
mod reader_handoff;
mod stats;
mod timeout;
pub use acquisition::PoolLane;
pub use action::ActionTimer;
pub use hooks::Outlier;
pub use origin::{ErrorScope, OriginLayer, origin, query_origin};
pub use stats::{BUCKETS, Distribution, Row};
pub use timeout::BusyTimeoutGuard;

use hooks::ConnState;
use std::sync::{
    Arc, Mutex, OnceLock, Weak,
    atomic::{AtomicBool, AtomicU64, Ordering::*},
};
use std::time::Instant;

static POOLS: Mutex<Vec<Weak<Observer>>> = Mutex::new(Vec::new());
static NEXT: AtomicU64 = AtomicU64::new(1);
static PROCESS_ERRORS: OnceLock<Arc<ErrorCounters>> = OnceLock::new();
tokio::task_local! { static SCOPED_ERRORS: Arc<ErrorCounters>; }

/// Driver errors have no reliable physical-connection identity at the
/// Store boundary. Export them explicitly as process-wide observations.
#[derive(Default)]
pub struct ErrorCounters {
    busy: AtomicU64,
    snapshot: AtomicU64,
    pool_timed_out: [AtomicU64; 4],
}
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct ProcessErrors {
    pub busy: u64,
    pub busy_snapshot: u64,
    pub pool_timed_out: [u64; 4],
}
impl ErrorCounters {
    /// Isolate driver-error counters for a scoped verification run.
    pub async fn scope<T>(self: &Arc<Self>, future: impl Future<Output = T>) -> T {
        SCOPED_ERRORS.scope(self.clone(), future).await
    }
    pub fn drain(&self) -> ProcessErrors {
        ProcessErrors {
            busy: self.busy.swap(0, AcqRel),
            busy_snapshot: self.snapshot.swap(0, AcqRel),
            pool_timed_out: std::array::from_fn(|i| self.pool_timed_out[i].swap(0, AcqRel)),
        }
    }
    fn observe(&self, error: &sqlx::Error, timed_out: Option<bool>, lane: PoolLane) {
        if matches!(error, sqlx::Error::PoolTimedOut) {
            self.pool_timed_out[lane.index()].fetch_add(1, Relaxed);
            return;
        }
        match error.as_database_error().and_then(|e| e.code()).as_deref() {
            Some("5") if timed_out == Some(false) => {
                self.busy.fetch_add(1, Relaxed);
            }
            Some("517") => {
                self.snapshot.fetch_add(1, Relaxed);
            }
            _ => {}
        }
    }
}
fn process_errors() -> &'static Arc<ErrorCounters> {
    PROCESS_ERRORS.get_or_init(|| Arc::new(ErrorCounters::default()))
}
fn current_errors() -> Arc<ErrorCounters> {
    SCOPED_ERRORS
        .try_with(Arc::clone)
        .unwrap_or_else(|_| process_errors().clone())
}

/// Preserve Store observation when an owned operation crosses runtimes.
/// The selected lane and fixture counter scope belong to the invocation.
pub struct ExecutionScope {
    lane: PoolLane,
    errors: Option<Arc<ErrorCounters>>,
}

impl ExecutionScope {
    pub fn capture() -> Self {
        Self {
            lane: PoolLane::current_or_main(),
            errors: SCOPED_ERRORS.try_with(Arc::clone).ok(),
        }
    }

    pub async fn run<T>(self, work: impl std::future::Future<Output = T>) -> T {
        self.lane
            .scope(async move {
                match self.errors {
                    Some(errors) => errors.scope(work).await,
                    None => work.await,
                }
            })
            .await
    }
}
pub fn drain_process_errors() -> ProcessErrors {
    process_errors().drain()
}

static EPOCH: OnceLock<Instant> = OnceLock::new();

fn now() -> u64 {
    EPOCH.get_or_init(Instant::now).elapsed().as_nanos() as u64
}

pub struct Observer {
    namespace: String,
    read_reservations: bool,
    reader_handoff: Option<Arc<reader_handoff::ReaderHandoff>>,
    holder: Arc<holder::Slot>,
    connections: Mutex<Vec<Weak<ConnState>>>,
    retired: Arc<crossbeam_queue::ArrayQueue<Arc<ConnState>>>,
    retired_dropped: Arc<AtomicU64>,
    unobserved: AtomicU64,
    install_failed: AtomicBool,
    sample: Mutex<PoolSample>,
    artifact_timings: Option<Arc<ArtifactTimings>>,
}
impl Observer {
    pub fn new(namespace: String) -> Arc<Self> {
        Self::new_main(namespace, false)
    }

    pub fn new_main(namespace: String, read_reservations: bool) -> Arc<Self> {
        Self::new_pool(namespace, read_reservations, false)
    }

    /// Only for a reserved pool with exactly one physical connection.
    pub fn new_reader(namespace: String) -> Arc<Self> {
        Self::new_pool(namespace, false, true)
    }

    fn new_pool(namespace: String, read_reservations: bool, reader: bool) -> Arc<Self> {
        let observer = Arc::new(Self {
            namespace,
            read_reservations,
            reader_handoff: reader.then(|| Arc::new(reader_handoff::ReaderHandoff::default())),
            holder: Default::default(),
            connections: Mutex::new(Vec::new()),
            retired: Arc::new(crossbeam_queue::ArrayQueue::new(64)),
            retired_dropped: Arc::new(AtomicU64::new(0)),
            unobserved: AtomicU64::new(0),
            install_failed: AtomicBool::new(false),
            sample: Mutex::new(PoolSample::default()),
            artifact_timings: read_reservations.then(|| Arc::new(ArtifactTimings::default())),
        });
        POOLS.lock().unwrap().push(Arc::downgrade(&observer));
        observer
    }

    pub fn artifact_timings(&self) -> Option<Arc<ArtifactTimings>> {
        self.artifact_timings.clone()
    }

    /// Call in the reader pool's after_release hook, before its usual ping.
    /// Absence of a traced statement (or physical replacement) is not a
    /// measured handoff. No connection acquisition or policy change.
    pub fn observe_reader_return(&self) {
        if let Some(handoff) = &self.reader_handoff {
            handoff.returned(now());
        }
    }

    /// Called by the reserved pool's before_acquire hook after its normal
    /// ping. Exclude a late PROFILE from the previous lease.
    pub fn observe_reader_checkout(&self) {
        if let Some(handoff) = &self.reader_handoff {
            handoff.reset_lease();
        }
    }
    pub async fn install(self: &Arc<Self>, conn: &mut sqlx::SqliteConnection) {
        if hooks::install(self, conn).await.is_err() {
            self.install_failed.store(true, Release);
            self.unobserved.fetch_add(1, Relaxed);
        }
    }
}

#[derive(Default, serde::Serialize)]
pub struct Snapshot {
    pub namespace: String,
    pub read_reservations: bool,
    pub rows: Vec<Row>,
    pub outliers: Vec<hooks::Outlier>,
    pub dropped: u64,
    pub unobserved: u64,
    pub sample: PoolSample,
    pub artifact_timing: Option<ArtifactTiming>,
}

pub fn drain() -> Vec<Snapshot> {
    let mut pools = POOLS.lock().unwrap();
    pools.retain(|p| p.strong_count() != 0);
    pools
        .iter()
        .filter_map(Weak::upgrade)
        .map(|p| p.drain())
        .collect()
}
impl Observer {
    pub fn drain(&self) -> Snapshot {
        let mut snapshot = Snapshot {
            namespace: self.namespace.clone(),
            read_reservations: self.read_reservations,
            unobserved: self.unobserved.swap(0, AcqRel),
            artifact_timing: self
                .artifact_timings
                .as_ref()
                .map(|timings| timings.drain()),
            ..Default::default()
        };
        {
            let mut sample = self.sample.lock().unwrap();
            snapshot.sample = sample.clone();
            sample.saturated = 0;
            sample.observed_seconds = 0;
            sample.sampled_seconds = 0;
            sample.max_used = sample.used;
            sample.max_sampler_lag_ns = None;
            sample.max_runtime_queue_depth = None;
            sample.runtime_timing = None;
        }
        snapshot.sample.max_reader_return_ns = self.reader_handoff.as_ref().and_then(|h| h.drain());
        let mut conns: Vec<_> = {
            let mut registry = self.connections.lock().unwrap();
            registry.retain(|conn| conn.strong_count() > 0);
            registry.iter().filter_map(Weak::upgrade).collect()
        };
        while let Some(conn) = self.retired.pop() {
            if !conns.iter().any(|c| c.id == conn.id) {
                conns.push(conn);
            }
        }
        snapshot.dropped += self.retired_dropped.swap(0, AcqRel);
        for conn in &conns {
            conn.drain(&mut snapshot);
        }
        snapshot
    }
}
pub fn observe_error(error: &sqlx::Error) {
    current_errors().observe(error, None, PoolLane::Unknown);
}

#[derive(Clone, Default, serde::Serialize)]
pub struct PoolSample {
    pub used: u64,
    pub idle: u64,
    pub saturated: u64,
    pub max_used: u64,
    pub observed_seconds: u64,
    pub sampled_seconds: u64,
    pub max_sampler_lag_ns: Option<u64>,
    pub max_runtime_queue_depth: Option<u64>,
    pub max_reader_return_ns: Option<u64>,
    pub runtime_timing: Option<RuntimeTiming>,
    pub db_bytes: Option<u64>,
    pub wal_bytes: Option<u64>,
    pub freelist: Option<u64>,
}
impl PoolSample {
    fn record(&mut self, size: u32, idle: u64, max: u32, fully_observed: bool) {
        self.sampled_seconds += 1;
        self.observed_seconds += u64::from(fully_observed);
        self.idle = idle;
        self.used = u64::from(size).saturating_sub(idle);
        self.max_used = self.max_used.max(self.used);
        self.saturated += u64::from(idle == 0 && size >= max);
    }
}
impl Observer {
    fn fully_observed(&self) -> bool {
        // SQLx reserves pool size before after_connect completes. Only
        // registered, live handles can have disabled hooks. An install
        // failure may leave an untracked usable handle until pool shutdown;
        // conservatively withhold completeness for the lifetime of this pool.
        !self.install_failed.load(Acquire)
            && self
                .connections
                .lock()
                .unwrap()
                .iter()
                .filter_map(Weak::upgrade)
                .all(|c| !c.observation_missing())
    }

    pub fn start_sampler(
        self: &Arc<Self>,
        pool: sqlx::SqlitePool,
        path: Option<std::path::PathBuf>,
    ) -> Arc<()> {
        self.start_pool_sampler(pool, path, true)
    }

    /// Read-only reserves share the main database; do not acquire their sole
    /// handle to sample storage gauges or duplicate database/WAL size.
    pub fn start_reader_sampler(self: &Arc<Self>, pool: sqlx::SqlitePool) -> Arc<()> {
        self.start_pool_sampler(pool, None, false)
    }

    fn start_pool_sampler(
        self: &Arc<Self>,
        pool: sqlx::SqlitePool,
        path: Option<std::path::PathBuf>,
        storage_metrics: bool,
    ) -> Arc<()> {
        let life = Arc::new(());
        let weak = Arc::downgrade(&life);
        let observer = self.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(std::time::Duration::from_secs(1));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut seconds = 0u64;
            tick.tick().await;
            loop {
                let scheduled = tick.tick().await;
                if weak.strong_count() == 0 || pool.is_closed() {
                    break;
                }
                let runtime = (storage_metrics && observer.read_reservations).then(|| {
                    let lag = tokio::time::Instant::now()
                        .saturating_duration_since(scheduled)
                        .as_nanos() as u64;
                    let metrics = tokio::runtime::Handle::current().metrics();
                    (
                        lag,
                        metrics.global_queue_depth() as u64,
                        RuntimeTicks::capture(&metrics),
                    )
                });
                let idle = pool.num_idle() as u64;
                let size = pool.size();

                {
                    let mut sample = observer.sample.lock().unwrap();
                    sample.record(
                        size,
                        idle,
                        pool.options().get_max_connections(),
                        observer.fully_observed(),
                    );
                    if let Some((lag, queue, ticks)) = runtime {
                        sample
                            .runtime_timing
                            .get_or_insert_with(|| RuntimeTiming::start(ticks))
                            .push(ticks);
                        sample.max_sampler_lag_ns = sample.max_sampler_lag_ns.max(Some(lag));
                        sample.max_runtime_queue_depth =
                            sample.max_runtime_queue_depth.max(Some(queue));
                    }
                }
                seconds += 1;
                if storage_metrics && seconds.is_multiple_of(300) {
                    let freelist = if let Some(mut conn) = pool.try_acquire() {
                        sqlx::query_scalar::<_, i64>("PRAGMA freelist_count")
                            .fetch_one(&mut *conn)
                            .await
                            .ok()
                            .and_then(|n| u64::try_from(n).ok())
                    } else {
                        None
                    };
                    let mut sample = observer.sample.lock().unwrap();
                    sample.freelist = freelist;
                    if let Some(path) = &path {
                        sample.db_bytes = std::fs::metadata(path).ok().map(|m| m.len());
                        let mut wal = path.as_os_str().to_owned();
                        wal.push("-wal");
                        sample.wal_bytes = std::fs::metadata(wal).ok().map(|m| m.len());
                    }
                }
            }
        });
        life
    }
}

thread_local! {static OBSERVED_WORKER:std::cell::Cell<bool>=const {std::cell::Cell::new(false)};}
pub fn suppress_slow_log(metadata: &tracing::Metadata<'_>) -> bool {
    metadata.target() == "sqlx::query"
        && metadata.fields().field("slow_threshold").is_some()
        && OBSERVED_WORKER.with(|v| v.get())
        && std::thread::current()
            .name()
            .is_some_and(|n| n.starts_with("sqlx-sqlite-worker-"))
}

#[cfg(test)]
mod tests;
