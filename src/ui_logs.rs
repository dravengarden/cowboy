//! Low-priority, best-effort client UI diagnostic log ingestion stored in
//! Clio `LogFs` (`record-v1`) format.
//!
//! Kept strictly separate from the core OTLP/SQLite observability pipeline so
//! high-detail frontend interaction traces (Transcript scroll, RichText
//! composer) never contend with critical error logs, SQLite locks, or core
//! retention budgets. Occasional drops under backpressure are intentional.

use crate::observability::redact_message;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest as _, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::Write as _;
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt as _, OpenOptionsExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;
use tokio::sync::{mpsc, watch};

pub const MAX_BODY_BYTES: usize = 64 * 1024;
pub const MAX_EVENTS_PER_BATCH: usize = 64;
const MAX_PENDING_BATCHES: usize = 128;
const MAX_PENDING_BYTES: usize = 4 * 1024 * 1024;
const MAX_FIELDS: usize = 40;
const MAX_MSG_BYTES: usize = 256;
const MAX_FIELD_STRING_BYTES: usize = 160;
const SERVICE_NAME: &str = "cowboy-web-ui";
const MAINTENANCE_INTERVAL: Duration = Duration::from_secs(600);
const MAX_FUTURE_SKEW_MS: i64 = 5 * 60 * 1000;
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
    accepted_events: AtomicU64,
    dropped_batches: AtomicU64,
    write_failures: AtomicU64,
    maintenance_runs: AtomicU64,
    maintenance_failures: AtomicU64,
    pending_bytes: AtomicUsize,
}

impl UiLogHealth {
    pub fn accepted_batches(&self) -> u64 {
        self.accepted_batches.load(Ordering::Relaxed)
    }
    pub fn accepted_events(&self) -> u64 {
        self.accepted_events.load(Ordering::Relaxed)
    }
    pub fn dropped_batches(&self) -> u64 {
        self.dropped_batches.load(Ordering::Relaxed)
    }
    pub fn write_failures(&self) -> u64 {
        self.write_failures.load(Ordering::Relaxed)
    }
    pub fn pending_bytes(&self) -> usize {
        self.pending_bytes.load(Ordering::Relaxed)
    }
}

#[derive(Debug, Deserialize)]
pub struct UiLogBatch {
    #[serde(default)]
    pub platform: Option<String>,
    #[serde(default)]
    pub surface: Option<String>,
    #[serde(default)]
    pub build: Option<String>,
    pub events: Vec<UiLogEvent>,
}

#[derive(Debug, Deserialize)]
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
    Dropped,
}

#[derive(Clone)]
pub struct UiLogWriter {
    tx: Option<mpsc::Sender<Vec<u8>>>,
    health: Arc<UiLogHealth>,
    shutdown: Arc<watch::Sender<bool>>,
    done: Arc<tokio::sync::Mutex<Option<tokio::task::JoinHandle<()>>>>,
    seq: Arc<AtomicU64>,
}

impl UiLogWriter {
    /// No-op writer for tests or configurations without a data directory.
    pub fn disabled() -> Self {
        let (shutdown, _) = watch::channel(false);
        Self {
            tx: None,
            health: Arc::new(UiLogHealth::default()),
            shutdown: Arc::new(shutdown),
            done: Arc::new(tokio::sync::Mutex::new(None)),
            seq: Arc::new(AtomicU64::new(1)),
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
            dir,
            policy,
            rx,
            Arc::clone(&health),
            shutdown_rx,
        ));
        Ok(Self {
            tx: Some(tx),
            health,
            shutdown: Arc::new(shutdown_tx),
            done: Arc::new(tokio::sync::Mutex::new(Some(handle))),
            seq: Arc::new(AtomicU64::new(1)),
        })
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
            return Err("invalid UI log batch size");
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
                let d = dir.clone();
                let p = policy.clone();
                let ok = tokio::task::spawn_blocking(move || maintain_store(&d, &p))
                    .await
                    .unwrap_or(false);
                health.maintenance_runs.fetch_add(1, Ordering::Relaxed);
                if !ok {
                    health.maintenance_failures.fetch_add(1, Ordering::Relaxed);
                }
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
                    let d = dir.clone();
                    let p = policy.clone();
                    let ok = tokio::task::spawn_blocking(move || maintain_store(&d, &p))
                        .await
                        .unwrap_or(false);
                    health.maintenance_runs.fetch_add(1, Ordering::Relaxed);
                    if !ok {
                        health.maintenance_failures.fetch_add(1, Ordering::Relaxed);
                    }
                    active_bytes = fs::metadata(&active_path).map(|m| m.len()).unwrap_or(0);
                }
            }
            Err(_) => {
                health.write_failures.fetch_add(1, Ordering::Relaxed);
            }
        }
    }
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
    [
        "transcript.",
        "richtext.",
        "draft.",
        "queue.",
        "delivery.",
        "network.",
    ]
    .iter()
    .any(|prefix| code.starts_with(*prefix) && code.len() > prefix.len())
        && code.len() <= 96
        && code
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn valid_token(value: &str, max_len: usize) -> bool {
    !value.is_empty()
        && value.len() <= max_len
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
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

fn format_record_v1(
    event: &UiLogEvent,
    now_ms: i64,
    owner_hash: &str,
    platform: &str,
    surface: &str,
    build: &str,
    seq: u64,
) -> Option<String> {
    if !valid_code(&event.code) {
        return None;
    }
    let ts_ms = event
        .ts_ms
        .unwrap_or(now_ms)
        .clamp(now_ms - MAX_PAST_SKEW_MS, now_ms + MAX_FUTURE_SKEW_MS);
    let ts_ms_u64 = u64::try_from(ts_ms.max(0)).unwrap_or(0);
    let level = normalize_level(event.level.as_deref());
    let trace_id = event
        .trace_id
        .as_deref()
        .filter(|t| valid_token(t, 64))
        .map(str::to_owned);
    let msg = event
        .msg
        .as_deref()
        .map(|m| truncate_utf8(&redact_message(m), MAX_MSG_BYTES).to_owned())
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| event.code.clone());

    let mut fields = Map::new();
    fields.insert("platform".into(), Value::String(platform.into()));
    fields.insert("surface".into(), Value::String(surface.into()));
    fields.insert("build".into(), Value::String(build.into()));
    fields.insert("owner".into(), Value::String(owner_hash.into()));

    if let Some(obj) = event.fields.as_object() {
        let mut added = 0usize;
        for (key, value) in obj {
            if added >= MAX_FIELDS {
                break;
            }
            if matches!(key.as_str(), "platform" | "surface" | "build" | "owner") {
                continue;
            }
            if !valid_token(key, 64) || sensitive_field_key(key) {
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
    record.insert("code".into(), Value::String(event.code.clone()));
    if let Some(tid) = trace_id {
        record.insert("trace_id".into(), Value::String(tid));
    }
    record.insert("msg".into(), Value::String(msg));
    record.insert("fields".into(), Value::Object(fields));

    serde_json::to_string(&Value::Object(record)).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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
            platform: Some("ios".into()),
            surface: Some("mobile".into()),
            build: Some("main-abc123.js".into()),
            events: vec![
                UiLogEvent {
                    ts_ms: Some(chrono::Utc::now().timestamp_millis()),
                    level: Some("warn".into()),
                    code: "transcript.scroll.anomaly".into(),
                    trace_id: Some("s:1234abcd".into()),
                    msg: Some("Unexpected jump Authorization: Bearer supersecret".into()),
                    fields: json!({
                        "delta_px": 420,
                        "stick": false,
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

        for domain in ["draft", "queue", "delivery", "network"] {
            batch.events.push(UiLogEvent {
                ts_ms: None,
                level: Some("info".into()),
                code: format!("{domain}.event"),
                trace_id: Some("s:1234abcd".into()),
                msg: None,
                fields: json!({ "doc_len": 12, "prompt": "private", "token": "private" }),
            });
        }
        let admitted = writer.submit("user-principal-1", batch).unwrap();
        assert_eq!(admitted, UiLogAdmission::Accepted(6));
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
        assert_eq!(lines.len(), 6);
        for row in &lines[2..] {
            assert_eq!(row["fields"]["doc_len"], 12);
            assert!(row["fields"].get("prompt").is_none());
            assert!(row["fields"].get("token").is_none());
        }

        let first = &lines[0];
        assert_eq!(first["service"], "cowboy-web-ui");
        assert_eq!(first["level"], "warning");
        assert_eq!(first["code"], "transcript.scroll.anomaly");
        assert_eq!(first["trace_id"], "s:1234abcd");
        assert!(!first["msg"].as_str().unwrap().contains("supersecret"));
        assert_eq!(first["fields"]["platform"], "ios");
        assert_eq!(first["fields"]["surface"], "mobile");
        assert_eq!(first["fields"]["build"], "main-abc123.js");
        assert_eq!(first["fields"]["delta_px"], 420);
        assert_eq!(first["fields"]["stick"], false);
        assert!(first["fields"].get("prompt").is_none());
        assert!(first["fields"].get("clipboard_data").is_none());
        assert!(first["fields"].get("document_text").is_none());
        assert!(first["fields"].get("nested").is_none());

        let second = &lines[1];
        assert_eq!(second["code"], "richtext.host_swap");
        assert_eq!(second["level"], "debug");
        assert!(
            second["ts_ms"].as_i64().unwrap()
                > chrono::Utc::now().timestamp_millis() - MAX_PAST_SKEW_MS - 5000
        );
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
            platform: None,
            surface: None,
            build: None,
            events: vec![],
        };
        assert!(writer.submit("user-1", empty).is_err());

        let too_many = UiLogBatch {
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
