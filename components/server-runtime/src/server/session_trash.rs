//! Sessions Trash commands and retention (`docs/sessions-folders.md#trash`).
//!
//! Trash is a Controller-only state: moving a session there hibernates its
//! idle worker and keeps everything else. Permanent deletion reuses the one
//! session-deletion lifecycle, whether requested or due to retention.
use super::*;
use crate::session_folders::FolderActor;
use std::collections::HashSet;
mod startup_failures;
pub(super) use startup_failures::reap_startup_failures;

pub const TRASHED_REFUSAL: &str = crate::core::TRASHED_SESSION_REFUSAL;

/// How often the retention sweep looks for expired Trash and for requested
/// folder deletions still waiting on a remote session stop. One in-memory scan.
const RETENTION_INTERVAL: std::time::Duration = std::time::Duration::from_secs(60);

/// Trashed folders whose permanent deletion was requested while a session in
/// them was still stopping. Permission was checked at request time.
static PENDING_FOLDER_PURGES: std::sync::LazyLock<parking_lot::Mutex<HashSet<String>>> =
    std::sync::LazyLock::new(Default::default);
/// Let Machines reconnect first: a remote session is deleted only after its
/// execution environment confirms the stop.
const RETENTION_DELAY: std::time::Duration = std::time::Duration::from_secs(2 * 60);

/// True while any continuation destination (live or in Trash) can still invoke
/// Cancel Switch to return its sole bootstrap prompt to `source_id`.
fn handoff_cancel_pinned(state: &AppState, source_id: &str) -> bool {
    state.hub.session_list().into_iter().any(|meta| {
        super::session_context::is_cancellable_handoff_destination(state, source_id, &meta)
    })
}

fn wall_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn mutable_sessions(
    state: &Arc<AppState>,
    principal: &ProductPrincipal,
    session_ids: &[String],
) -> Result<(), String> {
    for session_id in session_ids {
        let owner = state
            .hub
            .session_info(session_id)
            .ok_or("Session no longer exists")?
            .meta
            .owner_user_id;
        if !principal.can_mutate(owner.as_deref()) {
            return Err("not allowed to change this session".into());
        }
    }
    Ok(())
}

fn trash_actor(state: &Arc<AppState>, principal: &ProductPrincipal) -> Result<FolderActor, String> {
    if !principal.can_reorder() {
        return Err("viewers cannot delete sessions".into());
    }
    Ok(folder_actor(state, principal))
}

/// Move sessions and folders to Trash, then release the idle workers.
pub async fn trash(
    state: &Arc<AppState>,
    principal: &ProductPrincipal,
    folder_ids: &[String],
    session_ids: &[String],
) -> Result<(), String> {
    let actor = trash_actor(state, principal)?;
    mutable_sessions(state, principal, session_ids)?;
    let trashed = move_to_trash(state, &actor, folder_ids, session_ids, wall_ms(), None).await?;
    for session_id in &trashed.sessions {
        // Best effort: a refusal only means the worker stays idle until the
        // permanent deletion stops it; nothing can wake it meanwhile.
        if state.supervisor.has_live_worker(session_id)
            && let Err(reason) = state.supervisor.hibernate_session(session_id)
        {
            tracing::info!(session = %session_id, %reason, "trashed session kept its idle worker");
        }
    }
    tracing::info!(
        sessions = trashed.sessions.len(),
        folders = trashed.folders.len(),
        "moved items to Trash"
    );
    Ok(())
}

async fn move_to_trash(
    state: &AppState,
    actor: &FolderActor,
    folders: &[String],
    sessions: &[String],
    now: i64,
    startup_failure_seq: Option<u64>,
) -> Result<crate::core::Trashed, String> {
    let reservation = match startup_failure_seq {
        Some(next_seq) => {
            state
                .hub
                .reserve_startup_failure_trash(actor, &sessions[0], next_seq, now)?
        }
        None => state
            .hub
            .reserve_trash_items(actor, folders, sessions, now)?,
    };
    for id in &reservation.result.sessions {
        if state.supervisor.has_live_worker(id)
            && (startup_failure_seq.is_some() || state.hub.worker_pins(id) != Some(0))
        {
            return Err(
                "This session has background work or its worker has not reported task state."
                    .into(),
            );
        }
    }
    if let Some(store) = state.store.as_ref() {
        if let Some(barrier) = state.hub.store_barrier()
            && !matches!(
                tokio::time::timeout(std::time::Duration::from_secs(5), barrier).await,
                Ok(Ok(Ok(true)))
            )
        {
            return Err("Pending session metadata could not be persisted before Trash.".into());
        }
        let moved = store
            .trash_idle_sessions_checked(
                &reservation.result.sessions,
                &reservation.result.folders,
                &reservation.pins,
                now,
                reservation.startup_failure.as_ref(),
            )
            .await
            .map_err(|error| {
                tracing::warn!(%error, "reversible Trash transaction failed");
                "Could not move items to Trash".to_owned()
            })?;
        if !moved {
            return Err("A session has active work or changed while moving to Trash.".into());
        }
    }
    Ok(state
        .hub
        .commit_reserved_trash(reservation, state.store.is_some()))
}

pub fn restore(
    state: &Arc<AppState>,
    principal: &ProductPrincipal,
    folder_ids: &[String],
    session_ids: &[String],
) -> Result<(), String> {
    let actor = trash_actor(state, principal)?;
    mutable_sessions(state, principal, session_ids)?;
    let restored = state.hub.restore_items(&actor, folder_ids, session_ids)?;
    tracing::info!(
        sessions = restored.sessions.len(),
        folders = restored.folders.len(),
        notes = ?restored.notes,
        "restored items from Trash"
    );
    let state = Arc::clone(state);
    tokio::spawn(async move {
        if let Some(barrier) = state.hub.store_barrier()
            && !matches!(barrier.await, Ok(Ok(true)))
        {
            return;
        }
        let state = &state;
        futures::future::join_all(restored.sessions.into_iter().map(|session_id| async move {
            if let Err(error) =
                super::colocated_preparation::resume_restored(state, &session_id).await
            {
                tracing::warn!(%session_id, %error, "cannot resume restored colocated workspace");
            }
        }))
        .await;
    });
    Ok(())
}

/// Delete trashed items now. Folders go once their sessions are gone; a
/// remote session whose stop is unconfirmed keeps its folder for a retry.
pub fn purge(
    state: &Arc<AppState>,
    principal: &ProductPrincipal,
    folder_ids: &[String],
    session_ids: &[String],
) -> Result<(), String> {
    let actor = trash_actor(state, principal)?;
    mutable_sessions(state, principal, session_ids)?;
    // Ownership of every folder, and of everything below it, is checked
    // before anything is deleted or queued for a retry.
    state.hub.check_trashed_folders(&actor, folder_ids)?;
    let (trashed_sessions, trashed_folders) = state.hub.trash_contents();
    let mut doomed: Vec<String> = Vec::new();
    for session_id in session_ids {
        if !trashed_sessions.iter().any(|(id, _, _)| id == session_id) {
            return Err("Only items in Trash can be deleted permanently".into());
        }
        doomed.push(session_id.clone());
    }
    let subtree: Vec<String> = folder_ids
        .iter()
        .flat_map(|folder| {
            trashed_folders
                .iter()
                .filter(|candidate| {
                    candidate.id == *folder
                        || folder_is_below(&trashed_folders, &candidate.id, folder)
                })
                .map(|candidate| candidate.id.clone())
                .collect::<Vec<_>>()
        })
        .collect();
    for (session_id, _, _) in &trashed_sessions {
        if !doomed.contains(session_id)
            && state
                .hub
                .session_folder_placement(session_id)
                .is_some_and(|folder| subtree.contains(&folder))
        {
            doomed.push(session_id.clone());
        }
    }
    mutable_sessions(state, principal, &doomed)?;
    let mut first_error = None;
    for session_id in &doomed {
        if handoff_cancel_pinned(state, session_id) {
            first_error.get_or_insert_with(|| {
                "Wait until the new agent starts or cancel the switch before permanently deleting the original session".to_owned()
            });
            continue;
        }
        if let Err(error) = delete_claimed(state, session_id, None) {
            first_error.get_or_insert(error);
        }
    }
    let removed = state.hub.purge_trashed_folders(&actor, folder_ids);
    PENDING_FOLDER_PURGES.lock().extend(
        folder_ids
            .iter()
            .filter(|folder| !removed.contains(folder))
            .cloned(),
    );
    first_error.map_or(Ok(()), Err)
}

fn folder_is_below(
    folders: &[crate::session_folders::SessionFolder],
    candidate: &str,
    ancestor: &str,
) -> bool {
    let mut cursor = folders
        .iter()
        .find(|folder| folder.id == candidate)
        .and_then(|folder| folder.parent.clone());
    for _ in 0..=folders.len() {
        let Some(id) = cursor else {
            return false;
        };
        if id == ancestor {
            return true;
        }
        cursor = folders
            .iter()
            .find(|folder| folder.id == id)
            .and_then(|folder| folder.parent.clone());
    }
    false
}

/// Permanently delete a trashed session once it is claimed: still in Trash
/// (since `expected_trashed_at_ms`, when given) and not already closing. The
/// claim marks it closing atomically, so a concurrent restore is refused. A
/// session that was restored or is already being deleted is skipped.
fn delete_claimed(
    state: &Arc<AppState>,
    session_id: &str,
    expected_trashed_at_ms: Option<i64>,
) -> Result<(), String> {
    if !state
        .hub
        .claim_trash_deletion(session_id, expected_trashed_at_ms)
    {
        return Ok(());
    }
    // Re-check after claiming deletion so a concurrent handoff starting or
    // moving its destination to Trash cannot be orphaned by purge.
    if handoff_cancel_pinned(state, session_id) {
        state.hub.set_closing(session_id, false);
        return Err(
            "Wait until the new agent starts or cancel the switch before permanently deleting the original session"
                .into(),
        );
    }
    let result = delete_now(state, session_id);
    if result.is_err() {
        state.hub.set_closing(session_id, false);
    }
    result
}

/// The one permanent session deletion: stop the agent first (so it pushes no
/// more events into a soon-to-be-gone Hub session), then drop Hub state and
/// broadcast. A remote environment confirms its stop before the row goes.
pub fn delete_now(state: &Arc<AppState>, session_id: &str) -> Result<(), String> {
    if handoff_cancel_pinned(state, session_id) {
        return Err(
            "Wait until the new agent starts or cancel the switch before permanently deleting the original session"
                .into(),
        );
    }
    let meta = state.hub.session_info(session_id).map(|info| info.meta);
    let colocated = meta.as_ref().is_some_and(|meta| {
        meta.execution_binding
            .as_ref()
            .is_some_and(|binding| binding.is_colocated())
            && meta.require_colocated_admission().is_ok()
    });
    let binding = meta.and_then(|meta| meta.execution_binding);
    if binding
        .as_ref()
        .is_some_and(|binding| binding.managed().is_some())
    {
        managed_calls::delete_child(state, session_id)
    } else if binding.is_some() && !colocated {
        let result = execution::sessions::delete(state, session_id);
        managed_calls::parent_deleted(state, session_id);
        result
    } else if state.store.is_some()
        && state
            .background_commands
            .may_have_active_commands(session_id)
    {
        background_commands::delete_local_session_async(state, session_id)
    } else {
        state.supervisor.delete_session(session_id);
        state.hub.delete_session(session_id);
        managed_calls::parent_deleted(state, session_id);
        Ok(())
    }
}

/// Delete Trash past each owner's retention, then the folders it emptied.
pub async fn run_retention(state: Arc<AppState>) {
    let mut tick = tokio::time::interval_at(
        tokio::time::Instant::now() + RETENTION_DELAY,
        RETENTION_INTERVAL,
    );
    let mut shutdown = state.shutdown.clone();
    let mut events = state.hub.subscribe();
    loop {
        if *shutdown.borrow() {
            return;
        }
        tokio::select! {
            _ = tick.tick() => retention_pass(&state, wall_ms()).await,
            frame = events.recv() => match frame {
                Ok(frame) => {
                    if let Outbound::Event { envelope } = frame.outbound()
                        && matches!(&envelope.event, Event::TurnEnd { .. })
                    {
                        reap_startup_failures(&state, Some(&envelope.session_id)).await;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    // The durable intent and periodic pass recover missed turns.
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
            },
            changed = shutdown.changed() => { if changed.is_err() { return; } },
        }
    }
}

/// The owner's retention, or `None` when it cannot be read now: a failed
/// read must never shorten retention to the default and delete early.
async fn retention_days(
    state: &Arc<AppState>,
    cache: &mut HashMap<Option<String>, Option<i64>>,
    owner: Option<&String>,
) -> Option<i64> {
    if let Some(days) = cache.get(&owner.cloned()) {
        return *days;
    }
    let days = match (owner, state.store.as_ref()) {
        (Some(owner), Some(store)) => match store.preferences(owner, "trash").await {
            Ok(preferences) => Some(crate::store::preferences::trash_retention_days(
                preferences.as_ref(),
            )),
            Err(error) => {
                tracing::warn!(%error, "Trash retention skipped an owner: preferences unavailable");
                None
            }
        },
        _ => Some(crate::store::preferences::trash_retention_days(None)),
    };
    cache.insert(owner.cloned(), days);
    days
}

/// One retention pass. Every owner's retention is read first; the decisions
/// then use one fresh, synchronous snapshot, and each deletion is claimed
/// against the exact Trash time it was judged by, so an item restored (or
/// trashed again) meanwhile is never deleted.
pub async fn retention_pass(state: &Arc<AppState>, now_ms: i64) {
    const DAY_MS: i64 = 86_400_000;
    reap_startup_failures(state, None).await;
    for session_id in state.hub.expired_trigger_sessions(now_ms) {
        if let Ok(trashed) = move_to_trash(
            state,
            &FolderActor::local(),
            &[],
            std::slice::from_ref(&session_id),
            now_ms,
            None,
        )
        .await
        {
            for id in &trashed.sessions {
                let _ = state.supervisor.hibernate_session(id);
            }
            tracing::info!(session = %session_id, "auto-trashed expired trigger session");
        }
    }
    let (sessions, folders) = state.hub.trash_contents();
    let trashed_drafts = match state.store.as_ref() {
        Some(store) => match store.list_trashed_drafts_for_retention().await {
            Ok(drafts) => drafts,
            Err(error) => {
                tracing::warn!(%error, "Trash retention could not list trashed drafts");
                Vec::new()
            }
        },
        None => Vec::new(),
    };
    let mut cache = HashMap::new();
    for owner in sessions
        .iter()
        .map(|(_, owner, _)| owner.clone())
        .chain(folders.iter().map(|folder| folder.owner_user_id.clone()))
        .chain(
            trashed_drafts
                .iter()
                .map(|(owner, _, _)| Some(owner.clone())),
        )
    {
        retention_days(state, &mut cache, owner.as_ref()).await;
    }
    let expired = |owner: &Option<String>, at: i64| {
        cache
            .get(owner)
            .copied()
            .flatten()
            .is_some_and(|days| at.saturating_add(days.saturating_mul(DAY_MS)) <= now_ms)
    };
    let (sessions, folders) = state.hub.trash_contents();
    for (session_id, owner, trashed_at_ms) in sessions {
        if !expired(&owner, trashed_at_ms) || handoff_cancel_pinned(state, &session_id) {
            continue;
        }
        match delete_claimed(state, &session_id, Some(trashed_at_ms)) {
            Ok(()) => {
                tracing::info!(session = %session_id, "deleted session after Trash retention")
            }
            Err(error) => {
                tracing::warn!(session = %session_id, %error, "Trash retention could not delete session");
            }
        }
    }
    let mut purge: Vec<String> = PENDING_FOLDER_PURGES.lock().drain().collect();
    for folder in folders {
        if folder
            .trashed_at_ms
            .is_some_and(|at| expired(&folder.owner_user_id, at))
            && !purge.contains(&folder.id)
        {
            purge.push(folder.id);
        }
    }
    if !purge.is_empty() {
        let removed = state
            .hub
            .purge_trashed_folders(&FolderActor::local(), &purge);
        if !removed.is_empty() {
            tracing::info!(folders = removed.len(), "deleted folders from Trash");
        }
        // Keep requested deletions that are still waiting for a session stop.
        let (_, remaining) = state.hub.trash_contents();
        PENDING_FOLDER_PURGES.lock().extend(
            purge.into_iter().filter(|id| {
                !removed.contains(id) && remaining.iter().any(|folder| folder.id == *id)
            }),
        );
    }
    if let Some(store) = state.store.as_ref() {
        let mut purged_by_owner: HashMap<String, Vec<(String, i64)>> = HashMap::new();
        for (owner, draft_id, trashed_at_ms) in trashed_drafts {
            if !expired(&Some(owner.clone()), trashed_at_ms) {
                continue;
            }
            match store
                .purge_expired_draft(&owner, &draft_id, trashed_at_ms)
                .await
            {
                Ok(Some(purged_rev)) => {
                    purged_by_owner
                        .entry(owner)
                        .or_default()
                        .push((draft_id, purged_rev));
                }
                Ok(None) => {}
                Err(error) => {
                    tracing::warn!(draft = %draft_id, %error, "Trash retention could not delete draft");
                }
            }
        }
        for (owner, purged) in purged_by_owner {
            tracing::info!(owner = %owner, drafts = purged.len(), "deleted drafts after Trash retention");
            state.hub.announce_draft_purged(&owner, &purged);
        }
    }
}

pub(crate) fn folder_is_below_trashed(
    folders: &[crate::session_folders::SessionFolder],
    candidate: &str,
    ancestor: &str,
) -> bool {
    folder_is_below(folders, candidate, ancestor)
}

pub(crate) fn validate_purge_sessions(
    state: &Arc<AppState>,
    principal: &ProductPrincipal,
    sessions: &[(String, i64)],
) -> Result<(), String> {
    let ids: Vec<String> = sessions.iter().map(|(id, _)| id.clone()).collect();
    mutable_sessions(state, principal, &ids)?;
    for (session_id, _) in sessions {
        if handoff_cancel_pinned(state, session_id) {
            return Err("Wait until the new agent starts or cancel the switch before permanently deleting the original session".into());
        }
    }
    Ok(())
}

pub(crate) fn execute_guarded_purge(
    state: &Arc<AppState>,
    actor: &FolderActor,
    expected_folders: &[(String, i64)],
    expected_sessions: &[(String, i64)],
) -> Result<(), String> {
    let mut first_error = None;
    for (session_id, expected_ts) in expected_sessions {
        if handoff_cancel_pinned(state, session_id) {
            first_error.get_or_insert_with(|| {
                "Wait until the new agent starts or cancel the switch before permanently deleting the original session".to_owned()
            });
            continue;
        }
        if let Err(error) = delete_claimed(state, session_id, Some(*expected_ts)) {
            first_error.get_or_insert(error);
        }
    }
    let removed = state
        .hub
        .purge_trashed_folders_guarded(actor, expected_folders);
    PENDING_FOLDER_PURGES.lock().extend(
        expected_folders
            .iter()
            .filter(|(folder, _)| !removed.contains(folder))
            .map(|(folder, _)| folder.clone()),
    );
    first_error.map_or(Ok(()), Err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{SessionOrigin, SessionRegistration};
    use crate::execution_environment::{
        COLOCATED_PENDING_PHASE, ColocatedPendingV1, ExecutionBinding, WorkspaceLocation,
    };
    use crate::provider_account::ProviderAccountId;
    use crate::runtime_wire::{CoreCommand, WorkerSnapshot};

    fn colocated_binding(session_id: &str, account: &ProviderAccountId) -> ExecutionBinding {
        let pending = ColocatedPendingV1 {
            schema: 1,
            phase: COLOCATED_PENDING_PHASE.to_owned(),
            preparation_id: "prep-1".to_owned(),
            session_id: session_id.to_owned(),
            machine_id: "hawk".to_owned(),
            workspace_id: "cowboy".to_owned(),
            source_path: "/sources/cowboy".to_owned(),
            account_id: account.clone(),
            base_session_id: None,
            include_uncommitted: None,
        };
        let colocated = pending
            .finalize(
                WorkspaceLocation {
                    id: "cowboy".to_owned(),
                    worktree_id: session_id.to_owned(),
                    source_path: "/sources/cowboy".to_owned(),
                    cwd: format!("/tasks/{session_id}"),
                },
                "incarnation-1".to_owned(),
            )
            .expect("valid colocated binding");
        ExecutionBinding::from_record(serde_json::json!(colocated))
    }

    fn live_pinned_worker_snapshot(session_id: &str, pins: Option<u32>) -> WorkerSnapshot {
        let mut snapshot = super::super::peer_notices::tests::worker(session_id, "running");
        snapshot.background_tasks = Some(0);
        snapshot.reports_worker_pins = true;
        snapshot.worker_pinned_background_tasks = pins;
        snapshot
    }

    #[tokio::test]
    async fn colocated_pinned_session_refuses_trash_exposes_worker_pinned_and_deletes_permanently()
    {
        let fixture = super::super::peer_notices::tests::fixture().await;
        let state = &fixture.state;
        let session_id = "sess-colocated-pinned";
        let account: ProviderAccountId = "5f5f8e08-c104-4982-be58-717f0be79f01".parse().unwrap();
        let binding = colocated_binding(session_id, &account);
        state.hub.create_session(SessionRegistration {
            id: session_id.to_owned(),
            provider: "antigravity".to_owned(),
            provider_version: "0.2.72".to_owned(),
            provider_generation_digest: format!("sha256:{}", "a".repeat(64)),
            provider_account_id: account,
            provider_auth_generation: Some(1),
            provider_behavior: Some(crate::provider::legacy_behavior("antigravity")),
            machine_id: "hawk".to_owned(),
            workspace_id: Some("cowboy".to_owned()),
            workspace_name: Some("cowboy".to_owned()),
            workspace_source_path: Some("/sources/cowboy".to_owned()),
            execution_binding: Some(binding),
            cwd: format!("/tasks/{session_id}"),
            title: "fix a bug".to_owned(),
            origin: SessionOrigin::Web,
            system: false,
            owner_user_id: Some(super::super::capability_exposure::test_support::OWNER_ID.into()),
            owner_username: Some("owner".to_owned()),
        });
        let meta = state.hub.session_info(session_id).unwrap().meta;
        assert!(meta.require_colocated_admission().is_ok());
        state
            .store
            .as_ref()
            .unwrap()
            .insert_session(&meta)
            .await
            .unwrap();
        let snapshot = live_pinned_worker_snapshot(session_id, None);
        let runtime = crate::remote_runtime::RemoteRuntime::for_test(
            state.hub.clone(),
            vec![snapshot.clone()],
        );
        runtime.connect_for_test();
        state.runtime_router.install("hawk".into(), runtime.clone());
        state.hub.set_status(session_id, Status::Running, None);
        state.hub.observe_worker_background_snapshot(&snapshot);

        assert!(state.supervisor.has_live_worker(session_id));
        assert_eq!(state.hub.worker_pins(session_id), None);
        let listed = state
            .hub
            .session_list_for_client(|_| true)
            .into_iter()
            .find(|session| session.id == session_id)
            .expect("listed session");
        assert_eq!(listed.background_tasks, 0);
        assert!(listed.worker_pinned);
        assert!(
            state
                .hub
                .session_info(session_id)
                .unwrap()
                .meta
                .worker_pinned
        );

        let principal = ProductPrincipal {
            user_id: super::super::capability_exposure::test_support::OWNER_ID.into(),
            username: "owner".into(),
            role: crate::admin::AdminRole::Owner,
        };
        let err = trash(state, &principal, &[], &[session_id.to_owned()])
            .await
            .expect_err("pinned live worker must not move to Trash");
        assert!(
            err.contains("background work") || err.contains("has not reported task state"),
            "unexpected refusal: {err}"
        );

        let mut rx = state.hub.subscribe();
        delete_now(state, session_id).expect("permanent delete stops pinned colocated worker");
        assert!(state.hub.session_info(session_id).is_none());
        assert!(runtime.pending_for_test().iter().any(|command| matches!(
            command,
            CoreCommand::StopSession { session_id: id, .. } if id == session_id
        )));
        let removed = std::iter::from_fn(|| rx.try_recv().ok())
            .find(|frame| frame.sessions_seq().is_some())
            .expect("permanent delete broadcasts SessionRemoved");
        assert!(matches!(
            removed.outbound(),
            crate::core::Outbound::SessionRemoved { session_id: id } if id == session_id
        ));
    }

    #[tokio::test]
    async fn unpinned_colocated_worker_clears_worker_pinned_and_moves_to_trash() {
        let fixture = super::super::peer_notices::tests::fixture().await;
        let state = &fixture.state;
        let session_id = "sess-colocated-unpin";
        let account: ProviderAccountId = "5f5f8e08-c104-4982-be58-717f0be79f01".parse().unwrap();
        let binding = colocated_binding(session_id, &account);
        state.hub.create_session(SessionRegistration {
            id: session_id.to_owned(),
            provider: "antigravity".to_owned(),
            provider_version: "0.2.72".to_owned(),
            provider_generation_digest: format!("sha256:{}", "a".repeat(64)),
            provider_account_id: account,
            provider_auth_generation: Some(1),
            provider_behavior: Some(crate::provider::legacy_behavior("antigravity")),
            machine_id: "hawk".to_owned(),
            workspace_id: Some("cowboy".to_owned()),
            workspace_name: Some("cowboy".to_owned()),
            workspace_source_path: Some("/sources/cowboy".to_owned()),
            execution_binding: Some(binding),
            cwd: format!("/tasks/{session_id}"),
            title: "idle after pin".to_owned(),
            origin: SessionOrigin::Web,
            system: false,
            owner_user_id: Some(super::super::capability_exposure::test_support::OWNER_ID.into()),
            owner_username: Some("owner".to_owned()),
        });
        let meta = state.hub.session_info(session_id).unwrap().meta;
        state
            .store
            .as_ref()
            .unwrap()
            .insert_session(&meta)
            .await
            .unwrap();
        let snapshot = live_pinned_worker_snapshot(session_id, None);
        let runtime = crate::remote_runtime::RemoteRuntime::for_test(
            state.hub.clone(),
            vec![snapshot.clone()],
        );
        runtime.connect_for_test();
        state.runtime_router.install("hawk".into(), runtime);
        state.hub.set_status(session_id, Status::Running, None);
        state.hub.observe_worker_background_snapshot(&snapshot);
        assert!(
            state
                .hub
                .session_info(session_id)
                .unwrap()
                .meta
                .worker_pinned
        );

        let mut rx = state.hub.subscribe();
        state
            .hub
            .observe_worker_background_level(session_id, 0, Some(Some(0)));
        assert!(
            !state
                .hub
                .session_info(session_id)
                .unwrap()
                .meta
                .worker_pinned
        );
        let update = rx.try_recv().expect("unpin broadcasts updated session");
        assert!(matches!(
            update.outbound(),
            crate::core::Outbound::SessionUpdated { session }
                if session.id == session_id && !session.worker_pinned
        ));

        let principal = ProductPrincipal {
            user_id: super::super::capability_exposure::test_support::OWNER_ID.into(),
            username: "owner".into(),
            role: crate::admin::AdminRole::Owner,
        };
        trash(state, &principal, &[], &[session_id.to_owned()])
            .await
            .expect("unpinned live worker can move to Trash");
        assert!(state.hub.session_is_trashed(session_id));
    }
}
