//! Git is the closed-spec archive. Walk the Session HEAD's ancestry through
//! paged Repository/Commit reads, never search subject text or read an
//! arbitrary Controller checkout. A deletion's existing CommitDiff exposes
//! the parent-side blob identity; Blob returns its exact bytes (not a
//! reconstruction from the diff's context lines).

use super::{
    model::{ClosedSpecSnapshot, change_dir, change_id},
    read::{ReadError, Reader, full_oid},
};
use cowboy::code_review::{ChangeStatus, GitCommitDetail};
use std::collections::{BTreeMap, HashSet};

const MAX_HISTORY_PAGES: usize = 8;

pub(in crate::server) async fn closed_snapshot(
    reader: &Reader<'_>,
    id: &str,
    expected_head: Option<&str>,
) -> Result<Option<ClosedSpecSnapshot>, String> {
    let mut page = match reader.repository(None).await {
        Ok(page) => page,
        Err(ReadError::NotRepository) => return Ok(None),
        Err(error) => return Err(error.message().into()),
    };
    let Some(head) = page
        .worktrees
        .iter()
        .find(|worktree| worktree.current)
        .and_then(|worktree| worktree.head.clone())
        .or_else(|| page.target.as_ref().and_then(|target| target.head.clone()))
        .or_else(|| expected_head.map(str::to_owned))
    else {
        return Ok(None);
    };
    if expected_head
        .is_some_and(|expected| !head.starts_with(expected) && !expected.starts_with(&head))
    {
        return Err(ReadError::Changed.message().into());
    }
    // Repository traverses --all in topological order. Only follow parents of
    // commits reachable from this worktree, not a close in an unrelated branch.
    let mut ancestry = HashSet::new();
    let mut first = Some(head);
    for _ in 0..MAX_HISTORY_PAGES {
        for commit in &page.commits {
            if !full_oid(&commit.oid) {
                return Err("Invalid commit identity in Session history".into());
            }
            if first
                .as_ref()
                .is_some_and(|head| commit.oid.starts_with(head))
            {
                first = None;
            } else if !ancestry.remove(&commit.oid) {
                continue;
            }
            ancestry.extend(commit.parents.iter().cloned());
            let detail = reader
                .commit(&commit.oid)
                .await
                .map_err(ReadError::message)?;
            if has_close_trailer(&detail.message, id) {
                return archive(reader, id, detail).await.map(Some);
            }
        }
        if (first.is_none() && ancestry.is_empty()) || !page.history_truncated {
            return Ok(None);
        }
        let after = page
            .commits
            .last()
            .ok_or("Incomplete Session history page")?
            .oid
            .clone();
        page = reader
            .repository(Some(after.clone()))
            .await
            .map_err(ReadError::message)?;
        if page.commits.iter().any(|commit| commit.oid == after) {
            return Err("Session history cursor did not advance".into());
        }
    }
    Err("Closing commit is outside the bounded Session history scan".into())
}

/// A previously observed closing commit is sticky. Read only that verified
/// checkpoint for optional Living Spec targets, not a new ancestry search.
pub(in crate::server) async fn snapshot_at(
    reader: &Reader<'_>,
    id: &str,
    commit: &str,
) -> Result<ClosedSpecSnapshot, String> {
    let detail = reader.commit(commit).await.map_err(ReadError::message)?;
    if !has_close_trailer(&detail.message, id) {
        return Err("Stored closing commit no longer available".into());
    }
    archive(reader, id, detail).await
}

/// Only an exact value in the final, structured trailer paragraph counts.
/// A prose mention, subject, or continuation of another trailer is not a
/// closure receipt. Git supplies the original message through Commit.
fn has_close_trailer(message: &str, id: &str) -> bool {
    let lines: Vec<_> = message.trim_end().lines().collect();
    let Some(start) = lines.iter().rposition(|line| line.trim().is_empty()) else {
        return false;
    };
    let mut trailers: Vec<(&str, String)> = Vec::new();
    for line in &lines[start + 1..] {
        if line.starts_with([' ', '\t']) {
            let Some((_, value)) = trailers.last_mut() else {
                return false;
            };
            value.push(' ');
            value.push_str(line.trim());
        } else {
            let Some((key, value)) = line.split_once(':') else {
                return false;
            };
            let key = key.trim_end();
            if key.is_empty()
                || !key
                    .bytes()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == b'-')
            {
                return false;
            }
            trailers.push((key, value.trim().to_owned()));
        }
    }
    trailers
        .iter()
        .any(|(key, value)| key.eq_ignore_ascii_case("Vasco-Closed") && value == id)
}

fn deleted_package(commit: &GitCommitDetail, id: &str) -> Result<(String, String), &'static str> {
    if commit.parents.is_empty() || commit.files_truncated {
        return Err("Closing commit has no complete checkpoint deletion receipt");
    }
    let mut packages = BTreeMap::<&str, (bool, bool)>::new();
    for file in &commit.files {
        // Git can infer a rename to an integrated Living Spec even though
        // the closing commit removed the change directory. The old path is
        // still the deleted checkpoint; a rename is not a repository write.
        let path = match file.status {
            ChangeStatus::Deleted => file.path.as_str(),
            ChangeStatus::Renamed => match file.old_path.as_deref() {
                Some(path) => path,
                None => continue,
            },
            _ => continue,
        };
        let Some(dir) = change_dir(path).filter(|dir| change_id(dir) == Some(id)) else {
            continue;
        };
        let entry = packages.entry(dir).or_default();
        match path.strip_prefix(dir) {
            Some("/spec.md") => entry.0 = true,
            Some("/spec.ts") => entry.1 = true,
            _ => {}
        }
    }
    let mut complete = packages
        .into_iter()
        .filter(|(_, pair)| *pair == (true, true));
    let (dir, _) = complete
        .next()
        .ok_or("Closing commit does not delete both checkpoint files")?;
    if complete.next().is_some() {
        return Err("Closing commit deletes ambiguous checkpoint packages");
    }
    Ok((format!("{dir}/spec.md"), format!("{dir}/spec.ts")))
}

async fn archive(
    reader: &Reader<'_>,
    id: &str,
    commit: GitCommitDetail,
) -> Result<ClosedSpecSnapshot, String> {
    let (markdown, metadata) = deleted_package(&commit, id)?;
    let spec_md = checkpoint_file(reader, &commit.oid, &markdown).await?;
    let spec_ts = checkpoint_file(reader, &commit.oid, &metadata).await?;
    Ok(ClosedSpecSnapshot {
        chg_id: id.to_owned(),
        commit_sha: commit.oid,
        spec_md,
        spec_ts,
    })
}

async fn checkpoint_file(reader: &Reader<'_>, commit: &str, path: &str) -> Result<String, String> {
    let diff = reader
        .commit_diff(commit, path)
        .await
        .map_err(ReadError::message)?;
    let oid = deleted_blob_oid(&diff.text).ok_or("Closing diff has no checkpoint blob identity")?;
    reader
        .blob(oid)
        .await
        .map_err(|error| error.message().into())
}

fn deleted_blob_oid(diff: &str) -> Option<&str> {
    let mut lines = diff.lines();
    if !lines.next()?.starts_with("diff --git ") {
        return None;
    }
    let mut deleted = false;
    let mut oid = None;
    for line in lines {
        // Do not interpret arbitrary Markdown/diff payload as an index header.
        if ["---", "+++", "@@", "Binary files", "diff --git "]
            .iter()
            .any(|prefix| line.starts_with(prefix))
        {
            break;
        }
        if matches!(
            line,
            "deleted file mode 100644" | "deleted file mode 100755"
        ) {
            deleted = true;
        }
        if let Some(index) = line.strip_prefix("index ") {
            let (old, new) = index.split_ascii_whitespace().next()?.split_once("..")?;
            if !(7..=64).contains(&old.len())
                || !old.bytes().all(|ch| ch.is_ascii_hexdigit())
                || new.is_empty()
                || !new.bytes().all(|ch| ch == b'0')
            {
                return None;
            }
            oid = Some(old);
        }
    }
    deleted.then_some(oid).flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_structured_exact_closure_trailers_count() {
        let id = "chg-a1b2c3";
        assert!(has_close_trailer(
            "Close\n\nVasco-Closed: chg-a1b2c3\nSigned-off-by: A <a@example.invalid>",
            id
        ));
        for message in [
            "Vasco-Closed: chg-a1b2c3",
            "Mention\n\nVasco-Closed: chg-a1b2c3\nnot a trailer",
            "Mention\n\nVasco-Closed: chg-a1b2c3-extra",
            "Mention\n\nOther: a\n Vasco-Closed: chg-a1b2c3",
            "Mention\n\nVasco-Closed: chg-a1b2c3\n continued",
            "Mention\n\nVasco-Closed: chg-a1b2c3\n\nMore prose",
        ] {
            assert!(!has_close_trailer(message, id), "{message}");
        }
    }

    #[test]
    fn only_deletion_header_identifies_the_checkpoint_object() {
        assert_eq!(
            deleted_blob_oid(
                "diff --git a/a b/a\ndeleted file mode 100644\nindex abcdef0..0000000\n--- a/a\n+++ /dev/null\n@@ -1 +0,0 @@\n-index fffffff..0000000\n"
            ),
            Some("abcdef0")
        );
        assert_eq!(
            deleted_blob_oid("diff --git a/a b/a\nindex abcdef0..1234567\n--- a/a\n+++ b/a"),
            None
        );
        assert_eq!(
            deleted_blob_oid(
                "diff --git a/a b/a\n--- a/a\n+++ b/a\ndeleted file mode 100644\nindex abcdef0..0000000"
            ),
            None
        );
    }
}
