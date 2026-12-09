use super::*;
use crate::model::settings_keys::SESSION_TRASHED_WITH_PREFIX;
use serde_json::json;

async fn cascade_contract(store: &Store) {
    for id in ["root", "child", "grandchild"] {
        store.insert_session(&session(id)).await.unwrap();
    }
    let ids = vec![
        "root".to_owned(),
        "child".to_owned(),
        "grandchild".to_owned(),
    ];
    let cascade = vec![
        ("child".into(), "root".into()),
        ("grandchild".into(), "root".into()),
    ];
    let mut missing = ids.clone();
    missing.push("missing".into());
    assert_eq!(
        store
            .trash_idle_sessions_with_cascade(&missing, &[], &[], 10, None, &cascade)
            .await
            .unwrap(),
        TrashIdleResult::SessionRefused("missing".into()),
    );
    assert!(
        store
            .load_all()
            .await
            .unwrap()
            .iter()
            .all(|row| row.meta.trashed_at_ms.is_none())
    );
    assert!(
        !store
            .load_settings()
            .await
            .unwrap()
            .iter()
            .any(|(key, _)| key.starts_with(SESSION_TRASHED_WITH_PREFIX))
    );

    assert_eq!(
        store
            .trash_idle_sessions_with_cascade(&ids, &[], &[], 10, None, &cascade)
            .await
            .unwrap(),
        TrashIdleResult::Moved,
    );
    let settings = store.load_settings().await.unwrap();
    for (child, root) in &cascade {
        assert!(settings.contains(&(
            format!("{SESSION_TRASHED_WITH_PREFIX}{child}"),
            json!({"root":root, "trashed_at_ms":10})
        )));
    }
    assert!(
        store
            .load_all()
            .await
            .unwrap()
            .iter()
            .all(|row| row.meta.trashed_at_ms == Some(10))
    );

    // Independently restoring a member clears its marker in the same SQL
    // transaction as Trash. Re-trashing at the same millisecond cannot
    // recreate the previous batch membership.
    let one = ["child".to_owned()];
    store.set_sessions_trashed(&one, None).await.unwrap();
    assert!(store.trash_idle_sessions(&one, &[], &[], 10).await.unwrap());
    let settings = store.load_settings().await.unwrap();
    assert!(
        !settings
            .iter()
            .any(|(key, _)| key == "session_trashed_with:child")
    );
    assert!(settings.contains(&(
        "session_trashed_with:grandchild".into(),
        json!({"root":"root", "trashed_at_ms":10})
    )));
    store
        .set_sessions_trashed(&["root".into(), "grandchild".into()], None)
        .await
        .unwrap();
    assert!(
        !store
            .load_settings()
            .await
            .unwrap()
            .iter()
            .any(|(key, _)| key.starts_with(SESSION_TRASHED_WITH_PREFIX))
    );
    let child = store
        .load_all()
        .await
        .unwrap()
        .into_iter()
        .find(|row| row.meta.id == "child")
        .unwrap();
    assert_eq!(child.meta.trashed_at_ms, Some(10));
}

#[tokio::test]
async fn sqlite_trash_cascade_membership_is_atomic() {
    cascade_contract(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_trash_cascade_membership_is_atomic() {
    cascade_contract(&test_support::postgres().await.store).await;
}
