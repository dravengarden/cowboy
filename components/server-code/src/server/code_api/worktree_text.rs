//! A whole, bounded worktree text file read through the code-read path (the
//! remote Machine's code adapter, else the local provider), paging by
//! revision-bound cursors. It uses the worktree-only reader
//! (`CodeOperation::WorktreeFile`, `LocalCodeProvider::worktree_file_page`):
//! the file is opened beneath a pinned worktree descriptor, no symlink is
//! followed, and an aggregate checkout's `projects/<name>/…` never resolves
//! to a registered checkout outside the session worktree. A Machine whose
//! adapter predates that operation refuses the read.
//! Every page must belong to the revision of the first one and continue
//! exactly where the previous page ended, so a file that changes while it is
//! read is refused rather than stitched together from two versions. The
//! file's revision is checked once more after the last page.

use std::future::Future;

use super::*;
use crate::code_review::{FILE_PAGE_BYTES, FileDocument, parse_file_cursor};

/// Pages of at most `FILE_PAGE_BYTES` end on a line boundary, so any two
/// consecutive pages cover at least one full page: a 1 MiB file needs at most
/// nine.
const MAX_PAGES: usize = 10;

/// Why a whole-file read was refused. The message is safe to show the agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WorktreeTextError {
    /// The file is larger than the caller's bound.
    TooLarge,
    /// The file changed between pages.
    Changed,
    /// Not readable as text on this Machine (missing, outside the worktree,
    /// binary, not UTF-8, or the Machine is unavailable).
    Unreadable(String),
}

impl std::fmt::Display for WorktreeTextError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooLarge => formatter.write_str("the file is too large"),
            Self::Changed => formatter.write_str("the file changed while it was read"),
            Self::Unreadable(reason) => write!(formatter, "the file cannot be read: {reason}"),
        }
    }
}

fn page_error(error: String) -> WorktreeTextError {
    if error == "file snapshot changed" {
        WorktreeTextError::Changed
    } else {
        WorktreeTextError::Unreadable(error.chars().take(200).collect())
    }
}

/// Assemble a whole file of at most `max_bytes` from `page(cursor)`.
pub async fn read_paged<F, Fut>(mut page: F, max_bytes: usize) -> Result<String, WorktreeTextError>
where
    F: FnMut(Option<String>) -> Fut,
    Fut: Future<Output = Result<FileDocument, String>>,
{
    let mut text = String::new();
    let mut revision: Option<String> = None;
    let mut cursor: Option<String> = None;
    for _ in 0..MAX_PAGES {
        let document = page(cursor.clone()).await.map_err(page_error)?;
        if document.limited || document.size > max_bytes as u64 {
            return Err(WorktreeTextError::TooLarge);
        }
        if revision
            .as_deref()
            .is_some_and(|first| first != document.revision)
        {
            return Err(WorktreeTextError::Changed);
        }
        if document.text.len() > FILE_PAGE_BYTES {
            return Err(WorktreeTextError::Unreadable("invalid page".into()));
        }
        revision.get_or_insert_with(|| document.revision.clone());
        text.push_str(&document.text);
        if text.len() > max_bytes {
            return Err(WorktreeTextError::TooLarge);
        }
        match document.next_cursor {
            None => {
                if text.len() as u64 != document.size {
                    return Err(WorktreeTextError::Changed);
                }
                // The last page is consistent with the first; one more
                // look confirms nothing changed before the read finished.
                let check = page(None).await.map_err(page_error)?;
                if Some(check.revision) != revision {
                    return Err(WorktreeTextError::Changed);
                }
                return Ok(text);
            }
            Some(next) => {
                let (next_revision, offset) = parse_file_cursor(&next)
                    .map_err(|_| WorktreeTextError::Unreadable("invalid page".into()))?;
                if Some(next_revision) != revision.as_deref() {
                    return Err(WorktreeTextError::Changed);
                }
                if offset != text.len() || document.text.is_empty() {
                    return Err(WorktreeTextError::Unreadable("invalid page".into()));
                }
                cursor = Some(next);
            }
        }
    }
    Err(WorktreeTextError::TooLarge)
}

/// The whole text of `path` in the session's worktree, at most `max_bytes`.
///
/// Every page is bound to the session root admitted with the session's
/// workspace (docs/widget-html.md §12.2): a Controller-local read opens the
/// configured root without following a link and requires the directory
/// object the Hub recorded at admission
/// (`SessionCodeScope::admitted_root`); a remote read requires the Machine's
/// session-root observation (`observe_session_read_root`), and the Machine
/// inserts the object it admitted the root with, refusing when that
/// observation pins anything else. A route with neither is refused, never
/// read by path.
pub async fn read_worktree_text(
    state: &AppState,
    scope: &CodeReadScope,
    path: &str,
    max_bytes: usize,
) -> Result<String, WorktreeTextError> {
    let CodeReadScope::Session(session) = scope else {
        return Err(WorktreeTextError::Unreadable(
            "this session has no worktree to read".into(),
        ));
    };
    let cwd = session.session().cwd().to_owned();
    let session_id = session.session().session_id().to_owned();
    let local = session.local_root_identity();
    let remote = session.has_remote_root_observation();
    read_paged(
        |cursor: Option<String>| {
            let cwd = cwd.clone();
            let path = path.to_owned();
            let session_id = session_id.clone();
            async move {
                let colocated = state
                    .machine_control
                    .session_read_is_colocated(session)
                    .map_err(|_| "the session's worktree changed".to_owned())?;
                if !colocated && !remote {
                    return Err("this Machine cannot read worktree files for widgets".to_owned());
                }
                // The Machine binds the read to the object this Session's
                // root was admitted with when it prepared the workspace.
                let operation = CodeOperation::WorktreeFile {
                    path: path.clone(),
                    cursor: cursor.clone(),
                    session_id: Some(session_id.clone()),
                    root_identity: None,
                };
                match remote_code_request(state, scope, operation).await {
                    Ok(Some(crate::code_adapter::CodeAdapterResponse::File(document))) => {
                        Ok(document)
                    }
                    Ok(Some(_)) | Err(_) => {
                        Err("this Machine cannot read worktree files for widgets".to_owned())
                    }
                    Ok(None) => {
                        let root =
                            local.ok_or_else(|| "the session's worktree changed".to_owned())?;
                        // The descriptor-based reader alone: no provider,
                        // so nothing runs on the root before it is bound.
                        tokio::task::spawn_blocking(move || {
                            crate::code_review::LocalCodeProvider::worktree_file_page(
                                std::path::Path::new(&cwd),
                                &path,
                                cursor.as_deref(),
                                &root,
                            )
                        })
                        .await
                        .map_err(|_| "reading failed".to_owned())?
                    }
                }
            }
        },
        max_bytes,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// The pages a provider serves for `content`, then the confirming
    /// re-read of the first page.
    fn pages(content: &str, page: usize) -> Vec<FileDocument> {
        let revision = "a".repeat(64);
        let mut out = Vec::new();
        let mut offset = 0;
        while offset < content.len() || out.is_empty() {
            let end = (offset + page).min(content.len());
            let next = (end < content.len()).then(|| format!("{revision}:{end}"));
            out.push(FileDocument {
                path: "p.html".into(),
                revision: revision.clone(),
                text: content[offset..end].to_owned(),
                size: content.len() as u64,
                truncated: next.is_some(),
                next_cursor: next,
                limited: false,
            });
            offset = end;
        }
        out.push(out[0].clone());
        out
    }

    /// Serves `served` in order; an exhausted provider answers like one
    /// whose cursor went stale.
    async fn read(served: Vec<FileDocument>, max: usize) -> Result<String, WorktreeTextError> {
        let served = RefCell::new(served.into_iter());
        read_paged(
            |_cursor| {
                let next = served.borrow_mut().next();
                async move { next.ok_or_else(|| "file snapshot changed".to_owned()) }
            },
            max,
        )
        .await
    }

    #[tokio::test]
    async fn whole_files_are_assembled_from_contiguous_pages() {
        let content = "<!doctype html>\n".repeat(100);
        assert_eq!(read(pages(&content, 300), 4096).await.unwrap(), content);
        assert_eq!(read(pages("", 10), 10).await.unwrap(), "");
    }

    #[tokio::test]
    async fn bounds_are_enforced_before_and_while_reading() {
        let content = "x".repeat(100);
        assert_eq!(
            read(pages(&content, 10), 99).await,
            Err(WorktreeTextError::TooLarge)
        );
        let mut limited = pages(&content, 100);
        limited[0].limited = true;
        assert_eq!(read(limited, 1000).await, Err(WorktreeTextError::TooLarge));
        // A page source that never ends is cut off.
        let mut endless = pages(&"y".repeat(20), 1);
        endless.truncate(MAX_PAGES + 1);
        assert_eq!(read(endless, 1000).await, Err(WorktreeTextError::TooLarge));
    }

    #[tokio::test]
    async fn a_file_that_changes_mid_read_is_refused() {
        let content = "z".repeat(30);
        let mut other = pages(&content, 10);
        other[1].revision = "b".repeat(64);
        assert_eq!(read(other, 100).await, Err(WorktreeTextError::Changed));
        let mut moved = pages(&content, 10);
        moved[0].next_cursor = Some(format!("{}:{}", "b".repeat(64), 10));
        assert_eq!(read(moved, 100).await, Err(WorktreeTextError::Changed));
        let mut shrunk = pages(&content, 10);
        for page in &mut shrunk {
            page.size = 31;
        }
        assert_eq!(read(shrunk, 100).await, Err(WorktreeTextError::Changed));
        // The provider's own refusal of a stale cursor.
        let mut stale = pages(&content, 10);
        stale.truncate(1);
        assert_eq!(read(stale, 100).await, Err(WorktreeTextError::Changed));
        // A change after the last page is caught by the confirming read.
        let mut late = pages(&content, 30);
        late[1].revision = "c".repeat(64);
        assert_eq!(read(late, 100).await, Err(WorktreeTextError::Changed));
        // A gap between pages is not a valid continuation.
        let mut gap = pages(&content, 10);
        gap[0].next_cursor = Some(format!("{}:{}", "a".repeat(64), 12));
        assert!(matches!(
            read(gap, 100).await,
            Err(WorktreeTextError::Unreadable(_))
        ));
    }

    #[test]
    fn local_files_page_through_the_provider() {
        let directory = tempfile::tempdir().unwrap();
        let body = format!("<!doctype html>\n{}", "line of text\n".repeat(50_000));
        std::fs::write(directory.path().join("proto.html"), &body).unwrap();
        let root = crate::code_review::WorktreeRootIdentity::observe(directory.path()).unwrap();
        let text = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap()
            .block_on(read_paged(
                |cursor| {
                    let page = crate::code_review::LocalCodeProvider::worktree_file_page(
                        directory.path(),
                        "proto.html",
                        cursor.as_deref(),
                        &root,
                    );
                    async move { page }
                },
                1024 * 1024,
            ))
            .unwrap();
        assert_eq!(text, body);
        let escape = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap()
            .block_on(read_paged(
                |cursor| {
                    let page = crate::code_review::LocalCodeProvider::worktree_file_page(
                        directory.path(),
                        "../proto.html",
                        cursor.as_deref(),
                        &root,
                    );
                    async move { page }
                },
                1024,
            ));
        assert!(matches!(escape, Err(WorktreeTextError::Unreadable(_))));
    }
}
