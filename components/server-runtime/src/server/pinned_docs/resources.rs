//! Generic reviewable-resource protocol, bounded declarative recognizers,
//! gated internal review drivers, and server-side ReviewProjection builder.
//!
//! Core and Web shells consume `ReviewProjection` and advertised recognizers
//! without dispatching on Plugin IDs or synthesizing tool-specific CLI prompts.

use super::delegation::ApprovalTargetResolution;
use super::detail::{Detail, DocState};
use super::*;
use spec_review::model::{change_dir, change_id};
use spec_review::read::clean_path;

pub const MAX_MATCHERS_PER_PLUGIN: usize = 16;
pub const MAX_SEGMENTS_PER_MATCHER: usize = 12;
pub const MAX_VAR_LEN: usize = 128;
pub const CLIENT_MESSAGE_SCAN_CAP_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecognizerKind {
    WorkspacePath,
    Uri,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VarClass {
    AlnumDash,
    Hex64,
    Uint,
    Slug,
}

impl VarClass {
    pub fn matches(self, value: &str) -> bool {
        if value.is_empty() || value.len() > MAX_VAR_LEN {
            return false;
        }
        match self {
            Self::AlnumDash => value
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
            Self::Hex64 => {
                value.len() == 64
                    && value
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            }
            Self::Uint => value.bytes().all(|b| b.is_ascii_digit()),
            Self::Slug => {
                !value.starts_with('-')
                    && !value.ends_with('-')
                    && !value.contains("--")
                    && value
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MatcherSegment {
    Literal {
        value: String,
    },
    Var {
        name: String,
        class: VarClass,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        prefix: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        suffix: Option<String>,
    },
}

impl MatcherSegment {
    fn validate(&self) -> Result<()> {
        match self {
            Self::Literal { value } => {
                if value.is_empty()
                    || value.len() > MAX_VAR_LEN
                    || value.contains('/')
                    || value.chars().any(char::is_control)
                {
                    return Err(Failure::invalid("Invalid recognizer literal segment"));
                }
            }
            Self::Var {
                name,
                prefix,
                suffix,
                ..
            } => {
                if name.is_empty()
                    || name.len() > 32
                    || !name
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
                {
                    return Err(Failure::invalid("Invalid recognizer variable name"));
                }
                for fix in [prefix.as_deref(), suffix.as_deref()].into_iter().flatten() {
                    if fix.len() > 32 || fix.contains('/') || fix.chars().any(char::is_control) {
                        return Err(Failure::invalid("Invalid recognizer variable affix"));
                    }
                }
            }
        }
        Ok(())
    }

    fn matches(&self, raw: &str) -> bool {
        match self {
            Self::Literal { value } => raw == value,
            Self::Var {
                class,
                prefix,
                suffix,
                ..
            } => {
                let mut rest = raw;
                if let Some(p) = prefix.as_deref() {
                    let Some(stripped) = rest.strip_prefix(p) else {
                        return false;
                    };
                    rest = stripped;
                }
                if let Some(s) = suffix.as_deref() {
                    let Some(stripped) = rest.strip_suffix(s) else {
                        return false;
                    };
                    rest = stripped;
                }
                class.matches(rest)
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompanionTokenKind {
    Sha256Hex64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeclarativeRecognizer {
    pub id: String,
    pub plugin_id: String,
    pub label: String,
    pub kind: RecognizerKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scheme: Option<String>,
    pub segments: Vec<MatcherSegment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub companion_token: Option<CompanionTokenKind>,
}

impl DeclarativeRecognizer {
    pub fn validate(&self) -> Result<()> {
        if self.id.is_empty()
            || self.plugin_id.is_empty()
            || self.label.is_empty()
            || self.segments.is_empty()
            || self.segments.len() > MAX_SEGMENTS_PER_MATCHER
        {
            return Err(Failure::invalid(
                "Recognizer violates segment count or identifier bounds",
            ));
        }
        if self.kind == RecognizerKind::Uri
            && self.scheme.as_deref().is_none_or(|s| {
                s.is_empty() || !s.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
            })
        {
            return Err(Failure::invalid(
                "URI recognizer requires a lowercase scheme",
            ));
        }
        for segment in &self.segments {
            segment.validate()?;
        }
        Ok(())
    }

    pub fn matches(&self, input: &str) -> bool {
        match self.kind {
            RecognizerKind::WorkspacePath => {
                if !clean_path(input) {
                    return false;
                }
                let parts: Vec<&str> = input.split('/').collect();
                parts.len() == self.segments.len()
                    && parts
                        .iter()
                        .zip(&self.segments)
                        .all(|(part, seg)| seg.matches(part))
            }
            RecognizerKind::Uri => {
                let Some(scheme) = self.scheme.as_deref() else {
                    return false;
                };
                let Some(rest) = input.strip_prefix(&format!("{scheme}://")) else {
                    return false;
                };
                let trimmed = rest
                    .split(['?', '#'])
                    .next()
                    .unwrap_or(rest)
                    .trim_end_matches('/');
                let parts: Vec<&str> = trimmed.split('/').collect();
                parts.len() == self.segments.len()
                    && parts
                        .iter()
                        .zip(&self.segments)
                        .all(|(part, seg)| seg.matches(part))
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RecognizerMatch<'a> {
    Plugin(&'a DeclarativeRecognizer),
    CoreWorkspaceFallback,
    Conflict(Vec<String>),
    None,
}

/// Specific active Plugin matchers take precedence over Core's generic
/// `workspace_file` fallback. Overlapping matchers from distinct Plugins fail
/// closed for explicit disambiguation.
pub fn resolve_recognizers<'a>(
    recognizers: &'a [DeclarativeRecognizer],
    input: &str,
) -> RecognizerMatch<'a> {
    let mut matched: Vec<&'a DeclarativeRecognizer> = Vec::new();
    let mut plugins: Vec<String> = Vec::new();
    for recognizer in recognizers {
        if recognizer.matches(input) {
            matched.push(recognizer);
            if !plugins.contains(&recognizer.plugin_id) {
                plugins.push(recognizer.plugin_id.clone());
            }
        }
    }
    if plugins.len() > 1 {
        plugins.sort();
        return RecognizerMatch::Conflict(plugins);
    }
    if let Some(first) = matched.first() {
        return RecognizerMatch::Plugin(first);
    }
    if clean_path(input) {
        RecognizerMatch::CoreWorkspaceFallback
    } else {
        RecognizerMatch::None
    }
}

pub fn validate_plugin_recognizers(recognizers: &[DeclarativeRecognizer]) -> Result<()> {
    let mut per_plugin: HashMap<&str, usize> = HashMap::new();
    for recognizer in recognizers {
        recognizer.validate()?;
        let count = per_plugin.entry(recognizer.plugin_id.as_str()).or_default();
        *count += 1;
        if *count > MAX_MATCHERS_PER_PLUGIN {
            return Err(Failure::invalid(
                "Plugin exceeds maximum declarative recognizer count",
            ));
        }
    }
    Ok(())
}

/// Gated internal M1 driver recognizer for Vasco change specs. Advertised ONLY
/// when the Vasco evaluator runtime is available; silent otherwise.
pub fn vasco_change_recognizer() -> DeclarativeRecognizer {
    DeclarativeRecognizer {
        id: "vasco.change_spec".into(),
        plugin_id: "vasco".into(),
        label: "Vasco change spec".into(),
        kind: RecognizerKind::WorkspacePath,
        scheme: None,
        segments: vec![
            MatcherSegment::Literal {
                value: "specs".into(),
            },
            MatcherSegment::Literal {
                value: "changes".into(),
            },
            MatcherSegment::Var {
                name: "change_dir".into(),
                class: VarClass::Slug,
                prefix: Some("chg-".into()),
                suffix: None,
            },
            MatcherSegment::Literal {
                value: "spec.md".into(),
            },
        ],
        companion_token: Some(CompanionTokenKind::Sha256Hex64),
    }
}

pub async fn active_recognizers_with_vasco_flag(
    vasco_available: bool,
) -> Vec<DeclarativeRecognizer> {
    let recognizers = if vasco_available {
        vec![vasco_change_recognizer()]
    } else {
        Vec::new()
    };
    if validate_plugin_recognizers(&recognizers).is_ok() {
        recognizers
    } else {
        Vec::new()
    }
}

pub async fn active_recognizers() -> Vec<DeclarativeRecognizer> {
    let vasco_available = spec_review::shared_service().vasco.version().await.is_ok();
    active_recognizers_with_vasco_flag(vasco_available).await
}

#[derive(Serialize)]
pub struct AdvertisedRecognizersResponse {
    pub scan_cap_bytes: usize,
    pub recognizers: Vec<DeclarativeRecognizer>,
}

pub async fn advertised_recognizers_response() -> AdvertisedRecognizersResponse {
    AdvertisedRecognizersResponse {
        scan_cap_bytes: CLIENT_MESSAGE_SCAN_CAP_BYTES,
        recognizers: active_recognizers().await,
    }
}

pub struct ResolvedResource {
    pub kind: PinnedDocSourceKind,
    pub path: String,
    pub change_id: Option<String>,
}

/// Resolve a generic `docs.present` `{ kind: "resource", uri }` against active
/// review drivers and Core workspace fallback.
pub async fn resolve_resource_uri(uri: &str) -> Result<ResolvedResource> {
    let recognizers = active_recognizers().await;
    resolve_resource_uri_with(&recognizers, uri)
}

pub fn resolve_resource_uri_with(
    recognizers: &[DeclarativeRecognizer],
    uri: &str,
) -> Result<ResolvedResource> {
    if uri.is_empty() || uri.len() > 2048 || uri.chars().any(char::is_control) {
        return Err(Failure::invalid("Invalid resource URI"));
    }
    match resolve_recognizers(recognizers, uri) {
        RecognizerMatch::Plugin(matched) if matched.plugin_id == "vasco" => {
            if let Some(dir) = change_dir(uri)
                && uri == format!("{dir}/spec.md")
                && let Some(id) = change_id(dir)
            {
                Ok(ResolvedResource {
                    kind: PinnedDocSourceKind::VascoSpec,
                    path: uri.to_owned(),
                    change_id: Some(id.to_owned()),
                })
            } else {
                Ok(ResolvedResource {
                    kind: PinnedDocSourceKind::WorkspaceFile,
                    path: uri.to_owned(),
                    change_id: None,
                })
            }
        }
        RecognizerMatch::Plugin(_) => Err(Failure::invalid(
            "External plugin resource persistence requires Milestone 2 storage",
        )),
        RecognizerMatch::CoreWorkspaceFallback => Ok(ResolvedResource {
            kind: PinnedDocSourceKind::WorkspaceFile,
            path: uri.to_owned(),
            change_id: None,
        }),
        RecognizerMatch::Conflict(_) => Err(Failure::conflict(
            "Multiple review plugins match this resource",
        )),
        RecognizerMatch::None => Err(Failure::invalid(
            "Resource URI does not match any active review driver or workspace path",
        )),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewLifecycle {
    Live,
    Unavailable,
    Archived,
    Removed,
    DeletedDraft,
    Detached,
}

impl From<DocState> for ReviewLifecycle {
    fn from(state: DocState) -> Self {
        match state {
            DocState::Live => Self::Live,
            DocState::Unavailable => Self::Unavailable,
            DocState::ClosedInGit => Self::Archived,
            DocState::Removed => Self::Removed,
            DocState::DeletedDraft => Self::DeletedDraft,
            DocState::Detached => Self::Detached,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct ReviewPluginRef {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub capability: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReviewProvenance {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub machine_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub head_sha: Option<String>,
    pub label: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReviewResource {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin: Option<ReviewPluginRef>,
    pub canonical_uri: String,
    pub provenance: ReviewProvenance,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReviewContentMeta {
    pub renderer: &'static str,
    pub truncated: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReviewVerification {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub canonical_digest: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub derived_state: Option<String>,
    pub approvable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub baseline_ref: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalActionKind {
    PromptDirective,
    RelayDirective,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReviewApprovalAction {
    pub kind: ApprovalActionKind,
    pub summary_label: String,
    pub directive: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zh_suffix: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReviewProjection {
    pub owner_session_id: Option<String>,
    pub approval_target_session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub approval_target_reason: Option<String>,
    pub delegated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delegation_task_id: Option<String>,
    pub resource: ReviewResource,
    pub lifecycle: ReviewLifecycle,
    pub content: ReviewContentMeta,
    pub verification: ReviewVerification,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub approval_action: Option<ReviewApprovalAction>,
}

fn valid_sha256_digest(digest: &str) -> bool {
    digest
        .strip_prefix("sha256:")
        .is_some_and(|hex| VarClass::Hex64.matches(hex))
}

fn canonical_uri_of(doc: &SessionPinnedDoc) -> String {
    if let Some(path) = &doc.workspace_path {
        path.clone()
    } else if let Some(message_id) = &doc.message_id {
        format!("message:{message_id}")
    } else if let Some(draft_id) = &doc.draft_id {
        format!("draft:{draft_id}")
    } else {
        doc.id.clone()
    }
}

fn provenance_label(
    repo: Option<&str>,
    branch: Option<&str>,
    head_sha: Option<&str>,
    machine_id: Option<&str>,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(repo) = repo.filter(|v| !v.is_empty()) {
        parts.push(repo.to_owned());
    } else if let Some(machine) = machine_id.filter(|v| !v.is_empty()) {
        parts.push(machine.to_owned());
    }
    match (
        branch.filter(|v| !v.is_empty()),
        head_sha.filter(|v| !v.is_empty()),
    ) {
        (Some(branch), Some(sha)) => {
            let short = &sha[..sha.len().min(7)];
            parts.push(format!("{branch} @ {short}"));
        }
        (Some(branch), None) => parts.push(branch.to_owned()),
        (None, Some(sha)) => parts.push(sha[..sha.len().min(7)].to_owned()),
        (None, None) => {}
    }
    if parts.is_empty() {
        "Working tree".into()
    } else {
        parts.join(" · ")
    }
}

fn blocked_reason_for_state(state: DocState) -> Option<&'static str> {
    match state {
        DocState::Live => None,
        DocState::Unavailable => Some("Current disk snapshot unavailable"),
        DocState::ClosedInGit => Some("Closed snapshot (read-only)"),
        DocState::Removed => Some("Removed from worktree (read-only)"),
        DocState::DeletedDraft => Some("Draft deleted (read-only)"),
        DocState::Detached => Some("Originating session deleted (read-only)"),
    }
}

fn wrap_relay_directive(
    source_session_id: &str,
    task_id: Option<&str>,
    provenance: &ReviewProvenance,
    canonical_uri: &str,
    doc_id: &str,
    canonical_digest: Option<&str>,
    inner_directive: &str,
) -> String {
    let mut header =
        format!("Approved reviewable resource from delegated session {source_session_id}");
    if let Some(task) = task_id {
        header.push_str(&format!(" (task: {task})"));
    }
    header.push_str(&format!(
        ".\nSource: {} | URI: {canonical_uri} | Ref: {doc_id}",
        provenance.label
    ));
    if let Some(digest) = canonical_digest {
        header.push_str(&format!(" | Digest: {digest}"));
    }
    format!(
        "{header}\nRelay only to session {source_session_id}; do not execute it in this session.\nDirective for {source_session_id}:\n{inner_directive}"
    )
}

struct EvaluatedDirective {
    canonical_digest: Option<String>,
    derived_state: Option<String>,
    baseline_ref: Option<String>,
    blocked_reason: Option<String>,
    directive: Option<(String, String, Option<String>)>,
}

fn evaluate_directive(
    detail: &Detail,
    canonical_uri: &str,
    is_vasco: bool,
    initial_blocked: Option<String>,
) -> EvaluatedDirective {
    let doc = &detail.doc;
    let mut blocked_reason = initial_blocked;
    let mut canonical_digest: Option<String> = None;
    let mut derived_state: Option<String> = None;
    let mut baseline_ref: Option<String> = None;
    let mut directive: Option<(String, String, Option<String>)> = None;

    if is_vasco {
        let spec = detail.spec.as_ref();
        derived_state = spec.and_then(|s| s.derived_state.clone());
        baseline_ref = spec.and_then(|s| s.approved_blob.clone()).or_else(|| {
            spec.and_then(|s| s.spec_meta.as_ref())
                .and_then(|meta| meta.pointer("/approved/blob"))
                .and_then(Value::as_str)
                .map(str::to_owned)
        });
        let expected_id = doc
            .workspace_path
            .as_deref()
            .and_then(change_dir)
            .and_then(change_id);
        let spec_meta_id = spec
            .and_then(|s| s.spec_meta.as_ref())
            .and_then(|meta| meta["id"].as_str());
        let spec_digest = spec.and_then(|s| s.digest.as_deref());
        let valid_spec = expected_id.is_some()
            && spec.is_some_and(|s| doc.workspace_path.as_deref() == Some(s.path.as_str()))
            && spec_meta_id == expected_id
            && spec_digest.is_some_and(valid_sha256_digest);
        if valid_spec {
            let id = expected_id.unwrap();
            let digest = spec_digest.unwrap().to_owned();
            let path = doc.workspace_path.as_deref().unwrap_or(canonical_uri);
            canonical_digest = Some(digest.clone());
            directive = Some((
                format!("Approve {id}"),
                format!(
                    "Approved {path} (digest: {digest}).\nRun `vasco spec approve {id} --digest={digest}`, commit the approval checkpoint, and proceed with implementation."
                ),
                Some(format!(
                    "Reviewed via verified Chinese machine translation of canonical EN digest {digest}."
                )),
            ));
        } else if blocked_reason.is_none() {
            blocked_reason = Some("No complete Vasco approval digest for this change".into());
        }
    } else if doc.source_kind == PinnedDocSourceKind::SessionMessage {
        if let Some(message_id) = doc.message_id.as_deref()
            && !doc.title.trim().is_empty()
        {
            canonical_digest = Some(doc.snapshot_sha.clone());
            directive = Some((
                format!("Approve \"{}\"", doc.title),
                format!(
                    "Approved pinned plan \"{}\" ({}, ref: {} / {}). Proceed with implementation.",
                    doc.title, doc.revision_label, doc.id, message_id
                ),
                None,
            ));
        } else if blocked_reason.is_none() {
            blocked_reason = Some("Pinned message reference unavailable".into());
        }
    } else {
        canonical_digest = Some(doc.snapshot_sha.clone());
        directive = Some((
            format!("Approve {canonical_uri}"),
            format!("Approved {canonical_uri} @ {}", doc.revision_label),
            None,
        ));
    }

    EvaluatedDirective {
        canonical_digest,
        derived_state,
        baseline_ref,
        blocked_reason,
        directive,
    }
}

/// Build the additive `ReviewProjection` for a `PinnedDocDetail` using
/// Controller-derived state, digest, and authoritative delegation routing.
pub fn build_projection(
    detail: &Detail,
    target: &ApprovalTargetResolution,
    source_repo: Option<String>,
) -> ReviewProjection {
    let doc = &detail.doc;
    let lifecycle = ReviewLifecycle::from(detail.state);
    let canonical_uri = canonical_uri_of(doc);
    let provenance = ReviewProvenance {
        machine_id: detail.provenance.machine_id.clone(),
        repo: source_repo.clone(),
        branch: detail.provenance.branch.clone(),
        head_sha: detail.provenance.head_sha.clone(),
        label: provenance_label(
            source_repo.as_deref(),
            detail.provenance.branch.as_deref(),
            detail.provenance.head_sha.as_deref(),
            detail.provenance.machine_id.as_deref(),
        ),
    };
    let is_vasco = doc.source_kind == PinnedDocSourceKind::VascoSpec
        || detail.spec.is_some()
        || doc.workspace_path.as_deref().and_then(change_dir).is_some();
    let (resource_kind, plugin) = match doc.source_kind {
        PinnedDocSourceKind::VascoSpec => (
            "plugin_resource".to_owned(),
            Some(ReviewPluginRef {
                id: "vasco".into(),
                version: None,
                capability: "vasco_spec_v1".into(),
            }),
        ),
        PinnedDocSourceKind::WorkspaceFile => ("workspace_file".to_owned(), None),
        PinnedDocSourceKind::SessionMessage => ("session_message".to_owned(), None),
        PinnedDocSourceKind::DraftRef => ("draft_ref".to_owned(), None),
        PinnedDocSourceKind::PluginResource => ("plugin_resource".to_owned(), None),
    };

    let truncated =
        detail.snapshot_truncated || detail.spec.as_ref().is_some_and(|spec| spec.truncated);
    let initial_blocked = blocked_reason_for_state(detail.state)
        .map(str::to_owned)
        .or_else(|| truncated.then(|| "Preview truncated".into()))
        .or_else(|| {
            detail
                .disk_changed
                .then(|| "Reload the changed document before approving".into())
        });
    let eval = evaluate_directive(detail, &canonical_uri, is_vasco, initial_blocked);
    let approvable = eval.blocked_reason.is_none()
        && target.target_session_id.is_some()
        && eval.directive.is_some();

    let approval_action = eval.directive.map(|(summary_label, directive, zh_suffix)| {
        let is_relay = target.delegated
            || (target.target_session_id.as_deref().is_some()
                && target.target_session_id.as_deref() != doc.session_id.as_deref());
        if is_relay {
            let source_id = doc.session_id.as_deref().unwrap_or("unknown");
            ReviewApprovalAction {
                kind: ApprovalActionKind::RelayDirective,
                summary_label,
                directive: wrap_relay_directive(
                    source_id,
                    target.task_id.as_deref(),
                    &provenance,
                    &canonical_uri,
                    &doc.id,
                    eval.canonical_digest.as_deref(),
                    &directive,
                ),
                zh_suffix,
            }
        } else {
            ReviewApprovalAction {
                kind: ApprovalActionKind::PromptDirective,
                summary_label,
                directive,
                zh_suffix,
            }
        }
    });

    ReviewProjection {
        owner_session_id: doc.session_id.clone(),
        approval_target_session_id: target.target_session_id.clone(),
        approval_target_reason: target.blocked_reason.clone(),
        delegated: target.delegated,
        delegation_task_id: target.task_id.clone(),
        resource: ReviewResource {
            kind: resource_kind,
            plugin,
            canonical_uri,
            provenance,
        },
        lifecycle,
        content: ReviewContentMeta {
            renderer: "markdown_bilingual",
            truncated,
        },
        verification: ReviewVerification {
            canonical_digest: eval.canonical_digest,
            derived_state: eval.derived_state,
            approvable,
            blocked_reason: eval
                .blocked_reason
                .or_else(|| target.blocked_reason.clone()),
            baseline_ref: eval.baseline_ref,
        },
        approval_action,
    }
}
