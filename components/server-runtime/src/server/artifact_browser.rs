//! The artifact reader addresses the physical workspace of one Session.
//! Unlike Code Review it never opts into aggregate checkout projections.
//! Use the original Code read authority for both local and Machine I/O.

use super::{CodeReadScope, CodeState, ResolvedCodeContext, code_reads, no_store_json};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

mod local;
mod remote;
#[cfg(test)]
mod tests;

const TREE_LIMIT: usize = 500;
const MAX_PATH_BYTES: usize = 4096;
const DEFAULT_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_FILE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Deserialize)]
pub struct TreeQuery {
    /// Workspace-relative directory; empty (or ".") opens the workspace.
    #[serde(default)]
    root: String,
}

#[derive(Deserialize)]
pub struct FileQuery {
    path: String,
    #[serde(default)]
    max_bytes: Option<u64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Dir,
    File,
}

#[derive(Debug, Serialize)]
struct Entry {
    path: String,
    name: String,
    kind: Kind,
    size: Option<u64>,
    mtime_ms: Option<u64>,
    mime_hint: Option<String>,
}

impl Entry {
    fn new(path: String, kind: Kind, size: Option<u64>, mtime_ms: Option<u64>) -> Self {
        let name = path.rsplit('/').next().unwrap_or(&path).to_owned();
        let mime_hint = (kind == Kind::File).then(|| mime_hint(&path));
        Self {
            path,
            name,
            kind,
            size,
            mtime_ms,
            mime_hint,
        }
    }

    fn sort_key(&self) -> (bool, String, String) {
        (
            self.kind == Kind::File,
            self.name.to_lowercase(),
            self.name.clone(),
        )
    }
}

#[derive(Debug, Serialize)]
struct Tree {
    root: String,
    entries: Vec<Entry>,
    truncated: bool,
    /// Protocol-70 directory pages don't carry a count or file metadata.
    total_count: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "encoding", rename_all = "snake_case")]
enum Content {
    Utf8 { text: String },
    Base64 { base64: String },
    Binary,
}

#[derive(Debug, Serialize)]
struct File {
    #[serde(flatten)]
    entry: Entry,
    /// True when the preview is omitted because it exceeds the byte cap.
    truncated: bool,
    #[serde(flatten)]
    content: Content,
}

impl File {
    fn binary(entry: Entry, truncated: bool) -> Self {
        Self {
            entry,
            truncated,
            content: Content::Binary,
        }
    }

    fn bytes(entry: Entry, bytes: Vec<u8>) -> Self {
        use base64::Engine as _;
        let content = if cowboy::code_review::preview_media_type(&entry.path).is_some() {
            Content::Base64 {
                base64: base64::engine::general_purpose::STANDARD.encode(bytes),
            }
        } else if bytes.contains(&0) {
            Content::Binary
        } else {
            String::from_utf8(bytes).map_or(Content::Binary, |text| Content::Utf8 { text })
        };
        Self {
            entry,
            truncated: false,
            content,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ReadError {
    InvalidPath,
    NotFound,
    RemoteProjection,
    Changed,
    LocalUnavailable,
    RemoteUnavailable,
}

impl IntoResponse for ReadError {
    fn into_response(self) -> Response {
        let (status, code, message) = match self {
            Self::InvalidPath => (
                StatusCode::BAD_REQUEST,
                "invalid_path",
                "Invalid artifact path",
            ),
            Self::NotFound => (
                StatusCode::NOT_FOUND,
                "not_found",
                "Artifact path not found",
            ),
            Self::RemoteProjection => (
                StatusCode::FORBIDDEN,
                "remote_projection_unavailable",
                "Artifact paths in the remote projects projection are unavailable",
            ),
            Self::Changed => (
                StatusCode::CONFLICT,
                "changed",
                "Artifact changed; reload it",
            ),
            Self::LocalUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                "workspace_unavailable",
                "Artifact workspace unavailable",
            ),
            Self::RemoteUnavailable => (
                StatusCode::BAD_GATEWAY,
                "machine_unavailable",
                "Remote artifact read unavailable",
            ),
        };
        no_store_json(status, serde_json::json!({"code": code, "error": message}))
    }
}

fn response<T: Serialize>(result: Result<T, ReadError>) -> Response {
    match result {
        Ok(value) => no_store_json(StatusCode::OK, value),
        Err(error) => error.into_response(),
    }
}

/// The same portable, normalized relative path goes to either reader. Treat
/// backslashes and Windows drive prefixes identically on every host.
fn relative_path(input: &str, allow_root: bool) -> Result<String, ReadError> {
    if input.len() > MAX_PATH_BYTES
        || input.starts_with('/')
        || input.contains('\\')
        || input.chars().any(char::is_control)
    {
        return Err(ReadError::InvalidPath);
    }
    let mut path = String::new();
    for part in input.split('/') {
        if part == ".." {
            return Err(ReadError::InvalidPath);
        }
        if part.is_empty() || part == "." {
            continue;
        }
        if path.is_empty() {
            let bytes = part.as_bytes();
            if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
                return Err(ReadError::InvalidPath);
            }
        } else {
            path.push('/');
        }
        path.push_str(part);
    }
    if path.is_empty() && !allow_root {
        return Err(ReadError::InvalidPath);
    }
    Ok(path)
}

/// Validate the exact child path, rather than joining an unchecked entry name
/// supplied by a directory (which may not be representable portably).
fn child_path(root: &str, name: &str) -> Option<String> {
    if name.contains('/') || name == "." || name == ".." || name.is_empty() {
        return None;
    }
    let path = if root.is_empty() {
        name.to_owned()
    } else {
        format!("{root}/{name}")
    };
    (relative_path(&path, false).ok().as_deref() == Some(path.as_str())).then_some(path)
}

fn mime_hint(path: &str) -> String {
    if let Some(media_type) = cowboy::code_review::preview_media_type(path) {
        return media_type.to_owned();
    }
    let extension = std::path::Path::new(path)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    // In particular, the spec.ts change metadata is TypeScript, not video.
    let mime = match extension.as_str() {
        "md" | "markdown" => "text/markdown",
        "ts" | "tsx" => "text/typescript",
        "jsonl" | "ndjson" => "application/x-ndjson",
        "log" | "txt" => "text/plain",
        "diff" | "patch" => "text/x-diff",
        _ => {
            return mime_guess::from_path(path)
                .first_or_octet_stream()
                .essence_str()
                .to_owned();
        }
    };
    mime.to_owned()
}

/// Never fall back to reading the Controller's filesystem when an enrolled
/// Machine is offline or changes connection. The observed SessionReadScope
/// owns both the target cwd and the local/remote decision.
fn colocated(state: &CodeState, context: &ResolvedCodeContext) -> Result<bool, ReadError> {
    let CodeReadScope::Session(scope) = &context.scope else {
        return Err(ReadError::NotFound);
    };
    let local = state
        .machine_control
        .session_read_is_colocated(scope)
        .map_err(|_| ReadError::LocalUnavailable)?;
    if !local {
        // Require the session-code root observation, not the legacy code
        // adapter. Check the protocol on the *same* connection.
        let supported = state
            .machine_control
            .connection_protocol(scope.session().machine_id())
            .is_some_and(|(connection, protocol)| {
                scope
                    .connection()
                    .is_some_and(|pinned| pinned.same(&connection))
                    && protocol >= crate::machine_protocol::session_code::PROTOCOL_VERSION
            });
        if !supported {
            return Err(ReadError::RemoteUnavailable);
        }
    }
    Ok(local)
}

pub async fn tree(
    State(state): State<Arc<CodeState>>,
    authority: code_reads::Authority,
    Path(id): Path<String>,
    Query(query): Query<TreeQuery>,
) -> Response {
    let root = match relative_path(&query.root, true) {
        Ok(root) => root,
        Err(error) => return error.into_response(),
    };
    if state.hub.session_code_scope(&id).is_none() {
        return ReadError::NotFound.into_response();
    }
    code_reads::scoped(authority, &id, |context| async move {
        let result = match colocated(&state, &context) {
            Ok(true) => tokio::task::spawn_blocking(move || local::tree(&context.cwd, root))
                .await
                .unwrap_or(Err(ReadError::LocalUnavailable)),
            Ok(false) => remote::tree(&state, &context.scope, root).await,
            Err(error) => Err(error),
        };
        response(result)
    })
    .await
}

pub async fn file(
    State(state): State<Arc<CodeState>>,
    authority: code_reads::Authority,
    Path(id): Path<String>,
    Query(query): Query<FileQuery>,
) -> Response {
    let path = match relative_path(&query.path, false) {
        Ok(path) => path,
        Err(error) => return error.into_response(),
    };
    let max_bytes = query
        .max_bytes
        .unwrap_or(DEFAULT_FILE_BYTES)
        .min(MAX_FILE_BYTES);
    if state.hub.session_code_scope(&id).is_none() {
        return ReadError::NotFound.into_response();
    }
    code_reads::scoped(authority, &id, |context| async move {
        let result = match colocated(&state, &context) {
            Ok(true) => {
                tokio::task::spawn_blocking(move || local::file(&context.cwd, path, max_bytes))
                    .await
                    .unwrap_or(Err(ReadError::LocalUnavailable))
            }
            Ok(false) => remote::file(&state, &context.scope, path, max_bytes).await,
            Err(error) => Err(error),
        };
        response(result)
    })
    .await
}
