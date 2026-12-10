//! Session-bound Markdown review documents. Store owns pin/snapshot
//! transactions; this Controller owns source authorization, physical reads,
//! live/snapshot projection and transcript presentation.

use super::{AppState, StatusCode, no_store_json, spec_review};
use crate::core::SessionMeta;
use crate::store::Store;
use crate::store::session_pinned_docs::{
    MAX_SNAPSHOT_BYTES, PinnedDocError, PinnedDocInput, PinnedDocPlacementUpdate,
    PinnedDocPresentedBy, PinnedDocRevision, PinnedDocSourceKind, PinnedDocStatus,
    PinnedDocTitleSource, SessionDocSnapshot, SessionPinnedDoc,
};
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Weak};
use tokio::sync::{Mutex, MutexGuard, OwnedMutexGuard};

mod card;
pub(super) mod delegation;
mod detail;
pub(super) mod folders;
mod http;
mod message;
mod resource_snapshot;
pub(super) mod resources;
mod source;
#[cfg(test)]
mod tests;
mod workspace;

pub use card::{present, receipt};
pub use detail::Detail;
pub use http::routes;

#[derive(Debug)]
pub struct Failure {
    pub code: &'static str,
    pub message: &'static str,
    status: StatusCode,
}

impl Failure {
    fn new(status: StatusCode, code: &'static str, message: &'static str) -> Self {
        Self {
            code,
            message,
            status,
        }
    }

    fn not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "not_found",
            "Pinned doc, Session or source not found",
        )
    }

    fn denied() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "permission_denied",
            "Pinned docs require an authorized owner",
        )
    }

    fn invalid(message: &'static str) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "invalid_argument", message)
    }

    fn unavailable(message: &'static str) -> Self {
        Self::new(StatusCode::SERVICE_UNAVAILABLE, "unavailable", message)
    }

    fn conflict(message: &'static str) -> Self {
        Self::new(StatusCode::CONFLICT, "revision_conflict", message)
    }
}

impl From<anyhow::Error> for Failure {
    fn from(error: anyhow::Error) -> Self {
        match error.downcast_ref::<PinnedDocError>() {
            Some(PinnedDocError::SessionNotFound | PinnedDocError::NotFound) => Self::not_found(),
            Some(PinnedDocError::Detached) => Self::conflict("Detached snapshots are read-only"),
            Some(PinnedDocError::ActiveLimit) => Self::new(
                StatusCode::CONFLICT,
                "active_pin_limit",
                "Session already has 24 active pinned docs",
            ),
            Some(PinnedDocError::SnapshotBudgetExceeded) => Self::new(
                StatusCode::CONFLICT,
                "snapshot_budget_exceeded",
                "New pin exceeds the 32 MiB owner snapshot budget",
            ),
            None => {
                tracing::warn!(%error, "pinned doc storage operation failed");
                Self::unavailable("Pinned doc store unavailable")
            }
        }
    }
}

impl From<spec_review::read::ReadError> for Failure {
    fn from(error: spec_review::read::ReadError) -> Self {
        use spec_review::read::ReadError::*;
        match error {
            NotFound => Self::not_found(),
            InvalidPath | NotText => Self::invalid(error.message()),
            Changed => Self::conflict(error.message()),
            _ => Self::unavailable(error.message()),
        }
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        no_store_json(self.status, json!({"code":self.code,"error":self.message}))
    }
}

type Result<T> = std::result::Result<T, Failure>;

fn store(state: &AppState) -> Result<&Store> {
    state
        .store
        .as_ref()
        .ok_or_else(|| Failure::unavailable("Pinned doc store unavailable"))
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn sha(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

pub(super) fn valid_doc_id(id: &str) -> bool {
    use cowboy::model::short_id;
    short_id::is_prefixed_crockford(id, "doc", short_id::TIER_M)
}

pub(super) fn session(state: &AppState, owner: &str, id: &str) -> Result<SessionMeta> {
    state
        .hub
        .session_info(id)
        .map(|info| info.meta)
        .filter(|meta| meta.owner_user_id.as_deref() == Some(owner))
        .ok_or_else(Failure::not_found)
}

fn session_for_pin(state: &AppState, owner: &str, id: &str) -> Result<SessionMeta> {
    let meta = session(state, owner, id)?;
    if meta.closing {
        return Err(Failure::conflict("Originating Session is closing"));
    }
    Ok(meta)
}

/// Live Session metadata is the primary boundary. For a promoted pin in
/// the soft-delete retention period, require its still-owned durable Session
/// row. No Code reader is entered once the origin has left the Hub.
async fn origin(state: &AppState, owner: &str, id: &str) -> Result<Option<SessionMeta>> {
    if let Some(info) = state.hub.session_info(id) {
        if info.meta.owner_user_id.as_deref() != Some(owner) {
            return Err(Failure::not_found());
        }
        return Ok(Some(info.meta));
    }
    if store(state)?.pinned_doc_origin_deleted(owner, id).await? {
        Ok(None)
    } else {
        Err(Failure::not_found())
    }
}

async fn find_doc(state: &AppState, owner: &str, id: &str) -> Result<SessionPinnedDoc> {
    let doc = store(state)?
        .get_pinned_doc(owner, id)
        .await?
        .ok_or_else(Failure::not_found)?;
    if let Some(session_id) = &doc.session_id
        && let Err(error) = origin(state, owner, session_id).await
    {
        // Purge may have nulled the attachment between metadata reads.
        if error.code == "not_found"
            && let Some(detached) = store(state)?.get_pinned_doc(owner, id).await?
            && detached.session_id.is_none()
        {
            return Ok(detached);
        }
        return Err(error);
    }
    Ok(doc)
}

async fn snapshot(store: &Store, owner: &str, sha: &str) -> Result<SessionDocSnapshot> {
    store
        .get_pinned_doc_snapshot(owner, sha)
        .await?
        .ok_or_else(|| Failure::unavailable("Pinned doc snapshot unavailable"))
}

fn snapshot_text(snapshot: SessionDocSnapshot) -> Result<String> {
    String::from_utf8(snapshot.content_bytes)
        .map_err(|_| Failure::unavailable("Pinned doc snapshot is not UTF-8"))
}

// A doc lock spans observation and a possible refresh/closure mutation.
// Unlike stripes or a session lock, an unavailable Machine cannot delay
// unrelated docs. Weak entries are reclaimed as locks are acquired.
async fn lock_doc(id: &str) -> OwnedMutexGuard<()> {
    type Locks = HashMap<String, Weak<Mutex<()>>>;
    static LOCKS: LazyLock<parking_lot::Mutex<Locks>> = LazyLock::new(Default::default);
    let lock = {
        let mut locks = LOCKS.lock();
        locks.retain(|_, lock| lock.strong_count() != 0);
        if let Some(lock) = locks.get(id).and_then(Weak::upgrade) {
            lock
        } else {
            let lock = Arc::new(Mutex::new(()));
            locks.insert(id.into(), Arc::downgrade(&lock));
            lock
        }
    };
    lock.lock_owned().await
}

#[derive(Serialize)]
pub struct SessionDocs {
    pub docs: Vec<SessionPinnedDoc>,
    pub active_spec_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub approval_target_session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub approval_target_reason: Option<String>,
    pub delegated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delegation_task_id: Option<String>,
}

async fn inspection(
    state: &AppState,
    owner: &str,
    id: &str,
    full: bool,
) -> Result<spec_review::model::Inspection> {
    let active = resources::for_session(&state.code, &state.plugin_catalog, id).await;
    if !active.has_spec_driver() {
        return Ok(spec_review::model::Inspection::default());
    }
    let service = spec_review::shared_service();
    let mut inspection = service
        .selection(state.store.as_ref(), id, Some(owner))
        .await?;
    // A known explicit selection works even during a Machine reconnect.
    if full || inspection.active_spec_id.is_none() {
        let result = async {
            let context = spec_review::read::observe_session(&state.code, owner, id).await?;
            let super::CodeReadScope::Session(scope) = &context.scope else {
                return Err(spec_review::read::ReadError::Changed);
            };
            if !resources::for_machine(
                &state.code,
                &state.plugin_catalog,
                scope.session().machine_id(),
            )
            .await
            .has_spec_driver()
            {
                inspection = spec_review::model::Inspection::default();
                return Ok(());
            }
            let reader = spec_review::read::Reader::new(&state.code, &context)?;
            spec_review::inspect(&service.vasco, &reader, id, &mut inspection).await;
            if !resources::for_machine(
                &state.code,
                &state.plugin_catalog,
                scope.session().machine_id(),
            )
            .await
            .has_spec_driver()
            {
                inspection = spec_review::model::Inspection::default();
            }
            spec_review::read::verify_session(&state.code, &context).await
        }
        .await;
        if let Err(error) = result {
            // Never return bytes/metadata from a superseded physical route,
            // or an explicit selection whose plugin was retired.
            inspection = if resources::for_session(&state.code, &state.plugin_catalog, id)
                .await
                .has_spec_driver()
            {
                let mut selection = service
                    .selection(state.store.as_ref(), id, Some(owner))
                    .await?;
                selection.diagnose(error.message());
                selection
            } else {
                spec_review::model::Inspection::default()
            };
        }
    } else if !resources::for_session(&state.code, &state.plugin_catalog, id)
        .await
        .has_spec_driver()
    {
        inspection = spec_review::model::Inspection::default();
    }
    session(state, owner, id)?;

    Ok(inspection)
}

async fn session_docs(state: &AppState, owner: &str, id: &str) -> Result<SessionDocs> {
    session(state, owner, id)?;
    let docs = store(state)?.list_session_pinned_docs(owner, id).await?;
    let inspection = inspection(state, owner, id, false).await?;
    let target = delegation::resolve_approval_target(state, owner, id);
    Ok(SessionDocs {
        docs,
        active_spec_id: inspection.active_spec_id,
        approval_target_session_id: target.target_session_id,
        approval_target_reason: target.blocked_reason,
        delegated: target.delegated,
        delegation_task_id: target.task_id,
    })
}

/// Agent reads use exactly the parent Session, not the owner's other pins.
pub async fn agent_list(state: &AppState, meta: &SessionMeta) -> Result<Value> {
    let owner = agent_owner(state, meta, false).await?;
    let docs = store(state)?
        .list_session_pinned_docs(&owner, &meta.id)
        .await?;
    let info = inspection(state, &owner, &meta.id, true).await?;
    agent_owner(state, meta, false).await?;
    // Bounded summary: don't put archived Markdown or an entire repository's
    // inventory in one broker reply. Counts disclose any omitted candidates.
    Ok(json!({
        "docs":docs,"active_spec_id":info.active_spec_id,
        "specs":{
            "available":info.available,"vasco_version":info.vasco_version,"diagnostic":info.diagnostic,
            "pinned_spec_id":info.pinned_spec_id,
            "active_spec_id":info.active_spec_id,
            "active_change_count":info.active_changes.len(),
            "worktree_change_count":info.worktree_changes.len(),
            "living_spec_count":info.living_specs.len(),
            "worktree_changes":info.worktree_changes.iter().take(24).map(|c|json!({
                "id":c.id,"path":c.path,"title":c.title,"state":c.state,"digest":c.digest
            })).collect::<Vec<_>>(),
            "closed_in":info.closed_snapshot.as_ref().map(|s|&s.commit_sha),
        }
    }))
}

pub async fn agent_read(state: &AppState, meta: &SessionMeta, id: &str) -> Result<Detail> {
    let owner = agent_owner(state, meta, false).await?;
    let _lock = lock_doc(id).await;
    let doc = find_doc(state, &owner, id).await?;
    if doc.session_id.as_deref() != Some(&meta.id) {
        return Err(Failure::not_found());
    }
    let detail = detail::read(state, doc).await?;
    agent_owner(state, meta, false).await?;
    if detail.doc.session_id.as_deref() != Some(&meta.id) {
        return Err(Failure::not_found());
    }
    Ok(detail)
}

async fn agent_owner(state: &AppState, meta: &SessionMeta, write: bool) -> Result<String> {
    let owner =
        super::agent_api_bridge::active_preference_owner(&state.hub, state.store.as_ref(), meta)
            .await
            .map_err(|_| Failure::denied())?;
    let current = session_for_pin(state, &owner, &meta.id)?;
    if current.system || current.trashed_at_ms.is_some() {
        return Err(Failure::denied());
    }
    if write {
        let user = store(state)?
            .user_by_id(&owner)
            .await?
            .ok_or_else(Failure::denied)?;
        if user.disabled_at_ms.is_some()
            || !super::product_principal(&state.hub, &user).can_reorder()
        {
            return Err(Failure::denied());
        }
    }
    Ok(owner)
}

/// Live help appendix. Static MCP discovery never implies an installation.
pub async fn review_guidance(state: &AppState, meta: &SessionMeta) -> Vec<String> {
    let Ok(owner) = agent_owner(state, meta, false).await else {
        return Vec::new();
    };
    let active =
        resources::for_session_recognizers(&state.code, &state.plugin_catalog, &meta.id).await;
    if !agent_owner(state, meta, false)
        .await
        .is_ok_and(|current| current == owner)
    {
        return Vec::new();
    }
    active.guidance().map(str::to_owned).collect()
}
