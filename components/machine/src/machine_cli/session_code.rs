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
            // Session's root was admitted with, which this observation must
            // still pin: the Code adapter opens the configured root without
            // following a link and compares it before resolving any child.
            if operation.get("type").and_then(serde_json::Value::as_str) == Some("worktree_file") {
                let (device, inode) = identities
                    .admitted_object(&root, &incarnation)
                    .context("Session root changed since it was admitted")?;
                operation.insert(
                    "root_identity".into(),
                    serde_json::json!({"device": device, "inode": inode}),
                );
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

    /// A worktree-only read carries the directory object the observation
    /// pinned, inserted by the Machine alone; other reads carry none.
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
        let Envelope::Reply(observed) = admit(
            serde_json::json!({"action":"observe","root":root_text}),
            &config,
            &worktrees,
        )
        .unwrap() else {
            panic!("observe replies")
        };
        let incarnation = observed["incarnation"].as_str().unwrap().to_owned();
        let metadata = std::fs::metadata(&root).unwrap();
        let operation = read(
            &config,
            &worktrees,
            &root_text,
            &incarnation,
            serde_json::json!({"type":"worktree_file","path":"a.html","cursor":null}),
        )
        .unwrap();
        assert_eq!(
            operation["root_identity"],
            serde_json::json!({"device": metadata.dev(), "inode": metadata.ino()})
        );
        assert_eq!(operation["root"], root_text);
        // The Controller cannot supply the identity itself.
        assert!(
            read(
                &config,
                &worktrees,
                &root_text,
                &incarnation,
                serde_json::json!({"type":"worktree_file","path":"a.html","cursor":null,
                    "root_identity":{"device":1,"inode":2}}),
            )
            .is_err()
        );
        let other = read(
            &config,
            &worktrees,
            &root_text,
            &incarnation,
            serde_json::json!({"type":"file","path":"a.html","cursor":null}),
        )
        .unwrap();
        assert!(other.get("root_identity").is_none());
        // A replaced root ends the observation before anything is read.
        std::fs::rename(&root, parent.path().join("moved")).unwrap();
        std::fs::create_dir(&root).unwrap();
        assert!(
            read(
                &config,
                &worktrees,
                &root_text,
                &incarnation,
                serde_json::json!({"type":"worktree_file","path":"a.html","cursor":null}),
            )
            .is_err()
        );
        // A fresh observation serves ordinary reads of the replacement, but
        // never re-admits it: a worktree-only read stays bound to the object
        // the root was admitted with.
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
        let replaced = observe();
        assert_ne!(replaced, incarnation);
        let file = serde_json::json!({"type":"file","path":"a.html","cursor":null});
        assert!(read(&config, &worktrees, &root_text, &replaced, file).is_ok());
        let worktree_file =
            serde_json::json!({"type":"worktree_file","path":"a.html","cursor":null});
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
        // Preparing the Session's workspace again admits what is there now.
        config.session_identities.lock().admit(&root_text).unwrap();
        let operation = read(
            &config,
            &worktrees,
            &root_text,
            &replaced,
            worktree_file.clone(),
        )
        .unwrap();
        let replacement = std::fs::metadata(&root).unwrap();
        assert_eq!(
            operation["root_identity"],
            serde_json::json!({"device": replacement.dev(), "inode": replacement.ino()})
        );
        // A symlinked root is never admitted.
        std::fs::remove_dir(&root).unwrap();
        std::os::unix::fs::symlink(parent.path().join("moved"), &root).unwrap();
        assert!(config.session_identities.lock().admit(&root_text).is_err());
    }
}
