use super::*;
use cowboy_wire::execution_environment::{
    COLOCATED_PENDING_PHASE, EXECUTION_BINDING_SCHEMA, WorkspaceLocation,
};
use serde_json::{Value, json};

fn intent(session_id: &str) -> ColocatedPendingV1 {
    ColocatedPendingV1 {
        schema: EXECUTION_BINDING_SCHEMA,
        phase: COLOCATED_PENDING_PHASE.into(),
        preparation_id: uuid::Uuid::new_v4().to_string(),
        session_id: session_id.into(),
        machine_id: "hawk".into(),
        workspace_id: "repo".into(),
        source_path: "/src/repo".into(),
        account_id: uuid::Uuid::new_v4().to_string().try_into().unwrap(),
        auth_generation: 2,
        provider_generation_digest: format!("sha256:{}", "a".repeat(64)),
    }
}

fn workspace(pending: &ColocatedPendingV1, cwd: &str) -> WorkspaceLocation {
    WorkspaceLocation {
        id: pending.workspace_id.clone(),
        worktree_id: pending.session_id.clone(),
        source_path: pending.source_path.clone(),
        cwd: cwd.into(),
    }
}

async fn seed(store: &Store, pending: &ColocatedPendingV1, cwd: &str, record: Option<Value>) {
    let mut meta = json!({
        "id": pending.session_id, "provider": "antigravity", "machine_id": pending.machine_id,
        "workspace_id": pending.workspace_id, "workspace_source_path": pending.source_path,
        "provider_account_id": pending.account_id, "provider_auth_generation": pending.auth_generation,
        "provider_generation_digest": pending.provider_generation_digest, "cwd": cwd,
        "title": format!("antigravity · {cwd}"), "origin": "web", "status": "exited"
    });
    if let Some(record) = record {
        meta["execution_binding"] = record;
    }
    store
        .insert_session(&serde_json::from_value(meta).unwrap())
        .await
        .unwrap();
}

async fn durable_cas(url: &str) {
    let root = tempfile::tempdir().unwrap();
    let artifacts = root.path().join("artifacts");
    let store = Store::connect(url, artifacts.clone()).await.unwrap();
    store.migrate().await.unwrap();
    let pending = intent("colocated");
    // Deliberately reorder the phase field to exercise SQLite's text representation.
    let mut record = serde_json::to_value(&pending).unwrap();
    let phase = record.as_object_mut().unwrap().remove("phase").unwrap();
    record["phase"] = phase;
    seed(&store, &pending, &pending.source_path, Some(record)).await;

    // Restore a pending intent before any Machine result arrives.
    drop(store);
    let store = Store::connect(url, artifacts.clone()).await.unwrap();
    assert_eq!(
        store
            .prepare_colocated_binding(&pending, None)
            .await
            .unwrap(),
        ColocatedPreparation::Pending
    );
    let ready = pending
        .finalize(
            workspace(&pending, "/worktrees/session"),
            "incarnation".into(),
        )
        .unwrap();
    let mut stale = pending.clone();
    stale.preparation_id = "older".into();
    let stale_ready = stale
        .finalize(
            workspace(&stale, "/worktrees/old"),
            "old-incarnation".into(),
        )
        .unwrap();
    assert_eq!(
        store
            .prepare_colocated_binding(&stale, Some(&stale_ready))
            .await
            .unwrap(),
        ColocatedPreparation::Conflict
    );
    // Lose the caller's response after the write. The next read recovers the
    // stored result without supplying another Machine response.
    drop(
        store
            .prepare_colocated_binding(&pending, Some(&ready))
            .await
            .unwrap(),
    );
    drop(store);
    let store = Store::connect(url, artifacts).await.unwrap();
    let finalized = ColocatedPreparation::Finalized(Box::new(ready.clone()));
    assert_eq!(
        store
            .prepare_colocated_binding(&pending, None)
            .await
            .unwrap(),
        finalized
    );
    assert_eq!(
        store
            .prepare_colocated_binding(&pending, Some(&ready))
            .await
            .unwrap(),
        finalized
    );
    let other = pending
        .finalize(workspace(&pending, "/worktrees/other"), "other".into())
        .unwrap();
    assert_eq!(
        store
            .prepare_colocated_binding(&pending, Some(&other))
            .await
            .unwrap(),
        ColocatedPreparation::Conflict
    );
    assert_eq!(
        store
            .prepare_colocated_binding(&pending, None)
            .await
            .unwrap(),
        finalized
    );
    assert!(
        store
            .trash_idle_sessions(std::slice::from_ref(&pending.session_id), &[], &[], 100)
            .await
            .unwrap()
    );
    assert_eq!(
        store
            .prepare_colocated_binding(&pending, None)
            .await
            .unwrap(),
        ColocatedPreparation::Unavailable
    );
}

async fn concurrent_cas_keeps_first_result(url: &str) {
    let root = tempfile::tempdir().unwrap();
    let store = Store::connect(url, root.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    let pending = intent("colocated-race");
    seed(
        &store,
        &pending,
        &pending.source_path,
        Some(serde_json::to_value(&pending).unwrap()),
    )
    .await;
    let a = pending
        .finalize(workspace(&pending, "/worktrees/a"), "incarnation-a".into())
        .unwrap();
    let b = pending
        .finalize(workspace(&pending, "/worktrees/b"), "incarnation-b".into())
        .unwrap();
    let (first, second) = tokio::join!(
        store.prepare_colocated_binding(&pending, Some(&a)),
        store.prepare_colocated_binding(&pending, Some(&b))
    );
    let winner = match (first.unwrap(), second.unwrap()) {
        (ColocatedPreparation::Finalized(winner), ColocatedPreparation::Conflict) => {
            assert_eq!(winner.as_ref(), &a);
            winner
        }
        (ColocatedPreparation::Conflict, ColocatedPreparation::Finalized(winner)) => {
            assert_eq!(winner.as_ref(), &b);
            winner
        }
        other => panic!("expected one binding to win the race: {other:?}"),
    };
    assert_eq!(
        store
            .prepare_colocated_binding(&pending, None)
            .await
            .unwrap(),
        ColocatedPreparation::Finalized(winner)
    );
}

async fn cas_refuses_unprepared_rows(url: &str) {
    let root = tempfile::tempdir().unwrap();
    let store = Store::connect(url, root.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    for (id, expects_binding, json_null) in [
        ("sql-null", false, false),
        ("json-null", false, true),
        ("wrong-cwd", true, false),
    ] {
        let pending = intent(id);
        let (cwd, record) = if expects_binding {
            ("/different", Some(serde_json::to_value(&pending).unwrap()))
        } else {
            (
                pending.source_path.as_str(),
                json_null.then_some(Value::Null),
            )
        };
        seed(&store, &pending, cwd, record).await;
        let ready = pending
            .finalize(
                workspace(&pending, "/worktrees/session"),
                "incarnation".into(),
            )
            .unwrap();
        assert_eq!(
            store
                .prepare_colocated_binding(&pending, Some(&ready))
                .await
                .unwrap(),
            ColocatedPreparation::Conflict
        );
    }
    for delete in [false, true] {
        let pending = intent(if delete { "deleted" } else { "trashed" });
        seed(
            &store,
            &pending,
            &pending.source_path,
            Some(serde_json::to_value(&pending).unwrap()),
        )
        .await;
        if delete {
            store.delete_session(&pending.session_id).await.unwrap();
        } else {
            assert!(
                store
                    .trash_idle_sessions(std::slice::from_ref(&pending.session_id), &[], &[], 100)
                    .await
                    .unwrap()
            );
        }
        let ready = pending
            .finalize(
                workspace(&pending, "/worktrees/session"),
                "incarnation".into(),
            )
            .unwrap();
        assert_eq!(
            store
                .prepare_colocated_binding(&pending, Some(&ready))
                .await
                .unwrap(),
            ColocatedPreparation::Unavailable
        );
    }
}

#[test]
fn colocated_records_are_never_runnable_or_managed() {
    let pending = intent("wire");
    for bad_path in [
        "/src/repo",
        "/src/repo/child",
        "/src",
        "/alias//repo",
        "/alias/../repo",
    ] {
        assert!(
            pending
                .finalize(workspace(&pending, bad_path), "incarnation".into())
                .is_err()
        );
    }
    let mut foreign = workspace(&pending, "/worktrees/session");
    foreign.worktree_id = "another-session".into();
    assert!(pending.finalize(foreign, "incarnation".into()).is_err());
    let ready = pending
        .finalize(
            workspace(&pending, "/worktrees/session"),
            "incarnation".into(),
        )
        .unwrap();
    for mut json in [
        serde_json::to_value(&pending).unwrap(),
        serde_json::to_value(&ready).unwrap(),
    ] {
        let binding = ExecutionBinding::from_record(json.clone());
        assert!(binding.decode().is_err());
        assert!(binding.managed().is_none());
        assert!(binding.colocated_pending().is_some() || binding.colocated().is_some());
        json["managed"] = Value::Null;
        let binding = ExecutionBinding::from_record(json);
        assert!(binding.colocated_pending().is_none() && binding.colocated().is_none());
    }
}

#[tokio::test]
async fn sqlite_colocated_binding_cas() {
    let root = tempfile::tempdir().unwrap();
    let url = format!("sqlite://{}", root.path().join("store.db").display());
    durable_cas(&url).await;
    cas_refuses_unprepared_rows(&url).await;
    concurrent_cas_keeps_first_result(&url).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres"]
async fn postgres_colocated_binding_cas() {
    let url = std::env::var("COWBOY_TEST_POSTGRES_URL").unwrap();
    durable_cas(&url).await;
    cas_refuses_unprepared_rows(&url).await;
    concurrent_cas_keeps_first_result(&url).await;
}
