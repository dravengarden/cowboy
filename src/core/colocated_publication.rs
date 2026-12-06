use super::{Hub, code_scope::CodeIncarnation};
use crate::execution_environment::{ColocatedBindingV1, ExecutionBinding};

impl Hub {
    /// Publish the committed compare-and-set as one metadata change. The caller
    /// holds the same execution closure fence as permanent deletion.
    pub fn publish_colocated_workspace(&self, binding: &ColocatedBindingV1) -> Result<(), String> {
        let id = &binding.pending.session_id;
        let record = ExecutionBinding::from_record(
            serde_json::to_value(binding).map_err(|error| error.to_string())?,
        );
        {
            let mut sessions = self.inner.sessions.lock();
            let session = sessions.get_mut(id).ok_or("session no longer exists")?;
            if session.meta.closing || session.meta.trashed_at_ms.is_some() {
                return Err("session is closing or trashed".into());
            }
            let current = session.meta.execution_binding.as_ref();
            if current == Some(&record) && session.meta.cwd == binding.workspace.cwd {
                return Ok(());
            }
            if current
                .and_then(ExecutionBinding::colocated_pending)
                .as_ref()
                != Some(&binding.pending)
                || session.meta.cwd != binding.pending.source_path
            {
                return Err("colocated preparation changed".into());
            }
            if session.meta.title == format!("antigravity · {}", session.meta.cwd) {
                session.meta.title = format!("antigravity · {}", binding.workspace.cwd);
            }
            session.meta.cwd.clone_from(&binding.workspace.cwd);
            session.meta.execution_binding = Some(record);
            session.code_incarnation = CodeIncarnation::default();
        }
        self.broadcast_session(id);
        Ok(())
    }
}

#[cfg(test)]
#[test]
fn colocated_in_place_publication_broadcasts_once_even_when_cwd_is_unchanged() {
    use crate::core::{Outbound, SessionMeta};
    use crate::execution_environment::{
        ColocatedPendingV1, ColocatedWorkspaceMode, WorkspaceLocation,
    };
    let hub = Hub::new();
    let pending: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "prep",
        "session_id": "session", "machine_id": "hawk", "workspace_id": "project",
        "source_path": "/src/project", "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e"
    }))
    .unwrap();
    let meta: SessionMeta = serde_json::from_value(serde_json::json!({
        "id": pending.session_id, "provider": "antigravity", "machine_id": pending.machine_id,
        "workspace_id": pending.workspace_id, "workspace_source_path": pending.source_path,
        "provider_account_id": pending.account_id, "provider_auth_generation": 1,
        "provider_generation_digest": "digest", "cwd": pending.source_path,
        "title": "antigravity · /src/project", "origin": "web", "status": "exited",
        "execution_binding": pending
    }))
    .unwrap();
    assert!(hub.project_persisted_session(meta.clone()));
    let mut rx = hub.subscribe();
    let initial_incarnation = hub.inner.sessions.lock()[&pending.session_id]
        .code_incarnation
        .clone();
    let binding = pending
        .finalize_with_mode(
            WorkspaceLocation {
                id: pending.workspace_id.clone(),
                worktree_id: pending.session_id.clone(),
                source_path: pending.source_path.clone(),
                cwd: pending.source_path.clone(),
            },
            "incarnation".into(),
            ColocatedWorkspaceMode::InPlaceNonGit,
        )
        .unwrap();
    hub.publish_colocated_workspace(&binding).unwrap();
    let frame = rx.try_recv().unwrap();
    let Outbound::SessionUpdated { session } = frame.outbound() else {
        panic!("expected workspace publication");
    };
    assert_eq!(session.cwd, meta.cwd);
    assert_eq!(session.title, meta.title);
    assert_eq!(
        session.execution_binding.as_ref().unwrap().colocated(),
        Some(binding.clone())
    );
    let updated = hub.session_info(&pending.session_id).unwrap().meta;
    updated.require_colocated_admission().unwrap();
    assert_eq!(updated.execution_binding, session.execution_binding);
    let published_incarnation = hub.inner.sessions.lock()[&pending.session_id]
        .code_incarnation
        .clone();
    assert_ne!(initial_incarnation, published_incarnation);

    hub.publish_colocated_workspace(&binding).unwrap();
    assert_eq!(
        rx.try_recv().unwrap_err(),
        tokio::sync::broadcast::error::TryRecvError::Empty
    );
    assert_eq!(
        hub.inner.sessions.lock()[&pending.session_id].code_incarnation,
        published_incarnation
    );
    let mut stale = binding;
    stale.worktree_incarnation = "other-incarnation".into();
    assert!(hub.publish_colocated_workspace(&stale).is_err());
    assert_eq!(
        rx.try_recv().unwrap_err(),
        tokio::sync::broadcast::error::TryRecvError::Empty
    );
}
