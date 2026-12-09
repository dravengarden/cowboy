//! Observe the main SQLite pool without changing its transaction policy.
//! FFI exception to workspace unsafe_code=deny: raw SQLite hooks are confined
//! to this crate, installed only while SQLx's locked handle owns the database.
#![allow(unsafe_code)]

mod holder;
mod hooks;
mod origin;
mod stats;
mod timeout;
pub use hooks::Outlier;
pub use origin::{ErrorScope, OriginLayer, origin, query_origin};
pub use stats::{BUCKETS, Distribution, Row};
pub use timeout::BusyTimeoutGuard;

use hooks::ConnState;
use std::sync::{
    Arc, Mutex, OnceLock, Weak,
    atomic::{AtomicU64, Ordering::*},
};
use std::time::Instant;

static POOLS: Mutex<Vec<Weak<Observer>>> = Mutex::new(Vec::new());
static NEXT: AtomicU64 = AtomicU64::new(1);
static BUSY: AtomicU64 = AtomicU64::new(0);
static SNAPSHOT: AtomicU64 = AtomicU64::new(0);
static EPOCH: OnceLock<Instant> = OnceLock::new();

fn now() -> u64 {
    EPOCH.get_or_init(Instant::now).elapsed().as_nanos() as u64
}

pub struct Observer {
    namespace: String,
    holder: Arc<holder::Slot>,
    connections: Mutex<Vec<Weak<ConnState>>>,
    retired: Arc<crossbeam_queue::ArrayQueue<Arc<ConnState>>>,
    retired_dropped: Arc<AtomicU64>,
    unobserved: AtomicU64,
    sample: Mutex<PoolSample>,
}
impl Observer {
    pub fn new(namespace: String) -> Arc<Self> {
        let observer = Arc::new(Self {
            namespace,
            holder: Default::default(),
            connections: Mutex::new(Vec::new()),
            retired: Arc::new(crossbeam_queue::ArrayQueue::new(64)),
            retired_dropped: Arc::new(AtomicU64::new(0)),
            unobserved: AtomicU64::new(0),
            sample: Mutex::new(PoolSample::default()),
        });
        POOLS.lock().unwrap().push(Arc::downgrade(&observer));
        observer
    }
    pub async fn install(self: &Arc<Self>, conn: &mut sqlx::SqliteConnection) {
        if hooks::install(self, conn).await.is_err() {
            self.unobserved.fetch_add(1, Relaxed);
        }
    }
}

#[derive(Default, serde::Serialize)]
pub struct Snapshot {
    pub namespace: String,
    pub rows: Vec<Row>,
    pub outliers: Vec<hooks::Outlier>,
    pub dropped: u64,
    pub unobserved: u64,
    pub busy: u64,
    pub busy_snapshot: u64,
    pub sample: PoolSample,
}

pub fn drain() -> Vec<Snapshot> {
    let mut pools = POOLS.lock().unwrap();
    pools.retain(|p| p.strong_count() != 0);
    let mut result = Vec::new();
    for pool in pools.iter().filter_map(Weak::upgrade) {
        let mut snapshot = Snapshot {
            namespace: pool.namespace.clone(),
            unobserved: pool.unobserved.swap(0, AcqRel),
            ..Default::default()
        };
        {
            let mut sample = pool.sample.lock().unwrap();
            snapshot.sample = sample.clone();
            sample.saturated = 0;
            sample.max_used = sample.used;
        }
        let mut conns: Vec<_> = {
            let mut registry = pool.connections.lock().unwrap();
            registry.retain(|conn| conn.strong_count() > 0);
            registry.iter().filter_map(Weak::upgrade).collect()
        };
        while let Some(conn) = pool.retired.pop() {
            if !conns.iter().any(|c| c.id == conn.id) {
                conns.push(conn);
            }
        }
        snapshot.dropped += pool.retired_dropped.swap(0, AcqRel);
        for conn in &conns {
            conn.drain(&mut snapshot);
        }
        result.push(snapshot);
    }
    if let Some(first) = result.first_mut() {
        first.busy = BUSY.swap(0, AcqRel);
        first.busy_snapshot = SNAPSHOT.swap(0, AcqRel);
    }
    result
}

pub fn observe_error(error: &sqlx::Error) {
    observe_error_with_timeout(error, None);
}
fn observe_error_with_timeout(error: &sqlx::Error, timed_out: Option<bool>) {
    match error.as_database_error().and_then(|e| e.code()).as_deref() {
        Some("5") if timed_out == Some(false) => {
            BUSY.fetch_add(1, Relaxed);
        }
        Some("517") => {
            SNAPSHOT.fetch_add(1, Relaxed);
        }
        _ => {}
    }
}

#[derive(Clone, Default, serde::Serialize)]
pub struct PoolSample {
    pub used: u64,
    pub idle: u64,
    pub saturated: u64,
    pub max_used: u64,
    pub db_bytes: Option<u64>,
    pub wal_bytes: Option<u64>,
    pub freelist: Option<u64>,
}
impl PoolSample {
    fn record(&mut self, size: u32, idle: u64, max: u32) {
        self.idle = idle;
        self.used = u64::from(size).saturating_sub(idle);
        self.max_used = self.max_used.max(self.used);
        self.saturated += u64::from(idle == 0 && size >= max);
    }
}
impl Observer {
    pub fn start_sampler(
        self: &Arc<Self>,
        pool: sqlx::SqlitePool,
        path: Option<std::path::PathBuf>,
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
                tick.tick().await;
                if weak.strong_count() == 0 || pool.is_closed() {
                    break;
                }
                let idle = pool.num_idle() as u64;
                {
                    let mut sample = observer.sample.lock().unwrap();
                    sample.record(pool.size(), idle, pool.options().get_max_connections());
                }
                seconds += 1;
                if seconds.is_multiple_of(300) {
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

#[cfg(test)]
mod tests;

thread_local! {static OBSERVED_WORKER:std::cell::Cell<bool>=const {std::cell::Cell::new(false)};}
pub fn suppress_slow_log(metadata: &tracing::Metadata<'_>) -> bool {
    metadata.target() == "sqlx::query"
        && metadata.fields().field("slow_threshold").is_some()
        && OBSERVED_WORKER.with(|v| v.get())
        && std::thread::current()
            .name()
            .is_some_and(|n| n.starts_with("sqlx-sqlite-worker-"))
}
