use super::*;
use crate::core::{SessionOrigin, Status};

fn create(hub: &Hub, id: &str) {
    hub.create_local_session(
        id.into(),
        "codex".into(),
        "/work/a".into(),
        "title".into(),
        SessionOrigin::default(),
        false,
    );
}

#[test]
fn observation_tracks_workspace_lifetime_not_status_or_title() {
    let hub = Hub::new();
    create(&hub, "session");
    let scope = hub.session_code_scope("session").unwrap();
    hub.rename_session("session", "renamed".into());
    hub.set_status("session", Status::Running, None);
    hub.update_session_cwd("session", "/work/a".into()).unwrap();
    assert!(hub.code_scope_is_current(&scope));
    hub.update_session_cwd("session", "/work/b".into()).unwrap();
    assert!(!hub.code_scope_is_current(&scope));
    hub.update_session_cwd("session", "/work/a".into()).unwrap();
    assert!(!hub.code_scope_is_current(&scope));
    assert!(hub.code_scope_is_current(&hub.session_code_scope("session").unwrap()));
}

#[test]
fn removal_recreation_and_other_hubs_never_adopt_an_observation() {
    let hub = Hub::new();
    create(&hub, "session");
    let scope = hub.session_code_scope("session").unwrap();
    let other = Hub::new();
    create(&other, "session");
    assert!(!other.code_scope_is_current(&scope));
    assert!(hub.delete_session("session"));
    assert!(!hub.code_scope_is_current(&scope));
    create(&hub, "session");
    assert!(!hub.code_scope_is_current(&scope));
}

#[test]
fn independent_sessions_on_the_same_path_keep_independent_lifetimes() {
    let hub = Hub::new();
    create(&hub, "a");
    create(&hub, "b");
    let a = hub.session_code_scope("a").unwrap();
    let b = hub.session_code_scope("b").unwrap();
    assert_ne!(a, b);
    hub.update_session_cwd("a", "/work/b".into()).unwrap();
    assert!(!hub.code_scope_is_current(&a));
    assert!(hub.code_scope_is_current(&b));
}

#[test]
fn machine_workspace_and_principal_are_checked_even_with_same_incarnation() {
    let hub = Hub::new();
    create(&hub, "session");
    let scope = hub.session_code_scope("session").unwrap();
    // Exercise accidental future metadata mutation without the normal lifetime
    // replacement. Exact tuple checks must still reject the original scope.
    for changed in ["machine", "workspace", "principal"] {
        {
            let mut sessions = hub.inner.sessions.lock();
            let meta = &mut sessions.get_mut("session").unwrap().meta;
            match changed {
                "machine" => meta.machine_id = "other-machine".into(),
                "workspace" => meta.workspace_id = Some("other-workspace".into()),
                "principal" => meta.owner_user_id = Some("other-user".into()),
                _ => unreachable!(),
            }
        }
        assert!(!hub.code_scope_is_current(&scope));
        let mut sessions = hub.inner.sessions.lock();
        let meta = &mut sessions.get_mut("session").unwrap().meta;
        meta.machine_id = "local".into();
        meta.workspace_id = None;
        meta.owner_user_id = None;
    }
}

fn bind(hub: &Hub) {
    create(hub, "remote-session");
    let mut sessions = hub.inner.sessions.lock();
    let meta = &mut sessions.get_mut("remote-session").unwrap().meta;
    meta.machine_id = "ovh".into();
    meta.cwd = "/runtime/session".into();
    meta.execution_binding = Some(crate::execution_environment::fixture());
}

#[test]
fn execution_environment_routes_code_to_target_without_moving_runtime() {
    let hub = Hub::new();
    bind(&hub);
    let scope = hub.session_code_scope("remote-session").unwrap();
    assert_eq!(scope.machine_id(), "hawk");
    assert_eq!(scope.cwd(), "/tasks/cowboy");
    assert_eq!(scope.workspace_id.as_deref(), Some("cowboy"));
    let meta = hub.session_info("remote-session").unwrap().meta;
    assert_eq!(meta.machine_id, "ovh");
    assert_eq!(meta.cwd, "/runtime/session");
    assert!(meta.require_runtime_launch().is_err());
    assert!(
        hub.update_session_cwd("remote-session", "/different-runtime".into())
            .is_err()
    );
    assert!(hub.code_scope_is_current(&scope));

    for pointer in [
        "/revision",
        "/environment/incarnation",
        "/environment/executor_digest",
        "/workspace/worktree_id",
    ] {
        let mut changed = crate::execution_environment::fixture().record().clone();
        *changed.pointer_mut(pointer).unwrap() = match pointer {
            "/revision" => serde_json::json!(2),
            "/environment/executor_digest" => {
                serde_json::json!(format!("sha256:{}", "cd".repeat(32)))
            }
            _ => serde_json::json!("another-identity"),
        };
        hub.inner
            .sessions
            .lock()
            .get_mut("remote-session")
            .unwrap()
            .meta
            .execution_binding = Some(crate::execution_environment::ExecutionBinding::from_record(
            changed,
        ));
        assert!(!hub.code_scope_is_current(&scope), "{pointer}");
        assert!(hub.session_code_scope("remote-session").is_some());
    }
}

#[test]
fn execution_environment_unknown_or_wrong_runtime_never_resolves_as_local() {
    let hub = Hub::new();
    bind(&hub);
    for value in [
        serde_json::Value::Null,
        serde_json::json!({"schema": 2}),
        serde_json::json!(false),
    ] {
        hub.inner
            .sessions
            .lock()
            .get_mut("remote-session")
            .unwrap()
            .meta
            .execution_binding = Some(crate::execution_environment::ExecutionBinding::from_record(
            value,
        ));
        let meta = hub.session_info("remote-session").unwrap().meta;
        let restored: crate::core::SessionMeta =
            serde_json::from_value(serde_json::to_value(&meta).unwrap()).unwrap();
        assert_eq!(restored.execution_binding, meta.execution_binding);
        assert!(restored.require_runtime_launch().is_err());
        assert!(hub.session_code_scope("remote-session").is_none());
    }
    let mut sessions = hub.inner.sessions.lock();
    let meta = &mut sessions.get_mut("remote-session").unwrap().meta;
    meta.execution_binding = Some(crate::execution_environment::fixture());
    meta.machine_id = "falcon".into();
    drop(sessions);
    assert!(hub.session_code_scope("remote-session").is_none());
}

#[test]
fn lineage_counts_report_carried_lineages_per_machine_without_values() {
    let hub = Hub::new();
    create(&hub, "one");
    create(&hub, "two");
    let machine = hub
        .session_code_scope("one")
        .unwrap()
        .machine_id()
        .to_owned();
    assert_eq!(hub.lineage_counts(&machine), (2, 0));
    hub.set_machine_lineage("one", Some("a".repeat(32).as_str()));
    assert_eq!(hub.lineage_counts(&machine), (2, 1));
    // A lineage that stops being reported is no longer counted.
    hub.set_machine_lineage("one", None);
    assert_eq!(hub.lineage_counts(&machine), (2, 0));
    // Another Machine's Sessions are never mixed in.
    assert_eq!(hub.lineage_counts("other-machine"), (0, 0));
}

#[test]
fn a_changed_machine_lineage_retires_observations_but_repeats_do_not() {
    let hub = Hub::new();
    create(&hub, "session");
    let process_local = hub.session_code_scope("session").unwrap();
    // The first lineage a Machine reports changes the scope once.
    assert!(hub.set_machine_lineage("session", Some("a".repeat(32).as_str())));
    assert!(!hub.code_scope_is_current(&process_local));
    let first = hub.session_code_scope("session").unwrap();
    // Every later snapshot of the same lineage keeps it current.
    assert!(!hub.set_machine_lineage("session", Some("a".repeat(32).as_str())));
    assert!(hub.code_scope_is_current(&first));
    // A reset (new lineage) retires it; the old value can never come back.
    assert!(hub.set_machine_lineage("session", Some("b".repeat(32).as_str())));
    assert!(!hub.code_scope_is_current(&first));
    let second = hub.session_code_scope("session").unwrap();
    assert!(hub.set_machine_lineage("session", Some("a".repeat(32).as_str())));
    assert!(!hub.code_scope_is_current(&second));
    assert!(!hub.code_scope_is_current(&first));
    // A Machine that stops reporting one is a change too, never silently kept.
    let third = hub.session_code_scope("session").unwrap();
    assert!(hub.set_machine_lineage("session", None));
    assert!(!hub.code_scope_is_current(&third));
    // An unknown Session records nothing.
    assert!(!hub.set_machine_lineage("unknown", Some("c".repeat(32).as_str())));
    // Lineage never substitutes for the other identity parts.
    let other = Hub::new();
    create(&other, "session");
    other.set_machine_lineage("session", Some("a".repeat(32).as_str()));
    assert!(!other.code_scope_is_current(&first));
}

/// The root directory object is recorded when the workspace is admitted and
/// never re-observed: a root replaced afterwards, by a new directory or a
/// symlink, is refused by the worktree-only reader even before any read
/// observed it, and a symlinked root is never admitted (docs/widget-html.md
/// §12.2).
#[test]
fn the_root_is_bound_when_the_workspace_is_admitted() {
    let parent = tempfile::tempdir().unwrap();
    let root = parent.path().join("worktree");
    std::fs::create_dir(&root).unwrap();
    std::fs::write(root.join("page.html"), "<!doctype html>admitted").unwrap();
    let cwd = root.display().to_string();
    let hub = Hub::new();
    hub.create_local_session(
        "session".into(),
        "codex".into(),
        cwd.clone(),
        "title".into(),
        SessionOrigin::default(),
        false,
    );
    let admitted = hub.session_code_scope("session").unwrap().admitted_root();
    let Some(identity) = admitted else {
        // A filesystem without creation times admits nothing: reads fail closed.
        return;
    };
    let read = |identity: &crate::code_review::WorktreeRootIdentity| {
        crate::code_review::LocalCodeProvider::worktree_file_page(
            std::path::Path::new(&cwd),
            "page.html",
            None,
            identity,
        )
    };
    assert_eq!(read(&identity).unwrap().text, "<!doctype html>admitted");
    // Replaced before any read: the admitted identity still refuses it, and
    // resolving the scope again does not re-observe.
    std::fs::rename(&root, parent.path().join("moved")).unwrap();
    std::fs::create_dir(&root).unwrap();
    std::fs::write(root.join("page.html"), "<!doctype html>replacement").unwrap();
    let again = hub.session_code_scope("session").unwrap().admitted_root();
    assert_eq!(again, Some(identity));
    assert!(read(&identity).is_err());
    // A symlink to the original object is refused too: the configured path
    // is opened without following it.
    std::fs::remove_dir_all(&root).unwrap();
    std::os::unix::fs::symlink(parent.path().join("moved"), &root).unwrap();
    assert!(read(&identity).is_err());
    // Re-admission (a cwd retarget) observes again; a symlinked root is
    // never admitted.
    hub.update_session_cwd("session", parent.path().display().to_string())
        .unwrap();
    hub.update_session_cwd("session", cwd.clone()).unwrap();
    assert_eq!(
        hub.session_code_scope("session").unwrap().admitted_root(),
        None
    );
}

/// The admitted object is persisted with the Session: a restarted
/// Controller restores it instead of observing whatever occupies the path
/// then, a new Machine lineage keeps it, and a Session without a record (or
/// with one for another root) reads nothing (docs/widget-html.md §12.2).
#[test]
fn a_restored_session_keeps_the_root_it_was_admitted_with() {
    let parent = tempfile::tempdir().unwrap();
    let root = parent.path().join("worktree");
    std::fs::create_dir(&root).unwrap();
    let cwd = root.display().to_string();
    let hub = Hub::new();
    hub.create_local_session(
        "session".into(),
        "codex".into(),
        cwd.clone(),
        "title".into(),
        SessionOrigin::default(),
        false,
    );
    let Some(identity) = hub.session_code_scope("session").unwrap().admitted_root() else {
        // A filesystem without creation times admits nothing.
        return;
    };
    let stored = hub.setting(&admission_key("session"));
    assert!(stored.is_some(), "the admission is persisted");
    // The root is replaced while the Controller is down.
    std::fs::rename(&root, parent.path().join("moved")).unwrap();
    std::fs::create_dir(&root).unwrap();
    let meta = hub.session_info("session").unwrap().meta;
    assert_eq!(
        *CodeIncarnation::restored(&meta, stored.clone()).0,
        Some(identity)
    );
    assert_eq!(*hub.restored_code_root(&meta).0, Some(identity));
    // No record, or one for another root, admits nothing.
    assert_eq!(*CodeIncarnation::restored(&meta, None).0, None);
    let mut elsewhere = meta.clone();
    elsewhere.cwd = parent.path().display().to_string();
    assert_eq!(*CodeIncarnation::restored(&elsewhere, stored).0, None);
    // A lineage learned again after a restart starts a new lifetime but
    // keeps the admitted object.
    let scope = hub.session_code_scope("session").unwrap();
    assert!(hub.set_machine_lineage("session", Some("lineage")));
    assert!(!hub.code_scope_is_current(&scope));
    assert_eq!(
        hub.session_code_scope("session").unwrap().admitted_root(),
        Some(identity)
    );
}

/// Removing a Session tombstones its admission record without a settings
/// fanout.
#[test]
fn removing_a_session_forgets_its_admission() {
    let parent = tempfile::tempdir().unwrap();
    let hub = Hub::new();
    hub.create_local_session(
        "session".into(),
        "codex".into(),
        parent.path().display().to_string(),
        "title".into(),
        SessionOrigin::default(),
        false,
    );
    if hub.setting(&admission_key("session")).is_none() {
        return;
    }
    assert!(hub.delete_session("session"));
    assert_eq!(hub.setting(&admission_key("session")), None);
}
