//! Closing a pending session must fence even a delayed preparation request.
use super::*;
use crate::execution_environment::PreparationV1;

impl Manager {
    pub(super) async fn abandon(
        &self,
        session_id: &str,
        preparation: &PreparationV1,
    ) -> Result<(), Refusal> {
        if !keeper::valid_operation_id(session_id)
            || preparation.validate().is_err()
            || preparation.machine_id != self.machine_id
        {
            return Err(Refusal::InvalidRequest);
        }
        let _gate = self.prepare.lock().await;
        let directory = self.root.join(session_id);
        // A persisted contract is written before spawning any process. An
        // unreadable contract is uncertainty, never evidence of an absent job.
        let contract = match read_contract(&directory.join("contract.json")) {
            Ok(contract) => {
                if contract.session_id != session_id
                    || !super::preparation::accepts_source_alias(preparation, &contract.binding)
                {
                    return Err(Refusal::IdentityMismatch);
                }
                Some(contract)
            }
            Err(_) if !directory.exists() => None,
            Err(_) => return Err(Refusal::EnvironmentLost),
        };
        let abandoned = self.root.join("abandoned");
        std::fs::create_dir_all(&abandoned).map_err(|_| Refusal::Unavailable)?;
        std::fs::set_permissions(&abandoned, std::fs::Permissions::from_mode(0o700))
            .map_err(|_| Refusal::Unavailable)?;
        let path = abandoned.join(session_id);
        match std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&path)
        {
            Ok(file) => {
                serde_json::to_writer(&file, preparation).map_err(|_| Refusal::Unavailable)?;
                file.sync_all().map_err(|_| Refusal::Unavailable)?;
                for parent in [&abandoned, &self.root] {
                    std::fs::File::open(parent)
                        .and_then(|file| file.sync_all())
                        .map_err(|_| Refusal::Unavailable)?;
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                let metadata =
                    std::fs::symlink_metadata(&path).map_err(|_| Refusal::Unavailable)?;
                if !metadata.is_file()
                    || metadata.len() > 8192
                    || metadata.mode() & 0o077 != 0
                    || metadata.uid() != rustix::process::geteuid().as_raw()
                {
                    return Err(Refusal::IdentityMismatch);
                }
                let retained: PreparationV1 = serde_json::from_slice(
                    &std::fs::read(&path).map_err(|_| Refusal::Unavailable)?,
                )
                .map_err(|_| Refusal::IdentityMismatch)?;
                if &retained != preparation {
                    return Err(Refusal::IdentityMismatch);
                }
            }
            Err(_) => return Err(Refusal::Unavailable),
        }
        if let Some(contract) = contract {
            self.close_locked(session_id, &contract.binding).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn bound_runtime_entry_requires_original_private_service_and_session_marker() {
        let root = tempfile::tempdir().unwrap();
        let state = root.path().join("state");
        std::fs::create_dir(&state).unwrap();
        let alias = root.path().join("alias");
        std::os::unix::fs::symlink(&state, &alias).unwrap();
        let manager = Manager::new(
            Some(format!("svc-{}", "1".repeat(32))),
            "runtime".into(),
            &alias,
            None,
            false,
        )
        .unwrap();
        let runtime = manager.prepare_runtime("session").await.unwrap();
        assert!(Path::new(&runtime.cwd).starts_with(state.canonicalize().unwrap()));
        let mut binding = crate::execution_environment::fixture().record().clone();
        binding["runtime"] = serde_json::to_value(&runtime).unwrap();
        let session: crate::runtime_wire::StartSession =
            serde_json::from_value(serde_json::json!({
                "session_id":"session", "provider":"fixture", "generation":"fixture",
                "cwd":runtime.cwd, "execution_binding":binding,
            }))
            .unwrap();
        assert!(manager.owns_runtime_entry(&session, &[]));
        let other_service = Manager::new(
            Some(format!("svc-{}", "2".repeat(32))),
            "runtime".into(),
            &alias,
            None,
            false,
        )
        .unwrap();
        assert!(!other_service.owns_runtime_entry(&session, &[]));
        let mut other_session = session.clone();
        other_session.session_id = "other".into();
        assert!(!manager.owns_runtime_entry(&other_session, &[]));
        other_session = session.clone();
        other_session.cwd = root.path().display().to_string();
        assert!(!manager.owns_runtime_entry(&other_session, &[]));
        let directory = Path::new(&session.cwd);
        let moved = directory.with_extension("moved");
        std::fs::rename(directory, &moved).unwrap();
        std::os::unix::fs::symlink(&moved, directory).unwrap();
        assert!(
            !manager.owns_runtime_entry(&session, &[]),
            "a linked session is not an owned entry"
        );
        std::fs::remove_file(directory).unwrap();
        std::fs::rename(&moved, directory).unwrap();
        assert!(manager.owns_runtime_entry(&session, &[]));
        let marker = Path::new(&session.cwd).join("entry.json");
        std::fs::remove_file(&marker).unwrap();
        assert!(!manager.owns_runtime_entry(&session, &[]));
        assert!(!marker.exists(), "validation must never repair the entry");
    }

    #[tokio::test]
    async fn colocated_in_place_runtime_entry_requires_private_marker_and_configured_workspace() {
        let root = tempfile::tempdir().unwrap();
        let state = root.path().join("state");
        let worktrees = root.path().join("worktrees");
        let non_git = root.path().join("non-git-project");
        std::fs::create_dir_all(&non_git).unwrap();
        let canonical_non_git = non_git.canonicalize().unwrap();
        let workspaces = vec![MachineWorkspace {
            id: "od-test".into(),
            display_name: "od-test".into(),
            canonical_path: canonical_non_git.display().to_string(),
        }];
        let mut manager = Manager::new(
            Some(format!("svc-{}", "1".repeat(32))),
            "hawk".into(),
            &state,
            None,
            false,
        )
        .unwrap();
        manager.worktrees = crate::session_workspace::WorktreeRoots::single(worktrees.clone());
        let account_id: crate::provider_account::ProviderAccountId =
            "86d71674-0063-4bb1-ada9-396e0c55bc7e".parse().unwrap();
        let pending: crate::execution_environment::ColocatedPendingV1 =
            serde_json::from_value(serde_json::json!({
                "schema": 1,
                "phase": "colocated_pending_v1",
                "preparation_id": "prep-in-place",
                "session_id": "sess-in-place",
                "machine_id": "hawk",
                "workspace_id": "od-test",
                "source_path": canonical_non_git.display().to_string(),
                "account_id": account_id,
            }))
            .unwrap();
        let outcome = crate::session_workspace::colocated::prepare_colocated_with_in_place(
            &pending,
            &manager.worktrees,
            &workspaces,
            true,
        )
        .await;
        let crate::machine_protocol::colocated::Outcome::Prepared {
            workspace,
            worktree_incarnation,
            mode,
        } = outcome
        else {
            panic!("expected ready in-place outcome, got {outcome:?}");
        };
        assert_eq!(
            mode,
            crate::execution_environment::ColocatedWorkspaceMode::InPlaceNonGit
        );
        let finalized = pending
            .finalize_with_mode(workspace, worktree_incarnation, mode)
            .unwrap();
        let session: crate::runtime_wire::StartSession =
            serde_json::from_value(serde_json::json!({
                "session_id": "sess-in-place",
                "provider": "antigravity",
                "provider_account_id": account_id,
                "generation": "fixture",
                "cwd": canonical_non_git.display().to_string(),
                "execution_binding": finalized,
            }))
            .unwrap();
        assert!(manager.owns_runtime_entry(&session, &workspaces));
        // Unconfigured workspace is refused.
        assert!(!manager.owns_runtime_entry(&session, &[]));
        // Appearance of `.git` inside the directory is refused.
        let dot_git = canonical_non_git.join(".git");
        std::fs::create_dir(&dot_git).unwrap();
        assert!(!manager.owns_runtime_entry(&session, &workspaces));
        std::fs::remove_dir(&dot_git).unwrap();
        assert!(manager.owns_runtime_entry(&session, &workspaces));
        // Removing the private marker revokes admission.
        crate::session_workspace::colocated::remove_in_place_marker(
            &manager.worktrees,
            "sess-in-place",
        );
        assert!(!manager.owns_runtime_entry(&session, &workspaces));
    }

    #[tokio::test]
    async fn abandoned_preparation_survives_restart_and_refuses_changed_identity() {
        let root = tempfile::tempdir().unwrap();
        let binding = crate::execution_environment::fixture().decode().unwrap();
        let intent = PreparationV1 {
            schema: 1,
            phase: "preparing".into(),
            runtime: binding.runtime.clone(),
            machine_id: binding.environment.machine_id.clone(),
            workspace_id: binding.workspace.id.clone(),
            source_path: binding.workspace.source_path.clone(),
            executor_digest: binding.environment.executor_digest,
        };
        let manager = || {
            Manager::new(
                Some(format!("svc-{}", "1".repeat(32))),
                intent.machine_id.clone(),
                root.path(),
                None,
                false,
            )
            .unwrap()
        };
        manager().abandon("session", &intent).await.unwrap();
        let reopened = manager();
        reopened.abandon("session", &intent).await.unwrap();
        assert!(reopened.root.join("abandoned/session").is_file());
        assert!(!reopened.root.join("session").exists());
        let mut changed = intent.clone();
        changed.runtime.cwd = "/different".into();
        assert_eq!(
            reopened.abandon("session", &changed).await,
            Err(Refusal::IdentityMismatch)
        );
        // An interrupted target may contain work or an unreadable contract.
        // Preserve it instead of claiming every process has stopped.
        std::fs::create_dir(reopened.root.join("uncertain")).unwrap();
        assert_eq!(
            reopened.abandon("uncertain", &intent).await,
            Err(Refusal::EnvironmentLost)
        );
    }
}
