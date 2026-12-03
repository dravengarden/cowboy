//! Owner-bound SHA-256 namespace storage, atomic claims/tombstones, read-only
//! workflow input bundles, in-unit relative lease files, and short `/run/user/<uid>/cw/<wf_short>`
//! bridge directories for Stage 4 Target-hosted workflows.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context as _, Result, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use crate::background_commands::raw;
use crate::background_commands::storage::{
    SCHEMA_VERSION, ensure_private_dir, write_atomic_bytes, write_atomic_json,
};
use crate::machine_protocol::workflow::{TerminalReport, valid_workflow_id};

pub const RUNTIME_PY: &str = include_str!("runtime.py");

/// Container-side mount points inside private `/tmp`.
pub const CONTAINER_INPUTS_DIR: &str = "/tmp/cowboy-wf/inputs";
pub const CONTAINER_BRIDGE_DIR: &str = "/tmp/cowboy-wf/bridge";
pub const CONTAINER_LEASE_DIR: &str = "/tmp/cowboy-wf/lease";
pub const BRIDGE_SOCKET_NAME: &str = "s";

/// Unit prefix for every transient Target Machine workflow service.
pub const WORKFLOW_UNIT_PREFIX: &str = "cowboy-wf-";

#[must_use]
pub fn workflow_unit_name(ns_tag: &str, workflow_id: &str) -> String {
    format!("{WORKFLOW_UNIT_PREFIX}{ns_tag}-{workflow_id}.service")
}

#[must_use]
pub fn workflow_probe_unit_name(ns_tag: &str, probe_id: &str) -> String {
    format!("{WORKFLOW_UNIT_PREFIX}{ns_tag}-probe-{probe_id}.service")
}

pub fn unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClaimKind {
    Active,
    Tombstone,
    Purged,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClaimRecord {
    pub schema: u32,
    pub workflow_id: String,
    pub kind: ClaimKind,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkflowManifestV1 {
    pub schema: u32,
    pub workflow_id: String,
    pub run_incarnation: String,
    pub session_id: String,
    pub account_id: String,
    pub rpc_token: String,
    pub unit_name: String,
    pub bridge_dir: PathBuf,
    pub lease_file: PathBuf,
    pub created_at_ms: i64,
    pub started_at_ms: i64,
    pub deadline_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal: Option<TerminalReport>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct OwnerRecord {
    schema: u32,
    service_id: String,
    machine_id: String,
}

/// Owner-bound storage under `<state_dir>/workflows/<sha256(service_id, machine_id)>/`.
#[derive(Debug, Clone)]
pub struct WorkflowStore {
    root: PathBuf,
    ns_tag: String,
    claims_dir: PathBuf,
    specs_dir: PathBuf,
    manifests_dir: PathBuf,
    results_dir: PathBuf,
    output_dir: PathBuf,
    inputs_dir: PathBuf,
    leases_dir: PathBuf,
    bridge_root: PathBuf,
}

impl WorkflowStore {
    pub fn open(state_dir: &Path, service_id: &str, machine_id: &str) -> Result<Self> {
        let mut hasher = Sha256::new();
        hasher.update(service_id.as_bytes());
        hasher.update(b"\0");
        hasher.update(machine_id.as_bytes());
        let digest = format!("{:x}", hasher.finalize());
        let ns_tag = digest[..8].to_owned();
        let root = state_dir.join("workflows").join(digest);
        let claims_dir = root.join("claims");
        let specs_dir = root.join("specs");
        let manifests_dir = root.join("manifests");
        let results_dir = root.join("results");
        let output_dir = root.join("output");
        let inputs_dir = root.join("inputs");
        let leases_dir = root.join("leases");

        let bridge_root = resolve_bridge_root(state_dir);

        for dir in [
            &root,
            &claims_dir,
            &specs_dir,
            &manifests_dir,
            &results_dir,
            &output_dir,
            &inputs_dir,
            &leases_dir,
            &bridge_root,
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
            let bytes = fs::read(&owner_path).context("reading workflows owner.json")?;
            let existing: OwnerRecord =
                serde_json::from_slice(&bytes).context("parsing workflows owner.json")?;
            ensure!(
                existing.service_id == expected.service_id
                    && existing.machine_id == expected.machine_id,
                "workflows namespace owner mismatch"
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
            inputs_dir,
            leases_dir,
            bridge_root,
        })
    }

    #[must_use]
    pub fn namespace_tag(&self) -> &str {
        &self.ns_tag
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn claim_path(&self, workflow_id: &str) -> Result<PathBuf> {
        ensure!(valid_workflow_id(workflow_id), "invalid workflow_id");
        Ok(self.claims_dir.join(format!("{workflow_id}.claim.json")))
    }

    pub fn spec_path(&self, workflow_id: &str) -> Result<PathBuf> {
        ensure!(valid_workflow_id(workflow_id), "invalid workflow_id");
        Ok(self.specs_dir.join(format!("{workflow_id}.spec.json")))
    }

    pub fn manifest_path(&self, workflow_id: &str) -> Result<PathBuf> {
        ensure!(valid_workflow_id(workflow_id), "invalid workflow_id");
        Ok(self.manifests_dir.join(format!("{workflow_id}.json")))
    }

    pub fn result_path(&self, workflow_id: &str) -> Result<PathBuf> {
        ensure!(valid_workflow_id(workflow_id), "invalid workflow_id");
        Ok(self.results_dir.join(format!("{workflow_id}.json")))
    }

    pub fn verified_path(&self, workflow_id: &str) -> Result<PathBuf> {
        Ok(self.result_path(workflow_id)?.with_extension("verified"))
    }

    pub fn output_path(&self, workflow_id: &str) -> Result<PathBuf> {
        ensure!(valid_workflow_id(workflow_id), "invalid workflow_id");
        Ok(self.output_dir.join(format!("{workflow_id}.out")))
    }

    pub fn input_dir(&self, workflow_id: &str) -> Result<PathBuf> {
        ensure!(valid_workflow_id(workflow_id), "invalid workflow_id");
        Ok(self.inputs_dir.join(workflow_id))
    }

    pub fn lease_dir(&self, workflow_id: &str) -> Result<PathBuf> {
        ensure!(valid_workflow_id(workflow_id), "invalid workflow_id");
        Ok(self.leases_dir.join(workflow_id))
    }

    pub fn lease_file(&self, workflow_id: &str) -> Result<PathBuf> {
        Ok(self.lease_dir(workflow_id)?.join("deadline"))
    }

    /// Short host bridge directory under `/run/user/<uid>/cw/<wf_short>`
    /// (guaranteed `sun_path <= 45` bytes << 107-byte Linux AF_UNIX limit).
    pub fn bridge_dir(&self, workflow_id: &str) -> Result<PathBuf> {
        ensure!(valid_workflow_id(workflow_id), "invalid workflow_id");
        let short = short_id_hash(&format!("{}:{workflow_id}", self.ns_tag));
        Ok(self.bridge_root.join(short))
    }

    pub fn bridge_socket_path(&self, workflow_id: &str) -> Result<PathBuf> {
        Ok(self.bridge_dir(workflow_id)?.join(BRIDGE_SOCKET_NAME))
    }

    /// Atomically claim `workflow_id` via `RENAME_NOREPLACE`.
    pub fn try_claim(&self, workflow_id: &str, kind: ClaimKind, now_ms: i64) -> Result<bool> {
        let dst = self.claim_path(workflow_id)?;
        let tmp = self
            .claims_dir
            .join(format!(".{workflow_id}.{}.tmp", uuid::Uuid::new_v4()));
        let rec = ClaimRecord {
            schema: SCHEMA_VERSION,
            workflow_id: workflow_id.to_owned(),
            kind,
            created_at_ms: now_ms,
        };
        write_atomic_json(&tmp, &rec)?;
        match raw::rename_noreplace(&tmp, &dst) {
            Ok(()) => Ok(true),
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
                let _ = fs::remove_file(&tmp);
                Ok(false)
            }
            Err(err) => {
                let _ = fs::remove_file(&tmp);
                Err(err).context("claiming workflow_id")
            }
        }
    }

    pub fn read_claim(&self, workflow_id: &str) -> Result<Option<ClaimRecord>> {
        let path = self.claim_path(workflow_id)?;
        if !path.exists() {
            return Ok(None);
        }
        let bytes = fs::read(&path)?;
        Ok(Some(serde_json::from_slice(&bytes)?))
    }

    pub fn write_claim_overwrite(
        &self,
        workflow_id: &str,
        kind: ClaimKind,
        now_ms: i64,
    ) -> Result<()> {
        let dst = self.claim_path(workflow_id)?;
        let rec = ClaimRecord {
            schema: SCHEMA_VERSION,
            workflow_id: workflow_id.to_owned(),
            kind,
            created_at_ms: now_ms,
        };
        write_atomic_json(&dst, &rec)
    }

    pub fn write_manifest(&self, manifest: &WorkflowManifestV1) -> Result<()> {
        let path = self.manifest_path(&manifest.workflow_id)?;
        write_atomic_json(&path, manifest)
    }

    pub fn read_manifest(&self, workflow_id: &str) -> Result<Option<WorkflowManifestV1>> {
        let path = self.manifest_path(workflow_id)?;
        if !path.exists() {
            return Ok(None);
        }
        let bytes = fs::read(&path)?;
        Ok(Some(serde_json::from_slice(&bytes)?))
    }

    pub fn list_manifests(&self) -> Result<Vec<WorkflowManifestV1>> {
        let mut out = Vec::new();
        for entry in fs::read_dir(&self.manifests_dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            if let Ok(bytes) = fs::read(&path)
                && let Ok(m) = serde_json::from_slice::<WorkflowManifestV1>(&bytes)
            {
                out.push(m);
            }
        }
        Ok(out)
    }

    /// Write the read-only workflow input bundle (`runtime.py`, optional inline `script.py`, `meta.json`).
    pub fn write_inputs(
        &self,
        workflow_id: &str,
        script_source: Option<&str>,
        meta_json: &serde_json::Value,
    ) -> Result<PathBuf> {
        let dir = self.input_dir(workflow_id)?;
        ensure_private_dir(&dir)?;
        write_atomic_bytes(&dir.join("runtime.py"), RUNTIME_PY.as_bytes())?;
        if let Some(inline) = script_source {
            write_atomic_bytes(&dir.join("script.py"), inline.as_bytes())?;
        }
        write_atomic_json(&dir.join("meta.json"), meta_json)?;
        Ok(dir)
    }

    /// Atomically write the boot-scoped monotonic lease deadline (`<boot_id>:<mono_deadline_ms>`).
    pub fn write_lease_deadline(&self, workflow_id: &str, lease_ttl_ms: u64) -> Result<PathBuf> {
        let dir = self.lease_dir(workflow_id)?;
        ensure_private_dir(&dir)?;
        let content = format_monotonic_lease_deadline(lease_ttl_ms);
        let path = dir.join("deadline");
        write_atomic_bytes(&path, content.as_bytes())?;
        Ok(path)
    }

    pub fn remove_artifacts(&self, workflow_id: &str) -> Result<()> {
        for p in [
            self.spec_path(workflow_id)?,
            self.manifest_path(workflow_id)?,
            self.result_path(workflow_id)?,
            self.verified_path(workflow_id)?,
            self.output_path(workflow_id)?,
        ] {
            let _ = fs::remove_file(p);
        }
        for d in [
            self.input_dir(workflow_id)?,
            self.lease_dir(workflow_id)?,
            self.bridge_dir(workflow_id)?,
        ] {
            let _ = fs::remove_dir_all(d);
        }
        Ok(())
    }
}

pub(crate) use crate::background_commands::runner::format_monotonic_lease_deadline;

#[must_use]
pub fn short_id_hash(input: &str) -> String {
    let mut h = Sha256::new();
    h.update(input.as_bytes());
    format!("{:x}", h.finalize())[..16].to_owned()
}

fn resolve_bridge_root(state_dir: &Path) -> PathBuf {
    #[cfg(target_os = "linux")]
    {
        let uid = rustix::process::getuid().as_raw();
        let run_user = PathBuf::from(format!("/run/user/{uid}"));
        if run_user.is_dir() && !state_dir.starts_with("/tmp") {
            return run_user.join("cw");
        }
    }
    // Fallback for test environments without `/run/user/<uid>` or tempdir tests.
    let hash = short_id_hash(&state_dir.to_string_lossy());
    PathBuf::from("/tmp").join(format!("cw-{hash}"))
}

/// Resolve `python3` on PATH and verify version `>= 3.8`.
pub async fn resolve_python3() -> Result<(PathBuf, String)> {
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        tokio::process::Command::new("python3")
            .args([
                "-c",
                "import sys; print(sys.executable); print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}'); sys.exit(0 if sys.version_info >= (3, 8) else 2)",
            ])
            .stdin(Stdio::null())
            .output(),
    )
    .await
    .context("timed out probing python3")?
    .context("running python3 version probe")?;
    ensure!(
        output.status.success(),
        "python3 >= 3.8 required (exit {:?}): {}",
        output.status.code(),
        String::from_utf8_lossy(&output.stderr).trim()
    );
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut lines = stdout.lines();
    let exe = lines
        .next()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .context("python3 did not report sys.executable")?;
    let version = lines.next().map(str::trim).unwrap_or("3.x").to_owned();
    Ok((PathBuf::from(exe), version))
}
