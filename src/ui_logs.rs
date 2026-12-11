//! Low-priority, best-effort client UI diagnostic log ingestion stored in
//! Clio `LogFs` (`record-v1`) format.
//!
//! Kept strictly separate from the core OTLP/SQLite observability pipeline so
//! high-detail frontend interaction traces (Transcript scroll, RichText
//! composer) never contend with critical error logs, SQLite locks, or core
//! retention budgets. Occasional drops under backpressure are intentional.

use crate::analytical_query::{
    self as query, CURSOR_ERROR, MAX_FUTURE_SKEW_MS, ResolvedTimeRange, StringFilter,
    TimeRangeQuery, valid_token,
};
use crate::observability::redact_message;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest as _, Sha256};
pub use signal_codes::UiDomain;
use signal_codes::{FieldKind, SignalCode, UI_DOMAINS};
use std::collections::{BTreeMap, BTreeSet};
mod dedup;
use dedup::UiDedup;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead as _, BufReader, Read, Write as _};
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt as _, OpenOptionsExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, watch};

pub const MAX_BODY_BYTES: usize = 64 * 1024;
pub const MAX_EVENTS_PER_BATCH: usize = 64;
const MAX_PENDING_BATCHES: usize = 128;
const MAX_PENDING_BYTES: usize = 4 * 1024 * 1024;
const MAX_FIELDS: usize = 40;
const MAX_FIELD_STRING_BYTES: usize = 160;
const SERVICE_NAME: &str = "cowboy-web-ui";
const MAINTENANCE_INTERVAL: Duration = Duration::from_secs(600);
const MAX_PAST_SKEW_MS: i64 = 7 * 86_400 * 1000;

/// Retention and rotation policy matching Clio `LogFs` `policy.json`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct UiLogPolicy {
    pub retain_seconds: u64,
    pub rotate_seconds: u64,
    pub segment_bytes: u64,
    pub max_bytes: u64,
    pub zstd_level: i32,
}

impl Default for UiLogPolicy {
    fn default() -> Self {
        Self {
            // 14 days covers two weekly usage cycles and multiple frontend builds.
            retain_seconds: 14 * 86_400,
            rotate_seconds: 86_400,
            segment_bytes: 8 * 1024 * 1024,
            // 64 MiB compressed zstd holds ~500-800 MiB of raw structured JSON.
            max_bytes: 64 * 1024 * 1024,
            zstd_level: 3,
        }
    }
}

#[derive(Debug, Default)]
pub struct UiLogHealth {
    accepted_batches: AtomicU64,
    duplicate_batches: AtomicU64,
    accepted_events: AtomicU64,
    refused_batches: AtomicU64,
    dropped_batches: AtomicU64,
    write_failures: AtomicU64,
    maintenance_runs: AtomicU64,
    maintenance_failures: AtomicU64,
    evicted_segments: AtomicU64,
    eviction_observation_failures: AtomicU64,
    pending_bytes: AtomicUsize,
}

impl UiLogHealth {
    pub fn accepted_batches(&self) -> u64 {
        self.accepted_batches.load(Ordering::Relaxed)
    }
    pub fn duplicate_batches(&self) -> u64 {
        self.duplicate_batches.load(Ordering::Relaxed)
    }
    pub fn accepted_events(&self) -> u64 {
        self.accepted_events.load(Ordering::Relaxed)
    }
    pub fn refused_batches(&self) -> u64 {
        self.refused_batches.load(Ordering::Relaxed)
    }
    pub fn dropped_batches(&self) -> u64 {
        self.dropped_batches.load(Ordering::Relaxed)
    }
    pub fn write_failures(&self) -> u64 {
        self.write_failures.load(Ordering::Relaxed)
    }
    pub fn maintenance_runs(&self) -> u64 {
        self.maintenance_runs.load(Ordering::Relaxed)
    }
    pub fn maintenance_failures(&self) -> u64 {
        self.maintenance_failures.load(Ordering::Relaxed)
    }
    pub fn evicted_segments(&self) -> u64 {
        self.evicted_segments.load(Ordering::Relaxed)
    }
    pub fn eviction_observation_failures(&self) -> u64 {
        self.eviction_observation_failures.load(Ordering::Relaxed)
    }
    pub fn pending_bytes(&self) -> usize {
        self.pending_bytes.load(Ordering::Relaxed)
    }
}

#[derive(Debug, Deserialize, Serialize)]
pub struct UiLogBatch {
    /// Old clients omit these fields. A new spool binds its immutable batch
    /// to the principal it captured before a cookie or page lifetime changes.
    #[serde(default)]
    pub batch_id: Option<String>,
    #[serde(default)]
    pub principal: Option<String>,
    #[serde(default)]
    pub platform: Option<String>,
    #[serde(default)]
    pub surface: Option<String>,
    #[serde(default)]
    pub build: Option<String>,
    pub events: Vec<UiLogEvent>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct UiLogEvent {
    #[serde(default)]
    pub ts_ms: Option<i64>,
    #[serde(default)]
    pub level: Option<String>,
    pub code: String,
    #[serde(default)]
    pub trace_id: Option<String>,
    #[serde(default)]
    pub msg: Option<String>,
    #[serde(default)]
    pub fields: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UiLogAdmission {
    Accepted(usize),
    Duplicate,
    Dropped,
}

#[derive(Clone)]
pub struct UiLogWriter {
    tx: Option<mpsc::Sender<Vec<u8>>>,
    dir: Option<PathBuf>,
    policy: UiLogPolicy,
    health: Arc<UiLogHealth>,
    shutdown: Arc<watch::Sender<bool>>,
    done: Arc<tokio::sync::Mutex<Option<tokio::task::JoinHandle<()>>>>,
    seq: Arc<AtomicU64>,
    dedup: Arc<parking_lot::Mutex<UiDedup>>,
}

impl UiLogWriter {
    /// No-op writer for tests or configurations without a data directory.
    pub fn disabled() -> Self {
        let (shutdown, _) = watch::channel(false);
        Self {
            tx: None,
            dir: None,
            policy: UiLogPolicy::default(),
            health: Arc::new(UiLogHealth::default()),
            shutdown: Arc::new(shutdown),
            done: Arc::new(tokio::sync::Mutex::new(None)),
            seq: Arc::new(AtomicU64::new(1)),
            dedup: Arc::new(parking_lot::Mutex::new(UiDedup::default())),
        }
    }

    /// Start the dedicated background writer for `<dir>/active.jsonl`.
    pub fn start(dir: PathBuf, policy: UiLogPolicy) -> Result<Self> {
        ensure_dir(&dir)?;
        write_policy_if_missing(&dir, &policy)?;
        let (tx, rx) = mpsc::channel(MAX_PENDING_BATCHES);
        let (shutdown_tx, shutdown_rx) = watch::channel(false);
        let health = Arc::new(UiLogHealth::default());
        let handle = tokio::spawn(run_writer(
            dir.clone(),
            policy.clone(),
            rx,
            Arc::clone(&health),
            shutdown_rx,
        ));
        Ok(Self {
            tx: Some(tx),
            dir: Some(dir),
            policy,
            health,
            shutdown: Arc::new(shutdown_tx),
            done: Arc::new(tokio::sync::Mutex::new(Some(handle))),
            seq: Arc::new(AtomicU64::new(1)),
            dedup: Arc::new(parking_lot::Mutex::new(UiDedup::default())),
        })
    }

    pub fn dir(&self) -> Option<&Path> {
        self.dir.as_deref()
    }

    pub fn policy(&self) -> &UiLogPolicy {
        &self.policy
    }

    pub fn health(&self) -> &Arc<UiLogHealth> {
        &self.health
    }

    /// Validate, sanitize, serialize as Clio `record-v1` NDJSON, and enqueue
    /// without blocking. Returns `Err` only for malformed payloads; full queues
    /// quietly drop and return `Ok(UiLogAdmission::Dropped)`.
    pub fn submit(
        &self,
        principal: &str,
        batch: UiLogBatch,
    ) -> std::result::Result<UiLogAdmission, &'static str> {
        if batch.events.is_empty() || batch.events.len() > MAX_EVENTS_PER_BATCH {
            self.health.refused_batches.fetch_add(1, Ordering::Relaxed);
            return Err("invalid UI log batch size");
        }
        if batch
            .principal
            .as_deref()
            .is_some_and(|owner| owner != principal)
        {
            self.health.refused_batches.fetch_add(1, Ordering::Relaxed);
            return Err("UI batch principal changed");
        }
        let mut dedup = self.dedup.lock();
        let identity = dedup.check(principal, &batch)?;
        if matches!(identity, dedup::Admission::Duplicate) {
            self.health
                .duplicate_batches
                .fetch_add(1, Ordering::Relaxed);
            return Ok(UiLogAdmission::Duplicate);
        }
        let Some(tx) = self.tx.as_ref() else {
            self.health.dropped_batches.fetch_add(1, Ordering::Relaxed);
            return Ok(UiLogAdmission::Dropped);
        };

        let now_ms = chrono::Utc::now().timestamp_millis();
        let owner_hash = owner_short_hash(principal);
        let platform = normalize_platform(batch.platform.as_deref());
        let surface = normalize_surface(batch.surface.as_deref());
        let build = batch
            .build
            .as_deref()
            .map(|b| truncate_utf8(&redact_message(b), 128).to_owned())
            .filter(|b| !b.is_empty())
            .unwrap_or_else(|| "unknown".into());

        let mut payload = Vec::with_capacity(batch.events.len() * 256);
        let mut accepted = 0usize;
        for event in batch.events {
            let Some(line) = format_record_v1(
                &event,
                now_ms,
                &owner_hash,
                platform,
                surface,
                &build,
                self.seq.fetch_add(1, Ordering::Relaxed),
            ) else {
                continue;
            };
            payload.extend_from_slice(line.as_bytes());
            payload.push(b'\n');
            accepted += 1;
        }
        if accepted == 0 {
            self.health.refused_batches.fetch_add(1, Ordering::Relaxed);
            return Err("no valid UI log events in batch");
        }
        let bytes = payload.len();
        match tx.try_reserve() {
            Ok(permit)
                if self
                    .health
                    .pending_bytes
                    .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |pending| {
                        let total = pending + bytes;
                        (total <= MAX_PENDING_BYTES).then_some(total)
                    })
                    .is_ok() =>
            {
                permit.send(payload);
                if let dedup::Admission::New(key, digest) = identity {
                    dedup.admit(key, digest);
                }
                self.health.accepted_batches.fetch_add(1, Ordering::Relaxed);
                self.health
                    .accepted_events
                    .fetch_add(accepted as u64, Ordering::Relaxed);
                Ok(UiLogAdmission::Accepted(accepted))
            }
            _ => {
                self.health.dropped_batches.fetch_add(1, Ordering::Relaxed);
                Ok(UiLogAdmission::Dropped)
            }
        }
    }

    /// Flush queued UI logs on graceful shutdown (bounded wait).
    pub async fn drain(&self) {
        let _ = self.shutdown.send(true);
        let handle = self.done.lock().await.take();
        if let Some(handle) = handle {
            let _ = tokio::time::timeout(Duration::from_secs(5), handle).await;
        }
    }
}

fn ensure_dir(dir: &Path) -> Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    builder.mode(0o700);
    builder.create(dir)?;
    #[cfg(unix)]
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(dir)?
        .set_permissions(fs::Permissions::from_mode(0o700))?;
    Ok(())
}

fn write_policy_if_missing(dir: &Path, policy: &UiLogPolicy) -> Result<()> {
    let path = dir.join("policy.json");
    if path.exists() {
        return Ok(());
    }
    let tmp = dir.join(format!(".policy-{}.tmp", uuid::Uuid::new_v4().simple()));
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    opts.mode(0o600);
    let mut file = opts.open(&tmp)?;
    file.write_all(&serde_json::to_vec_pretty(policy)?)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, &path)?;
    Ok(())
}

async fn run_writer(
    dir: PathBuf,
    policy: UiLogPolicy,
    mut rx: mpsc::Receiver<Vec<u8>>,
    health: Arc<UiLogHealth>,
    mut shutdown: watch::Receiver<bool>,
) {
    let active_path = dir.join("active.jsonl");
    let mut closing = false;
    let mut maintenance = tokio::time::interval(MAINTENANCE_INTERVAL);
    maintenance.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    // Skip the immediate startup tick; wait a full interval unless active grows.
    maintenance.tick().await;
    let mut active_bytes = fs::metadata(&active_path).map(|m| m.len()).unwrap_or(0);

    loop {
        let payload = tokio::select! {
            biased;
            _ = shutdown.changed(), if !closing => {
                closing = true;
                rx.close();
                continue;
            }
            _ = maintenance.tick(), if !closing => {
                run_maintenance(&dir, &policy, &health).await;
                active_bytes = fs::metadata(&active_path).map(|m| m.len()).unwrap_or(0);
                continue;
            }
            item = rx.recv() => item,
        };
        let Some(bytes) = payload else {
            break;
        };
        let len = bytes.len();
        let path = active_path.clone();
        let written = tokio::task::spawn_blocking(move || append_ndjson(&path, &bytes))
            .await
            .unwrap_or(Err(std::io::Error::other("ui log writer task panicked")));
        health.pending_bytes.fetch_sub(len, Ordering::Relaxed);
        match written {
            Ok(()) => {
                active_bytes = active_bytes.saturating_add(len as u64);
                if !closing && active_bytes >= policy.segment_bytes {
                    run_maintenance(&dir, &policy, &health).await;
                    active_bytes = fs::metadata(&active_path).map(|m| m.len()).unwrap_or(0);
                }
            }
            Err(_) => {
                health.write_failures.fetch_add(1, Ordering::Relaxed);
            }
        }
    }
}

async fn run_maintenance(dir: &Path, policy: &UiLogPolicy, health: &UiLogHealth) {
    let dir = dir.to_owned();
    let policy = policy.clone();
    let result = tokio::task::spawn_blocking(move || {
        let before = retained_segment_names(&dir);
        let ok = maintain_store(&dir, &policy);
        let evictions = before
            .ok()
            .zip(retained_segment_names(&dir).ok())
            .map(|(before, after)| before.difference(&after).count() as u64);
        (ok, evictions)
    })
    .await;
    health.maintenance_runs.fetch_add(1, Ordering::Relaxed);
    if !matches!(&result, Ok((true, _))) {
        health.maintenance_failures.fetch_add(1, Ordering::Relaxed);
    }
    match result {
        Ok((_, Some(evictions))) => {
            health
                .evicted_segments
                .fetch_add(evictions, Ordering::Relaxed);
        }
        _ => {
            health
                .eviction_observation_failures
                .fetch_add(1, Ordering::Relaxed);
        }
    }
}

// Count removal of retained closed segments (not rotation/compression).
// The fallback's fixed-name backup must distinguish replaced inodes.
fn retained_segment_names(dir: &Path) -> Result<BTreeSet<String>> {
    use std::os::unix::fs::MetadataExt as _;
    let mut names = BTreeSet::new();
    for (index, entry) in fs::read_dir(dir)?.enumerate() {
        anyhow::ensure!(index < READ_INVENTORY, "UI log inventory exceeds bounds");
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if name == "active.prev.jsonl" {
            let meta = entry.metadata()?;
            names.insert(format!("backup:{}:{}", meta.dev(), meta.ino()));
        } else if name.starts_with("seg-") {
            let plain = name.strip_suffix(".zst").unwrap_or(name);
            if plain.ends_with(".jsonl") {
                names.insert(plain.into());
            }
        }
    }
    Ok(names)
}

fn append_ndjson(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut opts = OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    let mut file: File = opts.open(path)?;
    file.write_all(bytes)?;
    Ok(())
}

/// Run Clio `maintain` for native zstd rotation and age/byte pruning.
/// Clio 0.3 reads the legacy layout but refuses to maintain it. Keep the
/// legacy writer bounded when Clio is missing or rejects the directory.
pub fn maintain_store(dir: &Path, policy: &UiLogPolicy) -> bool {
    // Clio can exit successfully when only the fallback backup remains,
    // since that filename is outside its layout and retention accounting.
    if dir.join("active.prev.jsonl").exists() {
        return fallback_rotate(dir, policy).is_ok();
    }
    let output = Command::new("clio")
        .arg("maintain")
        .arg("--dir")
        .arg(dir)
        .arg("--retain")
        .arg(format!("{}s", policy.retain_seconds))
        .arg("--rotate")
        .arg(format!("{}s", policy.rotate_seconds))
        .arg("--segment-bytes")
        .arg(policy.segment_bytes.to_string())
        .arg("--max-bytes")
        .arg(policy.max_bytes.to_string())
        .output();
    match output {
        Ok(out) if out.status.success() => true,
        _ => fallback_rotate(dir, policy).is_ok(),
    }
}

fn fallback_rotate(dir: &Path, policy: &UiLogPolicy) -> std::io::Result<()> {
    let active = dir.join("active.jsonl");
    let backup = dir.join("active.prev.jsonl");
    let mut active_bytes = 0;
    if let Some(meta) = metadata_if_present(&active)? {
        if meta.len() >= policy.segment_bytes
            || file_age(&meta)? >= Duration::from_secs(policy.rotate_seconds)
        {
            fs::rename(&active, &backup)?;
        } else {
            active_bytes = meta.len();
        }
    }
    if let Some(meta) = metadata_if_present(&backup)?
        && (file_age(&meta)? >= Duration::from_secs(policy.retain_seconds)
            || active_bytes.saturating_add(meta.len()) > policy.max_bytes)
    {
        fs::remove_file(&backup)?;
    }
    Ok(())
}

fn metadata_if_present(path: &Path) -> std::io::Result<Option<fs::Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => Ok(Some(meta)),
        Ok(_) => Err(std::io::Error::other("UI log path is not a regular file")),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err),
    }
}

fn file_age(meta: &fs::Metadata) -> std::io::Result<Duration> {
    Ok(meta.modified()?.elapsed().unwrap_or_default())
}

fn owner_short_hash(principal: &str) -> String {
    let digest = format!("{:x}", Sha256::digest(principal.as_bytes()));
    digest[..16].to_owned()
}

fn normalize_platform(raw: Option<&str>) -> &'static str {
    match raw {
        Some("ios") => "ios",
        Some("macos") => "macos",
        Some("web") => "web",
        _ => "other",
    }
}

fn normalize_surface(raw: Option<&str>) -> &'static str {
    match raw {
        Some("mobile") => "mobile",
        Some("tablet") => "tablet",
        Some("desktop") => "desktop",
        _ => "other",
    }
}

fn normalize_level(raw: Option<&str>) -> &'static str {
    match raw.map(str::to_ascii_lowercase).as_deref() {
        Some("trace") => "trace",
        Some("debug") => "debug",
        Some("warn" | "warning") => "warning",
        Some("error") => "error",
        Some("critical" | "fatal") => "critical",
        _ => "info",
    }
}

fn valid_code(code: &str) -> bool {
    UiDomain::from_code(code).is_some()
        && code.len() <= 96
        && code
            .split_once('.')
            .is_some_and(|(_, suffix)| !suffix.is_empty())
        && code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn sensitive_field_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    [
        "token",
        "secret",
        "password",
        "authorization",
        "cookie",
        "clipboard",
        "prompt",
        "raw_text",
        "document_text",
        "selection_text",
        "content_text",
        "inner_html",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn truncate_utf8(input: &str, max_bytes: usize) -> &str {
    if input.len() <= max_bytes {
        return input;
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    &input[..end]
}

pub(crate) fn matches_field(kind: FieldKind, value: &Value) -> bool {
    match kind {
        FieldKind::Scalar => {
            value.is_null() || value.is_boolean() || value.is_number() || value.is_string()
        }
        FieldKind::String => value.is_string(),
        FieldKind::Integer => value.is_i64() || value.is_u64(),
        FieldKind::Number => value.is_number(),
        FieldKind::Boolean => value.is_boolean(),
    }
}

fn format_record_v1(
    event: &UiLogEvent,
    now_ms: i64,
    owner_hash: &str,
    platform: &str,
    surface: &str,
    build: &str,
    seq: u64,
) -> Option<String> {
    let known = SignalCode::parse(&event.code).filter(|code| code.definition().ui());
    let definition = known.unwrap_or(SignalCode::SignalsUnknownCode).definition();
    let ts_ms = event
        .ts_ms
        .unwrap_or(now_ms)
        .clamp(now_ms - MAX_PAST_SKEW_MS, now_ms + MAX_FUTURE_SKEW_MS);
    let ts_ms_u64 = u64::try_from(ts_ms.max(0)).unwrap_or(0);
    let level = if known.is_some() {
        normalize_level(event.level.as_deref())
    } else {
        "warning"
    };
    let trace_id = event
        .trace_id
        .as_deref()
        .filter(|t| valid_token(t, 64))
        .map(str::to_owned);
    // Registry descriptions are content-free; never persist browser-supplied
    // exception text, request bodies or document contents as a log body.
    let msg = definition.description.to_owned();
    let mut fields = Map::new();
    fields.insert("platform".into(), Value::String(platform.into()));
    fields.insert("surface".into(), Value::String(surface.into()));
    fields.insert("build".into(), Value::String(build.into()));
    fields.insert("owner".into(), Value::String(owner_hash.into()));

    if known.is_none() {
        fields.insert(
            "submitted_code".into(),
            Value::String(signal_codes::bounded_submitted_code(&event.code)),
        );
    } else if let Some(obj) = event.fields.as_object() {
        let mut added = 0usize;
        for (key, value) in obj {
            if added >= MAX_FIELDS {
                break;
            }
            if matches!(key.as_str(), "platform" | "surface" | "build" | "owner") {
                continue;
            }
            let Some(kind) = definition.field(key) else {
                continue;
            };
            if !valid_token(key, 64) || sensitive_field_key(key) || !matches_field(kind, value) {
                continue;
            }
            let sanitized = match value {
                Value::Null => Value::Null,
                Value::Bool(b) => Value::Bool(*b),
                Value::Number(n) if n.as_f64().is_some_and(f64::is_finite) => {
                    Value::Number(n.clone())
                }
                Value::String(s) => Value::String(
                    truncate_utf8(&redact_message(s), MAX_FIELD_STRING_BYTES).to_owned(),
                ),
                _ => continue,
            };
            fields.insert(key.clone(), sanitized);
            added += 1;
        }
    }

    let mut record = Map::new();
    record.insert("ts_ms".into(), Value::Number(ts_ms_u64.into()));
    record.insert("id".into(), Value::String(format!("ui-{ts_ms_u64}-{seq}")));
    record.insert("level".into(), Value::String(level.into()));
    record.insert("service".into(), Value::String(SERVICE_NAME.into()));
    record.insert("code".into(), Value::String(definition.name.into()));
    if let Some(tid) = trace_id {
        record.insert("trace_id".into(), Value::String(tid));
    }
    record.insert("msg".into(), Value::String(msg));
    record.insert("fields".into(), Value::Object(fields));

    serde_json::to_string(&Value::Object(record)).ok()
}

// Read-side limits apply to the whole request (including compressed segments),
// not to each file independently. No raw fields or private owner labels leave
// this projection.
const READ_BYTES: u64 = 32 * 1024 * 1024;
const READ_LINES: usize = 50_000;
const READ_TIME: Duration = Duration::from_millis(1500);
const READ_RECORD_BYTES: u64 = 32 * 1024;
const READ_INVENTORY: usize = 1024;
const RESPONSE_BYTES: usize = 12 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UiAnomalyLevel {
    Warning,
    Error,
    Critical,
}

impl UiAnomalyLevel {
    fn as_str(self) -> &'static str {
        match self {
            Self::Warning => "warning",
            Self::Error => "error",
            Self::Critical => "critical",
        }
    }
}

pub const UI_QUERY_FIELDS: &str = "expected window or from_ms/to_ms, domain, level, code or code_prefix, surface, build, trace_id, cursor, limit";
const CURSOR_CHARS: usize = 256;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct UiAnomaliesQuery {
    pub window: Option<String>,
    pub from_ms: Option<String>,
    pub to_ms: Option<String>,
    pub domain: Option<String>,
    pub code: Option<String>,
    pub code_prefix: Option<String>,
    pub level: Option<String>,
    pub surface: Option<String>,
    pub build: Option<String>,
    pub trace_id: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct UiAnomalyFilter {
    pub domain: StringFilter,
    pub code: Option<String>,
    pub code_prefix: Option<String>,
    pub level: StringFilter,
    pub surface: StringFilter,
    pub build: StringFilter,
    pub trace_id: Option<String>,
    #[serde(skip)]
    pub limit: usize,
    #[serde(skip)]
    after: Option<AnomalyKey>,
}

impl Default for UiAnomalyFilter {
    fn default() -> Self {
        Self {
            domain: None,
            code: None,
            code_prefix: None,
            level: None,
            surface: None,
            build: None,
            trace_id: None,
            limit: 30,
            after: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
struct AnomalyKey {
    ts_ms: i64,
    id: String,
    line_hash: u64,
}

impl AnomalyKey {
    fn valid(&self) -> bool {
        // Older records without a valid server-assigned ID still have a
        // content key. Never echo arbitrary record IDs in a cursor.
        self.id.is_empty() || valid_record_id(&self.id, self.ts_ms)
    }
}

fn valid_record_id(id: &str, at: i64) -> bool {
    id.strip_prefix("ui-")
        .and_then(|rest| rest.split_once('-'))
        .is_some_and(|(ts, seq)| {
            ts.parse::<i64>() == Ok(at)
                && seq.parse::<u64>().is_ok()
                && ts.bytes().all(|b| b.is_ascii_digit())
                && seq.bytes().all(|b| b.is_ascii_digit())
                && id.len() <= 44
        })
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AnomalyCursor {
    v: u8,
    ts_ms: i64,
    id: String,
    line_hash: u64,
    from_ms: i64,
    to_ms: i64,
    filter_hash: u64,
}

impl AnomalyCursor {
    fn key(&self) -> AnomalyKey {
        AnomalyKey {
            ts_ms: self.ts_ms,
            id: self.id.clone(),
            line_hash: self.line_hash,
        }
    }
}

pub struct ResolvedUiAnomaliesQuery {
    range: ResolvedTimeRange,
    filter: UiAnomalyFilter,
    filter_hash: u64,
}

impl ResolvedUiAnomaliesQuery {
    pub fn range(&self) -> &ResolvedTimeRange {
        &self.range
    }
    pub fn filter(&self) -> &UiAnomalyFilter {
        &self.filter
    }

    fn next_cursor(&self, key: &AnomalyKey) -> String {
        query::encode_cursor(&AnomalyCursor {
            v: 1,
            ts_ms: key.ts_ms,
            id: key.id.clone(),
            line_hash: key.line_hash,
            from_ms: self.range.from_ms,
            to_ms: self.range.to_ms,
            filter_hash: self.filter_hash,
        })
    }
}

impl UiAnomaliesQuery {
    pub fn resolve(
        &self,
        now: i64,
        owner: Option<&str>,
    ) -> Result<ResolvedUiAnomaliesQuery, &'static str> {
        let mut filter = UiAnomalyFilter {
            domain: query::enum_filter(
                self.domain.as_deref(),
                UI_DOMAINS,
                "domain must be a CSV of registered UI signal domains",
            )?,
            level: query::enum_filter(
                self.level.as_deref(),
                &["warning", "error", "critical"],
                "level must be a CSV of warning,error,critical",
            )?,
            surface: query::enum_filter(
                self.surface.as_deref(),
                &["desktop", "mobile", "tablet", "other"],
                "surface must be a CSV of desktop,mobile,tablet,other",
            )?,
            build: query::token_filter(
                self.build.as_deref(),
                |item| valid_token(item, 64),
                "build must be a CSV of up to 16 build tokens (1..64 characters)",
            )?,
            code: self.code.clone(),
            code_prefix: self.code_prefix.clone(),
            trace_id: self.trace_id.clone(),
            limit: self
                .limit
                .as_deref()
                .map(|v| v.parse::<usize>().map_err(|_| "limit must be 1..=50"))
                .transpose()?
                .unwrap_or(30),
            after: None,
        };
        filter.validate()?;
        let filter_hash = query::filter_hash(&("ui-anomalies/v1", owner, &filter));
        let time = TimeRangeQuery {
            window: self.window.as_deref(),
            from_ms: self.from_ms.as_deref(),
            to_ms: self.to_ms.as_deref(),
        };
        let range = if let Some(raw) = &self.cursor {
            let cursor: AnomalyCursor = query::decode_cursor(raw, CURSOR_CHARS)?;
            let key = cursor.key();
            if cursor.v != 1
                || cursor.filter_hash != filter_hash
                || !key.valid()
                || !(cursor.from_ms..=cursor.to_ms).contains(&key.ts_ms)
            {
                return Err(CURSOR_ERROR);
            }
            filter.after = Some(key);
            time.resolve_pinned(now, cursor.from_ms, cursor.to_ms)?
        } else {
            time.resolve(now)?
        };
        Ok(ResolvedUiAnomaliesQuery {
            range,
            filter,
            filter_hash,
        })
    }
}

impl UiAnomalyFilter {
    pub fn validate(&self) -> Result<(), &'static str> {
        if !(1..=50).contains(&self.limit) {
            return Err("limit must be 1..=50");
        }
        if self.code.is_some() && self.code_prefix.is_some() {
            return Err("pass either code or code_prefix, not both");
        }
        if !self.code.as_deref().is_none_or(valid_code) {
            return Err("invalid UI anomaly code");
        }
        if !self
            .code_prefix
            .as_deref()
            .is_none_or(|v| query::valid_lower_token(v, 64))
        {
            return Err(
                "code_prefix must be a token of 1..64 lowercase letters, digits, dots, underscores or hyphens",
            );
        }
        if !self.trace_id.as_deref().is_none_or(|v| valid_token(v, 64)) {
            return Err("invalid UI anomaly trace_id");
        }
        Ok(())
    }

    fn matches(&self, row: &UiAnomaly) -> bool {
        query::matches(&self.domain, row.domain.as_str())
            && query::matches(&self.level, row.level.as_str())
            && query::matches(&self.surface, row.surface)
            && query::matches(&self.build, &row.build)
            && self.code.as_ref().is_none_or(|code| code == &row.code)
            && self
                .code_prefix
                .as_ref()
                .is_none_or(|prefix| row.code.starts_with(prefix))
            && self
                .trace_id
                .as_ref()
                .is_none_or(|trace| Some(trace) == row.trace_id.as_ref())
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct UiAnomaly {
    #[serde(skip)]
    key: AnomalyKey,
    pub ts_ms: i64,
    pub level: UiAnomalyLevel,
    pub domain: UiDomain,
    pub code: String,
    pub surface: &'static str,
    pub build: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trace_id: Option<String>,
    pub summary: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct UiAnomalyRollup {
    pub domain: UiDomain,
    pub code: String,
    pub level: UiAnomalyLevel,
    pub count: usize,
    pub latest_ms: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct UiAnomalyReport {
    pub items: Vec<UiAnomaly>,
    pub oldest_record_ms: Option<i64>,
    pub degraded_layout: bool,
    pub retention_limited: bool,
    pub truncated: bool,
    pub issues: BTreeSet<&'static str>,
    pub omitted_items: usize,
    #[serde(skip)]
    pub rollups: Vec<UiAnomalyRollup>,
    #[serde(skip)]
    pub omitted_rollups: usize,
    #[serde(skip)]
    pub bytes_used: u64,
    #[serde(skip)]
    pub segment_count: usize,
}

impl UiAnomalyReport {
    fn issue(&mut self, issue: &'static str) {
        self.truncated = true;
        self.issues.insert(issue);
    }

    /// Fit the actual response (including its resolution and continuation).
    /// An incomplete scan has no safe global keyset frontier: tell the caller
    /// to narrow the range rather than silently skipping unscanned records.
    pub fn fit_response(mut self, query: &ResolvedUiAnomaliesQuery) -> Value {
        let scan_complete = !self.truncated;
        loop {
            let next = (scan_complete && self.omitted_items > 0)
                .then(|| self.items.last().map(|row| query.next_cursor(&row.key)))
                .flatten();
            let next_hint = if !scan_complete {
                Some("UI anomaly scan incomplete; narrow from_ms/to_ms; do not scan raw storage")
            } else if next.is_some() {
                Some("repeat filters with next_cursor to continue")
            } else {
                None
            };
            let mut value = serde_json::to_value(&self).expect("closed UI projection");
            value["schema"] = "cowboy.observability.ui-anomalies/v1".into();
            value["window"] = serde_json::json!(query.range.window);
            value["from_ms"] = query.range.from_ms.into();
            value["to_ms"] = query.range.to_ms.into();
            value["resolved_query"] = serde_json::json!({"window":query.range,"filters":query.filter,"limit":query.filter.limit});
            value["next_cursor"] = serde_json::json!(next);
            if let Some(hint) = next_hint {
                value["next_hint"] = hint.into();
            }
            if serde_json::to_vec(&value).is_ok_and(|b| b.len() <= RESPONSE_BYTES)
                || self.items.is_empty()
            {
                return value;
            }
            self.items.pop();
            self.omitted_items += 1;
            self.issue("response_budget_exhausted");
        }
    }
}

struct UiScan<'a> {
    from: i64,
    to: i64,
    owner: Option<String>,
    filter: &'a UiAnomalyFilter,
    until: Instant,
    bytes: u64,
    lines: usize,
    codes: BTreeMap<String, UiAnomalyRollup>,
    seen: BTreeSet<AnomalyKey>,
    report: UiAnomalyReport,
}

impl UiScan<'_> {
    fn limit(&self) -> Option<&'static str> {
        if Instant::now() >= self.until {
            Some("scan_deadline_exhausted")
        } else if self.bytes >= READ_BYTES {
            Some("scan_byte_budget_exhausted")
        } else if self.lines >= READ_LINES {
            Some("scan_line_budget_exhausted")
        } else {
            None
        }
    }

    fn record(&mut self, line: &[u8]) {
        let Ok(row) = serde_json::from_slice::<Value>(line) else {
            self.report.issue("invalid_ui_log_record");
            return;
        };
        let fields = &row["fields"];
        if row["service"] != SERVICE_NAME
            || self
                .owner
                .as_deref()
                .is_some_and(|owner| fields["owner"].as_str() != Some(owner))
        {
            return;
        }
        let Some(at) = row["ts_ms"]
            .as_i64()
            .filter(|at| *at >= 0 && *at <= self.to)
        else {
            return;
        };
        let oldest = &mut self.report.oldest_record_ms;
        *oldest = Some(oldest.map_or(at, |old| old.min(at)));
        if at < self.from {
            return;
        }
        let Some(anomaly) = project_anomaly(&row, at, query::content_hash(line)) else {
            return;
        };
        if !self.filter.matches(&anomaly)
            || self
                .filter
                .after
                .as_ref()
                .is_some_and(|after| &anomaly.key >= after)
            || !self.seen.insert(anomaly.key.clone())
        {
            return;
        }
        let rollup = self
            .codes
            .entry(anomaly.code.clone())
            .or_insert_with(|| UiAnomalyRollup {
                domain: anomaly.domain,
                code: anomaly.code.clone(),
                level: anomaly.level,
                count: 0,
                latest_ms: at,
            });
        rollup.count += 1;
        rollup.latest_ms = rollup.latest_ms.max(at);
        rollup.level = rollup.level.max(anomaly.level);
        self.report.items.push(anomaly);
        self.report.items.sort_by(|a, b| b.key.cmp(&a.key));
        if self.report.items.len() > self.filter.limit {
            self.report.items.pop();
            self.report.omitted_items += 1;
        }
    }

    fn read(&mut self, input: impl Read) -> io::Result<()> {
        let mut reader = BufReader::new(input.take(READ_BYTES - self.bytes));
        let mut line = Vec::new();
        loop {
            if let Some(issue) = self.limit() {
                self.report.issue(issue);
                break;
            }
            line.clear();
            let result = reader
                .by_ref()
                .take(READ_RECORD_BYTES + 1)
                .read_until(b'\n', &mut line);
            // Account for decompressed read-ahead as well, even on a failed
            // line or when a file is abandoned before EOF.
            self.bytes = READ_BYTES - reader.get_ref().limit();
            let size = result?;
            if size == 0 {
                break;
            }
            self.lines += 1;
            if size as u64 > READ_RECORD_BYTES || !line.ends_with(b"\n") {
                self.report.issue(if self.bytes >= READ_BYTES {
                    "scan_byte_budget_exhausted"
                } else {
                    "partial_or_oversized_ui_log_record"
                });
                break;
            }
            self.record(&line);
        }
        Ok(())
    }

    fn scan_file(&mut self, path: &Path) {
        let result = if path.extension().is_some_and(|ext| ext == "zst") {
            self.scan_zstd(path)
        } else {
            open_read_file(path).and_then(|file| self.read(file))
        };
        if let Err(error) = result {
            self.report
                .issue(if error.kind() == io::ErrorKind::TimedOut {
                    "scan_deadline_exhausted"
                } else {
                    "ui_log_segment_unavailable"
                });
        }
    }

    fn scan_zstd(&mut self, path: &Path) -> io::Result<()> {
        // Validate even the compressed path before allowing the decompressor
        // to read it. Rotation may remove it; a raced file is incomplete evidence.
        drop(open_read_file(path)?);
        let child = Command::new("zstd")
            .args(["-dc", "--"])
            .arg(path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn();
        let mut child = match child {
            Ok(child) => ChildGuard(child),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                self.report.issue("zstd_unavailable");
                return Ok(());
            }
            Err(error) => return Err(error),
        };
        let stdout = child
            .0
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("missing zstd pipe"))?;
        let mut pipe = DeadlinePipe {
            stdout,
            until: self.until,
        };
        pipe.nonblocking()?;
        self.read(pipe)?;
        if self.limit().is_none() && !child.finish(self.until)?.success() {
            self.report.issue("zstd_decode_failed");
        }
        // ChildGuard kills and waits on a limit, timeout or any other early exit.
        Ok(())
    }

    fn finish(mut self) -> UiAnomalyReport {
        self.report.retention_limited = self.report.degraded_layout
            || self
                .report
                .oldest_record_ms
                .is_some_and(|at| at > self.from);
        let mut rollups: Vec<_> = self.codes.into_values().collect();
        rollups.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.code.cmp(&b.code)));
        self.report.omitted_rollups = rollups.len().saturating_sub(20);
        rollups.truncate(20);
        self.report.rollups = rollups;
        self.report
    }
}

fn project_anomaly(row: &Value, at: i64, line_hash: u64) -> Option<UiAnomaly> {
    let fields = &row["fields"];
    let mut code = row["code"].as_str()?;
    let domain = UiDomain::from_code(code)?;
    // The currently shipped client also reports offset fallback as a field
    // on the ordinary viewport restore event.
    if code == "transcript.scroll.viewport_restore" {
        if fields["timed_out"] == true {
            code = "transcript.viewport_restore.timeout";
        } else if fields["offset_fallback"] == true {
            code = "transcript.viewport_restore.offset_fallback";
        }
    }
    let level = match row["level"].as_str() {
        Some("critical") => UiAnomalyLevel::Critical,
        Some("error") => UiAnomalyLevel::Error,
        Some("warning") => UiAnomalyLevel::Warning,
        _ if code.contains(".anomaly.")
            || matches!(
                code,
                "transcript.viewport_restore.timeout"
                    | "transcript.viewport_restore.offset_fallback"
            ) =>
        {
            UiAnomalyLevel::Warning
        }
        _ => return None,
    };
    let build = fields["build"]
        .as_str()
        .filter(|label| valid_token(label, 64))
        .unwrap_or("unknown");
    let trace_id = row["trace_id"]
        .as_str()
        .filter(|trace| valid_token(trace, 64))
        .map(str::to_owned);
    Some(UiAnomaly {
        key: AnomalyKey {
            ts_ms: at,
            id: row["id"]
                .as_str()
                .filter(|id| valid_record_id(id, at))
                .unwrap_or_default()
                .into(),
            line_hash,
        },
        ts_ms: at,
        level,
        domain,
        code: code.into(),
        surface: normalize_surface(fields["surface"].as_str()),
        build: build.into(),
        trace_id,
        summary: if code == SignalCode::SignalsUnknownCode.as_str() {
            signal_codes::bounded_submitted_code(
                fields["submitted_code"].as_str().unwrap_or("unknown"),
            )
        } else {
            truncate_utf8(&redact_message(row["msg"].as_str().unwrap_or(code)), 128).into()
        },
    })
}

fn open_read_file(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let file = options.open(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::Error::other("not a regular UI log file"));
    }
    Ok(file)
}

struct ChildGuard(Child);
impl ChildGuard {
    fn finish(&mut self, until: Instant) -> io::Result<std::process::ExitStatus> {
        loop {
            if let Some(status) = self.0.try_wait()? {
                return Ok(status);
            }
            if Instant::now() >= until {
                return Err(io::ErrorKind::TimedOut.into());
            }
            std::thread::sleep(
                Duration::from_millis(2).min(until.saturating_duration_since(Instant::now())),
            );
        }
    }
}
impl Drop for ChildGuard {
    fn drop(&mut self) {
        if !matches!(self.0.try_wait(), Ok(Some(_))) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

/// A blocking read from a child's stdout could otherwise wait forever on a
/// stalled decompressor. Poll nonblocking and share the whole scan deadline.
struct DeadlinePipe {
    stdout: ChildStdout,
    until: Instant,
}
impl DeadlinePipe {
    fn nonblocking(&mut self) -> io::Result<()> {
        use rustix::fs::{OFlags, fcntl_getfl, fcntl_setfl};
        fcntl_setfl(&self.stdout, fcntl_getfl(&self.stdout)? | OFlags::NONBLOCK)?;
        Ok(())
    }
}
impl Read for DeadlinePipe {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        loop {
            if Instant::now() >= self.until {
                return Err(io::ErrorKind::TimedOut.into());
            }
            match self.stdout.read(buf) {
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    std::thread::sleep(
                        Duration::from_millis(2)
                            .min(self.until.saturating_duration_since(Instant::now())),
                    );
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                result => return result,
            }
        }
    }
}

/// Clio's timestamped segment names carry min/max record timestamps.
/// Unknown layouts retain a conservative mtime upper bound, never an
/// invented lower bound. Sort by upper bound before stopping at older files.
fn segment_bounds(name: &str, meta: &fs::Metadata) -> (i64, i64) {
    let named = name
        .strip_prefix("seg-")
        .and_then(|rest| {
            rest.strip_suffix(".jsonl.zst")
                .or_else(|| rest.strip_suffix(".jsonl"))
        })
        .and_then(|stem| {
            let mut parts = stem.split('-');
            let start = parts.next()?.parse::<i64>().ok()?;
            let end = parts.next()?.parse::<i64>().ok()?;
            let seq = parts.next()?;
            (start >= 0
                && end >= start
                && !seq.is_empty()
                && seq.bytes().all(|b| b.is_ascii_digit())
                && parts.next().is_none())
            .then_some((start, end))
        });
    if let Some((start, end)) = named {
        return (start.saturating_sub(MAX_PAST_SKEW_MS), end);
    }
    let newest = meta
        .modified()
        .ok()
        .map(|mtime| {
            chrono::DateTime::<chrono::Utc>::from(mtime)
                .timestamp_millis()
                .saturating_add(MAX_FUTURE_SKEW_MS)
        })
        .unwrap_or(i64::MAX);
    (0, newest)
}

fn ui_inventory(dir: &Path, scan: &mut UiScan<'_>) -> Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    for (index, entry) in fs::read_dir(dir)?.enumerate() {
        if index >= READ_INVENTORY || Instant::now() >= scan.until {
            scan.report.issue("ui_log_inventory_truncated");
            break;
        }
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if !matches!(name, "active.jsonl" | "active.prev.jsonl")
            && !(name.starts_with("seg-")
                && (name.ends_with(".jsonl") || name.ends_with(".jsonl.zst")))
        {
            continue;
        }
        if !entry.file_type()?.is_file() {
            scan.report.issue("ui_log_segment_unavailable");
            continue;
        }
        let meta = entry.metadata()?;
        scan.report.bytes_used += meta.len();
        scan.report.segment_count += 1;
        scan.report.degraded_layout |= name == "active.prev.jsonl";
        let (oldest, newest) = segment_bounds(name, &meta);
        if oldest <= scan.to {
            files.push((newest, name.to_owned(), entry.path()));
        }
    }
    files.sort_by(|a, b| b.cmp(a));
    Ok(files
        .into_iter()
        .take_while(|(newest, _, _)| *newest >= scan.from)
        .map(|(_, _, path)| path)
        .collect())
}

/// Owner is supplied by authenticated route policy, never from the query.
/// None denotes an AdminOperator (or the local single-user deployment).
pub fn read_anomalies(
    dir: &Path,
    from: i64,
    to: i64,
    owner: Option<&str>,
    filter: &UiAnomalyFilter,
) -> Result<UiAnomalyReport> {
    filter.validate().map_err(anyhow::Error::msg)?;
    crate::logs::storage::private(dir, true)?;
    let mut scan = UiScan {
        from,
        to,
        owner: owner.map(owner_short_hash),
        filter,
        until: Instant::now() + READ_TIME,
        bytes: 0,
        lines: 0,
        codes: BTreeMap::new(),
        seen: BTreeSet::new(),
        report: UiAnomalyReport::default(),
    };
    let files = ui_inventory(dir, &mut scan)?;
    for path in files {
        if let Some(issue) = scan.limit() {
            scan.report.issue(issue);
            break;
        }
        scan.scan_file(&path);
    }
    Ok(scan.finish())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture_record(owner: Option<&str>, ts: i64, code: &str, level: &str) -> String {
        let mut record = json!({
            "ts_ms":ts, "service":SERVICE_NAME, "code":code, "level":level,
            "trace_id":"s:fixture", "msg":"Authorization: Bearer not-for-display",
            "fields":{"surface":"desktop","build":"cowboy-v1", "offset_fallback": true}
        });
        if let Some(owner) = owner {
            record["fields"]["owner"] = owner_short_hash(owner).into();
        }
        format!("{record}\n")
    }

    #[test]
    fn ui_anomalies_require_exact_owner_and_report_degraded_retention() {
        let dir = tempfile::tempdir().unwrap();
        ensure_dir(dir.path()).unwrap();
        let records = [
            fixture_record(Some("other"), 50, "draft.anomaly.other", "warning"),
            fixture_record(None, 60, "draft.anomaly.unowned", "error"),
            fixture_record(Some("mine"), 70, "network.load.bootstrap", "info"),
            fixture_record(
                Some("mine"),
                80,
                "transcript.scroll.viewport_restore",
                "info",
            ),
            fixture_record(Some("mine"), 90, "queue.anomaly.stale", "info"),
            fixture_record(Some("mine"), 100, "arbitrary.anomaly.invalid", "critical"),
            fixture_record(Some("mine"), 150, "draft.anomaly.future", "critical"),
        ]
        .concat();
        fs::write(dir.path().join("active.jsonl"), records).unwrap();
        fs::write(
            dir.path().join("active.prev.jsonl"),
            fixture_record(Some("mine"), 40, "network.anomaly.offline", "error"),
        )
        .unwrap();
        fs::write(
            dir.path().join("seg-001.jsonl"),
            fixture_record(Some("mine"), 30, "queue.anomaly.oldest", "warning"),
        )
        .unwrap();
        let report = read_anomalies(
            dir.path(),
            45,
            110,
            Some("mine"),
            &UiAnomalyFilter::default(),
        )
        .unwrap();
        assert_eq!(
            report.items.iter().map(|r| r.ts_ms).collect::<Vec<_>>(),
            [90, 80]
        );
        assert_eq!(
            report.items[1].code,
            "transcript.viewport_restore.offset_fallback"
        );
        assert_eq!(report.oldest_record_ms, Some(30));
        assert!(report.degraded_layout && report.retention_limited);
        assert!(!report.truncated);
        assert_eq!(report.segment_count, 3);
        let encoded = serde_json::to_string(&report).unwrap();
        assert!(!encoded.contains("not-for-display"));
        assert!(!encoded.contains(&owner_short_hash("mine")));
        let admin = read_anomalies(dir.path(), 45, 110, None, &UiAnomalyFilter::default()).unwrap();
        assert_eq!(admin.items.len(), 4);
        let filter = UiAnomalyFilter {
            domain: Some(BTreeSet::from(["draft".into()])),
            trace_id: Some("s:fixture".into()),
            limit: 1,
            ..Default::default()
        };
        let filtered = read_anomalies(dir.path(), 45, 110, None, &filter).unwrap();
        assert_eq!(filtered.items[0].ts_ms, 60);
        assert_eq!(filtered.omitted_items, 1);
    }

    #[test]
    fn ui_anomaly_zstd_or_explicit_missing_decoder_and_byte_bounds() {
        let dir = tempfile::tempdir().unwrap();
        ensure_dir(dir.path()).unwrap();
        let source = dir.path().join("input");
        fs::write(
            &source,
            fixture_record(Some("mine"), 10, "draft.anomaly.fixture", "warning"),
        )
        .unwrap();
        let compressed = dir.path().join("seg-001.jsonl.zst");
        match Command::new("zstd")
            .args(["-q", "-f"])
            .arg(&source)
            .arg("-o")
            .arg(&compressed)
            .status()
        {
            Ok(status) => {
                assert!(status.success());
                let result =
                    read_anomalies(dir.path(), 1, 20, Some("mine"), &UiAnomalyFilter::default())
                        .unwrap();
                assert_eq!(result.items.len(), 1);
                assert!(!result.truncated);
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                fs::write(compressed, b"fixture").unwrap();
                let result =
                    read_anomalies(dir.path(), 1, 20, None, &UiAnomalyFilter::default()).unwrap();
                assert!(result.truncated);
                assert!(result.issues.contains("zstd_unavailable"));
            }
            Err(error) => panic!("{error}"),
        }
        let file = dir.path().join("active.jsonl");
        fs::write(&file, vec![b'x'; READ_RECORD_BYTES as usize + 1]).unwrap();
        let result = read_anomalies(dir.path(), 1, 20, None, &UiAnomalyFilter::default()).unwrap();
        assert!(result.truncated);
        assert!(result.issues.contains("partial_or_oversized_ui_log_record"));

        let filter = UiAnomalyFilter::default();
        let mut scan = UiScan {
            from: 1,
            to: 20,
            owner: None,
            filter: &filter,
            until: Instant::now() + READ_TIME,
            bytes: READ_BYTES - 10,
            lines: 0,
            codes: BTreeMap::new(),
            seen: BTreeSet::new(),
            report: UiAnomalyReport::default(),
        };
        scan.read(io::repeat(b'x')).unwrap();
        assert_eq!(scan.bytes, READ_BYTES);
        assert!(scan.report.issues.contains("scan_byte_budget_exhausted"));
    }

    const NOW: i64 = 1_796_820_000_000;
    fn anomaly_line(at: i64, index: usize, surface: &str) -> String {
        let mut row: Value = serde_json::from_str(&fixture_record(
            Some("mine"),
            at,
            "transcript.viewport_restore.anomaly.fixture_with_long_code_for_pagination",
            "warning",
        ))
        .unwrap();
        // Two different records can share a persisted ID after a restart.
        row["id"] = format!("ui-{at}-{}", index / 2).into();
        row["fields"]["surface"] = surface.into();
        row["fields"]["build"] = format!("cowboy-v{}", 1 + index % 2).into();
        row["msg"] = format!("{index:03}-{}", "long summary ".repeat(10)).into();
        row["trace_id"] = format!("trace-{}", "x".repeat(57)).into();
        format!("{row}\n")
    }

    #[test]
    fn analytical_ui_anomalies_content_keyset_survives_rotation_and_byte_trimming() {
        let dir = tempfile::tempdir().unwrap();
        ensure_dir(dir.path()).unwrap();
        let at = NOW - 60_000;
        let surfaces = ["desktop", "mobile", "tablet", "other"];
        let lines: Vec<_> = (0..100)
            .map(|i| anomaly_line(at, i, surfaces[i % 4]))
            .collect();
        fs::write(dir.path().join("active.jsonl"), lines.concat()).unwrap();
        let mut expected: Vec<_> = lines
            .iter()
            .map(|line| {
                let row: Value = serde_json::from_str(line).unwrap();
                project_anomaly(&row, at, query::content_hash(line.as_bytes())).unwrap()
            })
            .collect();
        expected.sort_by(|a, b| b.key.cmp(&a.key));
        assert!(
            expected
                .windows(2)
                .any(|w| w[0].key.id == w[1].key.id && w[0].key.line_hash != w[1].key.line_hash)
        );
        let mut raw = UiAnomaliesQuery {
            window: Some("2h".into()),
            domain: Some("transcript,network".into()),
            level: Some("error,warning".into()),
            surface: Some("desktop,mobile,tablet,other".into()),
            build: Some("cowboy-v1,cowboy-v2".into()),
            code_prefix: Some("transcript.viewport_restore.".into()),
            limit: Some("50".into()),
            ..Default::default()
        };
        let mut seen = vec![];
        let mut pages = 0;
        loop {
            let resolved = raw.resolve(NOW + pages * 120_000, Some("mine")).unwrap();
            assert_eq!(
                (resolved.range().from_ms, resolved.range().to_ms),
                (NOW - 2 * 3_600_000, NOW)
            );
            let report = read_anomalies(
                dir.path(),
                resolved.range().from_ms,
                resolved.range().to_ms,
                Some("mine"),
                resolved.filter(),
            )
            .unwrap();
            let report = report.fit_response(&resolved);
            assert!(serde_json::to_vec(&report).unwrap().len() <= RESPONSE_BYTES);
            let items = report["items"].as_array().unwrap();
            seen.extend(
                items
                    .iter()
                    .map(|row| row["summary"].as_str().unwrap().to_owned()),
            );
            assert_eq!(
                report["resolved_query"]["filters"]["surface"]
                    .as_array()
                    .unwrap()
                    .len(),
                4
            );
            pages += 1;
            if pages == 1 {
                assert!(
                    items.len() < 50,
                    "fixture must hit byte trim before row limit"
                );
                assert!(
                    report["issues"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .any(|issue| issue == "response_budget_exhausted")
                );
                // Rename the segment and append a strictly newer item. The
                // cursor does not refer to an inode, and pins the first range.
                fs::rename(
                    dir.path().join("active.jsonl"),
                    dir.path().join(format!("seg-{at:016}-{at:016}-0001.jsonl")),
                )
                .unwrap();
                fs::write(
                    dir.path().join("active.jsonl"),
                    anomaly_line(NOW + 1, 200, "mobile"),
                )
                .unwrap();
            }
            let Some(cursor) = report["next_cursor"].as_str() else {
                assert_eq!(report["omitted_items"], 0);
                break;
            };
            assert!(cursor.len() <= CURSOR_CHARS);
            assert!(report["omitted_items"].as_u64().unwrap() > 0);
            raw.cursor = Some(cursor.into());
            assert_eq!(
                raw.resolve(NOW + 900_000, Some("other")).err(),
                Some(CURSOR_ERROR)
            );
            let mismatched = UiAnomaliesQuery {
                build: Some("cowboy-v3".into()),
                ..raw.clone()
            };
            assert_eq!(
                mismatched.resolve(NOW + 900_000, Some("mine")).err(),
                Some(CURSOR_ERROR)
            );
            // Equivalent CSV order/duplicates don't change the filter hash.
            raw.surface = Some("other,tablet,mobile,desktop,desktop".into());
            assert!(pages < 10, "page must advance");
        }
        assert!(pages > 2);
        assert_eq!(
            seen,
            expected
                .into_iter()
                .map(|row| row.summary)
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn analytical_ui_anomalies_prune_segments_by_time_not_filename_order() {
        let dir = tempfile::tempdir().unwrap();
        ensure_dir(dir.path()).unwrap();
        let from = NOW - 3_600_000;
        let old = from - 1;
        let future = NOW + MAX_PAST_SKEW_MS + 1;
        for (start, end) in [(old, old), (future, future)] {
            fs::write(
                dir.path()
                    .join(format!("seg-{start:016}-{end:016}-0001.jsonl")),
                b"must not scan this invalid line\n",
            )
            .unwrap();
        }
        let recent = NOW - 1;
        fs::write(
            dir.path()
                .join(format!("seg-{recent:016}-{recent:016}-0001.jsonl")),
            anomaly_line(recent, 1, "tablet"),
        )
        .unwrap();
        let prev = dir.path().join("active.prev.jsonl");
        fs::write(&prev, b"must not scan this invalid line\n").unwrap();
        File::open(&prev)
            .unwrap()
            .set_modified(
                std::time::UNIX_EPOCH
                    + Duration::from_millis((from - MAX_FUTURE_SKEW_MS - 1) as u64),
            )
            .unwrap();
        let report = read_anomalies(
            dir.path(),
            from,
            NOW,
            Some("mine"),
            &UiAnomalyFilter::default(),
        )
        .unwrap();
        assert_eq!(report.segment_count, 4);
        assert_eq!(report.items.len(), 1);
        assert_eq!(report.items[0].surface, "tablet");
        assert!(!report.truncated, "{:?}", report.issues);
    }

    #[test]
    fn analytical_ui_anomalies_fixed_validation_and_no_cursor_on_incomplete_scan() {
        for raw in [
            UiAnomaliesQuery {
                code: Some("draft.anomaly.fixture".into()),
                code_prefix: Some("draft.".into()),
                ..Default::default()
            },
            UiAnomaliesQuery {
                limit: Some("51".into()),
                ..Default::default()
            },
            UiAnomaliesQuery {
                domain: Some("draft,unknown".into()),
                ..Default::default()
            },
            UiAnomaliesQuery {
                level: Some("info".into()),
                ..Default::default()
            },
            UiAnomaliesQuery {
                surface: Some("all,other".into()),
                ..Default::default()
            },
            UiAnomaliesQuery {
                cursor: Some("a".repeat(257)),
                ..Default::default()
            },
        ] {
            assert!(raw.resolve(NOW, None).err().unwrap().len() <= 280);
        }
        let query = UiAnomaliesQuery::default().resolve(NOW, None).unwrap();
        let mut report = UiAnomalyReport::default();
        let at = NOW - 60_000;
        let line = anomaly_line(at, 1, "desktop");
        report.items.push(
            project_anomaly(
                &serde_json::from_str(&line).unwrap(),
                at,
                query::content_hash(line.as_bytes()),
            )
            .unwrap(),
        );
        report.omitted_items = 1;
        report.issue("scan_line_budget_exhausted");
        let view = report.fit_response(&query);
        assert_eq!(view["next_cursor"], Value::Null);
        assert_eq!(view["truncated"], true);
        assert!(
            view["next_hint"]
                .as_str()
                .unwrap()
                .contains("narrow from_ms/to_ms")
        );
    }

    #[test]
    fn stalled_decompressor_pipe_obeys_deadline_and_is_reaped() {
        let mut child = ChildGuard(
            Command::new("sleep")
                .arg("10")
                .stdout(Stdio::piped())
                .spawn()
                .unwrap(),
        );
        let mut pipe = DeadlinePipe {
            stdout: child.0.stdout.take().unwrap(),
            until: Instant::now() + Duration::from_millis(20),
        };
        pipe.nonblocking().unwrap();
        assert_eq!(
            pipe.read(&mut [0; 32]).unwrap_err().kind(),
            io::ErrorKind::TimedOut
        );
        // The same guard is used for all early returns, including byte caps.
        let started = Instant::now();
        drop(child);
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn admits_ui_domains_only() {
        for domain in [
            "transcript",
            "richtext",
            "draft",
            "queue",
            "delivery",
            "network",
        ] {
            assert!(valid_code(&format!("{domain}.event")));
            assert!(!valid_code(&format!("{domain}.")));
            assert!(!valid_code(domain));
        }
        assert!(!valid_code("other.foo"));
    }

    #[tokio::test]
    async fn writes_clio_record_v1_and_sanitizes_fields() {
        let temp = tempfile::tempdir().unwrap();
        #[cfg(unix)]
        fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o750)).unwrap();
        let writer = UiLogWriter::start(temp.path().to_path_buf(), UiLogPolicy::default()).unwrap();

        let mut batch = UiLogBatch {
            batch_id: None,
            principal: None,
            platform: Some("ios".into()),
            surface: Some("mobile".into()),
            build: Some("main-abc123.js".into()),
            events: vec![
                UiLogEvent {
                    ts_ms: Some(chrono::Utc::now().timestamp_millis()),
                    level: Some("warn".into()),
                    code: "transcript.scroll.anomaly.unexpected_jump".into(),
                    trace_id: Some("s:1234abcd".into()),
                    msg: Some("Unexpected jump Authorization: Bearer supersecret".into()),
                    fields: json!({
                        "delta_px": 420,
                        "following": false,
                        "prompt": "must-be-dropped",
                        "clipboard_data": "must-be-dropped",
                        "document_text": "must-be-dropped",
                        "reason": "unexpected_jump",
                        "nested": { "ignored": true }
                    }),
                },
                UiLogEvent {
                    ts_ms: None,
                    level: Some("info".into()),
                    code: "arbitrary.disallowed".into(),
                    trace_id: None,
                    msg: Some("should be rejected".into()),
                    fields: json!({}),
                },
                UiLogEvent {
                    ts_ms: Some(1), // far in the past -> clamped
                    level: Some("debug".into()),
                    code: "richtext.host_swap".into(),
                    trace_id: Some("ed:5678".into()),
                    msg: None,
                    fields: json!({
                        "from": "textarea",
                        "to": "cm6",
                        "caret_before": 12,
                        "caret_after": 12
                    }),
                },
            ],
        };

        for code in [
            "draft.local.persist",
            "queue.mutation",
            "delivery.send.captured",
            "network.load.bootstrap",
        ] {
            batch.events.push(UiLogEvent {
                ts_ms: None,
                level: Some("info".into()),
                code: code.into(),
                trace_id: Some("s:1234abcd".into()),
                msg: None,
                fields: json!({ "doc_len": 12, "prompt": "private", "token": "private" }),
            });
        }
        let admitted = writer.submit("user-principal-1", batch).unwrap();
        assert_eq!(admitted, UiLogAdmission::Accepted(7));
        writer.drain().await;
        assert_eq!(writer.health().pending_bytes(), 0);

        assert!(temp.path().join("policy.json").exists());
        #[cfg(unix)]
        for (path, mode) in [("", 0o700), ("policy.json", 0o600), ("active.jsonl", 0o600)] {
            assert_eq!(
                fs::metadata(temp.path().join(path))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                mode
            );
        }
        let raw = fs::read_to_string(temp.path().join("active.jsonl")).unwrap();
        let lines: Vec<Value> = raw
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(lines.len(), 7);
        assert_eq!(lines[1]["code"], "signals.unknown_code");
        assert_eq!(lines[1]["fields"]["submitted_code"], "arbitrary.disallowed");
        for row in &lines[3..6] {
            assert_eq!(row["fields"]["doc_len"], 12);
            assert!(row["fields"].get("prompt").is_none());
            assert!(row["fields"].get("token").is_none());
        }

        let first = &lines[0];
        assert_eq!(first["service"], "cowboy-web-ui");
        assert_eq!(first["level"], "warning");
        assert_eq!(first["code"], "transcript.scroll.anomaly.unexpected_jump");
        assert_eq!(first["trace_id"], "s:1234abcd");
        assert!(!first["msg"].as_str().unwrap().contains("supersecret"));
        assert_eq!(first["fields"]["platform"], "ios");
        assert_eq!(first["fields"]["surface"], "mobile");
        assert_eq!(first["fields"]["build"], "main-abc123.js");
        assert_eq!(first["fields"]["delta_px"], 420);
        assert_eq!(first["fields"]["following"], false);
        assert!(first["fields"].get("prompt").is_none());
        assert!(first["fields"].get("clipboard_data").is_none());
        assert!(first["fields"].get("document_text").is_none());
        assert!(first["fields"].get("nested").is_none());

        let second = &lines[2];
        assert_eq!(second["code"], "richtext.host_swap");
        assert_eq!(second["level"], "debug");
        assert!(
            second["ts_ms"].as_i64().unwrap()
                > chrono::Utc::now().timestamp_millis() - MAX_PAST_SKEW_MS - 5000
        );
    }

    #[tokio::test]
    async fn unknown_codes_are_retained_with_submitted_code_and_batches_dedupe() {
        let dir = tempfile::tempdir().unwrap();
        let writer = UiLogWriter::start(dir.path().into(), UiLogPolicy::default()).unwrap();
        let raw = serde_json::json!({
            "batch_id":"immutable-retry","principal":"owner-a",
            "events":[{"code":"network.future_failure","msg":"private error body","fields":{"token":"private"}}]
        });
        let submit = |principal: &str, body: &Value| {
            writer.submit(principal, serde_json::from_value(body.clone()).unwrap())
        };
        assert_eq!(
            submit("owner-a", &raw).unwrap(),
            UiLogAdmission::Accepted(1)
        );
        assert_eq!(submit("owner-a", &raw).unwrap(), UiLogAdmission::Duplicate);
        let mut changed = raw.clone();
        changed["events"][0]["code"] = "network.other".into();
        assert!(submit("owner-a", &changed).is_err());
        assert_eq!(submit("owner-b", &raw), Err("UI batch principal changed"));
        let mut other = raw.clone();
        other["principal"] = "owner-b".into();
        assert_eq!(
            submit("owner-b", &other).unwrap(),
            UiLogAdmission::Accepted(1)
        );
        writer.drain().await;
        let rows = fs::read_to_string(dir.path().join("active.jsonl")).unwrap();
        assert_eq!(rows.lines().count(), 2);
        assert_eq!(writer.health().duplicate_batches(), 1);
        assert!(!rows.contains("private"));
        for line in rows.lines() {
            let row: Value = serde_json::from_str(line).unwrap();
            assert_eq!(row["code"], "signals.unknown_code");
            assert_eq!(row["fields"]["submitted_code"], "network.future_failure");
            assert_eq!(row["level"], "warning");
        }
    }

    #[test]
    fn legacy_rotation_keeps_one_backup_and_prunes_expired_data() {
        let dir = tempfile::tempdir().unwrap();
        let active = dir.path().join("active.jsonl");
        let backup = dir.path().join("active.prev.jsonl");
        let policy = UiLogPolicy {
            segment_bytes: 4,
            ..UiLogPolicy::default()
        };
        fs::write(&backup, b"older").unwrap();
        fs::write(&active, b"newer").unwrap();
        assert!(maintain_store(dir.path(), &policy));
        assert!(!active.exists());
        assert_eq!(fs::read(&backup).unwrap(), b"newer");

        File::options()
            .write(true)
            .open(&backup)
            .unwrap()
            .set_modified(std::time::SystemTime::UNIX_EPOCH)
            .unwrap();
        assert!(maintain_store(dir.path(), &policy));
        assert!(!backup.exists());
    }

    #[test]
    fn disabled_writer_drops_silently() {
        let writer = UiLogWriter::disabled();
        let batch = UiLogBatch {
            batch_id: None,
            principal: None,
            platform: None,
            surface: None,
            build: None,
            events: vec![UiLogEvent {
                ts_ms: None,
                level: None,
                code: "transcript.scroll.gesture".into(),
                trace_id: None,
                msg: None,
                fields: json!({}),
            }],
        };
        assert_eq!(
            writer.submit("user-1", batch).unwrap(),
            UiLogAdmission::Dropped
        );
        assert_eq!(writer.health().dropped_batches(), 1);
    }

    #[test]
    fn rejects_empty_or_oversized_batches() {
        let writer = UiLogWriter::disabled();
        let empty = UiLogBatch {
            batch_id: None,
            principal: None,
            platform: None,
            surface: None,
            build: None,
            events: vec![],
        };
        assert!(writer.submit("user-1", empty).is_err());

        let too_many = UiLogBatch {
            batch_id: None,
            principal: None,
            platform: None,
            surface: None,
            build: None,
            events: (0..=MAX_EVENTS_PER_BATCH)
                .map(|_| UiLogEvent {
                    ts_ms: None,
                    level: None,
                    code: "richtext.edit".into(),
                    trace_id: None,
                    msg: None,
                    fields: json!({}),
                })
                .collect(),
        };
        assert!(writer.submit("user-1", too_many).is_err());
    }
}
