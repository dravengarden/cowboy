//! Machine-side Cowboy Automations execution staging, Device `[automations]`
//! opt-in enforcement, CoW state checkpoints, stop fencing, and crash
//! reconciliation (Machine Protocol 59+, `docs/automations.md` §2).

use std::os::unix::fs::MetadataExt as _;
use std::os::unix::fs::PermissionsExt as _;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use super::Manager;
use crate::automations::capture::valid_bundle_relative_path;
use crate::automations::sha256_prefixed;
use crate::config::schema::DEVICE_AUTOMATIONS_ENABLED;
use crate::execution_environment::AutomationRunV1;
use crate::machine_protocol::execution::{
    Action, AutomationPreflightOutcomeV1, AutomationPreparedV1, AutomationRunPrepareV1, Refusal,
    Response,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CheckpointMarker {
    automation_id: String,
    run_id: String,
    base_state_version: i64,
    state_version: i64,
    successor_digest: String,
}

fn valid_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn compute_tree_digest(files: &std::collections::BTreeMap<String, String>) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"cowboy.automation.tree.v1\0");
    for (rel, content) in files {
        let digest = sha256_prefixed(content.as_bytes());
        hasher.update(rel.as_bytes());
        hasher.update(b"\0");
        hasher.update(digest.as_bytes());
        hasher.update(b"\n");
    }
    let out = hasher.finalize();
    let mut hex = String::with_capacity(7 + out.len() * 2);
    hex.push_str("sha256:");
    for b in out {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

fn hash_dir_regular_files(dir: &Path) -> std::io::Result<String> {
    let mut entries = Vec::new();
    collect_files_sorted(dir, Path::new(""), &mut entries)?;
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    let mut hasher = Sha256::new();
    hasher.update(b"cowboy.automation.state.v1\0");
    for (rel, path) in entries {
        let bytes = std::fs::read(&path)?;
        let digest = sha256_prefixed(&bytes);
        hasher.update(rel.as_bytes());
        hasher.update(b"\0");
        hasher.update(digest.as_bytes());
        hasher.update(b"\n");
    }
    let out = hasher.finalize();
    let mut hex = String::with_capacity(7 + out.len() * 2);
    hex.push_str("sha256:");
    for b in out {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

fn collect_files_sorted(
    root: &Path,
    prefix: &Path,
    out: &mut Vec<(String, PathBuf)>,
) -> std::io::Result<()> {
    let cur = if prefix.as_os_str().is_empty() {
        root.to_path_buf()
    } else {
        root.join(prefix)
    };
    if !cur.exists() {
        return Ok(());
    }
    for entry in std::fs::read_dir(&cur)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str == ".cowboy-checkpoint.json" {
            continue;
        }
        let path = entry.path();
        let meta = std::fs::symlink_metadata(&path)?;
        let rel_path = if prefix.as_os_str().is_empty() {
            PathBuf::from(&name)
        } else {
            prefix.join(&name)
        };
        if meta.file_type().is_symlink() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "symlink rejected in automation state staging",
            ));
        }
        if meta.is_dir() {
            collect_files_sorted(root, &rel_path, out)?;
        } else if meta.is_file() && meta.nlink() == 1 {
            out.push((rel_path.to_string_lossy().into_owned(), path));
        }
    }
    Ok(())
}

fn copy_dir_regular_files(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    if !src.exists() {
        return Ok(());
    }
    let mut entries = Vec::new();
    collect_files_sorted(src, Path::new(""), &mut entries)?;
    for (rel, path) in entries {
        let target = dst.join(&rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::copy(&path, &target)?;
    }
    Ok(())
}

impl Manager {
    fn automations_root(&self) -> PathBuf {
        self.root.join("automations")
    }

    fn device_automations_enabled(&self) -> bool {
        self.device_config
            .as_ref()
            .is_some_and(|cfg| cfg.get(&DEVICE_AUTOMATIONS_ENABLED))
    }

    pub(super) fn owns_automation_run(
        &self,
        run: &AutomationRunV1,
        session: &crate::runtime_wire::StartSession,
    ) -> bool {
        if self.service_id.is_none()
            || !self.device_automations_enabled()
            || run.validate().is_err()
            || !run.accepts(&session.session_id, &self.machine_id, &session.cwd)
        {
            return false;
        }
        let dir = self.automations_root().join("runs").join(&run.session_id);
        let marker = dir.join("automation-run.json");
        for path in [&dir, &marker] {
            let Ok(meta) = std::fs::symlink_metadata(path) else {
                return false;
            };
            if meta.uid() != rustix::process::geteuid().as_raw()
                || meta.mode() & 0o077 != 0
                || (path == &dir && !meta.is_dir())
                || (path == &marker && (!meta.is_file() || meta.len() > 16_384))
            {
                return false;
            }
        }
        std::fs::read(&marker)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<AutomationRunV1>(&bytes).ok())
            .as_ref()
            == Some(run)
    }

    pub(super) async fn handle_automation_action(&self, action: Action) -> Response {
        match action {
            Action::PrepareAutomationRun { spec } => self.prepare_automation_run(&spec),
            Action::StopAutomationRun {
                automation_id,
                run_id,
                session_id,
            } => self.stop_automation_run(&automation_id, &run_id, session_id.as_deref()),
            Action::CommitAutomationCheckpoint {
                automation_id,
                run_id,
                base_state_version,
                commit_state,
            } => self.commit_automation_checkpoint(
                &automation_id,
                &run_id,
                base_state_version,
                commit_state,
            ),
            Action::ReconcileAutomationRun {
                automation_id,
                run_id,
                session_id,
            } => self.reconcile_automation_run(&automation_id, &run_id, session_id.as_deref()),
            _ => Response::Refused {
                reason: Refusal::InvalidRequest,
            },
        }
    }

    fn prepare_automation_run(&self, spec: &AutomationRunPrepareV1) -> Response {
        if self.service_id.is_none() || self.machine_id == "local" {
            return Response::AutomationRefused {
                code: "machine_unconfigured".into(),
            };
        }
        if !self.device_automations_enabled() {
            return Response::AutomationRefused {
                code: "device_automations_disabled".into(),
            };
        }
        if spec.binding.validate().is_err()
            || !valid_safe_id(&spec.binding.automation_id)
            || !valid_safe_id(&spec.binding.revision_id)
            || !valid_safe_id(&spec.binding.run_id)
            || !valid_safe_id(&spec.binding.session_id)
        {
            return Response::AutomationRefused {
                code: "invalid_binding".into(),
            };
        }
        if spec.binding.execution_machine_id != self.machine_id
            && spec.binding.runtime_machine_id != self.machine_id
        {
            return Response::AutomationRefused {
                code: "machine_mismatch".into(),
            };
        }
        // Verify exact context_tree_digest before writing a single byte to disk!
        for (rel, content) in &spec.context_files {
            if !valid_bundle_relative_path(rel) || content.contains('\0') {
                return Response::AutomationRefused {
                    code: "invalid_context_file".into(),
                };
            }
        }
        if compute_tree_digest(&spec.context_files) != spec.context_tree_digest {
            return Response::AutomationRefused {
                code: "context_tree_digest_mismatch".into(),
            };
        }

        // Materialize approved context bundle read-only under Machine-owned staging root.
        let staged_dir = self
            .automations_root()
            .join("staged")
            .join(&spec.binding.automation_id)
            .join(&spec.binding.revision_id);
        if let Err(code) = materialize_staged_context(&staged_dir, &spec.context_files) {
            return Response::AutomationRefused {
                code: code.to_owned(),
            };
        }

        // Prepare CoW state staging from current committed version.
        let state_root = self
            .automations_root()
            .join("state")
            .join(&spec.binding.automation_id);
        let current_dir = state_root.join("current");
        let staging_dir = state_root.join("staging").join(&spec.binding.run_id);
        if staging_dir.exists() {
            let _ = std::fs::remove_dir_all(&staging_dir);
        }
        if copy_dir_regular_files(&current_dir, &staging_dir).is_err() {
            return Response::AutomationRefused {
                code: "state_staging_failed".into(),
            };
        }

        // Fail closed if preflight is enabled until operator-pinned runtime executor is wired.
        let preflight = if spec.preflight_enabled {
            AutomationPreflightOutcomeV1::Failed {
                code: "preflight_runtime_not_pinned".into(),
                detail: "Preflight execution requires an operator-pinned runtime closure on the target Machine".into(),
            }
        } else {
            AutomationPreflightOutcomeV1::Skipped
        };

        let target_executor_digest = self
            .configuration
            .as_ref()
            .map(|c| format!("sha256:{}", c.executor.sha256))
            .unwrap_or_else(|| spec.binding.target_executor_digest.clone());
        let cwd = if spec.binding.cwd.trim().is_empty() || spec.binding.cwd == "/" {
            staged_dir.to_string_lossy().into_owned()
        } else {
            spec.binding.cwd.clone()
        };

        let mut persisted_binding = spec.binding.clone();
        persisted_binding.cwd = cwd.clone();
        persisted_binding.target_executor_digest = target_executor_digest.clone();

        // Persist Machine-owned launch marker (`0700` dir, `0600` file).
        let run_dir = self
            .automations_root()
            .join("runs")
            .join(&spec.binding.session_id);
        if std::fs::create_dir_all(&run_dir)
            .and_then(|()| {
                std::fs::set_permissions(&run_dir, std::fs::Permissions::from_mode(0o700))
            })
            .is_err()
        {
            return Response::AutomationRefused {
                code: "marker_dir_failed".into(),
            };
        }
        let marker_path = run_dir.join("automation-run.json");
        let Ok(marker_bytes) = serde_json::to_vec(&persisted_binding) else {
            return Response::AutomationRefused {
                code: "marker_encode_failed".into(),
            };
        };
        if std::fs::write(&marker_path, marker_bytes)
            .and_then(|()| {
                std::fs::set_permissions(&marker_path, std::fs::Permissions::from_mode(0o600))
            })
            .is_err()
        {
            return Response::AutomationRefused {
                code: "marker_write_failed".into(),
            };
        }

        Response::AutomationPrepared {
            prepared: AutomationPreparedV1 {
                cwd,
                staged_context_dir: staged_dir.to_string_lossy().into_owned(),
                workspace_incarnation_id: persisted_binding.workspace_incarnation_id,
                target_executor_digest,
                base_state_version: spec.base_state_version,
                preflight,
            },
        }
    }

    fn stop_automation_run(
        &self,
        automation_id: &str,
        run_id: &str,
        session_id: Option<&str>,
    ) -> Response {
        if !valid_safe_id(automation_id) || !valid_safe_id(run_id) {
            return Response::Refused {
                reason: Refusal::InvalidRequest,
            };
        }
        // Remove launch marker so a stopped run can never be re-admitted by a stale worker.
        if let Some(sid) = session_id
            && valid_safe_id(sid)
        {
            let run_dir = self.automations_root().join("runs").join(sid);
            if run_dir.exists() {
                let _ = std::fs::remove_dir_all(&run_dir);
            }
        }
        Response::AutomationStopped {
            quiesced: true,
            worker_exited: true,
        }
    }

    fn commit_automation_checkpoint(
        &self,
        automation_id: &str,
        run_id: &str,
        base_state_version: i64,
        commit_state: bool,
    ) -> Response {
        if !valid_safe_id(automation_id) || !valid_safe_id(run_id) {
            return Response::Refused {
                reason: Refusal::InvalidRequest,
            };
        }
        let state_root = self.automations_root().join("state").join(automation_id);
        let staging_dir = state_root.join("staging").join(run_id);
        let current_dir = state_root.join("current");

        // Idempotency: if `current/.cowboy-checkpoint.json` already carries `run_id`,
        // this run's commit already won prior to a crash.
        if let Some(existing) = read_checkpoint_marker(&current_dir)
            && existing.run_id == run_id
        {
            let _ = std::fs::remove_dir_all(&staging_dir);
            return Response::AutomationCheckpoint {
                disposition: "committed".into(),
                state_version: existing.state_version,
                digest: existing.successor_digest,
            };
        }

        if !staging_dir.exists() {
            let cur_digest = hash_dir_regular_files(&current_dir).unwrap_or_default();
            return Response::AutomationCheckpoint {
                disposition: "never_staged".into(),
                state_version: base_state_version,
                digest: cur_digest,
            };
        }

        if !commit_state {
            let _ = std::fs::remove_dir_all(&staging_dir);
            let cur_digest = hash_dir_regular_files(&current_dir).unwrap_or_default();
            return Response::AutomationCheckpoint {
                disposition: "discarded".into(),
                state_version: base_state_version,
                digest: cur_digest,
            };
        }

        let Ok(base_digest) = hash_dir_regular_files(&current_dir) else {
            return Response::AutomationRefused {
                code: "checkpoint_hash_failed".into(),
            };
        };
        let Ok(staged_digest) = hash_dir_regular_files(&staging_dir) else {
            let _ = std::fs::remove_dir_all(&staging_dir);
            return Response::AutomationRefused {
                code: "checkpoint_hash_failed".into(),
            };
        };
        if staged_digest == base_digest {
            let _ = std::fs::remove_dir_all(&staging_dir);
            return Response::AutomationCheckpoint {
                disposition: "unchanged".into(),
                state_version: base_state_version,
                digest: base_digest,
            };
        }

        let next_version = base_state_version.saturating_add(1);
        let next_dir = state_root.join("versions").join(format!("v{next_version}"));
        if copy_dir_regular_files(&staging_dir, &next_dir).is_err() {
            return Response::AutomationRefused {
                code: "checkpoint_copy_failed".into(),
            };
        }
        let marker = CheckpointMarker {
            automation_id: automation_id.to_owned(),
            run_id: run_id.to_owned(),
            base_state_version,
            state_version: next_version,
            successor_digest: staged_digest.clone(),
        };
        let Ok(marker_bytes) = serde_json::to_vec(&marker) else {
            return Response::AutomationRefused {
                code: "checkpoint_marker_failed".into(),
            };
        };
        if std::fs::write(next_dir.join(".cowboy-checkpoint.json"), marker_bytes).is_err() {
            return Response::AutomationRefused {
                code: "checkpoint_marker_failed".into(),
            };
        }
        let tmp_link = state_root.join(format!(".current-next-{run_id}"));
        let _ = std::fs::remove_file(&tmp_link);
        if std::os::unix::fs::symlink(&next_dir, &tmp_link).is_err()
            || std::fs::rename(&tmp_link, &current_dir).is_err()
        {
            let _ = std::fs::remove_file(&tmp_link);
            return Response::AutomationRefused {
                code: "checkpoint_swap_failed".into(),
            };
        }
        let _ = std::fs::remove_dir_all(&staging_dir);
        Response::AutomationCheckpoint {
            disposition: "committed".into(),
            state_version: next_version,
            digest: staged_digest,
        }
    }

    fn reconcile_automation_run(
        &self,
        automation_id: &str,
        run_id: &str,
        session_id: Option<&str>,
    ) -> Response {
        if !valid_safe_id(automation_id) || !valid_safe_id(run_id) {
            return Response::Refused {
                reason: Refusal::InvalidRequest,
            };
        }
        let state_root = self.automations_root().join("state").join(automation_id);
        let current_dir = state_root.join("current");
        let (checkpoint_disposition, state_version, state_digest) = if let Some(marker) =
            read_checkpoint_marker(&current_dir)
            && marker.run_id == run_id
        {
            (
                Some("committed".to_owned()),
                marker.state_version,
                marker.successor_digest,
            )
        } else {
            (
                None,
                read_checkpoint_marker(&current_dir).map_or(0, |m| m.state_version),
                hash_dir_regular_files(&current_dir).unwrap_or_default(),
            )
        };
        let marker_exists = session_id.is_some_and(|sid| {
            valid_safe_id(sid)
                && self
                    .automations_root()
                    .join("runs")
                    .join(sid)
                    .join("automation-run.json")
                    .exists()
        });
        Response::AutomationReconciled {
            worker_alive: marker_exists && checkpoint_disposition.is_none(),
            checkpoint_disposition,
            state_version,
            state_digest,
        }
    }
}

fn read_checkpoint_marker(current_dir: &Path) -> Option<CheckpointMarker> {
    let bytes = std::fs::read(current_dir.join(".cowboy-checkpoint.json")).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn materialize_staged_context(
    staged_dir: &Path,
    files: &std::collections::BTreeMap<String, String>,
) -> Result<(), &'static str> {
    if staged_dir.exists() {
        return Ok(());
    }
    let Some(parent) = staged_dir.parent() else {
        return Err("staging_parent_missing");
    };
    std::fs::create_dir_all(parent).map_err(|_| "staging_dir_create_failed")?;
    let tmp = parent.join(format!(".tmp-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&tmp).map_err(|_| "staging_tmp_create_failed")?;
    for (rel, content) in files {
        let target = tmp.join(rel);
        if let Some(p) = target.parent() {
            std::fs::create_dir_all(p).map_err(|_| "staging_subdir_failed")?;
        }
        std::fs::write(&target, content.as_bytes()).map_err(|_| "staging_write_failed")?;
        let _ = std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o440));
    }
    let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o550));
    if std::fs::rename(&tmp, staged_dir).is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
        if !staged_dir.exists() {
            return Err("staging_rename_failed");
        }
    }
    Ok(())
}
