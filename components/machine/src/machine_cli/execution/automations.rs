//! Machine-side Cowboy Automations execution staging, Device `[automations]`
//! opt-in enforcement, CoW state checkpoints, stop fencing, and crash
//! reconciliation (Machine Protocol 60+, `docs/automations.md` §2).

use std::os::unix::fs::MetadataExt as _;
use std::os::unix::fs::PermissionsExt as _;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use super::Manager;
use crate::automations::capture::{read_regular_tree_under, valid_bundle_relative_path};
use crate::automations::sha256_prefixed;
use crate::config::schema::DEVICE_AUTOMATIONS_ENABLED;
use crate::execution_environment::AutomationRunV1;
use crate::machine_protocol::MachineWorkspace;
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

    pub(super) async fn handle_automation_action(
        &self,
        action: Action,
        workspaces: &[MachineWorkspace],
    ) -> Response {
        match action {
            Action::PrepareAutomationRun { spec } => {
                self.prepare_automation_run(&spec, workspaces).await
            }
            Action::StopAutomationRun {
                automation_id,
                run_id,
                session_id,
            } => {
                self.stop_automation_run(&automation_id, &run_id, session_id.as_deref())
                    .await
            }
            Action::CommitAutomationCheckpoint {
                automation_id,
                run_id,
                base_state_version,
                commit_state,
            } => {
                self.commit_automation_checkpoint(
                    &automation_id,
                    &run_id,
                    base_state_version,
                    commit_state,
                )
                .await
            }
            Action::ReconcileAutomationRun {
                automation_id,
                run_id,
                session_id,
            } => {
                self.reconcile_automation_run(&automation_id, &run_id, session_id.as_deref())
                    .await
            }
            Action::CaptureAutomationBundle {
                base_cwd,
                relative_dir,
            } => self.capture_automation_bundle(&base_cwd, &relative_dir, workspaces),
            _ => Response::Refused {
                reason: Refusal::InvalidRequest,
            },
        }
    }

    async fn prepare_automation_run(
        &self,
        spec: &AutomationRunPrepareV1,
        workspaces: &[MachineWorkspace],
    ) -> Response {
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

        let cwd = match self.resolve_prepared_cwd(spec, &staged_dir, workspaces) {
            Ok(cwd) => cwd,
            Err(code) => {
                return Response::AutomationRefused {
                    code: code.to_owned(),
                };
            }
        };

        // Prepare CoW state staging from current committed version under `prepare`
        // lock so `actual_base_version` always matches the exact `current/` copied.
        let actual_base_version = {
            let _lock = self.prepare.lock().await;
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
            read_checkpoint_marker(&current_dir).map_or(0, |m| m.state_version)
        };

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

        let mut persisted_binding = spec.binding.clone();
        persisted_binding.cwd = cwd.clone();
        persisted_binding.target_executor_digest = target_executor_digest.clone();

        // Persist Machine-owned launch marker (`0700` dir, `0600` file).
        if let Err(code) = self.write_launch_marker(&persisted_binding) {
            return Response::AutomationRefused {
                code: code.to_owned(),
            };
        }

        Response::AutomationPrepared {
            prepared: AutomationPreparedV1 {
                cwd,
                staged_context_dir: staged_dir.to_string_lossy().into_owned(),
                workspace_incarnation_id: persisted_binding.workspace_incarnation_id,
                target_executor_digest,
                base_state_version: actual_base_version,
                preflight,
            },
        }
    }

    fn resolve_prepared_cwd(
        &self,
        spec: &AutomationRunPrepareV1,
        staged_dir: &Path,
        workspaces: &[MachineWorkspace],
    ) -> Result<String, &'static str> {
        let Some(ws_id) = spec.binding.workspace_id.as_deref() else {
            // `context_only` always executes inside the isolated staged context directory.
            return Ok(staged_dir.to_string_lossy().into_owned());
        };
        let ws = workspaces
            .iter()
            .find(|w| w.id == ws_id)
            .ok_or("workspace_not_enrolled")?;
        let enrolled_canon =
            std::fs::canonicalize(&ws.canonical_path).map_err(|_| "workspace_unavailable")?;
        let req_canon =
            std::fs::canonicalize(&spec.binding.cwd).map_err(|_| "workspace_unavailable")?;
        if enrolled_canon != req_canon {
            return Err("workspace_path_mismatch");
        }
        Ok(enrolled_canon.to_string_lossy().into_owned())
    }

    fn write_launch_marker(&self, binding: &AutomationRunV1) -> Result<(), &'static str> {
        let run_dir = self
            .automations_root()
            .join("runs")
            .join(&binding.session_id);
        std::fs::create_dir_all(&run_dir)
            .and_then(|()| {
                std::fs::set_permissions(&run_dir, std::fs::Permissions::from_mode(0o700))
            })
            .map_err(|_| "marker_dir_failed")?;
        let marker_path = run_dir.join("automation-run.json");
        let marker_bytes = serde_json::to_vec(binding).map_err(|_| "marker_encode_failed")?;
        std::fs::write(&marker_path, marker_bytes)
            .and_then(|()| {
                std::fs::set_permissions(&marker_path, std::fs::Permissions::from_mode(0o600))
            })
            .map_err(|_| "marker_write_failed")?;
        Ok(())
    }

    async fn stop_automation_run(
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
        if let Some(sid) = session_id
            && !valid_safe_id(sid)
        {
            return Response::Refused {
                reason: Refusal::InvalidRequest,
            };
        }
        // Remove launch marker first so no concurrent `StartSession` can pass
        // `owns_automation_run` while we terminate the live worker.
        if let Some(sid) = session_id {
            let run_dir = self.automations_root().join("runs").join(sid);
            if run_dir.exists() {
                let _ = std::fs::remove_dir_all(&run_dir);
            }
        }
        let Some(sid) = session_id else {
            return Response::AutomationStopped {
                quiesced: true,
                worker_exited: true,
            };
        };
        let stopped = match self.broker_state.as_ref() {
            Some(view) => view.stop_automation_session(sid).await.unwrap_or(false),
            None => true,
        };
        Response::AutomationStopped {
            quiesced: stopped,
            worker_exited: stopped,
        }
    }

    async fn commit_automation_checkpoint(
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
        let _lock = self.prepare.lock().await;
        let state_root = self.automations_root().join("state").join(automation_id);
        let staging_dir = state_root.join("staging").join(run_id);
        let current_dir = state_root.join("current");

        // Idempotency: if `current/.cowboy-checkpoint.json` already carries `run_id`,
        // this run's commit already won prior to a crash or retry.
        if let Some(existing) = read_checkpoint_marker(&current_dir)
            && existing.run_id == run_id
        {
            let _ = std::fs::remove_dir_all(&staging_dir);
            cleanup_run_launch_markers(&self.automations_root(), run_id);
            return Response::AutomationCheckpoint {
                disposition: "committed".into(),
                state_version: existing.state_version,
                digest: existing.successor_digest,
            };
        }

        let current_version = read_checkpoint_marker(&current_dir).map_or(0, |m| m.state_version);

        // Crash recovery: if a prior commit attempt for this exact run renamed
        // `versions/v{next}` into place and crashed before swapping `current`,
        // complete the symlink swap even if `staging/<run_id>` is already gone.
        if commit_state && current_version == base_state_version {
            let next_version = base_state_version.saturating_add(1);
            let next_dir = state_root.join("versions").join(format!("v{next_version}"));
            if let Some(existing) = read_checkpoint_marker(&next_dir)
                && existing.automation_id == automation_id
                && existing.run_id == run_id
                && existing.state_version == next_version
            {
                return match swap_current_symlink(&state_root, &next_dir, &current_dir, run_id) {
                    Ok(()) => {
                        let _ = std::fs::remove_dir_all(&staging_dir);
                        cleanup_run_launch_markers(&self.automations_root(), run_id);
                        Response::AutomationCheckpoint {
                            disposition: "committed".into(),
                            state_version: existing.state_version,
                            digest: existing.successor_digest,
                        }
                    }
                    Err(code) => Response::AutomationRefused {
                        code: code.to_owned(),
                    },
                };
            }
        }

        if !staging_dir.exists() {
            cleanup_run_launch_markers(&self.automations_root(), run_id);
            let cur_digest = hash_dir_regular_files(&current_dir).unwrap_or_default();
            return Response::AutomationCheckpoint {
                disposition: "never_staged".into(),
                state_version: current_version,
                digest: cur_digest,
            };
        }

        if !commit_state {
            let _ = std::fs::remove_dir_all(&staging_dir);
            cleanup_run_launch_markers(&self.automations_root(), run_id);
            let cur_digest = hash_dir_regular_files(&current_dir).unwrap_or_default();
            return Response::AutomationCheckpoint {
                disposition: "discarded".into(),
                state_version: current_version,
                digest: cur_digest,
            };
        }

        // Enforce optimistic concurrency on committed state version before publishing.
        if current_version != base_state_version {
            return Response::AutomationRefused {
                code: format!("state_version_mismatch:{current_version}"),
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
            cleanup_run_launch_markers(&self.automations_root(), run_id);
            return Response::AutomationCheckpoint {
                disposition: "unchanged".into(),
                state_version: base_state_version,
                digest: base_digest,
            };
        }

        let next_version = base_state_version.saturating_add(1);
        match publish_checkpoint_version(
            &state_root,
            &staging_dir,
            &current_dir,
            automation_id,
            run_id,
            base_state_version,
            next_version,
            &staged_digest,
        ) {
            Ok(()) => {
                let _ = std::fs::remove_dir_all(&staging_dir);
                cleanup_run_launch_markers(&self.automations_root(), run_id);
                Response::AutomationCheckpoint {
                    disposition: "committed".into(),
                    state_version: next_version,
                    digest: staged_digest,
                }
            }
            Err(code) => Response::AutomationRefused {
                code: code.to_owned(),
            },
        }
    }

    async fn reconcile_automation_run(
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
        if let Some(sid) = session_id
            && !valid_safe_id(sid)
        {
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
        let worker_alive = match (session_id, self.broker_state.as_ref()) {
            (Some(sid), Some(view)) => match view.automation_session_worker_alive(sid).await {
                Ok(alive) => alive,
                Err(_) => {
                    return Response::AutomationRefused {
                        code: "broker_unavailable".into(),
                    };
                }
            },
            _ => false,
        };
        Response::AutomationReconciled {
            worker_alive,
            checkpoint_disposition,
            state_version,
            state_digest,
        }
    }

    fn capture_automation_bundle(
        &self,
        base_cwd: &str,
        relative_dir: &str,
        workspaces: &[MachineWorkspace],
    ) -> Response {
        let base_path = Path::new(base_cwd);
        if base_cwd.is_empty() || !base_path.is_absolute() {
            return Response::AutomationRefused {
                code: "invalid_base_cwd".into(),
            };
        }
        let Ok(canon_base) = std::fs::canonicalize(base_path) else {
            return Response::AutomationRefused {
                code: "workspace_unavailable".into(),
            };
        };
        let authorized_workspace = workspaces.iter().any(|ws| {
            std::fs::canonicalize(&ws.canonical_path)
                .is_ok_and(|ws_root| canon_base.starts_with(&ws_root))
        });
        let authorized_worktree = self.worktrees.all().any(|root| {
            std::fs::canonicalize(root).is_ok_and(|wt_root| canon_base.starts_with(&wt_root))
        });
        if !authorized_workspace && !authorized_worktree {
            return Response::AutomationRefused {
                code: "workspace_not_enrolled".into(),
            };
        }
        match read_regular_tree_under(&canon_base, Path::new(relative_dir)) {
            Ok(files) => Response::AutomationBundle { files },
            Err(_) => Response::AutomationRefused {
                code: "invalid_automation_bundle".into(),
            },
        }
    }
}

fn sync_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::File::open(dir)?.sync_all()
}

fn swap_current_symlink(
    state_root: &Path,
    next_dir: &Path,
    current_dir: &Path,
    run_id: &str,
) -> Result<(), &'static str> {
    let tmp_link = state_root.join(format!(".current-next-{run_id}"));
    let _ = std::fs::remove_file(&tmp_link);
    if std::os::unix::fs::symlink(next_dir, &tmp_link).is_err()
        || std::fs::rename(&tmp_link, current_dir).is_err()
    {
        let _ = std::fs::remove_file(&tmp_link);
        return Err("checkpoint_swap_failed");
    }
    let _ = sync_dir(state_root);
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn publish_checkpoint_version(
    state_root: &Path,
    staging_dir: &Path,
    current_dir: &Path,
    automation_id: &str,
    run_id: &str,
    base_state_version: i64,
    next_version: i64,
    staged_digest: &str,
) -> Result<(), &'static str> {
    let versions_dir = state_root.join("versions");
    std::fs::create_dir_all(&versions_dir).map_err(|_| "checkpoint_copy_failed")?;
    let next_dir = versions_dir.join(format!("v{next_version}"));
    if std::fs::symlink_metadata(&next_dir).is_ok() {
        // Recover from a crash between `rename(tmp, next_dir)` and swapping `current`:
        // finish the swap idempotently if this exact run authored `next_dir`, or
        // quarantine an unreferenced orphan from an aborted attempt (never merging into it).
        if let Some(existing) = read_checkpoint_marker(&next_dir)
            && existing.run_id == run_id
            && existing.state_version == next_version
        {
            return swap_current_symlink(state_root, &next_dir, current_dir, run_id);
        }
        let orphan = versions_dir.join(format!(
            ".orphan-v{next_version}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::rename(&next_dir, &orphan).map_err(|_| "checkpoint_orphan_quarantine_failed")?;
        let _ = sync_dir(&versions_dir);
    }
    let tmp_dir = versions_dir.join(format!(".tmp-{run_id}-{}", uuid::Uuid::new_v4().simple()));
    if copy_dir_regular_files(staging_dir, &tmp_dir).is_err() {
        let _ = std::fs::remove_dir_all(&tmp_dir);
        return Err("checkpoint_copy_failed");
    }
    let marker = CheckpointMarker {
        automation_id: automation_id.to_owned(),
        run_id: run_id.to_owned(),
        base_state_version,
        state_version: next_version,
        successor_digest: staged_digest.to_owned(),
    };
    let marker_bytes = serde_json::to_vec(&marker).map_err(|_| {
        let _ = std::fs::remove_dir_all(&tmp_dir);
        "checkpoint_marker_failed"
    })?;
    let marker_path = tmp_dir.join(".cowboy-checkpoint.json");
    if std::fs::File::create(&marker_path)
        .and_then(|mut file| {
            use std::io::Write as _;
            file.write_all(&marker_bytes)?;
            file.sync_all()
        })
        .is_err()
    {
        let _ = std::fs::remove_dir_all(&tmp_dir);
        return Err("checkpoint_marker_failed");
    }
    let _ = sync_dir(&tmp_dir);
    if std::fs::rename(&tmp_dir, &next_dir).is_err() {
        let _ = std::fs::remove_dir_all(&tmp_dir);
        return Err("checkpoint_version_exists");
    }
    let _ = sync_dir(&versions_dir);
    swap_current_symlink(state_root, &next_dir, current_dir, run_id)
}

fn cleanup_run_launch_markers(automations_root: &Path, run_id: &str) {
    let runs_root = automations_root.join("runs");
    let Ok(entries) = std::fs::read_dir(&runs_root) else {
        return;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        let marker_path = dir.join("automation-run.json");
        let matches = std::fs::read(&marker_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<AutomationRunV1>(&bytes).ok())
            .is_some_and(|binding| binding.run_id == run_id);
        if matches {
            let _ = std::fs::remove_dir_all(&dir);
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

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::config::Scope;
    use crate::execution_environment::AUTOMATION_RUN_BINDING_PHASE;
    use cowboy_provider_sdk::AutomationRuntimeProfile;

    fn test_manager(tmp: &Path, with_unattached_broker: bool) -> Manager {
        let cfg_path = tmp.join("cowboy-device.toml");
        std::fs::write(&cfg_path, "schema = 1\n[automations]\nenabled = true\n").unwrap();
        let handle =
            crate::config::Handle::new(crate::config::load(Scope::Device, &cfg_path).unwrap());
        let mgr = Manager::new(
            Some("svc-00000000000000000000000000000001".to_owned()),
            "hawk".to_owned(),
            tmp,
            None,
            false,
        )
        .unwrap()
        .with_device_config(handle);
        if with_unattached_broker {
            mgr.with_broker_state(crate::machine_broker::DurableStateView::default())
        } else {
            mgr
        }
    }

    fn sample_prepare_spec(
        run_id: &str,
        session_id: &str,
        workspace_id: Option<String>,
        cwd: String,
        base_state_version: i64,
    ) -> AutomationRunPrepareV1 {
        let mut files = BTreeMap::new();
        files.insert("PROMPT.md".to_owned(), "Run audit".to_owned());
        let tree_digest = compute_tree_digest(&files);
        AutomationRunPrepareV1 {
            binding: AutomationRunV1 {
                schema: 1,
                phase: AUTOMATION_RUN_BINDING_PHASE.to_owned(),
                automation_id: "auto_1".to_owned(),
                run_id: run_id.to_owned(),
                revision_id: "rev_1".to_owned(),
                session_id: session_id.to_owned(),
                execution_machine_id: "hawk".to_owned(),
                runtime_machine_id: "hawk".to_owned(),
                workspace_id,
                workspace_incarnation_id: "winc_1".to_owned(),
                cwd,
                profile: AutomationRuntimeProfile::ReadOnlyV1,
                provider_generation_digest: format!("sha256:{}", "a".repeat(64)),
                target_executor_digest: tree_digest.clone(),
            },
            context_tree_digest: tree_digest,
            context_files: files,
            base_state_version,
            preflight_enabled: false,
            preflight_runtime: None,
            preflight_script: None,
            preflight_args: Vec::new(),
            preflight_timeout_ms: 60_000,
            preflight_quiet_exit_code: 10,
        }
    }

    #[tokio::test]
    async fn machine_automations_enforce_checkpoint_versioning_liveness_stop_and_capture() {
        let tmp = tempfile::tempdir().unwrap();
        let mgr = test_manager(tmp.path(), false);

        // 1. context_only always lands in staged_context_dir (never "/").
        let prep = sample_prepare_spec("run_1", "asess_1", None, "/".to_owned(), 0);
        let Response::AutomationPrepared { prepared } =
            mgr.prepare_automation_run(&prep, &[]).await
        else {
            panic!("expected AutomationPrepared");
        };
        assert_eq!(prepared.cwd, prepared.staged_context_dir);
        assert_eq!(prepared.base_state_version, 0);

        // 2. Stale launch marker alone MUST NOT report worker_alive = true (R2-H2).
        let Response::AutomationReconciled { worker_alive, .. } = mgr
            .reconcile_automation_run("auto_1", "run_1", Some("asess_1"))
            .await
        else {
            panic!("expected AutomationReconciled");
        };
        assert!(
            !worker_alive,
            "launch marker alone must not imply alive worker"
        );

        // 3. Atomic checkpoint commit enforces base_state_version and cleans launch marker (R2-H3).
        let staging_1 = mgr.automations_root().join("state/auto_1/staging/run_1");
        std::fs::write(staging_1.join("cursor.txt"), "v1").unwrap();

        let mismatch = mgr
            .commit_automation_checkpoint("auto_1", "run_1", 99, true)
            .await;
        assert!(
            matches!(mismatch, Response::AutomationRefused { ref code } if code == "state_version_mismatch:0"),
            "mismatched base_state_version must be refused; got {mismatch:?}"
        );

        let Response::AutomationCheckpoint {
            disposition,
            state_version,
            digest,
        } = mgr
            .commit_automation_checkpoint("auto_1", "run_1", 0, true)
            .await
        else {
            panic!("expected AutomationCheckpoint committed");
        };
        assert_eq!(disposition, "committed");
        assert_eq!(state_version, 1);
        assert!(
            !mgr.automations_root()
                .join("runs/asess_1/automation-run.json")
                .exists(),
            "committed checkpoint must clean up run launch marker"
        );

        // Idempotent replay with commit_state=false MUST still report committed!
        let Response::AutomationCheckpoint {
            disposition: replay_disp,
            state_version: replay_ver,
            digest: replay_dig,
        } = mgr
            .commit_automation_checkpoint("auto_1", "run_1", 0, false)
            .await
        else {
            panic!("expected idempotent AutomationCheckpoint");
        };
        assert_eq!(replay_disp, "committed");
        assert_eq!(replay_ver, 1);
        assert_eq!(replay_dig, digest);

        // Prepare run_2 so broker fail-closed tests below have a live launch marker.
        let prep2 = sample_prepare_spec("run_2", "asess_2", None, "/".to_owned(), 1);
        assert!(matches!(
            mgr.prepare_automation_run(&prep2, &[]).await,
            Response::AutomationPrepared { .. }
        ));

        // 4. Unattached broker view fails closed on stop & reconcile (R2-H1/H2).
        let mgr_broker = test_manager(tmp.path(), true);
        let stop_resp = mgr_broker
            .stop_automation_run("auto_1", "run_2", Some("asess_2"))
            .await;
        assert!(
            matches!(
                stop_resp,
                Response::AutomationStopped {
                    quiesced: false,
                    worker_exited: false,
                }
            ),
            "stop must fail closed when broker cannot confirm exit; got {stop_resp:?}"
        );
        assert!(
            !mgr_broker
                .automations_root()
                .join("runs/asess_2/automation-run.json")
                .exists(),
            "stop must still remove launch marker immediately to fence concurrent launches"
        );
        let rec_resp = mgr_broker
            .reconcile_automation_run("auto_1", "run_2", Some("asess_2"))
            .await;
        assert!(
            matches!(rec_resp, Response::AutomationRefused { ref code } if code == "broker_unavailable"),
            "reconcile must fail closed when broker is unattached; got {rec_resp:?}"
        );

        // 5. Remote bundle capture confines reads strictly to enrolled workspaces (R2-M8).
        let enrolled_dir = tmp.path().join("enrolled-repo");
        let auto_dir = enrolled_dir.join(".automations/demo");
        std::fs::create_dir_all(&auto_dir).unwrap();
        std::fs::write(auto_dir.join("PROMPT.md"), "hello").unwrap();
        let ws = MachineWorkspace {
            id: "ws-1".to_owned(),
            display_name: "demo".to_owned(),
            canonical_path: enrolled_dir.to_string_lossy().into_owned(),
        };
        let cap_ok = mgr.capture_automation_bundle(
            &enrolled_dir.to_string_lossy(),
            ".automations/demo",
            std::slice::from_ref(&ws),
        );
        assert!(
            matches!(cap_ok, Response::AutomationBundle { ref files } if files.get("PROMPT.md").map(String::as_str) == Some("hello")),
            "enrolled workspace capture should succeed; got {cap_ok:?}"
        );
        let cap_outside = mgr.capture_automation_bundle("/etc", ".", &[ws]);
        assert!(
            matches!(cap_outside, Response::AutomationRefused { ref code } if code == "workspace_not_enrolled"),
            "capture outside enrolled workspaces must fail closed; got {cap_outside:?}"
        );
    }

    #[tokio::test]
    async fn machine_automations_recover_half_published_quarantine_orphans_and_sync_base_version() {
        let tmp = tempfile::tempdir().unwrap();
        let mgr = test_manager(tmp.path(), false);

        // Commit v1 from run_1.
        let prep1 = sample_prepare_spec("run_1", "asess_1", None, "/".to_owned(), 0);
        assert!(matches!(
            mgr.prepare_automation_run(&prep1, &[]).await,
            Response::AutomationPrepared { .. }
        ));
        std::fs::write(
            mgr.automations_root()
                .join("state/auto_1/staging/run_1/cursor.txt"),
            "v1",
        )
        .unwrap();
        assert!(matches!(
            mgr.commit_automation_checkpoint("auto_1", "run_1", 0, true)
                .await,
            Response::AutomationCheckpoint {
                ref disposition,
                state_version: 1,
                ..
            } if disposition == "committed"
        ));

        // R3-H3: Preparing run_2 with stale base_state_version=0 must report actual disk version 1.
        let prep2 = sample_prepare_spec("run_2", "asess_2", None, "/".to_owned(), 0);
        let Response::AutomationPrepared { prepared: p2 } =
            mgr.prepare_automation_run(&prep2, &[]).await
        else {
            panic!("expected AutomationPrepared for run_2");
        };
        assert_eq!(p2.base_state_version, 1);

        // R3-M4 (half-published crash recovery): versions/v2 already exists with run_2's
        // checkpoint marker while `current` still points at versions/v1. Retrying run_2
        // completes the symlink swap idempotently instead of failing forever.
        let v2_dir = mgr.automations_root().join("state/auto_1/versions/v2");
        std::fs::create_dir_all(&v2_dir).unwrap();
        std::fs::write(v2_dir.join("cursor.txt"), "v2-good").unwrap();
        let v2_digest = hash_dir_regular_files(&v2_dir).unwrap();
        let marker = CheckpointMarker {
            automation_id: "auto_1".to_owned(),
            run_id: "run_2".to_owned(),
            base_state_version: 1,
            state_version: 2,
            successor_digest: v2_digest.clone(),
        };
        std::fs::write(
            v2_dir.join(".cowboy-checkpoint.json"),
            serde_json::to_vec(&marker).unwrap(),
        )
        .unwrap();
        let Response::AutomationCheckpoint {
            disposition,
            state_version,
            digest,
        } = mgr
            .commit_automation_checkpoint("auto_1", "run_2", 1, true)
            .await
        else {
            panic!("expected half-published recovery to commit v2");
        };
        assert_eq!(disposition, "committed");
        assert_eq!(state_version, 2);
        assert_eq!(digest, v2_digest);
        assert_eq!(
            std::fs::read_to_string(
                mgr.automations_root()
                    .join("state/auto_1/current/cursor.txt")
            )
            .unwrap(),
            "v2-good"
        );

        // R3-M4 (orphan quarantine): pre-existing orphan versions/v3 from an unrelated/aborted
        // run is quarantined aside (never merged), and run_3 publishes a clean v3.
        let prep3 = sample_prepare_spec("run_3", "asess_3", None, "/".to_owned(), 2);
        let Response::AutomationPrepared { prepared: p3 } =
            mgr.prepare_automation_run(&prep3, &[]).await
        else {
            panic!("expected AutomationPrepared for run_3");
        };
        assert_eq!(p3.base_state_version, 2);
        std::fs::write(
            mgr.automations_root()
                .join("state/auto_1/staging/run_3/cursor.txt"),
            "v3-clean",
        )
        .unwrap();
        let orphan_v3 = mgr.automations_root().join("state/auto_1/versions/v3");
        std::fs::create_dir_all(&orphan_v3).unwrap();
        std::fs::write(orphan_v3.join("orphan.txt"), "stale-junk").unwrap();
        let Response::AutomationCheckpoint {
            disposition: disp3,
            state_version: ver3,
            ..
        } = mgr
            .commit_automation_checkpoint("auto_1", "run_3", 2, true)
            .await
        else {
            panic!("expected orphan quarantine + clean v3 commit");
        };
        assert_eq!(disp3, "committed");
        assert_eq!(ver3, 3);
        let current_dir = mgr.automations_root().join("state/auto_1/current");
        assert_eq!(
            std::fs::read_to_string(current_dir.join("cursor.txt")).unwrap(),
            "v3-clean"
        );
        assert!(
            !current_dir.join("orphan.txt").exists(),
            "orphan files must never merge into published checkpoint"
        );
        let quarantined = std::fs::read_dir(mgr.automations_root().join("state/auto_1/versions"))
            .unwrap()
            .filter_map(Result::ok)
            .any(|e| {
                e.file_name().to_string_lossy().starts_with(".orphan-v3-")
                    && e.path().join("orphan.txt").exists()
            });
        assert!(quarantined, "orphan directory should be quarantined aside");
    }
}
