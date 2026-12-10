//! Build the pure evaluator input from bounded Code reads. No filesystem
//! traversal or interpretation of repository TypeScript in the Controller.

use super::{
    model::{Bundle, Evaluation, FileResponse, change_dir, change_id},
    read::{ReadError, Reader, TextFile, changed_paths, clean_path},
    vasco::Vasco,
};
use cowboy::code_review::CodeTreePage;
use std::{
    collections::{BTreeSet, VecDeque},
    sync::Arc,
};

const CONFIG: &str = "specs/vasco-spec.ts";
const MAX_DIRECTORIES: usize = 256;
const MAX_BUNDLE_FILES: usize = 512;
const MAX_BUNDLE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Default)]
pub(in crate::server) struct Inventory {
    pub vasco_version: Option<String>,
    pub diagnostics: Vec<String>,
    pub present_changes: BTreeSet<String>,
    pub head: Option<String>,
    pub evaluation: Option<Arc<Evaluation>>,
}

#[derive(Default)]
struct Paths {
    files: BTreeSet<String>,
    directories: BTreeSet<String>,
    changes: BTreeSet<String>,
}

impl Paths {
    async fn walk(
        &mut self,
        reader: &Reader<'_>,
        root: &str,
        page: Option<CodeTreePage>,
    ) -> Result<(), ReadError> {
        let mut pending = VecDeque::from([(root.to_owned(), page)]);
        while let Some((dir, page)) = pending.pop_front() {
            if dir == "specs/archive" || !self.directories.insert(dir.clone()) {
                continue;
            }
            if self.directories.len() > MAX_DIRECTORIES {
                return Err(ReadError::Incomplete);
            }
            let page = match page {
                Some(page) => page,
                None => reader.directory(&dir).await?,
            };
            for entry in page.entries {
                if dir == "specs/changes" {
                    // Evidence belongs in the Artifact Browser; only these
                    // two files contribute to a change-package evaluation.
                    if entry.is_directory
                        && let Some(id) = change_id(&entry.path)
                    {
                        self.changes.insert(id.into());
                        self.files.insert(format!("{}/spec.md", entry.path));
                        self.files.insert(format!("{}/spec.ts", entry.path));
                    }
                } else if entry.is_directory {
                    pending.push_back((entry.path, None));
                } else if entry.path.ends_with(".md") || entry.path == CONFIG {
                    self.files.insert(entry.path);
                }
                if self.files.len() > MAX_BUNDLE_FILES || pending.len() > MAX_DIRECTORIES {
                    return Err(ReadError::Incomplete);
                }
            }
        }
        Ok(())
    }

    async fn add_living_roots(
        &mut self,
        reader: &Reader<'_>,
        evaluated: &Evaluation,
    ) -> Result<(), ReadError> {
        // The configuration was inert-parsed and validated by Vasco. Explicit
        // transitional paths outside specs/ use the same physical reader; an
        // absent target is legitimate before a change creates its Living Spec.
        for root in evaluated.index.config.living_roots() {
            let root = root.trim_end_matches('/');
            if !clean_path(root) || root == "specs" || root.starts_with("specs/") {
                continue;
            }
            if root.ends_with(".md") {
                self.files.insert(root.into());
            } else {
                match reader.directory(root).await {
                    Ok(page) => self.walk(reader, root, Some(page)).await?,
                    Err(ReadError::NotFound) => {}
                    Err(error) => return Err(error),
                }
            }
            if self.files.len() > MAX_BUNDLE_FILES {
                return Err(ReadError::Incomplete);
            }
        }
        Ok(())
    }
}

pub(in crate::server) async fn inventory(
    reader: &Reader<'_>,
    vasco: &Vasco,
    session: &str,
) -> Result<Inventory, String> {
    let mut result = Inventory::default();
    let root = match reader.directory("specs").await {
        Ok(page) => page,
        Err(ReadError::NotFound) => {
            result
                .diagnostics
                .push("No specs/ directory in this Session".into());
            return Ok(result);
        }
        Err(error) => return Err(error.message().into()),
    };
    let mut paths = Paths::default();
    paths
        .walk(reader, "specs", Some(root))
        .await
        .map_err(ReadError::message)?;
    result.present_changes = paths.changes.clone();
    match vasco.version().await {
        Ok(version) => result.vasco_version = Some(version.into()),
        Err(error) => {
            result.diagnostics.push(error.into());
            return Ok(result);
        }
    }
    let changes = changed_paths(reader).await.map_err(ReadError::message)?;
    result.head = changes.head;
    if changes.no_repository {
        result
            .diagnostics
            .push("No Git worktree; automatic active spec promotion is unavailable".into());
    }
    if changes.truncated {
        result
            .diagnostics
            .push("Git change list is truncated; active spec candidates may be incomplete".into());
    }
    let mut bundle = Bundle {
        touched_paths: changes.paths.into_iter().collect(),
        ..Default::default()
    };
    let mut bytes = 0;
    if paths.files.remove(CONFIG) {
        collect_file(
            reader,
            CONFIG,
            &mut bundle,
            &mut bytes,
            &mut result.diagnostics,
        )
        .await
        .map_err(ReadError::message)?;
        // A config-only evaluation discovers configured transitional roots
        // without executing or parsing TypeScript on the Controller.
        if bundle.files.contains_key(CONFIG) {
            let config = match vasco
                .evaluate(session, result.head.as_deref(), &bundle)
                .await
            {
                Ok(config) => config,
                Err(error) => {
                    result.diagnostics.push(error.into());
                    return Ok(result);
                }
            };
            paths
                .add_living_roots(reader, &config)
                .await
                .map_err(ReadError::message)?;
        }
    }
    for path in paths.files {
        collect_file(
            reader,
            &path,
            &mut bundle,
            &mut bytes,
            &mut result.diagnostics,
        )
        .await
        .map_err(ReadError::message)?;
    }
    let evaluated = match vasco
        .evaluate(session, result.head.as_deref(), &bundle)
        .await
    {
        Ok(evaluation) => evaluation,
        Err(error) => {
            result.diagnostics.push(error.into());
            return Ok(result);
        }
    };
    for diagnostic in evaluated
        .diagnostics
        .iter()
        .filter(|diagnostic| diagnostic.inspectable())
        .take(8)
    {
        result
            .diagnostics
            .push(format!("{}: {}", diagnostic.file, diagnostic.message));
    }
    result.evaluation = Some(evaluated);
    Ok(result)
}

async fn collect_file(
    reader: &Reader<'_>,
    path: &str,
    bundle: &mut Bundle,
    bytes: &mut usize,
    diagnostics: &mut Vec<String>,
) -> Result<(), ReadError> {
    let file = match reader.text(path).await {
        Ok(file) if !file.truncated => file,
        Ok(_) | Err(ReadError::TooLarge) => {
            diagnostics.push(format!("{path}: {}", ReadError::TooLarge.message()));
            return Ok(());
        }
        Err(ReadError::NotFound) => {
            if change_dir(path).is_some() {
                diagnostics.push(format!("{path}: incomplete change package"));
            }
            return Ok(());
        }
        Err(ReadError::NotText) => {
            diagnostics.push(format!("{path}: {}", ReadError::NotText.message()));
            return Ok(());
        }
        Err(error) => return Err(error),
    };
    *bytes += file.text.len();
    if *bytes > MAX_BUNDLE_BYTES {
        return Err(ReadError::Incomplete);
    }
    bundle.files.insert(path.to_owned(), file.text);
    Ok(())
}

pub(in crate::server) async fn spec_file(
    reader: &Reader<'_>,
    vasco: &Vasco,
    session: &str,
    path: String,
) -> Result<FileResponse, ReadError> {
    if !path.starts_with("specs/") {
        require_configured_living_path(reader, vasco, session, &path).await?;
    }
    let snapshot = reader.text(&path).await?;
    describe_file(reader, vasco, session, path, &snapshot, false).await
}

/// Describe the exact pre-read Markdown passed to the pin writer. The
/// companion/config evaluation is shared with ordinary Spec Inspection.
pub(in crate::server) async fn pinned_spec_file(
    reader: &Reader<'_>,
    vasco: &Vasco,
    session: &str,
    path: String,
    validate_scope: bool,
) -> Result<(FileResponse, TextFile), ReadError> {
    if validate_scope && !path.starts_with("specs/") {
        // A missing configuration is not proof that this file was removed.
        require_configured_living_path(reader, vasco, session, &path)
            .await
            .map_err(|error| {
                if error == ReadError::NotFound {
                    ReadError::LocalUnavailable
                } else {
                    error
                }
            })?;
    }
    let snapshot = reader.pinned_text(&path).await?;
    let file = describe_file(reader, vasco, session, path, &snapshot, true)
        .await
        .map_err(|error| {
            if error == ReadError::NotFound {
                ReadError::Changed
            } else {
                error
            }
        })?;
    Ok((file, snapshot))
}

async fn describe_file(
    reader: &Reader<'_>,
    vasco: &Vasco,
    session: &str,
    path: String,
    snapshot: &TextFile,
    verify_lifetime: bool,
) -> Result<FileResponse, ReadError> {
    let mut file = FileResponse {
        path,
        truncated: snapshot.truncated,
        ..Default::default()
    };
    if !snapshot.truncated {
        file.blob_oid = reader.file_oid(&file.path, snapshot).await?;
    }
    file.text.clone_from(&snapshot.text);
    if file.truncated {
        return Ok(file);
    }
    if let Some(evaluation) = evaluate_file(reader, vasco, session, &file, verify_lifetime).await?
        && let Some(change) = evaluation.change_for_file(&file.path)
    {
        file.digest = Some(change.digest.clone());
        file.derived_state = Some(change.state.clone());
        file.approved_blob = change.meta["approved"]["blob"].as_str().map(str::to_owned);
        file.spec_meta = Some(change.meta.clone());
        if let Some(id) = change_dir(&file.path).and_then(change_id)
            && change.meta["id"].as_str() == Some(id)
            && change.digest.strip_prefix("sha256:").is_some_and(|hex| {
                crate::server::pinned_docs::resources::VarClass::Hex64.matches(hex)
            })
        {
            file.approval_action = Some(
                crate::server::pinned_docs::resources::ReviewApprovalAction {
                    kind:
                        crate::server::pinned_docs::resources::ApprovalActionKind::PromptDirective,
                    summary_label: format!("Approve {id}"),
                    directive: format!(
                        "Approved {} (digest: {}).\nRun `vasco spec approve {id} --digest={}`, commit the approval checkpoint, and proceed with implementation.",
                        file.path, change.digest, change.digest
                    ),
                    zh_suffix: Some(format!(
                        "Reviewed via verified Chinese machine translation of canonical EN digest {}.",
                        change.digest
                    )),
                },
            );
        }
    }
    Ok(file)
}

async fn head(reader: &Reader<'_>) -> Result<Option<String>, ReadError> {
    match reader.changes(None).await {
        Ok(changes) => Ok(changes.head),
        Err(ReadError::NotRepository) => Ok(None),
        Err(error) => Err(error),
    }
}

async fn require_configured_living_path(
    reader: &Reader<'_>,
    vasco: &Vasco,
    session: &str,
    path: &str,
) -> Result<(), ReadError> {
    if !path.ends_with(".md") {
        return Err(ReadError::InvalidPath);
    }
    let config = reader.text(CONFIG).await?;
    if config.truncated {
        return Err(ReadError::InvalidPath);
    }
    let mut bundle = Bundle::default();
    bundle.files.insert(CONFIG.into(), config.text);
    let head = head(reader).await?;
    let evaluated = vasco
        .evaluate(session, head.as_deref(), &bundle)
        .await
        .map_err(|_| ReadError::LocalUnavailable)?;
    if !evaluated.index.config.living_roots().any(|root| {
        let root = root.trim_end_matches('/');
        clean_path(root)
            && (root == path
                || path
                    .strip_prefix(root)
                    .is_some_and(|suffix| suffix.starts_with('/')))
    }) {
        return Err(ReadError::InvalidPath);
    }
    Ok(())
}

async fn evaluate_file(
    reader: &Reader<'_>,
    vasco: &Vasco,
    session: &str,
    file: &FileResponse,
    verify_lifetime: bool,
) -> Result<Option<Arc<Evaluation>>, ReadError> {
    let Some(dir) = change_dir(&file.path) else {
        return Ok(None);
    };
    let companion = if file.path == format!("{dir}/spec.md") {
        format!("{dir}/spec.ts")
    } else if file.path == format!("{dir}/spec.ts") {
        format!("{dir}/spec.md")
    } else {
        return Ok(None);
    };
    // A missing evaluator or incomplete change package must never supply an
    // approval digest. The raw file remains readable.
    if vasco.version().await.is_err() {
        return Ok(None);
    }
    let counterpart = match reader.text(&companion).await {
        Ok(file) if !file.truncated => file,
        Ok(_) | Err(ReadError::NotFound | ReadError::NotText | ReadError::TooLarge) => {
            return Ok(None);
        }
        Err(error) => return Err(error),
    };
    let mut bundle = Bundle::default();
    bundle
        .files
        .insert(companion.clone(), counterpart.text.clone());
    // The evaluator sees the exact reviewed bytes, not a second read of
    // spec.md. Its digest is inseparable from this response's snapshot.
    bundle.files.insert(file.path.clone(), file.text.clone());
    let config = match reader.text(CONFIG).await {
        Ok(config) if !config.truncated => {
            bundle.files.insert(CONFIG.into(), config.text.clone());
            Some(config)
        }
        Ok(_) | Err(ReadError::NotText | ReadError::TooLarge) => return Ok(None),
        Err(ReadError::NotFound) => None,
        Err(error) => return Err(error),
    };
    let head = head(reader).await?;
    let evaluation = vasco.evaluate(session, head.as_deref(), &bundle).await.ok();
    if verify_lifetime {
        reader.verify_text(&companion, &counterpart).await?;
        match config {
            Some(config) => reader.verify_text(CONFIG, &config).await?,
            None => reader.verify_missing(CONFIG).await?,
        }
    }
    Ok(evaluation)
}
