//! Generic reviewable-resource protocol, bounded declarative recognizers,
//! gated internal review drivers, and server-side ReviewProjection builder.
//!
//! Core and Web shells consume `ReviewProjection` and advertised recognizers
//! without dispatching on Plugin IDs or synthesizing tool-specific CLI prompts.

use super::delegation::ApprovalTargetResolution;
use super::detail::{Detail, DocState};
use super::*;
use spec_review::read::clean_path;

mod active;
mod matchers;

pub(in crate::server) use active::*;
pub(in crate::server) use matchers::*;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PluginResourceRef {
    pub plugin_id: String,
    pub kind: String,
    pub uri: String,
    pub key: String,
}

pub enum ResolvedResource {
    WorkspaceFile(String),
    Spec { path: String, change_id: String },
    Plugin(PluginResourceRef),
}

/// Resolve generic resource references using the active signed matcher and its
/// bound protocol, never a Plugin ID switch or an arbitrary URL fetch.
pub fn resolve_resource_uri(active: &ActiveReviews, uri: &str) -> Result<ResolvedResource> {
    if uri.is_empty() || uri.len() > 2048 || uri.chars().any(char::is_control) {
        return Err(Failure::invalid("Invalid resource URI"));
    }
    match resolve_recognizers(&active.recognizers, uri) {
        RecognizerMatch::Plugin(matched) => {
            if active.workspace(&matched.plugin_id).is_some() {
                return super::resource_snapshot::resource_ref(matched, uri)
                    .map(ResolvedResource::Plugin);
            }
            let driver = active
                .driver(&matched.plugin_id)
                .ok_or_else(|| Failure::unavailable("Review driver unavailable"))?;
            match driver.protocol {
                cowboy_plugin_sdk::ReviewDriverProtocol::VascoSpecV1 => {
                    match spec_review::approval::normalize_change_spec(uri) {
                        Some((path, change_id)) => Ok(ResolvedResource::Spec { path, change_id }),
                        None if driver.legacy && clean_path(uri) => {
                            Ok(ResolvedResource::WorkspaceFile(uri.into()))
                        }
                        None => Err(Failure::invalid("Invalid change specification resource")),
                    }
                }
            }
        }
        RecognizerMatch::CoreWorkspaceFallback => Ok(ResolvedResource::WorkspaceFile(uri.into())),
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
    pub canonical_digest_kind: Option<&'static str>,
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

fn canonical_uri_of(doc: &SessionPinnedDoc) -> String {
    if let Some(uri) = &doc.resource_uri {
        uri.clone()
    } else if let Some(path) = &doc.workspace_path {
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
        "{header}\nRelay only to session {source_session_id}; do not execute it in this session.\n{inner_directive}"
    )
}

type Directive = (String, String, Option<String>);

#[derive(Default)]
struct EvaluatedDirective {
    canonical_digest: Option<String>,
    canonical_digest_kind: Option<&'static str>,
    derived_state: Option<String>,
    baseline_ref: Option<String>,
    blocked_reason: Option<String>,
    directive: Option<Directive>,
}

fn evaluate_spec(
    detail: &Detail,
    driver: Option<&ReviewDriver>,
    is_relay: bool,
    initial_blocked: Option<String>,
) -> EvaluatedDirective {
    let mut evaluated = EvaluatedDirective {
        blocked_reason: initial_blocked,
        ..Default::default()
    };
    let Some(driver) = driver else {
        evaluated.blocked_reason = Some("Spec review driver unavailable".into());
        return evaluated;
    };
    let doc = &detail.doc;
    let spec = detail.spec.as_ref();
    evaluated.derived_state = spec.and_then(|s| s.derived_state.clone());
    evaluated.baseline_ref = spec.and_then(|s| s.approved_blob.clone()).or_else(|| {
        spec.and_then(|s| s.spec_meta.as_ref())
            .and_then(|meta| meta.pointer("/approved/blob"))
            .and_then(Value::as_str)
            .map(str::to_owned)
    });
    let Some(file) = spec.filter(|file| doc.workspace_path.as_deref() == Some(&file.path)) else {
        evaluated
            .blocked_reason
            .get_or_insert_with(|| "No complete spec approval digest".into());
        return evaluated;
    };
    let Some(verified) = spec_review::approval::VerifiedChange::from_file(file) else {
        evaluated
            .blocked_reason
            .get_or_insert_with(|| "No complete spec approval digest".into());
        return evaluated;
    };
    evaluated.canonical_digest = Some(verified.digest.to_owned());
    evaluated.canonical_digest_kind = Some("vasco_spec_v1");
    evaluated.directive = verified
        .directive(
            driver,
            Some(&doc.id),
            doc.session_id.as_deref(),
            &doc.title,
            is_relay,
        )
        .map(|action| (action.summary_label, action.directive, action.zh_suffix));
    if evaluated.directive.is_none() {
        evaluated
            .blocked_reason
            .get_or_insert_with(|| "No valid review approval template for this resource".into());
    }
    evaluated
}

fn evaluate_directive(
    detail: &Detail,
    canonical_uri: &str,
    driver: Option<&ReviewDriver>,
    is_relay: bool,
    initial_blocked: Option<String>,
) -> EvaluatedDirective {
    let doc = &detail.doc;
    if doc.source_kind == PinnedDocSourceKind::PluginResource {
        return EvaluatedDirective {
            blocked_reason: Some("read_only_resource".into()),
            ..Default::default()
        };
    }
    if doc.source_kind == PinnedDocSourceKind::VascoSpec {
        return evaluate_spec(detail, driver, is_relay, initial_blocked);
    }
    let mut evaluated = EvaluatedDirective {
        blocked_reason: initial_blocked,
        ..Default::default()
    };
    let directive = if doc.source_kind == PinnedDocSourceKind::SessionMessage {
        let Some(message_id) = doc
            .message_id
            .as_deref()
            .filter(|_| !doc.title.trim().is_empty())
        else {
            evaluated
                .blocked_reason
                .get_or_insert_with(|| "Pinned message reference unavailable".into());
            return evaluated;
        };
        (
            format!(r#"Approve "{}""#, doc.title),
            format!(
                r#"Approved pinned plan "{}" ({}, ref: {} / {}). Proceed with implementation."#,
                doc.title, doc.revision_label, doc.id, message_id
            ),
            None,
        )
    } else {
        (
            format!("Approve {canonical_uri}"),
            format!("Approved {canonical_uri} @ {}", doc.revision_label),
            None,
        )
    };
    evaluated.canonical_digest = Some(doc.snapshot_sha.clone());
    evaluated.canonical_digest_kind = Some("snapshot_sha256");
    evaluated.directive = Some(directive);
    evaluated
}

fn resource_kind_and_plugin(
    doc: &SessionPinnedDoc,
    driver: Option<&ReviewDriver>,
    active: &ActiveReviews,
) -> (String, Option<ReviewPluginRef>) {
    let (kind, plugin) = match doc.source_kind {
        PinnedDocSourceKind::VascoSpec => (
            "plugin_resource",
            driver.map(|driver| ReviewPluginRef {
                id: driver.plugin_id.clone(),
                version: driver.version.clone(),
                capability: "vasco_spec_v1".into(),
            }),
        ),
        PinnedDocSourceKind::PluginResource => (
            "plugin_resource",
            doc.resource_plugin_id.as_ref().map(|id| ReviewPluginRef {
                id: id.clone(),
                version: active
                    .workspace(id)
                    .map(|identity| identity.plugin_version.clone()),
                capability: doc.resource_kind.clone().unwrap_or_default(),
            }),
        ),
        PinnedDocSourceKind::WorkspaceFile => ("workspace_file", None),
        PinnedDocSourceKind::SessionMessage => ("session_message", None),
        PinnedDocSourceKind::DraftRef => ("draft_ref", None),
    };
    (kind.into(), plugin)
}

/// Build the additive projection from verified state and the originating
/// Session's current Plugin authority. Stored snapshots never grant approval.
pub fn build_projection(
    detail: &Detail,
    target: &ApprovalTargetResolution,
    source_repo: Option<String>,
    active: &ActiveReviews,
) -> ReviewProjection {
    let doc = &detail.doc;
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
    let driver = (doc.source_kind == PinnedDocSourceKind::VascoSpec)
        .then(|| active.spec_driver(doc.workspace_path.as_deref()).ok())
        .flatten();
    let (resource_kind, plugin) = resource_kind_and_plugin(doc, driver, active);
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
    let is_relay = target.delegated
        || (target.target_session_id.is_some()
            && target.target_session_id.as_deref() != doc.session_id.as_deref());
    let eval = evaluate_directive(detail, &canonical_uri, driver, is_relay, initial_blocked);
    let approvable = eval.blocked_reason.is_none()
        && target.target_session_id.is_some()
        && eval.directive.is_some();
    let approval_action = if approvable {
        eval.directive.map(|(summary_label, directive, zh_suffix)| {
            if is_relay {
                ReviewApprovalAction {
                    kind: ApprovalActionKind::RelayDirective,
                    summary_label,
                    directive: wrap_relay_directive(
                        doc.session_id.as_deref().unwrap_or("unknown"),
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
        })
    } else {
        None
    };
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
        lifecycle: ReviewLifecycle::from(detail.state),
        content: ReviewContentMeta {
            renderer: "markdown_bilingual",
            truncated,
        },
        verification: ReviewVerification {
            canonical_digest: eval.canonical_digest,
            canonical_digest_kind: eval.canonical_digest_kind,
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
