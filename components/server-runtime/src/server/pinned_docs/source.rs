//! Normalize a source reference before any read. The client never supplies
//! content, digest, revision provenance or Vasco state.

use super::resources::{PluginResourceRef, ResolvedResource};
use super::*;
use crate::store::draft_documents::DraftKind;
use spec_review::model::{FileResponse, change_dir, change_id, valid_change_id};
use spec_review::read::clean_path;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum SourceKindInput {
    VascoSpec,
    WorkspaceFile,
    SessionMessage,
    DraftRef,
    Resource,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SourceInput {
    pub kind: SourceKindInput,
    pub path: Option<String>,
    pub uri: Option<String>,
    pub change_id: Option<String>,
    pub message_id: Option<String>,
    pub draft_id: Option<String>,
    pub revision_label: Option<String>,
}

impl SourceInput {
    pub fn validate_shape(&self, agent: bool) -> Result<()> {
        if self.kind == SourceKindInput::Resource {
            if self.uri.is_none()
                || self.path.is_some()
                || self.change_id.is_some()
                || self.message_id.is_some()
                || self.draft_id.is_some()
            {
                return Err(Failure::invalid(
                    "Supply only uri (and optional revision_label) for kind=resource",
                ));
            }
            return check_label(
                self.revision_label.as_deref(),
                128,
                "revision_label must be short single-line text",
            );
        }
        if self.uri.is_some() {
            return Err(Failure::invalid(
                "Supply only the source fields for the selected kind",
            ));
        }
        self.legacy_source().validate(agent)
    }

    fn legacy_source(&self) -> Source {
        let kind = match self.kind {
            SourceKindInput::VascoSpec => PinnedDocSourceKind::VascoSpec,
            SourceKindInput::WorkspaceFile => PinnedDocSourceKind::WorkspaceFile,
            SourceKindInput::SessionMessage => PinnedDocSourceKind::SessionMessage,
            SourceKindInput::DraftRef => PinnedDocSourceKind::DraftRef,
            SourceKindInput::Resource => unreachable!(),
        };
        Source {
            kind,
            path: self.path.clone(),
            change_id: self.change_id.clone(),
            message_id: self.message_id.clone(),
            draft_id: self.draft_id.clone(),
            resource: None,
            revision_label: self.revision_label.clone(),
        }
    }

    pub async fn resolve(
        self,
        state: &AppState,
        meta: &SessionMeta,
        agent: bool,
    ) -> Result<Source> {
        self.validate_shape(agent)?;
        if self.kind != SourceKindInput::Resource {
            return Ok(self.legacy_source());
        }
        let active =
            resources::for_session_recognizers(&state.code, &state.plugin_catalog, &meta.id).await;
        let resolved =
            resources::resolve_resource_uri(&active, self.uri.as_deref().unwrap_or_default())?;
        let (kind, path, change_id, resource) = match resolved {
            ResolvedResource::WorkspaceFile(path) => {
                (PinnedDocSourceKind::WorkspaceFile, Some(path), None, None)
            }
            ResolvedResource::Spec { path, change_id } => (
                PinnedDocSourceKind::VascoSpec,
                Some(path),
                Some(change_id),
                None,
            ),
            ResolvedResource::Plugin(resource) => (
                PinnedDocSourceKind::PluginResource,
                None,
                None,
                Some(resource),
            ),
        };
        let source = Source {
            kind,
            path,
            change_id,
            message_id: None,
            draft_id: None,
            resource,
            revision_label: self.revision_label,
        };
        source.validate(agent)?;
        Ok(source)
    }
}

#[derive(Clone, Debug)]
pub(super) struct Source {
    pub kind: PinnedDocSourceKind,
    pub resource: Option<PluginResourceRef>,
    pub path: Option<String>,
    pub change_id: Option<String>,
    pub message_id: Option<String>,
    pub draft_id: Option<String>,
    pub revision_label: Option<String>,
}

impl Source {
    pub fn from_doc(doc: &SessionPinnedDoc) -> Self {
        Self {
            kind: doc.source_kind,
            resource: doc
                .resource_plugin_id
                .as_ref()
                .zip(doc.resource_kind.as_ref())
                .zip(doc.resource_uri.as_ref().zip(doc.resource_key.as_ref()))
                .map(|((plugin_id, kind), (uri, key))| PluginResourceRef {
                    plugin_id: plugin_id.clone(),
                    kind: kind.clone(),
                    uri: uri.clone(),
                    key: key.clone(),
                }),
            path: doc.workspace_path.clone(),
            change_id: doc.change_id.clone(),
            message_id: doc.message_id.clone(),
            draft_id: doc.draft_id.clone(),
            revision_label: Some(doc.revision_label.clone()),
        }
    }

    pub fn validate(&self, agent: bool) -> Result<()> {
        use PinnedDocSourceKind::*;
        let valid = match self.kind {
            VascoSpec => {
                (self.path.is_some() || self.change_id.is_some())
                    && self.message_id.is_none()
                    && self.draft_id.is_none()
            }
            WorkspaceFile => {
                self.path.is_some()
                    && self.change_id.is_none()
                    && self.message_id.is_none()
                    && self.draft_id.is_none()
            }
            SessionMessage => {
                self.message_id.is_some()
                    && self.path.is_none()
                    && self.change_id.is_none()
                    && self.draft_id.is_none()
            }
            PluginResource => {
                self.resource.is_some()
                    && self.path.is_none()
                    && self.change_id.is_none()
                    && self.message_id.is_none()
                    && self.draft_id.is_none()
            }
            DraftRef => {
                !agent
                    && self.draft_id.is_some()
                    && self.path.is_none()
                    && self.change_id.is_none()
                    && self.message_id.is_none()
            }
        };
        if !valid || (self.kind != PluginResource && self.resource.is_some()) {
            return Err(Failure::invalid(
                "Supply only the source fields for the selected kind",
            ));
        }
        if self.path.as_deref().is_some_and(|path| !clean_path(path)) {
            return Err(Failure::invalid(
                "Expected a normalized workspace-relative path",
            ));
        }
        if self
            .change_id
            .as_deref()
            .is_some_and(|id| !valid_change_id(id))
        {
            return Err(Failure::invalid("Invalid Vasco change ID"));
        }
        if self.kind == VascoSpec
            && let Some(path) = &self.path
        {
            if !path.ends_with(".md") {
                return Err(Failure::invalid("Vasco pins must reference Markdown"));
            }
            if let Some(dir) = change_dir(path) {
                if path != &format!("{dir}/spec.md") {
                    return Err(Failure::invalid("Vasco change pins must reference spec.md"));
                }
                if self
                    .change_id
                    .as_deref()
                    .is_some_and(|id| Some(id) != change_id(dir))
                {
                    return Err(Failure::invalid("Vasco path and change ID do not match"));
                }
            } else if self.change_id.is_some() {
                return Err(Failure::invalid("Vasco change ID does not match the path"));
            }
        }
        for id in [&self.message_id, &self.draft_id].into_iter().flatten() {
            if id.is_empty() || id.len() > 1024 || id.chars().any(char::is_control) {
                return Err(Failure::invalid("Invalid message or draft ID"));
            }
        }
        check_label(
            self.revision_label.as_deref(),
            128,
            "revision_label must be short single-line text",
        )
    }
}

pub(super) fn check_label(label: Option<&str>, max: usize, message: &'static str) -> Result<()> {
    if label.is_some_and(|text| {
        text.trim().is_empty() || text.len() > max || text.chars().any(char::is_control)
    }) {
        return Err(Failure::invalid(message));
    }
    Ok(())
}

pub(super) struct Live {
    pub text: String,
    pub truncated: bool,
    pub spec: Option<FileResponse>,
    pub revision: PinnedDocRevision,
    pub title: String,
}

/// The origin can no longer be read live, but the durable snapshot may still
/// be reviewed. NotFound only follows an actual source absence observation.
pub(super) enum Observation {
    Live(Box<Live>),
    Missing,
    Closed {
        commit: String,
        targets: Vec<String>,
        diagnostic: Option<String>,
    },
    DeletedDraft,
    Unavailable(String),
}

impl Observation {
    pub fn into_new_pin(self) -> Result<Live> {
        match self {
            Self::Live(live) => Ok(*live),
            Self::Missing | Self::DeletedDraft => Err(Failure::not_found()),
            Self::Closed { .. } => Err(Failure::conflict("Vasco change is closed in Git")),
            Self::Unavailable(_) => Err(Failure::unavailable("Source is temporarily unavailable")),
        }
    }
}

pub(super) async fn capture(
    state: &AppState,
    meta: &SessionMeta,
    mut source: Source,
) -> Result<(Source, Live)> {
    let owner = meta.owner_user_id.as_deref().ok_or_else(Failure::denied)?;
    let live = match source.kind {
        PinnedDocSourceKind::VascoSpec | PinnedDocSourceKind::WorkspaceFile => {
            workspace::capture(state, meta, &mut source).await?
        }
        PinnedDocSourceKind::PluginResource => {
            resource_snapshot::capture(state, meta, &mut source).await?
        }
        _ => observe_non_file(state, owner, &meta.id, &source)
            .await?
            .into_new_pin()?,
    };
    Ok((source, live))
}

pub(super) async fn observe_non_file(
    state: &AppState,
    owner: &str,
    session: &str,
    source: &Source,
) -> Result<Observation> {
    let store = store(state)?;
    let (text, title, truncated, default_label) = match source.kind {
        PinnedDocSourceKind::SessionMessage => {
            let Some(id) = &source.message_id else {
                return Err(Failure::invalid("Missing message ID"));
            };
            let Some((text, truncated)) = message::read(state, owner, session, id).await? else {
                return Ok(Observation::Missing);
            };
            let title = markdown_title(&text).unwrap_or_else(|| "Assistant message".into());
            (text, title, truncated, "Message".into())
        }
        PinnedDocSourceKind::DraftRef => {
            let Some(id) = &source.draft_id else {
                return Err(Failure::invalid("Missing draft ID"));
            };
            let Some(draft) = store.draft_document(owner, id).await? else {
                return Ok(Observation::DeletedDraft);
            };
            if draft.deleted || draft.trashed_at_ms.is_some() {
                return Ok(Observation::DeletedDraft);
            }
            if draft.kind != DraftKind::Document {
                return Err(Failure::invalid("Draft reference must name a document"));
            }
            let (text, truncated) = bounded_text(draft.body);
            (
                text,
                draft.title,
                truncated,
                format!("Revision {}", draft.body_revision),
            )
        }
        _ => return Err(Failure::invalid("Expected a message or draft source")),
    };
    Ok(Observation::Live(Box::new(Live {
        text,
        title,
        truncated,
        spec: None,
        revision: PinnedDocRevision {
            revision_label: source.revision_label.clone().unwrap_or(default_label),
            ..Default::default()
        },
    })))
}

pub(super) fn bounded_text(mut text: String) -> (String, bool) {
    let truncated = text.len() > MAX_SNAPSHOT_BYTES;
    if truncated {
        text.truncate(text.floor_char_boundary(MAX_SNAPSHOT_BYTES));
    }
    (text, truncated)
}

fn markdown_title(text: &str) -> Option<String> {
    text.lines()
        .find_map(|line| {
            line.strip_prefix("# ")
                .map(str::trim)
                .filter(|title| !title.is_empty())
        })
        .map(display_title)
}

pub(super) fn display_title(title: &str) -> String {
    let line = title.split(char::is_control).next().unwrap_or("").trim();
    if line.is_empty() {
        "Pinned document".into()
    } else {
        line[..line.floor_char_boundary(line.len().min(256))].to_owned()
    }
}

pub(super) fn input(
    source: Source,
    live: &Live,
    presented_by: PinnedDocPresentedBy,
    title: Option<String>,
    summary: Option<String>,
    request_feedback: bool,
) -> PinnedDocInput {
    let title_source = match (&title, presented_by) {
        (Some(_), PinnedDocPresentedBy::Human) => PinnedDocTitleSource::Human,
        (Some(_), PinnedDocPresentedBy::Agent) => PinnedDocTitleSource::Agent,
        (None, _) => PinnedDocTitleSource::Controller,
    };
    let (resource_plugin_id, resource_kind, resource_uri, resource_key) = source
        .resource
        .map(|resource| {
            (
                Some(resource.plugin_id),
                Some(resource.kind),
                Some(resource.uri),
                Some(resource.key),
            )
        })
        .unwrap_or_default();
    PinnedDocInput {
        presented_by,
        source_kind: source.kind,
        title: title.unwrap_or_else(|| display_title(&live.title)),
        title_source,
        summary,
        change_id: source.change_id,
        workspace_path: source.path,
        message_id: source.message_id,
        draft_id: source.draft_id,
        resource_plugin_id,
        resource_kind,
        resource_uri,
        resource_key,
        request_feedback,
        revision: live.revision.clone(),
    }
}
