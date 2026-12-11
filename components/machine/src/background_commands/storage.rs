//! Owner-bound SHA-256 `Namespace` storage, crash-safe `renameat2(RENAME_NOREPLACE)`
//! claims, single-writer manifests/results (`schema: 1`), and bounded `256 KiB`
//! head+tail output spooling with lossy UTF-8 / NUL-stripped sanitization.

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};

use anyhow::{Context as _, Result, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use super::raw;
use crate::failure_signals::{observe, observe_io, observed};
use crate::machine_protocol::background_command::{
    MAX_OUTPUT_BYTES, TerminalReport, TerminalStatus, valid_command_id,
};
use signal_codes::SignalCode;

/// Current durable schema version for specs, manifests, results, and claims.
pub const SCHEMA_VERSION: u32 = 1;
/// Head portion of the 256 KiB retained output buffer (64 KiB).
pub const OUTPUT_HEAD_BYTES: usize = 64 * 1024;
/// Tail portion of the 256 KiB retained output buffer (192 KiB).
pub const OUTPUT_TAIL_BYTES: usize = MAX_OUTPUT_BYTES - OUTPUT_HEAD_BYTES;
/// Maximum preview/tail string embedded in wire `TerminalReport` (32 KiB).
pub const REPORT_TAIL_BYTES: usize = 32 * 1024;
/// Total disk spool cap for `output/*.out` files before evicting oldest terminal `.out` files.
pub const MAX_SPOOL_BYTES: u64 = 128 * 1024 * 1024;
/// Post-terminal age before `.out` payload may be evicted (24 hours).
pub const OUTPUT_EVICT_AGE_MS: i64 = 24 * 60 * 60 * 1000;
/// Retention window before purged or tombstoned claim files are pruned (7 days).
pub const CLAIM_RETENTION_MS: i64 = 7 * 24 * 60 * 60 * 1000;

/// Sanitize arbitrary command output or OS text into PostgreSQL-safe UTF-8
/// (lossy UTF-8 decoding + NUL stripping matching `store.rs:400,426`).
#[must_use]
pub fn sanitize_bytes(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    if text.contains('\0') {
        text.replace('\0', "")
    } else {
        text.into_owned()
    }
}

#[must_use]
pub fn sanitize_str(text: &str) -> String {
    if text.contains('\0') {
        text.replace('\0', "")
    } else {
        text.to_owned()
    }
}

/// Truncate a UTF-8 string cleanly at a char boundary to at most `max_bytes`,
/// keeping the suffix (tail) when `keep_tail` is true.
#[must_use]
pub fn bound_utf8(text: &str, max_bytes: usize, keep_tail: bool) -> String {
    if text.len() <= max_bytes {
        return text.to_owned();
    }
    if keep_tail {
        let mut start = text.len() - max_bytes;
        while start < text.len() && !text.is_char_boundary(start) {
            start += 1;
        }
        text[start..].to_owned()
    } else {
        let mut end = max_bytes;
        while end > 0 && !text.is_char_boundary(end) {
            end -= 1;
        }
        text[..end].to_owned()
    }
}

/// Bounded 256 KiB head+tail byte accumulator (`64 KiB` head + `192 KiB` tail).
#[derive(Debug, Default)]
pub struct BoundedOutput {
    head: Vec<u8>,
    tail: std::collections::VecDeque<u8>,
    total_bytes: u64,
    truncated: bool,
}

impl BoundedOutput {
    pub fn push(&mut self, chunk: &[u8]) {
        if chunk.is_empty() {
            return;
        }
        self.total_bytes = self.total_bytes.saturating_add(chunk.len() as u64);
        let mut remaining = chunk;
        if self.head.len() < OUTPUT_HEAD_BYTES {
            let take = (OUTPUT_HEAD_BYTES - self.head.len()).min(remaining.len());
            self.head.extend_from_slice(&remaining[..take]);
            remaining = &remaining[take..];
        }
        if remaining.is_empty() {
            return;
        }
        if remaining.len() >= OUTPUT_TAIL_BYTES {
            self.truncated = true;
            self.tail.clear();
            let start = remaining.len() - OUTPUT_TAIL_BYTES;
            self.tail.extend(&remaining[start..]);
            return;
        }
        let overflow = (self.tail.len() + remaining.len()).saturating_sub(OUTPUT_TAIL_BYTES);
        if overflow > 0 {
            self.truncated = true;
            self.tail.drain(..overflow);
        }
        self.tail.extend(remaining);
    }

    #[must_use]
    pub fn total_bytes(&self) -> u64 {
        self.total_bytes
    }

    #[must_use]
    pub fn truncated(&self) -> bool {
        self.truncated
    }

    /// Materialize the bounded sanitized output string (inserting a concise
    /// truncation marker between head and tail when truncated).
    #[must_use]
    pub fn render(&self) -> String {
        if !self.truncated {
            let mut all = Vec::with_capacity(self.head.len() + self.tail.len());
            all.extend_from_slice(&self.head);
            all.extend(self.tail.iter().copied());
            return sanitize_bytes(&all);
        }
        let head = sanitize_bytes(&self.head);
        let tail_bytes: Vec<u8> = self.tail.iter().copied().collect();
        let tail = sanitize_bytes(&tail_bytes);
        let omitted = self
            .total_bytes
            .saturating_sub((self.head.len() + self.tail.len()) as u64);
        format!("{head}\n...[truncated {omitted} bytes]...\n{tail}")
    }

    #[must_use]
    pub fn tail_preview(&self) -> String {
        bound_utf8(&self.render(), REPORT_TAIL_BYTES, true)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OwnerRecord {
    pub schema: u32,
    pub service_id: String,
    pub machine_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClaimKind {
    Started,
    Tombstone,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClaimFile {
    pub schema: u32,
    pub kind: ClaimKind,
    pub at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub purged_at_ms: Option<i64>,
}

/// Extra host directory bind-mounted read-only (`MS_RDONLY | MS_NOSUID |
/// MS_NODEV | MS_NOEXEC`) inside private `/tmp` after Stage 1 masks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExtraRoMount {
    pub host_dir: PathBuf,
    pub target_dir: PathBuf,
}

/// Immutable input specification written by `Manager` and read by `--bg-runner`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RunnerSpecV1 {
    pub schema: u32,
    pub command_id: String,
    pub session_id: String,
    pub account_id: String,
    pub workspace_root: PathBuf,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_path: Option<PathBuf>,
    pub cwd: PathBuf,
    pub shell: PathBuf,
    pub command: String,
    pub environment: BTreeMap<String, String>,
    pub deadline_ms: i64,
    pub state_dir: PathBuf,
    pub machine_tmpdir: PathBuf,
    pub gate_slots_dir: PathBuf,
    pub external_sockets: Vec<PathBuf>,
    pub output_path: PathBuf,
    pub result_path: PathBuf,
    /// Optional explicit delegated cgroup root for non-systemd unit tests.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test_cgroup_root: Option<PathBuf>,
    /// Optional extra read-only directory bind mounts (Stage 4 `/tmp/cowboy-wf/{inputs,bridge,lease}`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extra_ro_mounts: Vec<ExtraRoMount>,
    /// Optional explicit argv passed directly to `execve(shell, argv, envp)` instead of `[shell, "-c", command]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub argv_override: Option<Vec<String>>,
    /// Optional host-side lease deadline file (epoch ms) checked inside the unit supervisor.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lease_file: Option<PathBuf>,
}

/// Single-writer terminal result written atomically by `--bg-runner` and
/// imported into `ManifestV1` by `Manager`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RunnerResultV1 {
    pub schema: u32,
    pub command_id: String,
    pub session_id: String,
    pub status: TerminalStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub cleanup_confirmed: bool,
    pub output_tail: String,
    pub output_total_bytes: u64,
    pub output_truncated: bool,
    pub finished_at_ms: i64,
}

impl RunnerResultV1 {
    #[must_use]
    pub fn into_report(self) -> TerminalReport {
        TerminalReport {
            command_id: self.command_id,
            session_id: self.session_id,
            status: self.status,
            exit_code: self.exit_code,
            reason: self.reason.map(|r| sanitize_str(&r)),
            cleanup_confirmed: self.cleanup_confirmed,
            output_tail: sanitize_str(&self.output_tail),
            output_total_bytes: self.output_total_bytes,
            output_truncated: self.output_truncated,
            finished_at_ms: self.finished_at_ms,
        }
    }
}

/// Durable job manifest owned exclusively by `Manager`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestV1 {
    pub schema: u32,
    pub command_id: String,
    pub session_id: String,
    pub account_id: String,
    pub unit_name: String,
    pub created_at_ms: i64,
    pub started_at_ms: i64,
    pub deadline_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal: Option<TerminalReport>,
    #[serde(default)]
    pub output_evicted: bool,
}

/// Owner-bound SHA-256 `Namespace` storage directory on Target Machine.
#[derive(Debug, Clone)]
pub struct NamespaceStore {
    root: PathBuf,
    ns_tag: String,
    claims_dir: PathBuf,
    specs_dir: PathBuf,
    manifests_dir: PathBuf,
    results_dir: PathBuf,
    output_dir: PathBuf,
}

impl NamespaceStore {
    /// Open or initialize `state_dir/bg-commands/<sha256(service_id, machine_id)>/`.
    /// Never interpolates raw `service_id` into paths (`execution.rs:198-206`).
    pub fn open(state_dir: &Path, service_id: &str, machine_id: &str) -> Result<Self> {
        let mut hasher = Sha256::new();
        hasher.update(service_id.as_bytes());
        hasher.update(b"\0");
        hasher.update(machine_id.as_bytes());
        let digest = format!("{:x}", hasher.finalize());
        let ns_tag = digest[..8].to_owned();
        let root = state_dir.join("bg-commands").join(digest);
        let claims_dir = root.join("claims");
        let specs_dir = root.join("specs");
        let manifests_dir = root.join("manifests");
        let results_dir = root.join("results");
        let output_dir = root.join("output");
        for dir in [
            &root,
            &claims_dir,
            &specs_dir,
            &manifests_dir,
            &results_dir,
            &output_dir,
        ] {
            ensure_private_dir(dir)?;
        }
        let owner_path = root.join("owner.json");
        let expected = OwnerRecord {
            schema: SCHEMA_VERSION,
            service_id: service_id.to_owned(),
            machine_id: machine_id.to_owned(),
        };
        if owner_path.exists() {
            let bytes = fs::read(&owner_path).context("reading bg-commands owner.json")?;
            let existing: OwnerRecord =
                serde_json::from_slice(&bytes).context("parsing bg-commands owner.json")?;
            ensure!(
                existing.service_id == expected.service_id
                    && existing.machine_id == expected.machine_id,
                "bg-commands namespace owner mismatch"
            );
        } else {
            write_atomic_json(&owner_path, &expected)?;
        }
        Ok(Self {
            root,
            ns_tag,
            claims_dir,
            specs_dir,
            manifests_dir,
            results_dir,
            output_dir,
        })
    }

    /// Short 8-hex namespace tag embedded in systemd unit names to isolate
    /// namespaces sharing one host user manager.
    #[must_use]
    pub fn namespace_tag(&self) -> &str {
        &self.ns_tag
    }

    pub fn verified_path(&self, command_id: &str) -> Result<PathBuf> {
        ensure!(valid_command_id(command_id), "invalid command_id");
        Ok(self.results_dir.join(format!("{command_id}.verified")))
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn spec_path(&self, command_id: &str) -> Result<PathBuf> {
        ensure!(valid_command_id(command_id), "invalid command_id");
        Ok(self.specs_dir.join(format!("{command_id}.json")))
    }

    pub fn manifest_path(&self, command_id: &str) -> Result<PathBuf> {
        ensure!(valid_command_id(command_id), "invalid command_id");
        Ok(self.manifests_dir.join(format!("{command_id}.json")))
    }

    pub fn result_path(&self, command_id: &str) -> Result<PathBuf> {
        ensure!(valid_command_id(command_id), "invalid command_id");
        Ok(self.results_dir.join(format!("{command_id}.json")))
    }

    pub fn output_path(&self, command_id: &str) -> Result<PathBuf> {
        ensure!(valid_command_id(command_id), "invalid command_id");
        Ok(self.output_dir.join(format!("{command_id}.out")))
    }

    fn claim_path(&self, command_id: &str) -> Result<PathBuf> {
        ensure!(valid_command_id(command_id), "invalid command_id");
        Ok(self.claims_dir.join(format!("{command_id}.claim")))
    }

    /// Atomically claim `command_id` with `kind` via staged temp + `fsync` +
    /// `renameat2(RENAME_NOREPLACE)`. Returns `Ok(Ok(()))` if this call won the
    /// claim, or `Ok(Err(existing))` if a prior claim already existed.
    pub fn try_claim(
        &self,
        command_id: &str,
        kind: ClaimKind,
        now_ms: i64,
    ) -> Result<std::result::Result<(), ClaimFile>> {
        let dst = self.claim_path(command_id)?;
        let tmp = self
            .claims_dir
            .join(format!(".tmp-{}-{}", command_id, uuid::Uuid::new_v4()));
        let claim = ClaimFile {
            schema: SCHEMA_VERSION,
            kind,
            at_ms: now_ms,
            purged_at_ms: None,
        };
        write_file_0600_fsync(&tmp, &serde_json::to_vec(&claim)?)?;
        match raw::rename_noreplace(&tmp, &dst) {
            Ok(()) => {
                fsync_dir(&self.claims_dir)?;
                Ok(Ok(()))
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                let _ = fs::remove_file(&tmp);
                let existing = self.read_claim(command_id)?;
                Ok(Err(existing))
            }
            Err(err) => {
                let _ = fs::remove_file(&tmp);
                Err(err).context("renameat2 RENAME_NOREPLACE claim")
            }
        }
    }

    pub fn read_claim(&self, command_id: &str) -> Result<ClaimFile> {
        let path = self.claim_path(command_id)?;
        let bytes = fs::read(&path).context("reading bg-command claim")?;
        let claim: ClaimFile =
            serde_json::from_slice(&bytes).context("parsing bg-command claim")?;
        ensure!(claim.schema == SCHEMA_VERSION, "unsupported claim schema");
        Ok(claim)
    }

    pub fn write_spec(&self, spec: &RunnerSpecV1) -> Result<PathBuf> {
        let path = self.spec_path(&spec.command_id)?;
        write_atomic_json(&path, spec)?;
        Ok(path)
    }

    pub fn write_manifest(&self, manifest: &ManifestV1) -> Result<()> {
        let path = self.manifest_path(&manifest.command_id)?;
        write_atomic_json(&path, manifest)
    }

    pub fn read_manifest(&self, command_id: &str) -> Result<Option<ManifestV1>> {
        let path = self.manifest_path(command_id)?;
        if !path.exists() {
            return Ok(None);
        }
        let bytes = fs::read(&path).context("reading bg-command manifest")?;
        let manifest: ManifestV1 =
            serde_json::from_slice(&bytes).context("parsing bg-command manifest")?;
        ensure!(
            manifest.schema == SCHEMA_VERSION,
            "unsupported manifest schema {}",
            manifest.schema
        );
        Ok(Some(manifest))
    }

    pub fn read_runner_result(&self, command_id: &str) -> Result<Option<RunnerResultV1>> {
        let path = self.result_path(command_id)?;
        if !path.exists() {
            return Ok(None);
        }
        let bytes = fs::read(&path).context("reading bg-runner result")?;
        let result: RunnerResultV1 =
            serde_json::from_slice(&bytes).context("parsing bg-runner result")?;
        ensure!(
            result.schema == SCHEMA_VERSION,
            "unsupported runner result schema {}",
            result.schema
        );
        Ok(Some(result))
    }

    /// List all stored manifest command IDs in this namespace.
    pub fn list_manifest_ids(&self) -> Result<Vec<String>> {
        let mut ids = Vec::new();
        for entry in fs::read_dir(&self.manifests_dir)? {
            let entry = entry?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            let Some(id) = name.strip_suffix(".json") else {
                continue;
            };
            if valid_command_id(id) {
                ids.push(id.to_owned());
            }
        }
        ids.sort();
        Ok(ids)
    }

    /// Read a bounded slice from `output/<command_id>.out`.
    pub fn read_output_slice(
        &self,
        command_id: &str,
        offset: u64,
        max_bytes: usize,
    ) -> Result<(String, u64)> {
        let (output, len, _) = self.read_output_slice_cursor(command_id, offset, max_bytes)?;
        Ok((output, len))
    }

    pub(super) fn read_output_slice_cursor(
        &self,
        command_id: &str,
        offset: u64,
        max_bytes: usize,
    ) -> Result<(String, u64, u64)> {
        let path = self.output_path(command_id)?;
        if !path.exists() {
            return Ok((String::new(), 0, offset));
        }
        let mut file = File::open(&path).context("opening bg-command output")?;
        let len = file.metadata()?.len();
        if offset >= len || max_bytes == 0 {
            return Ok((String::new(), len, offset));
        }
        io::Seek::seek(&mut file, io::SeekFrom::Start(offset))?;
        let to_read = usize::try_from(len - offset)
            .unwrap_or(max_bytes)
            .min(max_bytes);
        let mut buf = vec![0u8; to_read];
        let mut read = 0;
        while read < to_read {
            let n = file.read(&mut buf[read..])?;
            if n == 0 {
                break;
            }
            read += n;
        }
        buf.truncate(read);
        Ok((
            sanitize_bytes(&buf),
            len,
            offset.saturating_add(read as u64),
        ))
    }

    /// Purge a Controller-confirmed terminal command: remove spec, manifest,
    /// result, and output, and stamp `purged_at_ms` on its claim for 7-day GC.
    pub fn purge(&self, command_id: &str, now_ms: i64) -> Result<()> {
        for path in [
            self.spec_path(command_id)?,
            self.manifest_path(command_id)?,
            self.result_path(command_id)?,
            self.verified_path(command_id)?,
            self.output_path(command_id)?,
        ] {
            if path.exists() {
                observe_io(
                    fs::remove_file(path),
                    SignalCode::CowboyBackgroundCommandPersistenceFailed,
                    "purge_remove",
                );
            }
        }
        let claim_path = self.claim_path(command_id)?;
        if claim_path.exists()
            && let Ok(mut claim) = observed(
                self.read_claim(command_id),
                SignalCode::CowboyBackgroundCommandPersistenceFailed,
                "purge_read_claim",
            )
        {
            claim.purged_at_ms = Some(now_ms);
            observe(
                write_atomic_json(&claim_path, &claim),
                SignalCode::CowboyBackgroundCommandPersistenceFailed,
                "purge_claim",
            );
        }
        Ok(())
    }

    /// Evict old `.out` files under disk pressure (`MAX_SPOOL_BYTES` or
    /// `OUTPUT_EVICT_AGE_MS`) while NEVER deleting terminal manifests until
    /// `purge()`, and prune claim files older than `CLAIM_RETENTION_MS`.
    pub fn gc(&self, now_ms: i64) -> Result<()> {
        let mut terminal_outputs: Vec<(String, i64, u64, PathBuf)> = Vec::new();
        let mut total_spool: u64 = 0;
        for id in self.list_manifest_ids()? {
            let Ok(Some(manifest)) = observed(
                self.read_manifest(&id),
                SignalCode::CowboyBackgroundCommandPersistenceFailed,
                "gc_read_manifest",
            ) else {
                continue;
            };
            let out_path = self.output_path(&id)?;
            let Ok(meta) = fs::metadata(&out_path) else {
                continue;
            };
            let size = meta.len();
            total_spool = total_spool.saturating_add(size);
            if let Some(term) = &manifest.terminal {
                terminal_outputs.push((id, term.finished_at_ms, size, out_path));
            }
        }
        // Sort oldest terminal jobs first.
        terminal_outputs.sort_by_key(|(_, finished_at, _, _)| *finished_at);
        for (id, finished_at, size, out_path) in terminal_outputs {
            let expired = now_ms.saturating_sub(finished_at) >= OUTPUT_EVICT_AGE_MS;
            if !expired && total_spool <= MAX_SPOOL_BYTES {
                break;
            }
            if fs::remove_file(&out_path)
                .inspect_err(|error| {
                    signal_codes::record_failure(
                        SignalCode::CowboyBackgroundCommandPersistenceFailed,
                        "gc_output",
                        &signal_codes::io_cause(error),
                    )
                })
                .is_ok()
            {
                total_spool = total_spool.saturating_sub(size);
                if let Ok(Some(mut manifest)) = observed(
                    self.read_manifest(&id),
                    SignalCode::CowboyBackgroundCommandPersistenceFailed,
                    "gc_read_manifest",
                ) {
                    manifest.output_evicted = true;
                    observe(
                        self.write_manifest(&manifest),
                        SignalCode::CowboyBackgroundCommandPersistenceFailed,
                        "gc_manifest",
                    );
                }
            }
        }
        // Sweep claims older than 7 days (tombstones or purged started claims).
        for entry in fs::read_dir(&self.claims_dir)? {
            let Ok(entry) = entry else { continue };
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if !name.ends_with(".claim") {
                continue;
            }
            let Ok(bytes) = fs::read(entry.path()) else {
                continue;
            };
            let Ok(claim) = serde_json::from_slice::<ClaimFile>(&bytes) else {
                continue;
            };
            let gc_anchor = match claim.kind {
                ClaimKind::Tombstone => Some(claim.at_ms),
                ClaimKind::Started => claim.purged_at_ms,
            };
            if gc_anchor.is_some_and(|at| now_ms.saturating_sub(at) >= CLAIM_RETENTION_MS) {
                observe_io(
                    fs::remove_file(entry.path()),
                    SignalCode::CowboyBackgroundCommandPersistenceFailed,
                    "gc_claim",
                );
            }
        }
        Ok(())
    }
}

pub fn ensure_private_dir(path: &Path) -> Result<()> {
    fs::create_dir_all(path).with_context(|| format!("creating {}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
            .with_context(|| format!("chmod 0700 {}", path.display()))?;
    }
    Ok(())
}

pub fn write_atomic_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let bytes = serde_json::to_vec(value)?;
    write_atomic_bytes(path, &bytes)
}

pub fn write_atomic_bytes(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| anyhow::anyhow!("path {} has no parent", path.display()))?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = parent.join(format!(".tmp-{name}-{}", uuid::Uuid::new_v4()));
    write_file_0600_fsync(&tmp, bytes)?;
    fs::rename(&tmp, path).with_context(|| format!("renaming to {}", path.display()))?;
    fsync_dir(parent)?;
    Ok(())
}

fn write_file_0600_fsync(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut opts = OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        opts.mode(0o600);
    }
    let mut file = opts
        .open(path)
        .with_context(|| format!("creating {}", path.display()))?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

fn fsync_dir(dir: &Path) -> Result<()> {
    File::open(dir)
        .and_then(|f| f.sync_all())
        .with_context(|| format!("fsyncing directory {}", dir.display()))
}
