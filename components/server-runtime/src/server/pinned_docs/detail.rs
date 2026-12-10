//! Project current text when its source can be read and the last durable
//! snapshot otherwise. Never overwrite a snapshot just because it was viewed.

use super::resources::{self, ActiveReviews, ReviewProjection};
use super::source::{Live, Observation, Source};
use super::workspace::Provenance;
use super::*;
use spec_review::model::FileResponse;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DocState {
    Live,
    Unavailable,
    ClosedInGit,
    Removed,
    DeletedDraft,
    Detached,
}

#[derive(Serialize)]
pub struct Detail {
    pub doc: SessionPinnedDoc,
    pub state: DocState,
    pub text: String,
    pub previous_text: Option<String>,
    pub snapshot_truncated: bool,
    pub disk_changed: bool,
    pub provenance: Provenance,
    pub(super) spec: Option<FileResponse>,
    pub closed_in: Option<String>,
    pub living_spec_targets: Vec<String>,
    pub originating_session_status: Option<String>,
    pub diagnostic: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review_projection: Option<ReviewProjection>,
    #[serde(skip)]
    observed_revision: Option<PinnedDocRevision>,
    #[serde(skip)]
    observed_truncated: bool,
}

impl Detail {
    async fn stored(state: &AppState, doc: SessionPinnedDoc) -> Result<Self> {
        let store = store(state)?;
        let current = snapshot(store, &doc.owner_user_id, &doc.snapshot_sha).await?;
        let truncated = current.truncated;
        let text = snapshot_text(current)?;
        let previous_text = match &doc.previous_snapshot_sha {
            Some(sha) => {
                let previous = snapshot(store, &doc.owner_user_id, sha).await?;
                if previous.truncated {
                    None
                } else {
                    Some(snapshot_text(previous)?)
                }
            }
            None => None,
        };
        let status = match doc.session_id.as_deref() {
            Some(id) => Some(
                origin(state, &doc.owner_user_id, id)
                    .await?
                    .as_ref()
                    .map_or_else(|| "deleted".into(), origin_status),
            ),
            None => None,
        };
        let provenance = Provenance::from_doc(&doc);
        Ok(Self {
            doc,
            state: DocState::Detached,
            text,
            previous_text,
            snapshot_truncated: truncated,
            disk_changed: false,
            provenance,
            spec: None,
            closed_in: None,
            living_spec_targets: Vec::new(),
            originating_session_status: status,
            diagnostic: None,
            review_projection: None,
            observed_revision: None,
            observed_truncated: false,
        })
    }

    fn populate_projection(&mut self, state: &AppState, active: &ActiveReviews) {
        let Some(session_id) = self.doc.session_id.as_deref() else {
            let target = super::delegation::ApprovalTargetResolution {
                target_session_id: None,
                blocked_reason: Some("Originating session deleted (read-only)".into()),
                delegated: false,
                task_id: None,
            };
            self.review_projection = Some(resources::build_projection(
                self,
                &target,
                None,
                &ActiveReviews::default(),
            ));
            return;
        };
        let target =
            super::delegation::resolve_approval_target(state, &self.doc.owner_user_id, session_id);
        let source_repo = state
            .hub
            .session_info(session_id)
            .filter(|info| info.meta.owner_user_id.as_deref() == Some(&self.doc.owner_user_id))
            .and_then(|info| info.meta.workspace_name.or(info.meta.workspace_id));
        let projection = resources::build_projection(self, &target, source_repo, active);
        if let Some(spec) = self.spec.as_mut() {
            spec.approval_action = projection.approval_action.clone();
        }
        self.review_projection = Some(projection);
    }

    fn plugin_unavailable(&mut self) {
        self.state = DocState::Unavailable;
        self.diagnostic = Some("Review plugin unavailable".into());
    }

    fn set_live(&mut self, live: Live) {
        self.state = DocState::Live;
        self.disk_changed = sha(&live.text) != self.doc.snapshot_sha
            || live.revision.spec_digest != self.doc.spec_digest;
        if self.disk_changed {
            // Before Reload, D compares the captured revision with the live
            // revision; after Reload it compares the two captured revisions.
            self.previous_text = (!self.snapshot_truncated).then(|| std::mem::take(&mut self.text));
        }
        self.text = live.text;
        self.snapshot_truncated |= live.truncated;
        self.provenance = Provenance::from_revision(&live.revision);
        self.spec = live.spec;
        self.observed_truncated = live.truncated;
        self.observed_revision = Some(live.revision);
    }

    pub(super) async fn captured(
        state: &AppState,
        doc: SessionPinnedDoc,
        live: Live,
    ) -> Result<Self> {
        // Observe current plugin authority before the final durable origin
        // check, so a deletion during that lookup cannot return live bytes.
        let active = active_reviews(state, &doc).await;
        let current = find_doc(state, &doc.owner_user_id, &doc.id).await?;
        let mut detail = Self::stored(state, current).await?;
        if detail.doc.session_id.is_some() {
            if detail.originating_session_status.as_deref() == Some("deleted") {
                detail.set_deleted_origin();
            } else if source_is_active(&detail.doc, &active) {
                detail.set_live(live);
            } else {
                detail.plugin_unavailable();
            }
        }
        detail.populate_projection(state, &active);
        Ok(detail)
    }

    fn set_deleted_origin(&mut self) {
        if let Some(commit) = &self.doc.closed_commit_sha {
            self.state = DocState::ClosedInGit;
            self.closed_in = Some(commit.clone());
        } else if self.doc.source_kind == PinnedDocSourceKind::SessionMessage {
            self.state = DocState::Live;
        } else {
            self.state = DocState::Unavailable;
        }
        self.diagnostic = Some("Originating Session deleted; showing last snapshot".into());
        self.originating_session_status = Some("deleted".into());
    }

    /// A bounded MCP view uses one text window, not a second copy in spec.text
    /// or a multi-megabyte preceding snapshot.
    pub fn agent_value(self) -> Value {
        json!({
            "doc":self.doc,"state":self.state,"text":self.text,
            "snapshot_truncated":self.snapshot_truncated,"disk_changed":self.disk_changed,
            "provenance":self.provenance,
            "spec":self.spec.map(|s|json!({
                "path":s.path,"digest":s.digest,"derived_state":s.derived_state,
                "blob_oid":s.blob_oid,"approved_blob":s.approved_blob,"truncated":s.truncated,
            })),
            "closed_in":self.closed_in,"living_spec_targets":self.living_spec_targets,
            "originating_session_status":self.originating_session_status,"diagnostic":self.diagnostic,
            "review_projection":self.review_projection,
        })
    }
}

async fn active_reviews(state: &AppState, doc: &SessionPinnedDoc) -> ActiveReviews {
    if matches!(
        doc.source_kind,
        PinnedDocSourceKind::VascoSpec | PinnedDocSourceKind::PluginResource
    ) && let Some(id) = doc.session_id.as_deref()
    {
        resources::for_session(&state.code, &state.plugin_catalog, id).await
    } else {
        ActiveReviews::default()
    }
}

fn source_is_active(doc: &SessionPinnedDoc, active: &ActiveReviews) -> bool {
    match doc.source_kind {
        PinnedDocSourceKind::VascoSpec => active.spec_driver(doc.workspace_path.as_deref()).is_ok(),
        PinnedDocSourceKind::PluginResource => resource_snapshot::source_is_active(active, doc),
        _ => true,
    }
}

fn origin_status(meta: &SessionMeta) -> String {
    if meta.closing {
        "closing".into()
    } else if meta.trashed_at_ms.is_some() {
        "trashed".into()
    } else {
        serde_json::to_value(meta.status)
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned))
            .unwrap_or_else(|| "unknown".into())
    }
}

pub(super) async fn read(state: &AppState, doc: SessionPinnedDoc) -> Result<Detail> {
    let mut detail = Detail::stored(state, doc).await?;
    let Some(session_id) = detail.doc.session_id.clone() else {
        detail.populate_projection(state, &ActiveReviews::default());
        return Ok(detail);
    };
    if detail.originating_session_status.as_deref() == Some("deleted") {
        detail.set_deleted_origin();
        detail.populate_projection(state, &ActiveReviews::default());
        return Ok(detail);
    }
    let mut observed = match detail.doc.source_kind {
        PinnedDocSourceKind::VascoSpec | PinnedDocSourceKind::WorkspaceFile => {
            workspace::observe(state, &detail.doc, &session_id).await
        }
        PinnedDocSourceKind::PluginResource => {
            resource_snapshot::observe(state, &detail.doc, &session_id).await
        }
        _ => {
            match source::observe_non_file(
                state,
                &detail.doc.owner_user_id,
                &session_id,
                &Source::from_doc(&detail.doc),
            )
            .await
            {
                Ok(observed) => observed,
                Err(error) => Observation::Unavailable(error.message.to_owned()),
            }
        }
    };
    let active = active_reviews(state, &detail.doc).await;
    if !source_is_active(&detail.doc, &active) {
        match &mut observed {
            Observation::Live(_) | Observation::Missing => {
                observed = Observation::Unavailable("Review plugin unavailable".into())
            }
            Observation::Closed { targets, .. } => targets.clear(),
            _ => {}
        }
    }
    // Purge is independent of our doc lock. A detached row must not receive
    // live bytes or be reattached by a refresh that raced that transaction.
    let current = find_doc(state, &detail.doc.owner_user_id, &detail.doc.id).await?;
    if current.session_id.is_none() {
        let mut stored = Detail::stored(state, current).await?;
        stored.populate_projection(state, &ActiveReviews::default());
        return Ok(stored);
    }
    detail.doc = current;
    let Some(meta) = origin(state, &detail.doc.owner_user_id, &session_id).await? else {
        detail.set_deleted_origin();
        detail.populate_projection(state, &ActiveReviews::default());
        return Ok(detail);
    };
    detail.originating_session_status = Some(origin_status(&meta));
    let mut detail = apply(state, detail, observed).await?;
    detail.populate_projection(state, &active);
    Ok(detail)
}

async fn apply(state: &AppState, mut detail: Detail, observed: Observation) -> Result<Detail> {
    match observed {
        Observation::Live(live) => detail.set_live(*live),
        Observation::Closed {
            commit,
            targets,
            diagnostic,
        } => {
            if detail.doc.closed_commit_sha.is_none() {
                detail.doc = store(state)?
                    .update_pinned_doc_placement(
                        &detail.doc.owner_user_id,
                        &detail.doc.id,
                        &PinnedDocPlacementUpdate {
                            closed_commit_sha: Some(commit.clone()),
                            ..Default::default()
                        },
                        now_ms(),
                    )
                    .await?;
            }
            detail.state = DocState::ClosedInGit;
            detail.closed_in = detail.doc.closed_commit_sha.clone().or(Some(commit));
            detail.living_spec_targets = targets;
            detail.diagnostic = diagnostic;
        }
        Observation::Missing if detail.doc.source_kind == PinnedDocSourceKind::SessionMessage => {
            // The durable original may have been Cleared; the pin is itself
            // a durable immutable reference to that message's captured text.
            detail.state = DocState::Live;
        }
        Observation::Missing => detail.state = DocState::Removed,
        Observation::DeletedDraft => detail.state = DocState::DeletedDraft,
        Observation::Unavailable(diagnostic) => {
            detail.state = DocState::Unavailable;
            detail.diagnostic = Some(diagnostic);
        }
    }
    if detail.doc.session_id.is_none() {
        return Detail::stored(state, detail.doc).await;
    }
    Ok(detail)
}

/// Explicit Reload is the only read path that replaces the current snapshot.
/// It uses the exact bytes and provenance of the already authorized read.
pub(super) async fn reload_observed(state: &AppState, detail: &mut Detail) -> Result<()> {
    let Some(revision) = detail.observed_revision.take() else {
        return Ok(()); // unavailable, closed, removed, detached, or message fallback
    };
    let active = active_reviews(state, &detail.doc).await;
    let current = find_doc(state, &detail.doc.owner_user_id, &detail.doc.id).await?;
    let Some(session_id) = &current.session_id else {
        *detail = Detail::stored(state, current).await?;
        detail.populate_projection(state, &ActiveReviews::default());
        return Ok(());
    };
    if origin(state, &current.owner_user_id, session_id)
        .await?
        .is_none()
    {
        *detail = Detail::stored(state, current).await?;
        detail.set_deleted_origin();
        detail.populate_projection(state, &ActiveReviews::default());
        return Ok(());
    }
    // An explicit reload cannot refresh a retired review source. Preserve
    // the durable snapshot if a plugin disappeared during credential checks.
    if !source_is_active(&current, &active) {
        *detail = Detail::stored(state, current).await?;
        detail.plugin_unavailable();
        detail.populate_projection(state, &active);
        return Ok(());
    }
    let doc = match store(state)?
        .refresh_pinned_doc_snapshot_preview(
            &detail.doc.owner_user_id,
            &detail.doc.id,
            &revision,
            &detail.text,
            detail.observed_truncated,
            now_ms(),
        )
        .await
    {
        Ok(doc) => doc,
        Err(error) if error.downcast_ref() == Some(&PinnedDocError::Detached) => {
            *detail = Detail::stored(
                state,
                find_doc(state, &detail.doc.owner_user_id, &detail.doc.id).await?,
            )
            .await?;
            detail.populate_projection(state, &ActiveReviews::default());
            return Ok(());
        }
        Err(error) => return Err(error.into()),
    };
    let stored = Detail::stored(state, doc).await?;
    if stored.doc.session_id.is_none()
        || stored.originating_session_status.as_deref() == Some("deleted")
    {
        *detail = stored;
        if detail.doc.session_id.is_some() {
            detail.set_deleted_origin();
        }
        detail.populate_projection(state, &ActiveReviews::default());
        return Ok(());
    }
    detail.doc = stored.doc;
    detail.previous_text = stored.previous_text;
    detail.snapshot_truncated = stored.snapshot_truncated || detail.observed_truncated;
    detail.disk_changed = false;
    detail.originating_session_status = stored.originating_session_status;
    detail.populate_projection(state, &active);
    Ok(())
}
