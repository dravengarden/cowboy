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
    let branch_existed = git_ref_exists(&repository, &session_branch_ref).await?;
    create_worktree_from_branch(
        request,
        worktree_root,
        fork_marker,
        source,
        repository,
        relative_path,
        destination,
        session_branch,
        session_branch_ref,
        branch_existed,
    )
    .await
}

/// The caller has selected whether to create a new branch or reuse an
/// existing one. In particular, a colocated fork must never switch from
/// creating the requested snapshot to reusing a branch that appears later.
#[allow(clippy::too_many_arguments)]
async fn create_worktree_from_branch(
    request: PrepareWorkspaceRequest,
    worktree_root: &Path,
    fork_marker: PathBuf,
    source: PathBuf,
    repository: PathBuf,
    relative_path: PathBuf,
    destination: PathBuf,
    session_branch: String,
    session_branch_ref: String,
    branch_existed: bool,
) -> Result<PreparedWorkspace> {
    let base_ref = format!("refs/cowboy/session-bases/{}", request.session_id);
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
        if fork_base.is_some() {
            tokio::fs::remove_file(&fork_marker)
                .await
                .context("completing fork preparation")?;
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

use cowboy_wire::execution_environment::{
    ColocatedBindingV1, ColocatedPendingV1, WorkspaceLocation,
};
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    base_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    include_uncommitted: Option<bool>,
}

impl Marker {
    fn matches(&self, pending: &ColocatedPendingV1) -> bool {
        self.schema == 1
            && self.session_id == pending.session_id
            && self.preparation_id == pending.preparation_id
            && self.base_session_id == pending.base_session_id
            && self.include_uncommitted == pending.include_uncommitted
            && self.worktree_incarnation.len() == 32
            && self
                .worktree_incarnation
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit())
    }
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

async fn resolve_colocated_base_worktree(
    pending: &ColocatedPendingV1,
    roots: &WorktreeRoots,
    source: &Path,
    repository: &Path,
) -> std::result::Result<Option<PathBuf>, Refusal> {
    use Refusal::*;
    let Some(base) = pending.base_session_id.as_deref() else {
        return Ok(None);
    };
    validate_session_id(base).map_err(|_| WorktreeConflict)?;
    if base == pending.session_id {
        return Err(WorktreeConflict);
    }
    let root = roots.for_source(base, source).map_err(|_| IoError)?;
    let root = root.canonicalize().map_err(|_| IoError)?;
    let base_path = root.join(base);
    if !base_path.symlink_metadata().map_err(|_| IoError)?.is_dir()
        || base_path.canonicalize().map_err(|_| IoError)? != base_path
        || base_path.starts_with(repository)
        || source.starts_with(&base_path)
        || private_gitdir(&base_path, repository).await.is_none()
    {
        return Err(ForeignWorktree);
    }
    // An interrupted ordinary or colocated fork must not become the base of
    // another session. Its branch and worktree alone do not prove completion.
    ensure_no_fork_marker(&root.join(".forks").join(base))?;
    Ok(Some(base_path))
}

fn ensure_no_fork_marker(marker: &Path) -> std::result::Result<(), Refusal> {
    match marker.symlink_metadata() {
        Ok(_) => Err(Refusal::WorktreeConflict),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(Refusal::IoError),
    }
}

/// Keep an interrupted or uncertain creation fenced. A synchronous failure
/// that demonstrably left neither a checkout nor its Git identities may retry.
async fn clear_rolled_back_fork(
    repository: &Path,
    destination: &Path,
    branch_ref: &str,
    fork_marker: &Path,
) {
    use std::os::unix::ffi::OsStrExt as _;
    if !matches!(destination.symlink_metadata(), Err(error) if error.kind() == std::io::ErrorKind::NotFound)
        || !git_ref_exists(repository, branch_ref)
            .await
            .is_ok_and(|exists| !exists)
    {
        return;
    }
    let unregistered = git_command(repository, ["worktree", "list", "--porcelain", "-z"])
        .await
        .is_ok_and(|output| {
            output.status.success()
                && !output.stdout.split(|byte| *byte == 0).any(|record| {
                    record.strip_prefix(b"worktree ") == Some(destination.as_os_str().as_bytes())
                })
        });
    if unregistered {
        let _ = tokio::fs::remove_file(fork_marker).await;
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
    if !canonical.is_dir()
        || Path::new(&workspace.canonical_path)
            .canonicalize()
            .ok()
            .as_ref()
            != Some(&canonical)
    {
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
    let fork_marker = root.join(".forks").join(&pending.session_id);
    ensure_no_fork_marker(&fork_marker)?;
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
            if pending.base_session_id.is_some() && branch_existed {
                return Err(WorktreeConflict);
            }
            let base_worktree =
                resolve_colocated_base_worktree(pending, roots, &source, &repository).await?;
            let prepared = create_worktree_from_branch(
                PrepareWorkspaceRequest {
                    root: pending.source_path.clone(),
                    session_id: pending.session_id.clone(),
                    base_session_id: pending.base_session_id.clone(),
                    include_uncommitted: pending.include_uncommitted,
                    base_worktree,
                },
                root,
                fork_marker.clone(),
                source.clone(),
                repository.clone(),
                relative.clone(),
                destination.clone(),
                branch.clone(),
                branch_ref.clone(),
                branch_existed,
            )
            .await;
            let prepared = match prepared {
                Ok(prepared) => prepared,
                Err(_) => {
                    if pending.base_session_id.is_some() {
                        clear_rolled_back_fork(
                            &repository,
                            &destination,
                            &branch_ref,
                            &fork_marker,
                        )
                        .await;
                    }
                    return Err(IoError);
                }
            };
            created = prepared.created;
            if !prepared.isolated {
                return Err(SharedRoot);
            }
        }
        Err(_) => return Err(IoError),
    }
    let checked = check_checkout(&destination, &repository, &relative, &source).await;
    let (gitdir, cwd) = match checked {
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
    let marker = attest_marker(&gitdir, &destination, &branch, pending, created).await?;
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

async fn check_checkout(
    destination: &Path,
    repository: &Path,
    relative: &Path,
    source: &Path,
) -> std::result::Result<(PathBuf, PathBuf), Refusal> {
    use Refusal::*;
    let checkout = destination.canonicalize().map_err(|_| IoError)?;
    if checkout != destination {
        return Err(ForeignWorktree);
    }
    let gitdir = private_gitdir(&checkout, repository)
        .await
        .ok_or(ForeignWorktree)?;
    let cwd = checkout
        .join(relative)
        .canonicalize()
        .map_err(|_| IoError)?;
    if !cwd.starts_with(&checkout) || !cwd.is_dir() {
        return Err(ForeignWorktree);
    }
    if cwd.starts_with(source) || source.starts_with(&cwd) {
        return Err(CwdOverlapsSource);
    }
    Ok((gitdir, cwd))
}

/// Read-only validation of the exact attestation before every fresh worker
/// spawn, including replacement after a reset or a Machine restart.
/// A missing/replaced worktree is not permission to create a new one.
pub async fn verify_colocated_launch(
    binding: &ColocatedBindingV1,
    roots: &WorktreeRoots,
) -> Result<()> {
    binding.validate().map_err(anyhow::Error::msg)?;
    let pending = &binding.pending;
    validate_session_id(&pending.session_id)?;
    let source = PathBuf::from(&pending.source_path);
    let cwd = PathBuf::from(&binding.workspace.cwd);
    let root = roots
        .existing_session(&pending.session_id)
        .context("colocated worktree is missing")?;
    let checkout = root.canonicalize()?.join(&pending.session_id);
    anyhow::ensure!(
        source.canonicalize()? == source
            && checkout.symlink_metadata()?.is_dir()
            && checkout.canonicalize()? == checkout
            && cwd.is_dir()
            && cwd.canonicalize()? == cwd
            && cwd.starts_with(&checkout),
        "colocated worktree was replaced"
    );
    let repository = PathBuf::from(git_output(&source, ["rev-parse", "--show-toplevel"]).await?)
        .canonicalize()?;
    let relative = source.strip_prefix(&repository)?;
    anyhow::ensure!(
        checkout.join(relative).canonicalize()? == cwd,
        "colocated worktree cwd differs from its attestation"
    );
    let gitdir = private_gitdir(&checkout, &repository)
        .await
        .context("colocated worktree registration differs from its attestation")?;
    let marker = gitdir.join("cowboy-colocated.json");
    let metadata = marker.symlink_metadata()?;
    anyhow::ensure!(
        metadata.is_file() && metadata.len() <= 8192,
        "invalid colocated worktree marker"
    );
    let observed: Marker = serde_json::from_slice(&std::fs::read(marker)?)?;
    anyhow::ensure!(
        observed.matches(pending) && observed.worktree_incarnation == binding.worktree_incarnation,
        "colocated worktree incarnation differs from its attestation"
    );
    Ok(())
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
    created: bool,
) -> std::result::Result<Marker, Refusal> {
    use Refusal::*;
    let path = gitdir.join("cowboy-colocated.json");
    match path.symlink_metadata() {
        Ok(metadata) if metadata.is_file() && metadata.len() <= 8192 => {
            let bytes = std::fs::read(path).map_err(|_| IoError)?;
            let marker: Marker = serde_json::from_slice(&bytes).map_err(|_| WorktreeConflict)?;
            if !marker.matches(pending) {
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
    {
        return Err(WorktreeConflict);
    }
    if pending.base_session_id.is_some() {
        if !created {
            return Err(WorktreeConflict);
        }
    } else if !git_output(checkout, ["status", "--porcelain", "--untracked-files=all"])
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
        base_session_id: pending.base_session_id.clone(),
        include_uncommitted: pending.include_uncommitted,
    };
    let temp = tempfile::NamedTempFile::new_in(gitdir).map_err(|_| IoError)?;
    serde_json::to_writer(temp.as_file(), &marker).map_err(|_| IoError)?;
    temp.as_file().sync_all().map_err(|_| IoError)?;
    temp.persist_noclobber(path).map_err(|_| IoError)?;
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
    let alias_path = temp.path().join("source-alias");
    std::os::unix::fs::symlink(&source, &alias_path).unwrap();
    alias[0].canonical_path = alias_path.display().to_string();
    let mut unresolved = pending.clone();
    unresolved.source_path = alias[0].canonical_path.clone();
    assert_eq!(
        prepare_colocated(&unresolved, &roots, &alias).await,
        Outcome::Refused {
            code: Refusal::SourceNotCanonical
        }
    );

    let (first, replay) = tokio::join!(
        prepare_colocated(&pending, &roots, &configured),
        prepare_colocated(&pending, &roots, &alias),
    );
    assert_eq!(first, replay);
    let Outcome::Prepared {
        workspace,
        worktree_incarnation,
    } = first
    else {
        panic!("expected prepared worktree");
    };
    let binding = pending.finalize(workspace, worktree_incarnation).unwrap();
    verify_colocated_launch(&binding, &roots).await.unwrap();
    // Normal native edits do not invalidate an attested worktree.
    std::fs::write(
        Path::new(&binding.workspace.cwd).join("modified"),
        "local edit",
    )
    .unwrap();
    verify_colocated_launch(&binding, &roots).await.unwrap();
    let mut stale = binding.clone();
    stale.worktree_incarnation = "wrong-incarnation".into();
    assert!(verify_colocated_launch(&stale, &roots).await.is_err());
    let mut other = binding.clone();
    other.workspace.cwd = source.display().to_string();
    assert!(verify_colocated_launch(&other, &roots).await.is_err());
    let gitdir = git_output(
        Path::new(&binding.workspace.cwd),
        ["rev-parse", "--absolute-git-dir"],
    )
    .await
    .unwrap();
    std::fs::remove_file(Path::new(&gitdir).join("cowboy-colocated.json")).unwrap();
    assert!(verify_colocated_launch(&binding, &roots).await.is_err());
    pending.preparation_id = "second".into();
    assert_eq!(
        prepare_colocated(&pending, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::WorktreeConflict
        }
    );
}

#[cfg(test)]
#[tokio::test]
async fn colocated_fork_copies_source_worktree_and_attests_replay() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().canonicalize().unwrap().join("repo");
    std::fs::create_dir(&source).unwrap();
    git_output(&source, ["init"]).await.unwrap();
    std::fs::write(source.join("tracked.txt"), "initial\n").unwrap();
    git_output(&source, ["add", "tracked.txt"]).await.unwrap();
    git_output(
        &source,
        [
            "-c",
            "user.name=Cowboy",
            "-c",
            "user.email=test@example.com",
            "commit",
            "-m",
            "initial",
        ],
    )
    .await
    .unwrap();
    let legacy = temp.path().join("legacy-worktrees");
    let roots = WorktreeRoots::moved(temp.path().join("worktrees"), legacy.clone());
    let configured = [MachineWorkspace {
        id: "repo".into(),
        display_name: "repo".into(),
        canonical_path: source.to_str().unwrap().into(),
    }];

    // Prepare a source session worktree with a commit, dirty tracked file, and untracked file.
    let base_prepared = prepare(
        PrepareWorkspaceRequest {
            root: source.to_str().unwrap().into(),
            session_id: "sess-base".into(),
            base_session_id: None,
            include_uncommitted: None,
            base_worktree: None,
        },
        &legacy,
    )
    .await
    .unwrap();
    let base_dir = PathBuf::from(&base_prepared.path);
    std::fs::write(base_dir.join("committed.txt"), "from-base-commit\n").unwrap();
    git_output(&base_dir, ["add", "committed.txt"])
        .await
        .unwrap();
    git_output(
        &base_dir,
        [
            "-c",
            "user.name=Cowboy",
            "-c",
            "user.email=test@example.com",
            "commit",
            "-m",
            "base commit",
        ],
    )
    .await
    .unwrap();
    std::fs::write(base_dir.join("tracked.txt"), "dirty-edit\n").unwrap();
    std::fs::write(base_dir.join("untracked.txt"), "scratch\n").unwrap();

    // Default fork copies both committed and uncommitted state and replays idempotently.
    let child_pending: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "prep-child",
        "session_id": "sess-child", "machine_id": "machine", "workspace_id": "repo",
        "source_path": source, "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e",
        "base_session_id": "sess-base"
    }))
    .unwrap();
    let first = prepare_colocated(&child_pending, &roots, &configured).await;
    let replay = prepare_colocated(&child_pending, &roots, &configured).await;
    assert_eq!(first, replay);
    let Outcome::Prepared {
        workspace,
        worktree_incarnation,
    } = first
    else {
        panic!("expected prepared forked colocated worktree, got {first:?}");
    };
    let child_dir = PathBuf::from(&workspace.cwd);
    assert_eq!(
        std::fs::read_to_string(child_dir.join("committed.txt")).unwrap(),
        "from-base-commit\n"
    );
    assert_eq!(
        std::fs::read_to_string(child_dir.join("tracked.txt")).unwrap(),
        "dirty-edit\n"
    );
    assert_eq!(
        std::fs::read_to_string(child_dir.join("untracked.txt")).unwrap(),
        "scratch\n"
    );
    let binding = child_pending
        .finalize(workspace, worktree_incarnation)
        .unwrap();
    verify_colocated_launch(&binding, &roots).await.unwrap();

    // A retry is identity-based, not another snapshot of a changing source.
    std::fs::write(base_dir.join("tracked.txt"), "later edit\n").unwrap();
    assert_eq!(
        prepare_colocated(&child_pending, &roots, &configured).await,
        replay
    );
    assert_eq!(
        std::fs::read_to_string(child_dir.join("tracked.txt")).unwrap(),
        "dirty-edit\n"
    );
    let mut changed = binding.clone();
    changed.pending.include_uncommitted = Some(false);
    assert!(verify_colocated_launch(&changed, &roots).await.is_err());
    assert_eq!(
        prepare_colocated(&changed.pending, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::WorktreeConflict
        }
    );
    changed.pending.include_uncommitted = None;
    changed.pending.base_session_id = Some("different-base".into());
    assert_eq!(
        prepare_colocated(&changed.pending, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::WorktreeConflict
        }
    );

    // A finalized colocated worktree can itself be the source of a fork.
    let mut grandchild = child_pending.clone();
    grandchild.session_id = "sess-grandchild".into();
    grandchild.preparation_id = "prep-grandchild".into();
    grandchild.base_session_id = Some(child_pending.session_id.clone());
    let Outcome::Prepared {
        workspace,
        worktree_incarnation,
    } = prepare_colocated(&grandchild, &roots, &configured).await
    else {
        panic!("expected a copy of the finalized colocated source");
    };
    let grandchild = grandchild
        .finalize(workspace, worktree_incarnation)
        .unwrap();
    verify_colocated_launch(&grandchild, &roots).await.unwrap();
    assert_eq!(
        std::fs::read_to_string(Path::new(&grandchild.workspace.cwd).join("tracked.txt")).unwrap(),
        "dirty-edit\n"
    );
    assert_eq!(
        std::fs::read_to_string(Path::new(&grandchild.workspace.cwd).join("untracked.txt"))
            .unwrap(),
        "scratch\n"
    );

    // Head-only fork copies commits and omits uncommitted/untracked changes.
    let head_only_pending: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "prep-head",
        "session_id": "sess-head-only", "machine_id": "machine", "workspace_id": "repo",
        "source_path": source, "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e",
        "base_session_id": "sess-base", "include_uncommitted": false
    }))
    .unwrap();
    let Outcome::Prepared {
        workspace: head_ws,
        worktree_incarnation: head_inc,
    } = prepare_colocated(&head_only_pending, &roots, &configured).await
    else {
        panic!("expected prepared head-only colocated worktree");
    };
    let head_dir = PathBuf::from(&head_ws.cwd);
    assert_eq!(
        std::fs::read_to_string(head_dir.join("committed.txt")).unwrap(),
        "from-base-commit\n"
    );
    assert_eq!(
        std::fs::read_to_string(head_dir.join("tracked.txt")).unwrap(),
        "initial\n"
    );
    assert!(!head_dir.join("untracked.txt").exists());
    let head_binding = head_only_pending.finalize(head_ws, head_inc).unwrap();
    verify_colocated_launch(&head_binding, &roots)
        .await
        .unwrap();

    // A pre-existing branch must fail closed rather than silently skipping the fork base.
    git_output(&source, ["branch", "cowboy/sess-stale-branch"])
        .await
        .unwrap();
    let stale_branch_pending: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "prep-stale",
        "session_id": "sess-stale-branch", "machine_id": "machine", "workspace_id": "repo",
        "source_path": source, "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e",
        "base_session_id": "sess-base"
    }))
    .unwrap();
    assert_eq!(
        prepare_colocated(&stale_branch_pending, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::WorktreeConflict
        }
    );
    assert!(
        !roots
            .primary()
            .join(&stale_branch_pending.session_id)
            .exists()
    );
    assert!(
        git_ref_exists(&source, "refs/heads/cowboy/sess-stale-branch")
            .await
            .unwrap()
    );

    // An existing unmarked worktree cannot be attested as a fork on retry.
    let child_gitdir = git_output(&child_dir, ["rev-parse", "--absolute-git-dir"])
        .await
        .unwrap();
    std::fs::remove_file(Path::new(&child_gitdir).join("cowboy-colocated.json")).unwrap();
    assert_eq!(
        prepare_colocated(&child_pending, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::WorktreeConflict
        }
    );

    // A missing base worktree refuses cleanly without creating the destination.
    let missing_base_pending: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "prep-missing",
        "session_id": "sess-missing-base", "machine_id": "machine", "workspace_id": "repo",
        "source_path": source, "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e",
        "base_session_id": "sess-absent"
    }))
    .unwrap();
    assert_eq!(
        prepare_colocated(&missing_base_pending, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::IoError
        }
    );
    assert!(!roots.primary().join("sess-missing-base").exists());
    assert!(
        !git_ref_exists(&source, "refs/heads/cowboy/sess-missing-base")
            .await
            .unwrap()
    );

    // Only a real, private Git registration under an allowed root is a base.
    let mut invalid_base = missing_base_pending;
    invalid_base.base_session_id = Some("sess-link".into());
    std::os::unix::fs::symlink(&base_dir, roots.primary().join("sess-link")).unwrap();
    assert_eq!(
        prepare_colocated(&invalid_base, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::ForeignWorktree
        }
    );
    invalid_base.base_session_id = Some("sess-unregistered".into());
    std::fs::create_dir(roots.primary().join("sess-unregistered")).unwrap();
    assert_eq!(
        prepare_colocated(&invalid_base, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::ForeignWorktree
        }
    );
    invalid_base.base_session_id = Some("sess-base".into());
    std::fs::create_dir_all(legacy.join(".forks")).unwrap();
    std::fs::write(legacy.join(".forks/sess-base"), b"").unwrap();
    assert_eq!(
        prepare_colocated(&invalid_base, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::WorktreeConflict
        }
    );
    assert!(!roots.primary().join(&invalid_base.session_id).exists());
    assert!(
        !git_ref_exists(&source, "refs/heads/cowboy/sess-missing-base")
            .await
            .unwrap()
    );
}

#[cfg(test)]
#[tokio::test]
async fn colocated_fork_clean_rollback_can_retry_after_the_base_is_fixed() {
    let temp = tempfile::tempdir().unwrap();
    let repository = temp.path().canonicalize().unwrap().join("repo");
    std::fs::create_dir(&repository).unwrap();
    git_output(&repository, ["init"]).await.unwrap();
    git_output(&repository, ["config", "user.name", "Cowboy"])
        .await
        .unwrap();
    git_output(&repository, ["config", "user.email", "test@example.com"])
        .await
        .unwrap();
    let source = repository.join("selected");
    std::fs::create_dir(&source).unwrap();
    std::fs::write(source.join("file.txt"), "initial\n").unwrap();
    git_output(&repository, ["add", "."]).await.unwrap();
    git_output(&repository, ["commit", "-m", "initial"])
        .await
        .unwrap();
    let roots = WorktreeRoots::single(temp.path().join("worktrees"));
    let configured = [MachineWorkspace {
        id: "repo".into(),
        display_name: "Selected project".into(),
        canonical_path: source.to_str().unwrap().into(),
    }];
    prepare(
        PrepareWorkspaceRequest {
            root: source.to_str().unwrap().into(),
            session_id: "sess-base".into(),
            ..Default::default()
        },
        roots.primary(),
    )
    .await
    .unwrap();
    let base = roots.primary().join("sess-base");
    // The requested project still exists in the stable checkout, but its
    // directory has been removed on the source session's committed branch.
    git_output(&base, ["rm", "-r", "selected"]).await.unwrap();
    git_output(&base, ["commit", "-m", "remove selected"])
        .await
        .unwrap();
    let pending: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "prep",
        "session_id": "sess-child", "machine_id": "machine", "workspace_id": "repo",
        "source_path": source, "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e",
        "base_session_id": "sess-base", "include_uncommitted": false
    }))
    .unwrap();
    assert_eq!(
        prepare_colocated(&pending, &roots, &configured).await,
        Outcome::Refused {
            code: Refusal::IoError
        }
    );
    assert!(!roots.primary().join("sess-child").exists());
    assert!(
        !git_ref_exists(&repository, "refs/heads/cowboy/sess-child")
            .await
            .unwrap()
    );
    assert!(!roots.primary().join(".forks/sess-child").exists());
    assert!(!base.join("selected").exists());
    assert!(source.join("file.txt").is_file());

    git_output(&base, ["revert", "--no-edit", "HEAD"])
        .await
        .unwrap();
    let Outcome::Prepared {
        workspace,
        worktree_incarnation,
    } = prepare_colocated(&pending, &roots, &configured).await
    else {
        panic!("expected a prepared fork after the source is fixed");
    };
    let binding = pending.finalize(workspace, worktree_incarnation).unwrap();
    verify_colocated_launch(&binding, &roots).await.unwrap();
    assert_eq!(
        std::fs::read_to_string(Path::new(&binding.workspace.cwd).join("file.txt")).unwrap(),
        "initial\n"
    );
}
