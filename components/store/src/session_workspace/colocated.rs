use super::*;

#[allow(clippy::too_many_arguments)]
pub(super) async fn create_worktree(
    request: PrepareWorkspaceRequest,
    worktree_root: &Path,
    fork_marker: PathBuf,
    source: PathBuf,
    repository: PathBuf,
    relative_path: PathBuf,
    destination: PathBuf,
    session_branch: String,
    session_branch_ref: String,
) -> Result<PreparedWorkspace> {
    let base_ref = format!("refs/cowboy/session-bases/{}", request.session_id);
    let branch_existed = git_ref_exists(&repository, &session_branch_ref).await?;
    let fork_base = resolve_fork_base(&repository, &request, branch_existed).await?;
    let (revision, head_ref, base_ref_created) = if branch_existed {
        (
            git_output(
                &repository,
                ["rev-parse", &format!("{session_branch_ref}^{{commit}}")],
            )
            .await
            .context("resolving existing session branch")?,
            None,
            false,
        )
    } else if let Some(base) = &fork_base {
        (base.revision.clone(), None, false)
    } else if git_output(&repository, ["remote"]).await?.is_empty() {
        (
            git_output(&repository, ["rev-parse", "--verify", "HEAD^{commit}"])
                .await
                .context("local workspace needs an initial commit before it can be isolated")?,
            None,
            false,
        )
    } else {
        let (revision, head_ref) = fetch_default_branch(&repository, &base_ref).await?;
        (revision, Some(head_ref), true)
    };

    tokio::fs::create_dir_all(worktree_root)
        .await
        .with_context(|| format!("creating worktree root {}", worktree_root.display()))?;
    if fork_base.is_some() {
        tokio::fs::create_dir_all(fork_marker.parent().expect("marker has a parent"))
            .await
            .context("creating fork marker directory")?;
        tokio::fs::write(&fork_marker, b"")
            .await
            .context("recording fork preparation")?;
    }
    if branch_existed {
        remove_stale_destination_registration(&repository, &destination).await?;
    }
    let added = if branch_existed {
        git_output(
            &repository,
            [
                OsStr::new("worktree"),
                OsStr::new("add"),
                destination.as_os_str(),
                OsStr::new(&session_branch_ref),
            ],
        )
        .await
    } else {
        git_output(
            &repository,
            [
                OsStr::new("worktree"),
                OsStr::new("add"),
                OsStr::new("-b"),
                OsStr::new(&session_branch),
                destination.as_os_str(),
                OsStr::new(&revision),
            ],
        )
        .await
    };
    if let Err(error) = added.with_context(|| {
        format!(
            "creating isolated session worktree {}",
            destination.display()
        )
    }) {
        // The command may have created a branch or a recoverable partial
        // worktree before failing. Preserve both; a retry can prove and reuse
        // them. Only the internal fetched-base ref is disposable here.
        if base_ref_created {
            let _ = git_command(&repository, ["update-ref", "-d", &base_ref]).await;
        }
        return Err(error);
    }
    let validated = async {
        if let Some(base) = &fork_base {
            copy_fork_state(base, &destination).await?;
            tokio::fs::remove_file(&fork_marker)
                .await
                .context("completing fork preparation")?;
        }
        let checkout = destination
            .canonicalize()
            .with_context(|| format!("canonicalizing new worktree {}", destination.display()))?;
        let path = checkout
            .join(&relative_path)
            .canonicalize()
            .with_context(|| {
                format!(
                    "canonicalizing selected workspace {} in new worktree {}",
                    relative_path.display(),
                    checkout.display()
                )
            })?;
        if !path.starts_with(&checkout) {
            bail!(
                "selected workspace escapes new session worktree {}",
                checkout.display()
            );
        }
        Ok::<_, anyhow::Error>(path)
    }
    .await;
    let path = match validated {
        Ok(value) => value,
        Err(error) => {
            cleanup_failed_creation(
                &repository,
                &destination,
                &base_ref,
                &session_branch_ref,
                base_ref_created,
                !branch_existed,
            )
            .await;
            return Err(error);
        }
    };
    Ok(PreparedWorkspace {
        path: path.display().to_string(),
        source_path: source.display().to_string(),
        revision: Some(revision),
        upstream_ref: head_ref,
        isolated: true,
        created: true,
    })
}

async fn fetch_default_branch(repository: &Path, base_ref: &str) -> Result<(String, String)> {
    let remote_head = git_remote_output(repository, ["ls-remote", "--symref", "origin", "HEAD"])
        .await
        .context("resolving origin default branch")?;
    let head_ref = parse_remote_head(&remote_head)?;
    let remote_branch = head_ref
        .strip_prefix("refs/heads/")
        .context("origin HEAD is not a branch")?;
    git_output(repository, ["check-ref-format", "--branch", remote_branch])
        .await
        .context("validating origin default branch")?;
    let refspec = format!("+{head_ref}:{base_ref}");
    // A plain fetch also refreshes `refs/remotes/origin/*`, which Review
    // compares against. When another fetch holds that ref (two sessions
    // prepared at once from one checkout, or the user's own fetch), it
    // fails with "cannot lock ref"; the competing fetch refreshes the
    // tracking ref anyway, so retry writing only this session's base.
    let fetched = git_remote_output(repository, ["fetch", "origin", refspec.as_str()]).await;
    match fetched {
        Err(error) if format!("{error:#}").contains("cannot lock ref") => {
            tracing::warn!(
                repository = %repository.display(),
                error = %format!("{error:#}"),
                "remote-tracking ref busy; fetching only the session base"
            );
            git_remote_output(
                repository,
                [
                    "fetch",
                    "--no-write-fetch-head",
                    "--refmap=",
                    "origin",
                    refspec.as_str(),
                ],
            )
            .await
            .map(|_| ())
        }
        other => other.map(|_| ()),
    }
    .context("fetching origin default branch for isolated session")?;
    let revision_spec = format!("{base_ref}^{{commit}}");
    let revision = git_output(repository, ["rev-parse", revision_spec.as_str()])
        .await
        .context("resolving fetched session base")?;
    Ok((revision, head_ref))
}

use cowboy_wire::execution_environment::{ColocatedPendingV1, WorkspaceLocation};
use cowboy_wire::machine_protocol::{
    MachineWorkspace,
    colocated::{Outcome, Refusal},
};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Marker {
    schema: u16,
    session_id: String,
    preparation_id: String,
    worktree_incarnation: String,
}

pub async fn prepare_colocated(
    pending: &ColocatedPendingV1,
    roots: &WorktreeRoots,
    configured: &[MachineWorkspace],
) -> Outcome {
    match prepare_attested(pending, roots, configured).await {
        Ok(outcome) => outcome,
        Err(code) => Outcome::Refused { code },
    }
}

async fn prepare_attested(
    pending: &ColocatedPendingV1,
    roots: &WorktreeRoots,
    configured: &[MachineWorkspace],
) -> std::result::Result<Outcome, Refusal> {
    use Refusal::*;
    let io = |_| IoError;
    pending.validate().map_err(|_| WorktreeConflict)?;
    validate_session_id(&pending.session_id).map_err(io)?;
    let source = PathBuf::from(&pending.source_path);
    let workspace = configured
        .iter()
        .find(|workspace| workspace.id == pending.workspace_id)
        .ok_or(WorkspaceNotConfigured)?;
    let canonical = source.canonicalize().map_err(|_| SourceNotCanonical)?;
    if !canonical.is_dir() || canonical.as_os_str() != workspace.canonical_path.as_str() {
        return Err(WorkspaceNotConfigured);
    }
    if canonical.as_os_str() != source.as_os_str() {
        return Err(SourceNotCanonical);
    }
    let root = roots.for_source(&pending.session_id, &source).map_err(io)?;
    let _lock = acquire_session_lock(root, &pending.session_id)
        .await
        .map_err(io)?;
    let root = root.canonicalize().map_err(|_| IoError)?;
    let root = root.as_path();
    match root
        .join(".forks")
        .join(&pending.session_id)
        .symlink_metadata()
    {
        Ok(_) => return Err(WorktreeConflict),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(IoError),
    }
    let repository = git_maybe(&source, ["rev-parse", "--show-toplevel"])
        .await
        .map_err(io)?
        .ok_or(SharedRoot)?;
    let repository = PathBuf::from(repository)
        .canonicalize()
        .map_err(|_| IoError)?;
    let relative = source
        .strip_prefix(&repository)
        .map_err(|_| SourceNotCanonical)?
        .to_owned();
    let destination = root.join(&pending.session_id);
    let branch = format!("cowboy/{}", pending.session_id);
    let branch_ref = format!("refs/heads/{branch}");
    let candidate = destination.join(&relative);
    if candidate.starts_with(&source)
        || source.starts_with(&candidate)
        || destination.starts_with(&repository)
    {
        return Err(CwdOverlapsSource);
    }
    let mut created = false;
    let mut branch_existed = false;
    match destination.symlink_metadata() {
        Ok(metadata) if !metadata.is_dir() => return Err(ForeignWorktree),
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            branch_existed = git_ref_exists(&repository, &branch_ref).await.map_err(io)?;
            let prepared = create_worktree(
                PrepareWorkspaceRequest {
                    root: pending.source_path.clone(),
                    session_id: pending.session_id.clone(),
                    base_session_id: None,
                    include_uncommitted: None,
                    base_worktree: None,
                },
                root,
                root.join(".forks").join(&pending.session_id),
                source.clone(),
                repository.clone(),
                relative.clone(),
                destination.clone(),
                branch.clone(),
                branch_ref.clone(),
            )
            .await
            .map_err(io)?;
            created = prepared.created;
            if !prepared.isolated {
                return Err(SharedRoot);
            }
        }
        Err(_) => return Err(IoError),
    }
    let checked = async {
        let checkout = destination.canonicalize().map_err(|_| IoError)?;
        let gitdir = private_gitdir(&checkout, &repository)
            .await
            .ok_or(ForeignWorktree)?;
        let cwd = checkout
            .join(relative)
            .canonicalize()
            .map_err(|_| IoError)?;
        if !cwd.starts_with(&checkout) || !cwd.is_dir() {
            return Err(ForeignWorktree);
        }
        if cwd.starts_with(&source) || source.starts_with(&cwd) {
            return Err(CwdOverlapsSource);
        }
        Ok((checkout, gitdir, cwd))
    }
    .await;
    let (checkout, gitdir, cwd) = match checked {
        Ok(paths) => paths,
        Err(code) => {
            if created {
                cleanup_failed_creation(
                    &repository,
                    &destination,
                    &format!("refs/cowboy/session-bases/{}", pending.session_id),
                    &branch_ref,
                    !branch_existed,
                    !branch_existed,
                )
                .await;
            }
            return Err(code);
        }
    };
    let marker = attest_marker(&gitdir, &checkout, &branch, pending).await?;
    let workspace = WorkspaceLocation {
        id: pending.workspace_id.clone(),
        worktree_id: pending.session_id.clone(),
        source_path: pending.source_path.clone(),
        cwd: cwd.to_str().ok_or(IoError)?.to_owned(),
    };
    Ok(Outcome::Prepared {
        workspace,
        worktree_incarnation: marker.worktree_incarnation,
    })
}

async fn private_gitdir(checkout: &Path, repository: &Path) -> Option<PathBuf> {
    async fn resolve(path: &Path, flag: &str) -> Option<PathBuf> {
        PathBuf::from(
            git_output(path, ["rev-parse", "--path-format=absolute", flag])
                .await
                .ok()?,
        )
        .canonicalize()
        .ok()
    }
    if resolve(checkout, "--show-toplevel").await?.as_path() != checkout {
        return None;
    }
    let common = resolve(repository, "--git-common-dir").await?;
    if resolve(checkout, "--git-common-dir").await? != common {
        return None;
    }
    let gitdir = resolve(checkout, "--git-dir").await?;
    if gitdir.parent() != Some(common.join("worktrees").as_path()) {
        return None;
    }
    let back_pointer = tokio::fs::read_to_string(gitdir.join("gitdir"))
        .await
        .ok()?;
    let registration = gitdir.join(back_pointer.trim_end()).canonicalize().ok()?;
    (registration == checkout.join(".git")).then_some(gitdir)
}

async fn attest_marker(
    gitdir: &Path,
    checkout: &Path,
    branch: &str,
    pending: &ColocatedPendingV1,
) -> std::result::Result<Marker, Refusal> {
    use Refusal::*;
    let path = gitdir.join("cowboy-colocated.json");
    match path.symlink_metadata() {
        Ok(metadata) if metadata.is_file() => {
            let bytes = std::fs::read(path).map_err(|_| IoError)?;
            let marker: Marker = serde_json::from_slice(&bytes).map_err(|_| WorktreeConflict)?;
            if marker.schema != 1
                || marker.session_id != pending.session_id
                || marker.preparation_id != pending.preparation_id
                || marker.worktree_incarnation.len() != 32
                || !marker
                    .worktree_incarnation
                    .bytes()
                    .all(|byte| byte.is_ascii_hexdigit())
            {
                return Err(WorktreeConflict);
            }
            // A previous response may have been lost after rename but before sync.
            File::open(gitdir)
                .and_then(|dir| dir.sync_all())
                .map_err(|_| IoError)?;
            return Ok(marker);
        }
        Ok(_) => return Err(WorktreeConflict),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(IoError),
    }
    if current_branch(checkout)
        .await
        .map_err(|_| IoError)?
        .as_deref()
        != Some(branch)
        || !git_output(checkout, ["status", "--porcelain", "--untracked-files=all"])
            .await
            .map_err(|_| IoError)?
            .is_empty()
    {
        return Err(WorktreeConflict);
    }
    let marker = Marker {
        schema: 1,
        session_id: pending.session_id.clone(),
        preparation_id: pending.preparation_id.clone(),
        worktree_incarnation: format!("{:032x}", rand::random::<u128>()),
    };
    let temp = tempfile::NamedTempFile::new_in(gitdir).map_err(|_| IoError)?;
    serde_json::to_writer(temp.as_file(), &marker).map_err(|_| IoError)?;
    temp.as_file().sync_all().map_err(|_| IoError)?;
    temp.persist(path).map_err(|_| IoError)?;
    File::open(gitdir)
        .and_then(|dir| dir.sync_all())
        .map_err(|_| IoError)?;
    Ok(marker)
}

#[cfg(test)]
#[tokio::test]
async fn colocated_attestation_replays_under_the_worktree_lock() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().canonicalize().unwrap().join("repo");
    std::fs::create_dir(&source).unwrap();
    git_output(&source, ["init"]).await.unwrap();
    git_output(
        &source,
        [
            "-c",
            "user.name=Cowboy",
            "-c",
            "user.email=test@example.com",
            "commit",
            "--allow-empty",
            "-m",
            "initial",
        ],
    )
    .await
    .unwrap();
    let roots = WorktreeRoots::single(temp.path().join("worktrees"));
    let workspace = MachineWorkspace {
        id: "repo".into(),
        display_name: "repo".into(),
        canonical_path: source.to_str().unwrap().into(),
    };
    let configured = [workspace];
    let mut pending: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "first",
        "session_id": "session", "machine_id": "machine", "workspace_id": "repo",
        "source_path": source, "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e"
    }))
    .unwrap();
    let nested = WorktreeRoots::single(source.join("worktrees"));
    assert_eq!(
        prepare_colocated(&pending, &nested, &configured).await,
        Outcome::Refused {
            code: Refusal::CwdOverlapsSource
        }
    );
    assert!(!nested.primary().join(&pending.session_id).exists());
    assert!(
        !git_ref_exists(&source, "refs/heads/cowboy/session")
            .await
            .unwrap()
    );

    let mut missing = pending.clone();
    missing.workspace_id = "missing".into();
    missing.source_path = source.join("absent").display().to_string();
    assert_eq!(
        prepare_colocated(&missing, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::WorkspaceNotConfigured
        }
    );
    let mut alias = configured.clone();
    alias[0].canonical_path = source.join(".").display().to_string();
    assert_eq!(
        prepare_colocated(&pending, &roots, &alias).await,
        Outcome::Refused {
            code: Refusal::WorkspaceNotConfigured
        }
    );

    let (first, replay) = tokio::join!(
        prepare_colocated(&pending, &roots, &configured),
        prepare_colocated(&pending, &roots, &configured),
    );
    assert!(matches!(first, Outcome::Prepared { .. }), "{first:?}");
    assert_eq!(first, replay);
    pending.preparation_id = "second".into();
    assert_eq!(
        prepare_colocated(&pending, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::WorktreeConflict
        }
    );
}
