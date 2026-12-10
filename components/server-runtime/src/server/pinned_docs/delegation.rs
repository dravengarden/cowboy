//! Authoritative cross-session delegation projection and approval routing.
//!
//! Delegation authority comes strictly from persisted `DELEGATION_TASK_PREFIX`
//! metadata (and owner-verified `continued_from` / live peer-watch handoffs),
//! never from the mutable display-only `sidebar_parent_id`.

use super::*;
use crate::core::settings_keys::DELEGATION_TASK_PREFIX;
use std::collections::{HashMap, HashSet};

const MAX_CONTINUATION_HOPS: usize = 16;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ApprovalTargetResolution {
    pub target_session_id: Option<String>,
    pub blocked_reason: Option<String>,
    pub delegated: bool,
    pub task_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DelegatedChildReviews {
    pub session_id: String,
    pub title: Option<String>,
    pub workspace_name: Option<String>,
    pub delegation_task_id: Option<String>,
    pub status: String,
    pub approval_target_session_id: Option<String>,
    pub approval_target_reason: Option<String>,
    pub pending_feedback_count: usize,
    pub docs: Vec<SessionPinnedDoc>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DelegatedReviewsResponse {
    pub planner_session_id: String,
    pub children: Vec<DelegatedChildReviews>,
}

fn is_writable_approval_target(hub: &crate::core::Hub, owner: &str, meta: &SessionMeta) -> bool {
    meta.owner_user_id.as_deref() == Some(owner)
        && !meta.system
        && !meta.closing
        && meta.trashed_at_ms.is_none()
        && !hub.is_managed_child(&meta.id)
}

fn delegation_metadata(
    hub: &crate::core::Hub,
    child_session_id: &str,
) -> Option<(String, Option<String>)> {
    let setting = hub.setting(&format!("{DELEGATION_TASK_PREFIX}{child_session_id}"))?;
    let planner = setting["planner"].as_str()?.trim();
    if planner.is_empty() {
        return None;
    }
    let task_id = setting["task_id"]
        .as_str()
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(str::to_owned);
    Some((planner.to_owned(), task_id))
}

fn managed_child_parent_id(meta: &SessionMeta) -> Option<String> {
    meta.execution_binding
        .as_ref()
        .and_then(|binding| binding.managed_child())
        .map(|child| child.parent_session_id.clone())
}

/// Follow owner-verified `continued_from` handoffs (Replace) from an earlier
/// planner to a live, writable successor. Bounded and cycle-safe.
fn resolve_continuation_successor(
    hub: &crate::core::Hub,
    owner: &str,
    origin_planner: &str,
) -> Option<String> {
    let owned = hub.session_list_filtered(|candidate| candidate == Some(owner));
    let mut children_by_source: HashMap<&str, Vec<&SessionMeta>> = HashMap::new();
    for session in &owned {
        if let Some(source) = session.continued_from.as_deref() {
            children_by_source.entry(source).or_default().push(session);
        }
    }
    for list in children_by_source.values_mut() {
        list.sort_by(|a, b| {
            b.created_at_ms
                .cmp(&a.created_at_ms)
                .then_with(|| a.id.cmp(&b.id))
        });
    }
    let mut visited = HashSet::from([origin_planner.to_owned()]);
    let mut frontier = vec![origin_planner.to_owned()];
    for _ in 0..MAX_CONTINUATION_HOPS {
        let mut next_frontier = Vec::new();
        for current in frontier {
            let Some(successors) = children_by_source.get(current.as_str()) else {
                continue;
            };
            for candidate in successors {
                if !visited.insert(candidate.id.clone()) {
                    continue;
                }
                if is_writable_approval_target(hub, owner, candidate) {
                    return Some(candidate.id.clone());
                }
                next_frontier.push(candidate.id.clone());
            }
        }
        if next_frontier.is_empty() {
            break;
        }
        frontier = next_frontier;
    }
    None
}

/// Resolve the authoritative approval target for a reviewable document owned by
/// `source_session_id`. Delegated children route strictly to their Planner (or
/// owner-verified Replace successor / open watch) and fail closed when no
/// writable Planner exists — never falling back to writing into the child.
pub fn resolve_approval_target(
    state: &AppState,
    owner: &str,
    source_session_id: &str,
) -> ApprovalTargetResolution {
    let hub = &state.hub;
    if let Some((planner_id, task_id)) = delegation_metadata(hub, source_session_id) {
        if let Some(info) = hub.session_info(&planner_id)
            && is_writable_approval_target(hub, owner, &info.meta)
        {
            return ApprovalTargetResolution {
                target_session_id: Some(planner_id),
                blocked_reason: None,
                delegated: true,
                task_id,
            };
        }
        if let Some(successor) = resolve_continuation_successor(hub, owner, &planner_id) {
            return ApprovalTargetResolution {
                target_session_id: Some(successor),
                blocked_reason: None,
                delegated: true,
                task_id,
            };
        }
        if let Some(watcher) = state.peer_watches.open_watch_planner_for_owner(
            hub,
            owner,
            source_session_id,
            Some(&planner_id),
        ) {
            return ApprovalTargetResolution {
                target_session_id: Some(watcher),
                blocked_reason: None,
                delegated: true,
                task_id,
            };
        }
        return ApprovalTargetResolution {
            target_session_id: None,
            blocked_reason: Some("Planner unavailable".into()),
            delegated: true,
            task_id,
        };
    }

    let Some(source_meta) = hub.session_info(source_session_id).map(|info| info.meta) else {
        return ApprovalTargetResolution {
            target_session_id: None,
            blocked_reason: Some("Originating session is not writable".into()),
            delegated: false,
            task_id: None,
        };
    };

    if let Some(parent_id) = managed_child_parent_id(&source_meta) {
        if let Some(parent_info) = hub.session_info(&parent_id)
            && is_writable_approval_target(hub, owner, &parent_info.meta)
        {
            return ApprovalTargetResolution {
                target_session_id: Some(parent_id),
                blocked_reason: None,
                delegated: true,
                task_id: None,
            };
        }
        return ApprovalTargetResolution {
            target_session_id: None,
            blocked_reason: Some("Parent session unavailable".into()),
            delegated: true,
            task_id: None,
        };
    }

    if is_writable_approval_target(hub, owner, &source_meta) {
        ApprovalTargetResolution {
            target_session_id: Some(source_session_id.to_owned()),
            blocked_reason: None,
            delegated: false,
            task_id: None,
        }
    } else {
        ApprovalTargetResolution {
            target_session_id: None,
            blocked_reason: Some("Originating session is not writable".into()),
            delegated: false,
            task_id: None,
        }
    }
}

/// Collect `planner_id` plus its owner-verified `continued_from` ancestor chain
/// so a Replaced Planner continues projecting children delegated by its
/// predecessor.
fn planner_lineage(hub: &crate::core::Hub, owner: &str, planner_id: &str) -> HashSet<String> {
    let mut ids = HashSet::from([planner_id.to_owned()]);
    let mut cursor = planner_id.to_owned();
    for _ in 0..MAX_CONTINUATION_HOPS {
        let Some(prev) = hub
            .session_info(&cursor)
            .filter(|info| info.meta.owner_user_id.as_deref() == Some(owner))
            .and_then(|info| info.meta.continued_from)
        else {
            break;
        };
        if !ids.insert(prev.clone()) {
            break;
        }
        cursor = prev;
    }
    ids
}

fn child_status(meta: &SessionMeta) -> String {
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

/// Read-only DB projection of active pinned docs owned by direct delegated
/// children of `planner_id` for the same owner. Never performs Machine I/O and
/// never reads unrelated same-owner sessions.
pub async fn list_delegated_reviews(
    state: &AppState,
    owner: &str,
    planner_id: &str,
) -> Result<DelegatedReviewsResponse> {
    session(state, owner, planner_id)?;
    let lineage = planner_lineage(&state.hub, owner, planner_id);
    let owned = state
        .hub
        .session_list_filtered(|candidate| candidate == Some(owner));
    let mut direct_children: Vec<(SessionMeta, Option<String>)> = owned
        .into_iter()
        .filter(|meta| {
            meta.id != planner_id && !meta.system && meta.trashed_at_ms.is_none() && !meta.closing
        })
        .filter_map(|meta| {
            let (planner, task_id) = delegation_metadata(&state.hub, &meta.id)?;
            lineage.contains(&planner).then_some((meta, task_id))
        })
        .collect();
    direct_children.sort_by(|(a, _), (b, _)| {
        b.created_at_ms
            .cmp(&a.created_at_ms)
            .then_with(|| a.id.cmp(&b.id))
    });

    let store = store(state)?;
    let mut children = Vec::with_capacity(direct_children.len());
    for (meta, task_id) in direct_children {
        let docs = store.list_session_pinned_docs(owner, &meta.id).await?;
        let pending_feedback_count = docs
            .iter()
            .filter(|doc| doc.presented_by == PinnedDocPresentedBy::Agent && doc.request_feedback)
            .count();
        let target = resolve_approval_target(state, owner, &meta.id);
        children.push(DelegatedChildReviews {
            session_id: meta.id.clone(),
            title: (!meta.title.is_empty()).then(|| meta.title.clone()),
            workspace_name: meta.workspace_name.clone().or(meta.workspace_id.clone()),
            delegation_task_id: task_id.or(meta.delegation_task_id.clone()),
            status: child_status(&meta),
            approval_target_session_id: target.target_session_id,
            approval_target_reason: target.blocked_reason,
            pending_feedback_count,
            docs,
        });
    }
    Ok(DelegatedReviewsResponse {
        planner_session_id: planner_id.to_owned(),
        children,
    })
}
