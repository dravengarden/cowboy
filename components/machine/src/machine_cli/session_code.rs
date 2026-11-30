//! Private Session envelopes terminate at the resident Machine.
use super::*;

pub(super) enum Envelope {
    Reply(serde_json::Value),
    Read {
        operation: serde_json::Value,
        root: String,
        incarnation: String,
    },
}

pub(super) fn admit(
    payload: serde_json::Value,
    configuration: &WorkspaceConfig,
    worktrees: &crate::session_workspace::WorktreeRoots,
) -> anyhow::Result<Envelope> {
    use crate::machine_protocol::session_code::Request;
    let request: Request =
        serde_json::from_value(payload).context("invalid Session Code request")?;
    let root = match &request {
        Request::Observe { root } | Request::Verify { root, .. } | Request::Read { root, .. } => {
            root
        }
    };
    anyhow::ensure!(
        root.len() <= 4096 && Path::new(root).is_absolute(),
        "invalid Session root"
    );
    let canonical = PathBuf::from(root).canonicalize()?;
    let _configuration = configuration.identities.lock();
    anyhow::ensure!(
        workspace_path_allowed(&canonical, &configuration.snapshot().workspaces, worktrees),
        "Session root is not trusted"
    );
    match &request {
        Request::Verify { incarnation, .. } | Request::Read { incarnation, .. } => {
            anyhow::ensure!(
                incarnation.len() == 32 && incarnation.bytes().all(|b| b.is_ascii_hexdigit()),
                "invalid Session root identity"
            );
        }
        Request::Observe { .. } => {}
    }
    let mut identities = configuration.session_identities.lock();
    match request {
        Request::Observe { root } => Ok(Envelope::Reply(
            serde_json::json!({"incarnation": identities.observe(&root)?}),
        )),
        Request::Verify { root, incarnation } => Ok(Envelope::Reply(
            serde_json::json!({"current": identities.verify(&root, &incarnation)}),
        )),
        Request::Read {
            root,
            incarnation,
            operation,
        } => {
            anyhow::ensure!(
                identities.verify(&root, &incarnation),
                "Session root changed"
            );
            let mut operation = operation
                .as_object()
                .context("invalid Code operation")?
                .clone();
            anyhow::ensure!(
                !operation.contains_key("root") && !operation.contains_key("root_identity"),
                "operation cannot replace Session root"
            );
            operation.insert("root".into(), serde_json::Value::String(root.clone()));
            // A worktree-only read is bound to the directory object the
            // named Session's root was admitted with when this Machine
            // prepared its workspace, which this observation must still pin:
            // the Code adapter opens the configured root without following a
            // link and compares it before resolving any child. The Session
            // id is consumed here, never forwarded.
            let session_id = operation.remove("session_id");
            if operation.get("type").and_then(serde_json::Value::as_str) == Some("worktree_file") {
                let session_id = session_id
                    .as_ref()
                    .and_then(serde_json::Value::as_str)
                    .context("a worktree-only read names its Session")?;
                let (device, inode, created) = identities
                    .admitted_object(session_id, &root, &incarnation)
                    .context("Session root was not admitted or changed since")?;
                operation.insert(
                    "root_identity".into(),
                    serde_json::json!({"device": device, "inode": inode, "created": created}),
                );
            } else {
                anyhow::ensure!(session_id.is_none(), "invalid Code operation");
            }
            Ok(Envelope::Read {
                operation: serde_json::Value::Object(operation),
                root,
                incarnation,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::MetadataExt as _;

    fn read(
        config: &WorkspaceConfig,
        worktrees: &crate::session_workspace::WorktreeRoots,
        root: &str,
        incarnation: &str,
        operation: serde_json::Value,
    ) -> anyhow::Result<serde_json::Value> {
        let payload = serde_json::json!({"action":"read","root":root,
            "incarnation":incarnation,"operation":operation});
        match admit(payload, config, worktrees)? {
            Envelope::Read { operation, .. } => Ok(operation),
            Envelope::Reply(_) => anyhow::bail!("not a read"),
        }
    }

    /// A worktree-only read names its Session and carries the directory
    /// object that Session's root was admitted with when this Machine
    /// prepared it, inserted by the Machine alone, while the observation
    /// still pins it; other reads carry neither.
    #[test]
    fn worktree_reads_are_bound_to_the_pinned_session_root() {
        let parent = tempfile::tempdir().unwrap();
        std::fs::create_dir(parent.path().join("root")).unwrap();
        let root = parent.path().join("root").canonicalize().unwrap();
        let config = WorkspaceConfig::new(
            parent.path().join("absent-configuration.json"),
            vec![format!("main={}", root.display())],
            None,
        )
        .unwrap();
        config.reload().unwrap();
        let worktrees = crate::session_workspace::WorktreeRoots::single(parent.path().join("w"));
        let root_text = root.display().to_string();
        let observe = || {
            let Envelope::Reply(observed) = admit(
                serde_json::json!({"action":"observe","root":root_text}),
                &config,
                &worktrees,
            )
            .unwrap() else {
                panic!("observe replies")
            };
            observed["incarnation"].as_str().unwrap().to_owned()
        };
        let incarnation = observe();
        let worktree_file = serde_json::json!({"type":"worktree_file","path":"a.html",
            "cursor":null,"session_id":"s1"});
        // Observation admits nothing: the Session was never prepared.
        assert!(
            read(
                &config,
                &worktrees,
                &root_text,
                &incarnation,
                worktree_file.clone()
            )
            .is_err()
        );
        let prepared = config.session_identities.lock().admit_prepared(
            "s1",
            &root_text,
            super::workspace_identity::Preparation::Binding("binding-1".into()),
        );
        if prepared.is_err() {
            // A filesystem without creation times admits nothing.
            return;
        }
        let metadata = std::fs::metadata(&root).unwrap();
        let operation = read(
            &config,
            &worktrees,
            &root_text,
            &incarnation,
            worktree_file.clone(),
        )
        .unwrap();
        assert_eq!(operation["root_identity"]["device"], metadata.dev());
        assert_eq!(operation["root_identity"]["inode"], metadata.ino());
        assert!(operation["root_identity"]["created"].is_object());
        assert_eq!(operation["root"], root_text);
        assert!(
            operation.get("session_id").is_none(),
            "consumed by the Machine"
        );
        // A read without its Session, or for another Session, is refused.
        let mut unnamed = worktree_file.clone();
        unnamed.as_object_mut().unwrap().remove("session_id");
        assert!(read(&config, &worktrees, &root_text, &incarnation, unnamed).is_err());
        let mut other = worktree_file.clone();
        other["session_id"] = serde_json::json!("s2");
        assert!(read(&config, &worktrees, &root_text, &incarnation, other).is_err());
        // The Controller cannot supply the identity itself.
        let mut forged = worktree_file.clone();
        forged["root_identity"] = serde_json::json!({"device":1,"inode":2});
        assert!(read(&config, &worktrees, &root_text, &incarnation, forged).is_err());
        // Other reads carry neither.
        let file = read(
            &config,
            &worktrees,
            &root_text,
            &incarnation,
            serde_json::json!({"type":"file","path":"a.html","cursor":null}),
        )
        .unwrap();
        assert!(file.get("root_identity").is_none());
        // A replaced root ends the observation, and a fresh observation of
        // the replacement serves ordinary reads but never re-admits it.
        std::fs::rename(&root, parent.path().join("moved")).unwrap();
        std::fs::create_dir(&root).unwrap();
        assert!(
            read(
                &config,
                &worktrees,
                &root_text,
                &incarnation,
                worktree_file.clone()
            )
            .is_err()
        );
        let replaced = observe();
        assert_ne!(replaced, incarnation);
        let ordinary = serde_json::json!({"type":"file","path":"a.html","cursor":null});
        assert!(read(&config, &worktrees, &root_text, &replaced, ordinary).is_ok());
        assert!(
            read(
                &config,
                &worktrees,
                &root_text,
                &replaced,
                worktree_file.clone()
            )
            .is_err()
        );
        // A new preparation of the Session's workspace admits what is there.
        config
            .session_identities
            .lock()
            .admit_prepared(
                "s1",
                &root_text,
                super::workspace_identity::Preparation::Binding("binding-2".into()),
            )
            .unwrap();
        let operation = read(
            &config,
            &worktrees,
            &root_text,
            &replaced,
            worktree_file.clone(),
        )
        .unwrap();
        let replacement = std::fs::metadata(&root).unwrap();
        assert_eq!(operation["root_identity"]["inode"], replacement.ino());
    }
}
