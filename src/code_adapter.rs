//! Versioned filesystem/Git adapter for remote Cowboy machines.

use std::path::{Path, PathBuf};

use anyhow::{Context as _, Result, bail};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::net::{UnixListener, UnixStream};

use crate::code_review::{CodeProvider as _, DiffScope, LocalCodeProvider};

#[cfg(test)]
mod wire_tests;

#[derive(Debug, Serialize, Deserialize)]
pub struct CodeAdapterRequest {
    pub root: String,
    #[serde(flatten)]
    pub operation: CodeOperation,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CodeOperation {
    Manifest,
    Directory {
        path: String,
        limit: usize,
    },
    Search {
        query: String,
        limit: usize,
    },
    Changes {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        comparison: Option<String>,
    },
    Repository {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        after: Option<String>,
    },
    Commit {
        oid: String,
    },
    CommitDiff {
        oid: String,
        path: String,
    },
    Diff {
        path: String,
        context: usize,
        show_whitespace: bool,
        scope: DiffScope,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        comparison: Option<String>,
    },
    File {
        path: String,
        cursor: Option<String>,
    },
    FileRaw {
        path: String,
    },
    /// A page of a regular file inside the worktree itself: opened beneath a
    /// pinned worktree descriptor, no symlinks, no aggregate projection.
    /// Machines that predate it refuse. `session_id` names the Session
    /// whose admitted root the read is bound to; the Machine consumes it
    /// (`session_code`) and inserts `root_identity`, the object that
    /// Session's root was admitted with and the Machine's own observation
    /// still pins. The adapter refuses the read without it.
    WorktreeFile {
        path: String,
        cursor: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        session_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        root_identity: Option<crate::code_review::WorktreeRootIdentity>,
    },
    /// Bounded content search; Machines that predate it refuse the request.
    ContentSearch {
        query: crate::code_review::content_search::ContentQuery,
    },
    /// One side of a diff by blob id; Machines that predate it refuse.
    Blob {
        oid: String,
    },
    /// A worktree file's current blob id; Machines that predate it refuse.
    FileBlob {
        path: String,
    },
    /// Syntax outline of one file; Machines that predate it refuse.
    Outline {
        path: String,
    },
    WorkspaceSymbols {
        query: String,
        limit: usize,
    },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "snake_case")]
pub enum CodeAdapterResponse {
    Manifest(crate::code_review::WorktreeManifest),
    Directory(crate::code_review::CodeTreePage),
    Search(Vec<String>),
    Changes(crate::code_review::ChangeList),
    Repository(crate::code_review::GitRepositorySnapshot),
    Commit(crate::code_review::GitCommitDetail),
    CommitDiff(crate::code_review::DiffDocument),
    Diff(crate::code_review::DiffDocument),
    File(crate::code_review::FileDocument),
    FileRaw(crate::code_review::RawFileDocument),
    Blob(crate::code_review::git::blob::BlobDocument),
    FileBlob(crate::code_review::git::blob::FileBlob),
    ContentSearch(crate::code_review::content_search::ContentSearchResult),
    Outline(Vec<crate::code_review::structure::StructureSymbol>),
    WorkspaceSymbols(crate::code_review::structure::WorkspaceSymbols),
}

pub async fn serve(socket: &Path, roots: Vec<PathBuf>) -> Result<()> {
    let roots = prepare_trusted_roots(roots)?;
    if let Some(parent) = socket.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    if tokio::fs::try_exists(socket).await? {
        tokio::fs::remove_file(socket).await?;
    }
    let listener = UnixListener::bind(socket)?;
    loop {
        let (stream, _) = listener.accept().await?;
        let roots = roots.clone();
        tokio::spawn(async move {
            if let Err(error) = serve_one(stream, &roots).await {
                tracing::warn!(%error, "code adapter request failed");
            }
        });
    }
}

fn prepare_trusted_roots(roots: Vec<PathBuf>) -> Result<Vec<PathBuf>> {
    if roots.is_empty() {
        bail!("at least one trusted workspace root is required");
    }
    roots
        .into_iter()
        .map(|root| {
            let (root, available) = crate::workspace_roots::resolve_configured_root(&root)
                .with_context(|| format!("anchoring trusted workspace {}", root.display()))?;
            if available && !root.is_dir() {
                bail!("trusted workspace {} is not a directory", root.display());
            }
            Ok(root)
        })
        .collect()
}

async fn serve_one(stream: UnixStream, roots: &[PathBuf]) -> Result<()> {
    let (read, mut write) = stream.into_split();
    let mut line = String::new();
    BufReader::new(read).read_line(&mut line).await?;
    let response = match serde_json::from_str::<CodeAdapterRequest>(&line)
        .context("decoding code adapter request")
        .and_then(|request| execute(request, roots))
    {
        Ok(value) => serde_json::json!({ "ok": true, "value": value }),
        Err(error) => serde_json::json!({ "ok": false, "error": error.to_string() }),
    };
    write.write_all(response.to_string().as_bytes()).await?;
    write.write_all(b"\n").await?;
    write.shutdown().await?;
    Ok(())
}

fn execute(request: CodeAdapterRequest, roots: &[PathBuf]) -> Result<CodeAdapterResponse> {
    let root = PathBuf::from(&request.root).canonicalize()?;
    if !roots
        .iter()
        .any(|trusted| crate::workspace_roots::canonical_target_within_root(&root, trusted))
    {
        bail!("workspace is outside the trusted Machine roots");
    }
    // A worktree-only read runs nothing on the root (no provider, so no Git
    // discovery of an aggregate checkout) before the reader opens it bound
    // to the admitted directory object.
    if let CodeOperation::WorktreeFile {
        path,
        cursor,
        root_identity,
        ..
    } = request.operation
    {
        let identity = root_identity.context("worktree reads need the observed session root")?;
        // Open the root by the path the session was admitted with, never
        // its canonical form: a root replaced by a symlink is refused by the
        // `O_NOFOLLOW` open instead of being followed to whatever it names,
        // and the opened object must be the pinned one.
        return Ok(CodeAdapterResponse::File(
            LocalCodeProvider::worktree_file_page(
                Path::new(&request.root),
                &path,
                cursor.as_deref(),
                &identity,
            )
            .map_err(anyhow::Error::msg)?,
        ));
    }
    let provider = LocalCodeProvider::new(&root);
    Ok(match request.operation {
        CodeOperation::Manifest => {
            CodeAdapterResponse::Manifest(provider.manifest().map_err(anyhow::Error::msg)?)
        }
        CodeOperation::Directory { path, limit } => CodeAdapterResponse::Directory(
            provider
                .directory(&path, limit)
                .map_err(anyhow::Error::msg)?,
        ),
        CodeOperation::Search { query, limit } => {
            CodeAdapterResponse::Search(provider.search(&query, limit))
        }
        CodeOperation::Changes { comparison } => CodeAdapterResponse::Changes(
            provider
                .changes(comparison.as_deref())
                .map_err(anyhow::Error::msg)?,
        ),
        CodeOperation::Repository { after } => CodeAdapterResponse::Repository(
            provider
                .repository(after.as_deref())
                .map_err(anyhow::Error::msg)?,
        ),
        CodeOperation::Commit { oid } => {
            CodeAdapterResponse::Commit(provider.commit(&oid).map_err(anyhow::Error::msg)?)
        }
        CodeOperation::CommitDiff { oid, path } => CodeAdapterResponse::CommitDiff(
            provider
                .commit_diff(&oid, &path)
                .map_err(anyhow::Error::msg)?,
        ),
        CodeOperation::Diff {
            path,
            context,
            show_whitespace,
            scope,
            comparison,
        } => CodeAdapterResponse::Diff(
            provider
                .diff_snapshot(
                    &path,
                    context,
                    show_whitespace,
                    scope,
                    comparison.as_deref(),
                )
                .map_err(anyhow::Error::msg)?,
        ),
        CodeOperation::File { path, cursor } => CodeAdapterResponse::File(
            provider
                .file_page(&path, cursor.as_deref())
                .map_err(anyhow::Error::msg)?,
        ),
        CodeOperation::WorktreeFile { .. } => bail!("worktree reads never use the provider"),
        CodeOperation::FileRaw { path } => {
            CodeAdapterResponse::FileRaw(provider.file_raw(&path).map_err(anyhow::Error::msg)?)
        }
        CodeOperation::FileBlob { path } => {
            CodeAdapterResponse::FileBlob(provider.file_blob(&path).map_err(anyhow::Error::msg)?)
        }
        CodeOperation::Blob { oid } => {
            CodeAdapterResponse::Blob(provider.blob(&oid).map_err(anyhow::Error::msg)?)
        }
        CodeOperation::ContentSearch { query } => CodeAdapterResponse::ContentSearch(
            crate::code_review::content_search::search(&root, &query)
                .map_err(anyhow::Error::msg)?,
        ),
        CodeOperation::Outline { path } => CodeAdapterResponse::Outline(
            crate::code_review::structure::outline(&root, &path).map_err(anyhow::Error::msg)?,
        ),
        CodeOperation::WorkspaceSymbols { query, limit } => CodeAdapterResponse::WorkspaceSymbols(
            crate::code_review::structure::workspace_symbols(&root, &query, limit)
                .map_err(anyhow::Error::msg)?,
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn request(socket: &Path, payload: serde_json::Value) -> serde_json::Value {
        let mut stream = UnixStream::connect(socket).await.unwrap();
        stream
            .write_all(format!("{payload}\n").as_bytes())
            .await
            .unwrap();
        let mut response = String::new();
        BufReader::new(stream)
            .read_line(&mut response)
            .await
            .unwrap();
        serde_json::from_str(&response).unwrap()
    }

    #[test]
    fn serves_files_only_below_a_trusted_workspace() {
        let root = std::env::temp_dir().join(format!(
            "cowboy-code-adapter-{}-{}",
            std::process::id(),
            std::thread::current().name().unwrap_or("test")
        ));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("hello.rs"), "fn hello() {}\n").unwrap();
        std::fs::write(root.join("mark.png"), [0x89, b'P', b'N', b'G', 0, 1, 2]).unwrap();
        let root = root.canonicalize().unwrap();
        let response = execute(
            CodeAdapterRequest {
                root: root.display().to_string(),
                operation: CodeOperation::File {
                    path: "hello.rs".to_owned(),
                    cursor: None,
                },
            },
            std::slice::from_ref(&root),
        )
        .unwrap();
        let CodeAdapterResponse::File(file) = response else {
            panic!("wrong response")
        };
        assert_eq!(file.text, "fn hello() {}\n");
        let raw = execute(
            CodeAdapterRequest {
                root: root.display().to_string(),
                operation: CodeOperation::FileRaw {
                    path: "mark.png".to_owned(),
                },
            },
            std::slice::from_ref(&root),
        )
        .unwrap();
        let CodeAdapterResponse::FileRaw(file) = raw else {
            panic!("wrong response")
        };
        assert_eq!(file.media_type, "image/png");
        assert_eq!(file.bytes[1], b'P');
        // The worktree-only operation reads the same file but refuses a
        // symlink to it, on the Machine side as well.
        let _ = std::fs::remove_file(root.join("alias.rs"));
        std::os::unix::fs::symlink(root.join("hello.rs"), root.join("alias.rs")).unwrap();
        let observed = crate::code_review::WorktreeRootIdentity::observe(&root);
        let worktree_file_as = |path: &str, root_identity| {
            execute(
                CodeAdapterRequest {
                    root: root.display().to_string(),
                    operation: CodeOperation::WorktreeFile {
                        path: path.to_owned(),
                        cursor: None,
                        session_id: None,
                        root_identity,
                    },
                },
                std::slice::from_ref(&root),
            )
        };
        let worktree_file = |path: &str| worktree_file_as(path, observed);
        // Without the Machine's observed root the read is refused.
        assert!(worktree_file_as("hello.rs", None).is_err());
        // Nothing runs on the root before the bound open: no Git discovery.
        let discoveries =
            || crate::code_review::AGGREGATE_DISCOVERIES.load(std::sync::atomic::Ordering::Relaxed);
        let before = discoveries();
        assert!(worktree_file("hello.rs").is_ok());
        assert_eq!(discoveries(), before, "a worktree-only read ran Git");
        let Ok(CodeAdapterResponse::File(file)) = worktree_file("hello.rs") else {
            panic!("wrong response")
        };
        assert_eq!(file.text, "fn hello() {}\n");
        assert!(worktree_file("alias.rs").is_err());
        // The root is opened by the configured path, never canonicalized: a
        // session root that is now a symlink to the very same object is
        // refused rather than followed.
        let linked_root = root.parent().unwrap().join(format!(
            "{}-linked",
            root.file_name().unwrap().to_string_lossy()
        ));
        let _ = std::fs::remove_file(&linked_root);
        std::os::unix::fs::symlink(&root, &linked_root).unwrap();
        assert!(
            execute(
                CodeAdapterRequest {
                    root: linked_root.display().to_string(),
                    operation: CodeOperation::WorktreeFile {
                        path: "hello.rs".to_owned(),
                        cursor: None,
                        session_id: None,
                        root_identity: observed,
                    },
                },
                std::slice::from_ref(&root),
            )
            .is_err()
        );
        std::fs::remove_file(&linked_root).unwrap();
        let outside = execute(
            CodeAdapterRequest {
                root: root.parent().unwrap().display().to_string(),
                operation: CodeOperation::File {
                    path: "not-allowed".to_owned(),
                    cursor: None,
                },
            },
            std::slice::from_ref(&root),
        );
        assert!(outside.is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn pending_roots_do_not_block_available_roots_and_activate_without_restart() {
        let root = std::env::temp_dir().join(format!(
            "cowboy-code-adapter-pending-{}",
            std::process::id()
        ));
        let available = root.join("available");
        let pending = root.join("pending");
        let socket = root.join("adapter.sock");
        std::fs::create_dir_all(&available).unwrap();
        std::fs::write(available.join("available.txt"), "ready\n").unwrap();

        let server_socket = socket.clone();
        let server_roots = vec![available.clone(), pending.clone()];
        let server = tokio::spawn(async move { serve(&server_socket, server_roots).await });
        for _ in 0..100 {
            if socket.exists() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        assert!(socket.exists(), "adapter did not start with a pending root");
        assert!(!server.is_finished());

        let available_response = request(
            &socket,
            serde_json::json!({
                "root": available,
                "type": "file",
                "path": "available.txt",
                "cursor": null
            }),
        )
        .await;
        assert_eq!(available_response["ok"], true);
        assert_eq!(available_response["value"]["value"]["text"], "ready\n");

        std::fs::create_dir(&pending).unwrap();
        std::fs::write(pending.join("synchronized.txt"), "arrived\n").unwrap();
        let synchronized_response = request(
            &socket,
            serde_json::json!({
                "root": pending,
                "type": "file",
                "path": "synchronized.txt",
                "cursor": null
            }),
        )
        .await;
        assert_eq!(synchronized_response["ok"], true);
        assert_eq!(synchronized_response["value"]["value"]["text"], "arrived\n");

        #[cfg(unix)]
        {
            std::fs::remove_dir_all(&pending).unwrap();
            let outside = root.with_extension("outside");
            std::fs::create_dir(&outside).unwrap();
            std::fs::write(outside.join("secret.txt"), "must not escape\n").unwrap();
            std::os::unix::fs::symlink(&outside, &pending).unwrap();
            let escaped_response = request(
                &socket,
                serde_json::json!({
                    "root": pending,
                    "type": "file",
                    "path": "secret.txt",
                    "cursor": null
                }),
            )
            .await;
            assert_eq!(escaped_response["ok"], false);
            std::fs::remove_dir_all(outside).unwrap();
        }

        server.abort();
        let _ = server.await;
        std::fs::remove_dir_all(root).unwrap();
    }
}
