//! Read-only, advisory input checks before a managed round is admitted.
//! Preparation still owns the authoritative, double-captured snapshot.

use super::{Git, os, require_git_root, resolve_head, source_permitted, symlink_contained};
use crate::machine_protocol::execution::ManagedRoundPreflight;
use crate::managed_calls::{relative_file, review};
use crate::session_workspace::WorktreeRoots;
use std::os::unix::fs::OpenOptionsExt as _;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Check the same source the round would capture. Run filesystem checks on a
/// blocking thread, and bound the Git reads (which are killed on cancellation).
/// No managed directories, refs, indexes or objects are created.
pub async fn preflight(
    input: ManagedRoundPreflight,
    roots: WorktreeRoots,
    workspaces: Vec<PathBuf>,
) -> Result<(), &'static str> {
    tokio::task::spawn_blocking(move || {
        tokio::runtime::Handle::current().block_on(async {
            tokio::time::timeout(Duration::from_secs(3), check(&input, &roots, &workspaces))
                .await
                .map_err(|_| "snapshot_timeout")?
        })
    })
    .await
    .map_err(|_| "git_unavailable")?
}

async fn check(
    input: &ManagedRoundPreflight,
    roots: &WorktreeRoots,
    workspaces: &[PathBuf],
) -> Result<(), &'static str> {
    let root = input.root.as_deref().unwrap_or(&input.cwd);
    if !root.starts_with('/') || root.len() > 4096 || root.contains('\0') {
        return Err("source_unavailable");
    }
    let source = Path::new(root)
        .canonicalize()
        .map_err(|_| "source_unavailable")?;
    let git = Git::read_only();
    if !source.is_dir() || !source_permitted(&git, &source, roots, workspaces).await {
        return Err("source_unavailable");
    }
    require_git_root(&git, &source, "source_unavailable").await?;
    resolve_head(&git, &source).await?;
    if let Some(base) = input.base.as_deref() {
        // The call contract accepts full object ids, not Git options or refs.
        if !review::valid_base(base) {
            return Err("base_not_found");
        }
        git.run(
            &[],
            &[
                os("-C"),
                source.as_os_str(),
                os("cat-file"),
                os("-e"),
                os(&format!("{base}^{{commit}}")),
            ],
            "base_not_found",
        )
        .await?;
    }
    if input.files.len() > 32 {
        return Err("context_unsupported");
    }
    for file in &input.files {
        check_file(&source, file)?;
    }
    if input.review
        && let Some(base) = input.base.as_deref()
        && input.files.is_empty()
        && empty_review(&git, &source, base).await
    {
        return Err("nothing_to_review");
    }
    Ok(())
}

fn check_file(source: &Path, file: &str) -> Result<(), &'static str> {
    // Repeat the round's lexical validation before touching any path.
    if !relative_file(file) {
        return Err("context_unsupported");
    }
    let mut relative = PathBuf::new();
    let mut parts = Path::new(file).components().peekable();
    while let Some(part) = parts.next() {
        relative.push(part);
        let path = source.join(&relative);
        let metadata = path.symlink_metadata().map_err(|_| "context_unreadable")?;
        if metadata.is_symlink() {
            let target = path.read_link().map_err(|_| "context_unreadable")?;
            if !relative
                .to_str()
                .zip(target.to_str())
                .is_some_and(|(path, target)| symlink_contained(path, target))
                || path
                    .canonicalize()
                    .is_ok_and(|canonical| !canonical.starts_with(source))
            {
                return Err("symlink_unsupported");
            }
            // Git cannot add an explicit file through a symlink, and a
            // symlink itself is not a regular context file either.
            return Err("context_unsupported");
        }
        if (parts.peek().is_some() && !metadata.is_dir())
            || (parts.peek().is_none() && !metadata.is_file())
        {
            return Err("context_unsupported");
        }
    }
    let canonical = source
        .join(file)
        .canonicalize()
        .map_err(|_| "context_unreadable")?;
    if !canonical.starts_with(source) {
        return Err("symlink_unsupported");
    }
    // Check readability without reading the contents. A replaced final entry
    // must not turn this open into a symlink traversal or a blocked FIFO.
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(canonical)
        .map_err(|_| "context_unreadable")?;
    if !file.metadata().map_err(|_| "context_unreadable")?.is_file() {
        return Err("context_unsupported");
    }
    Ok(())
}

/// An empty diff is evidence only when it can be checked without executing
/// repository-configured programs. Filters and submodules are left to the
/// authoritative preparation, as are all inconclusive Git reads.
async fn empty_review(git: &Git, source: &Path, base: &str) -> bool {
    let cwd = source.as_os_str();
    let filters = git
        .output(
            &[],
            &[
                os("-C"),
                cwd,
                os("config"),
                os("--get-regexp"),
                os("^filter\\."),
            ],
        )
        .await;
    // Git config exits 1 when there are no matching keys.
    if !filters.is_ok_and(|output| output.status.code() == Some(1)) {
        return false;
    }
    if git
        .run(
            &[],
            &[
                os("-C"),
                cwd,
                os("diff"),
                os("--quiet"),
                os("--no-ext-diff"),
                os("--no-textconv"),
                os("--submodule=short"),
                os("--ignore-submodules=dirty"),
                os(base),
                os("--"),
            ],
            "diff_unavailable",
        )
        .await
        .is_err()
    {
        return false;
    }
    // Do not mistake ignored submodule dirtiness (which preparation refuses)
    // for an empty review. Avoid comparing nested worktrees under their config.
    let index = git
        .output(
            &[],
            &[os("-C"), cwd, os("ls-files"), os("--stage"), os("-z")],
        )
        .await;
    if !index.is_ok_and(|output| {
        output.status.success()
            && !output
                .stdout
                .split(|byte| *byte == 0)
                .any(|entry| entry.starts_with(b"160000 "))
    }) {
        return false;
    }
    git.output(
        &[],
        &[
            os("-C"),
            cwd,
            os("ls-files"),
            os("--others"),
            os("--exclude-standard"),
        ],
    )
    .await
    .is_ok_and(|output| output.status.success() && output.stdout.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;

    struct Repo {
        dir: tempfile::TempDir,
        source: PathBuf,
        roots: WorktreeRoots,
        input: ManagedRoundPreflight,
    }

    impl Repo {
        async fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().canonicalize().unwrap();
            let source = root.join("source");
            fs::create_dir(&source).unwrap();
            let repo = Self {
                dir,
                input: ManagedRoundPreflight {
                    cwd: source.display().to_string(),
                    root: None,
                    base: None,
                    files: Vec::new(),
                    review: true,
                },
                source,
                roots: WorktreeRoots::single(root),
            };
            repo.git(&["init", "-q", "-b", "main"]).await;
            repo
        }

        async fn committed() -> Self {
            let mut repo = Self::new().await;
            fs::write(repo.source.join("a.txt"), "committed\n").unwrap();
            fs::write(repo.source.join(".gitignore"), "ignored\n").unwrap();
            repo.git(&["add", "."]).await;
            repo.git(&["commit", "-qm", "base"]).await;
            repo.input.base = Some(repo.git(&["rev-parse", "HEAD"]).await);
            repo
        }

        async fn git(&self, args: &[&str]) -> String {
            let mut command = vec![os("-C"), self.source.as_os_str()];
            command.extend(args.iter().map(|argument| os(argument)));
            Git::new().run(&[], &command, "test_git").await.unwrap()
        }

        async fn check(&self) -> Result<(), &'static str> {
            preflight(self.input.clone(), self.roots.clone(), Vec::new()).await
        }
    }

    #[tokio::test]
    async fn preflight_requires_a_permitted_git_root_with_a_born_head() {
        let mut repo = Repo::new().await;
        assert_eq!(repo.check().await, Err("unborn_head"));
        fs::create_dir(repo.source.join("sub")).unwrap();
        repo.input.root = Some(repo.source.join("sub").display().to_string());
        assert_eq!(repo.check().await, Err("subdirectory_unsupported"));
        repo.input.root = Some(repo.source.join("missing").display().to_string());
        assert_eq!(repo.check().await, Err("source_unavailable"));
        repo.input.root = Some(repo.dir.path().display().to_string());
        assert_eq!(repo.check().await, Err("source_unavailable"));
        repo.input.root = None;
        repo.roots = WorktreeRoots::single(repo.source.join("sub"));
        assert_eq!(repo.check().await, Err("source_unavailable"));
    }

    #[tokio::test]
    async fn preflight_refuses_missing_or_non_commit_bases() {
        let mut repo = Repo::committed().await;
        repo.input.base = Some("a".repeat(40));
        // Base validation precedes the file checks.
        repo.input.files = vec!["missing".into()];
        assert_eq!(repo.check().await, Err("base_not_found"));
        repo.input.base = Some(repo.git(&["rev-parse", "HEAD:a.txt"]).await);
        assert_eq!(repo.check().await, Err("base_not_found"));
    }

    #[tokio::test]
    async fn preflight_validates_each_context_file_without_following_links_outside() {
        let mut repo = Repo::committed().await;
        let outside = repo.dir.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("external"), "not context").unwrap();
        fs::create_dir(repo.source.join("directory")).unwrap();
        symlink(&outside, repo.source.join("escape-dir")).unwrap();
        symlink("../outside/external", repo.source.join("escape")).unwrap();
        symlink("../outside/missing", repo.source.join("dangling-escape")).unwrap();
        symlink("a.txt", repo.source.join("local-link")).unwrap();
        for (file, expected) in [
            ("missing", Err("context_unreadable")),
            ("directory", Err("context_unsupported")),
            ("../outside/external", Err("context_unsupported")),
            (
                outside.join("external").to_str().unwrap(),
                Err("context_unsupported"),
            ),
            ("escape", Err("symlink_unsupported")),
            ("dangling-escape", Err("symlink_unsupported")),
            ("escape-dir/external", Err("symlink_unsupported")),
            ("local-link", Err("context_unsupported")),
            ("a.txt", Ok(())),
        ] {
            repo.input.files = vec![file.into()];
            assert_eq!(repo.check().await, expected, "{file}");
        }
    }

    #[tokio::test]
    async fn preflight_refuses_only_an_empty_base_review_and_preserves_the_repository() {
        let mut repo = Repo::committed().await;
        let index = repo.source.join(".git/index");
        let before = fs::read(&index).unwrap();
        let head = repo.git(&["rev-parse", "HEAD"]).await;
        let objects = repo.git(&["count-objects"]).await;
        assert_eq!(repo.check().await, Err("nothing_to_review"));
        fs::write(repo.source.join("ignored"), "not review input").unwrap();
        assert_eq!(repo.check().await, Err("nothing_to_review"));
        repo.input.files = vec!["ignored".into()];
        assert_eq!(repo.check().await, Ok(()));
        repo.input.files.clear();
        repo.input.review = false;
        assert_eq!(repo.check().await, Ok(()));
        repo.input.review = true;
        repo.input.base = None;
        assert_eq!(repo.check().await, Ok(()));
        repo.input.base = Some(head.clone());
        fs::write(repo.source.join("untracked"), "review input").unwrap();
        assert_eq!(repo.check().await, Ok(()));
        fs::remove_file(repo.source.join("untracked")).unwrap();
        fs::write(repo.source.join("a.txt"), "changed\n").unwrap();
        assert_eq!(repo.check().await, Ok(()));
        assert_eq!(fs::read(index).unwrap(), before);
        assert_eq!(repo.git(&["rev-parse", "HEAD"]).await, head);
        assert_eq!(repo.git(&["count-objects"]).await, objects);
        // A saved/staged change also supplies review input.
        repo.git(&["add", "a.txt"]).await;
        assert_eq!(repo.check().await, Ok(()));
        repo.git(&["commit", "-qm", "changed"]).await;
        assert_eq!(repo.check().await, Ok(()));
    }

    #[tokio::test]
    async fn preflight_uses_explicit_root_instead_of_the_session_cwd() {
        let mut repo = Repo::committed().await;
        repo.input.root = Some(repo.source.display().to_string());
        repo.input.cwd = "/nonexistent".into();
        repo.input.files = vec!["a.txt".into()];
        assert_eq!(repo.check().await, Ok(()));
    }

    #[tokio::test]
    async fn preflight_leaves_filter_execution_to_authoritative_preparation() {
        let repo = Repo::committed().await;
        repo.git(&[
            "config",
            "filter.probe.clean",
            "echo ran > .git/preflight-filter-ran; cat",
        ])
        .await;
        fs::write(repo.source.join(".gitattributes"), "*.txt filter=probe\n").unwrap();
        fs::write(repo.source.join("a.txt"), "changed\n").unwrap();
        assert_eq!(repo.check().await, Ok(()));
        assert!(!repo.source.join(".git/preflight-filter-ran").exists());
    }

    #[tokio::test]
    async fn preflight_accepts_linked_worktrees_of_registered_repositories() {
        let mut repo = Repo::committed().await;
        let linked = repo.dir.path().join("linked");
        repo.git(&[
            "worktree",
            "add",
            "-q",
            "-b",
            "linked",
            linked.to_str().unwrap(),
        ])
        .await;
        repo.roots = WorktreeRoots::single(repo.source.clone());
        repo.input.root = Some(linked.display().to_string());
        repo.input.files = vec!["a.txt".into()];
        assert_eq!(repo.check().await, Err("source_unavailable"));
        assert_eq!(
            preflight(
                repo.input.clone(),
                repo.roots.clone(),
                vec![repo.source.clone()]
            )
            .await,
            Ok(())
        );
    }
}
