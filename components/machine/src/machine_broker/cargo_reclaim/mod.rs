//! Session lifecycle is an additional reclamation opportunity, not deletion
//! authority. Only the admitted workspace's Cargo incremental directories
//! are eligible, even for a terminal Session.
use super::*;
use crate::session_workspace::CleanupWorkspace;
use std::io;
use std::process::Stdio;

mod hibernate;
#[cfg(target_os = "linux")]
mod linux;

static RECLAIM_SLOT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
const METADATA_TIMEOUT: Duration = Duration::from_secs(5);
const METADATA_LIMIT: u64 = 4 * 1024 * 1024;

fn enabled() -> bool {
    liveness::DEVICE_CONFIG
        .get()
        .is_none_or(|config| config.get(&crate::config::schema::DEVICE_CARGO_INCREMENTAL_RECLAIM))
}

fn idle_after() -> Duration {
    liveness::DEVICE_CONFIG
        .get()
        .map_or(Duration::from_hours(2), |config| {
            config.get(&crate::config::schema::DEVICE_CARGO_INCREMENTAL_IDLE_AFTER)
        })
}

fn idle(snapshot: &WorkerSnapshot) -> bool {
    account_unit::hibernation_refusal(snapshot).is_none()
        && snapshot.background_tasks == Some(0)
        && !snapshot.native_cycle_active
        && snapshot.native_cycle_id.is_none()
}

pub(super) fn observe_idle(
    since: Option<Instant>,
    snapshot: &WorkerSnapshot,
    activity: bool,
) -> Option<Instant> {
    idle(snapshot).then(|| {
        if activity {
            Instant::now()
        } else {
            since.unwrap_or_else(Instant::now)
        }
    })
}

fn eligible(enabled: bool, since: Option<Instant>, now: Instant, threshold: Duration) -> bool {
    enabled && since.is_some_and(|since| now.saturating_duration_since(since) >= threshold)
}

/// A host-owned collector can observe every eligible transition even if the
/// resident's single lane is occupied or it cannot see other users' processes.
/// This is a nomination only; the receiver must establish its own authority.
fn nominate(session_id: &str, reason: &'static str, workspace: &CleanupWorkspace) {
    if !enabled() {
        return;
    }
    if let (Ok(root), Ok(identity)) = (workspace.verified_root(), workspace.root_identity()) {
        tracing::info!(
            session = %session_id,
            reason,
            worktree = %root.display(),
            worktree_dev = identity.dev,
            worktree_ino = identity.ino,
            worktree_birth_secs = identity.birth_secs,
            worktree_birth_nanos = identity.birth_nanos,
            "Session lifecycle requested Cargo incremental reclamation"
        );
    }
}

impl Broker {
    fn capture_hibernating_cargo(
        &self,
        session_id: &str,
        session: Option<&StartSession>,
        snapshot: &WorkerSnapshot,
        since: Option<Instant>,
    ) -> Option<CleanupWorkspace> {
        if !idle(snapshot)
            || !eligible(enabled(), since, Instant::now(), idle_after())
            || self.args.spawn_mode != SpawnMode::SystemdUser
        {
            return None;
        }
        let session = session?;
        crate::session_workspace::capture_cleanup_workspace(
            self.args.worktree_root.for_session(session_id),
            session_id,
            Path::new(&session.cwd),
        )
        .ok()
    }

    fn schedule_hibernated_cargo(
        self: &Arc<Self>,
        session_id: String,
        workspace: CleanupWorkspace,
        hibernation: u64,
        ensure: u64,
    ) {
        nominate(&session_id, "hibernated", &workspace);
        let Ok(slot) = RECLAIM_SLOT.try_acquire() else {
            tracing::debug!(session = %session_id, "Cargo reclaim lane busy");
            return;
        };
        let broker = Arc::clone(self);
        tokio::spawn(async move {
            let _slot = slot;
            let gate = broker.session_lifecycle_gate(&session_id);
            // Do not wait behind a readmission. The ACK was already sent;
            // unrelated sessions never acquire this gate.
            let Ok(guard) = gate.try_lock() else {
                return;
            };
            // A session can wake and hibernate again before the spawned
            // job runs. A new declaration or hibernation invalidates the
            // old opportunity, even if all maps happen to be empty again.
            if broker.cargo_hibernation_seq.load(Ordering::Acquire) != hibernation
                || broker.ensure_ingress_seq.load(Ordering::Acquire) != ensure
                || broker.sessions.lock().contains_key(&session_id)
                || broker.workers.lock().contains_key(&session_id)
                || broker.launching.lock().contains(&session_id)
            {
                return;
            }
            drop(guard);
            let authorization = Arc::clone(&broker);
            let result = broker
                .detach_cargo(
                    &session_id,
                    &workspace,
                    "hibernated",
                    move || {
                        authorization.cargo_hibernation_seq.load(Ordering::Acquire) == hibernation
                            && authorization.ensure_ingress_seq.load(Ordering::Acquire) == ensure
                    },
                    move || gate.clone().try_lock_owned().ok(),
                )
                .await;
            finish(&session_id, result).await;
        });
    }

    pub(super) async fn reclaim_deleted_cargo(
        &self,
        session_id: &str,
        workspace: &CleanupWorkspace,
    ) -> Result<Vec<PathBuf>> {
        // Preserve the existing terminal root verification and continuation
        // on root replacement, even when the off-switch is set.
        workspace.verified_root()?;
        nominate(session_id, "terminal", workspace);
        let Ok(_slot) = RECLAIM_SLOT.try_acquire() else {
            tracing::debug!(session = %session_id, "Cargo reclaim lane busy");
            return Ok(Vec::new());
        };
        let result = self
            .detach_cargo(session_id, workspace, "terminal", || true, || Some(()))
            .await;
        Ok(finish(session_id, result).await)
    }

    async fn detach_cargo<G: Send + 'static>(
        &self,
        session_id: &str,
        workspace: &CleanupWorkspace,
        reason: &'static str,
        authorized: impl Fn() -> bool + Send + 'static,
        commit: impl Fn() -> Option<G> + Send + 'static,
    ) -> Result<Vec<Detached>> {
        if !enabled() || !authorized() {
            return Ok(Vec::new());
        }
        let root = workspace.verified_root()?;
        if !root.join("Cargo.toml").is_file() {
            return Ok(Vec::new());
        }
        let storage = self.args.worktree_root.storage_environment(&root)?;
        let build_template = storage
            .get("CARGO_BUILD_BUILD_DIR")
            .or_else(|| self.args.worker_environment.get("CARGO_BUILD_BUILD_DIR"))
            .cloned()
            .or_else(|| std::env::var("CARGO_BUILD_BUILD_DIR").ok());
        let layout = resolve_layout(&root, build_template.as_deref()).await?;
        if !enabled() || !authorized() || workspace.verified_root()? != root {
            return Ok(Vec::new());
        }
        let workspace = workspace.clone();
        let identity = workspace.root_identity()?;
        tracing::info!(
            session = %session_id,
            reason,
            worktree = %root.display(),
            worktree_dev = identity.dev,
            worktree_ino = identity.ino,
            worktree_birth_secs = identity.birth_secs,
            worktree_birth_nanos = identity.birth_nanos,
            build_directory = %layout.build.display(),
            target_directory = %layout.target.display(),
            "Session lifecycle nominated Cargo incremental reclamation"
        );
        tokio::task::spawn_blocking(move || {
            if !enabled() || !authorized() || workspace.verified_root()? != root {
                return Ok(Vec::new());
            }
            #[cfg(target_os = "linux")]
            {
                linux::detach(
                    &layout,
                    || enabled() && authorized(),
                    || {
                        let guard = commit()?;
                        (enabled() && authorized() && workspace.verified_root().is_ok())
                            .then_some(guard)
                    },
                )
            }
            #[cfg(not(target_os = "linux"))]
            {
                let _ = (layout, commit);
                Ok(Vec::new())
            }
        })
        .await
        .context("joining Cargo incremental observation")?
    }
}

#[derive(Debug)]
struct Layout {
    target: PathBuf,
    build: PathBuf,
}

#[derive(serde::Deserialize)]
struct Metadata {
    workspace_root: PathBuf,
    target_directory: PathBuf,
    build_directory: Option<PathBuf>,
}

/// A redirected directory is not owned merely because a manifest points to
/// it. Only a host-supplied workspace hash template can nominate it.
fn layout(root: &Path, metadata: Metadata, template: Option<&str>) -> Result<Layout> {
    ensure!(
        metadata.workspace_root == root,
        "Cargo workspace is not the Session root"
    );
    let target = root.join("target");
    ensure!(
        metadata.target_directory == target,
        "Cargo target is not Session-local"
    );
    let build = metadata.build_directory.unwrap_or_else(|| target.clone());
    if build != target {
        let base = template
            .and_then(|value| value.strip_suffix("/{workspace-path-hash}"))
            .map(Path::new)
            .filter(|path| path.is_absolute())
            .context("Cargo build directory has no trusted workspace hash template")?;
        let relative = build.strip_prefix(base)?;
        let parts = relative
            .components()
            .map(|part| part.as_os_str().to_str().unwrap_or_default())
            .collect::<Vec<_>>();
        ensure!(
            parts.len() == 2
                && parts[0].len() == 2
                && parts[1].len() == 14
                && parts
                    .iter()
                    .all(|part| part.bytes().all(|b| b.is_ascii_hexdigit())),
            "Cargo build directory is not a workspace hash expansion"
        );
    }
    Ok(Layout { target, build })
}

async fn resolve_layout(root: &Path, template: Option<&str>) -> Result<Layout> {
    use tokio::io::AsyncReadExt as _;
    ensure!(
        !rustix::process::geteuid().is_root(),
        "never run workspace Cargo metadata as root"
    );
    let mut command = Command::new("cargo");
    command
        .current_dir(root)
        .args([
            "metadata",
            "--offline",
            "--locked",
            "--no-deps",
            "--format-version",
            "1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if let Some(template) = template {
        // CLI precedence ensures a checkout cannot redirect a trusted hash
        // template to another workspace's cache through .cargo/config.toml.
        command.args([
            "--config",
            &format!("build.build-dir={}", serde_json::to_string(template)?),
        ]);
    }
    let mut child = command.spawn().context("starting offline Cargo metadata")?;
    let mut output = Vec::new();
    tokio::time::timeout(METADATA_TIMEOUT, async {
        child
            .stdout
            .take()
            .context("Cargo metadata stdout")?
            .take(METADATA_LIMIT + 1)
            .read_to_end(&mut output)
            .await?;
        ensure!(
            output.len() as u64 <= METADATA_LIMIT,
            "Cargo metadata exceeds limit"
        );
        ensure!(child.wait().await?.success(), "Cargo metadata refused");
        Ok::<(), anyhow::Error>(())
    })
    .await
    .context("Cargo metadata timed out")??;
    layout(root, serde_json::from_slice(&output)?, template)
}

struct Detached {
    path: PathBuf,
    bytes: u64,
    #[cfg(target_os = "linux")]
    quarantine: linux::Quarantine,
}

async fn finish(session_id: &str, result: Result<Vec<Detached>>) -> Vec<PathBuf> {
    let detached = match result {
        Ok(detached) => detached,
        Err(error) => {
            tracing::info!(session = %session_id, %error, "preserving Cargo incremental state");
            return Vec::new();
        }
    };
    let session_id = session_id.to_owned();
    tokio::task::spawn_blocking(move || {
        let mut removed = Vec::new();
        for entry in detached {
            let result = entry.unlink();
            match result {
                Ok(()) => {
                    tracing::info!(session = %session_id, estimated_allocated_bytes = entry.bytes, "reclaimed Cargo incremental state");
                    removed.push(entry.path);
                }
                Err(error) => tracing::warn!(session = %session_id, %error, "Cargo incremental quarantine retained"),
            }
        }
        removed
    }).await.unwrap_or_default()
}

impl Detached {
    fn unlink(&self) -> io::Result<()> {
        #[cfg(target_os = "linux")]
        {
            linux::unlink(self)
        }
        #[cfg(not(target_os = "linux"))]
        {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_threshold_and_switch_are_conservative() {
        let now = Instant::now();
        let old = now - Duration::from_hours(3);
        assert!(eligible(true, Some(old), now, Duration::from_hours(2)));
        assert!(!eligible(false, Some(old), now, Duration::from_hours(2)));
        assert!(!eligible(true, None, now, Duration::from_hours(2)));
        assert!(!eligible(true, Some(now), now, Duration::from_hours(2)));
    }

    #[test]
    fn a_reconnected_or_busy_worker_never_inherits_idle_age() {
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut snapshot = account_unit::new_registered_peer(
            "sess-1",
            "epoch-1",
            "generation-1",
            None,
            1,
            tx,
            true,
            false,
        )
        .snapshot;
        let old = Instant::now() - Duration::from_hours(3);
        assert_eq!(observe_idle(Some(old), &snapshot, false), None);
        snapshot.state = WorkerState::Running;
        snapshot.background_tasks = Some(0);
        assert_eq!(observe_idle(Some(old), &snapshot, false), Some(old));
        assert!(observe_idle(Some(old), &snapshot, true).unwrap() > old);
        assert!(observe_idle(None, &snapshot, false).unwrap() > old);
        snapshot.native_cycle_active = true;
        assert_eq!(observe_idle(Some(old), &snapshot, false), None);
        snapshot.native_cycle_active = false;
        snapshot.background_tasks = None;
        assert_eq!(observe_idle(Some(old), &snapshot, false), None);
    }

    #[test]
    fn layout_accepts_only_local_targets_and_admitted_hash_template() {
        let root = Path::new("/sessions/sess-1");
        let metadata = |build: &str| Metadata {
            workspace_root: root.into(),
            target_directory: root.join("target"),
            build_directory: Some(build.into()),
        };
        assert!(layout(root, metadata("/sessions/sess-1/target"), None).is_ok());
        assert!(layout(root, metadata("/cache/ab/123456789abcde"), None).is_err());
        assert!(
            layout(
                root,
                metadata("/cache/ab/123456789abcde"),
                Some("/cache/{workspace-path-hash}")
            )
            .is_ok()
        );
        assert!(
            layout(
                root,
                metadata("/other/ab/123456789abcde"),
                Some("/cache/{workspace-path-hash}")
            )
            .is_err()
        );
        assert!(
            layout(
                root,
                metadata("/cache/../other"),
                Some("/cache/{workspace-path-hash}")
            )
            .is_err()
        );
    }
}
