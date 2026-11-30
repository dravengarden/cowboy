//! Widget writes against Clear, and HTML versions after a Controller
//! rollback (docs/widget-html.md §12.2), on both backends.
use super::super::session_widgets::html_versions::{HTML_BYTES_PER_SESSION, HtmlVersionWrite};
use super::super::session_widgets::{PublishOutcome, WidgetWrite};
use super::{Store, session, test_support};
use crate::store::StorageBackend;
use serde_json::{Value, json};

fn html_document(version: i64) -> Value {
    json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"html_app","id":"p",
        "title":"P","fallback":"f","html":{"sha256":format!("{version:064x}"),"bytes":10,"version":version}}})
}

fn version(number: i64, bytes: i64) -> HtmlVersionWrite {
    HtmlVersionWrite {
        version: number,
        html_sha256: format!("{number:064x}"),
        bytes,
        design: None,
        warnings: None,
    }
}

async fn execute(store: &Store, sql: &str, session_id: &str) {
    match &store.backend {
        StorageBackend::Postgres(db) => {
            sqlx::query(sql)
                .bind(session_id)
                .execute(&db.pool)
                .await
                .unwrap();
        }
        StorageBackend::Sqlite(db) => {
            sqlx::query(sql)
                .bind(session_id)
                .execute(&db.pool)
                .await
                .unwrap();
        }
    }
}

async fn version_rows(store: &Store, session_id: &str) -> i64 {
    let sql = "SELECT COUNT(*) FROM session_widget_html_versions WHERE session_id = $1";
    match &store.backend {
        StorageBackend::Postgres(db) => sqlx::query_scalar(sql)
            .bind(session_id)
            .fetch_one(&db.pool)
            .await
            .unwrap(),
        StorageBackend::Sqlite(db) => sqlx::query_scalar(sql)
            .bind(session_id)
            .fetch_one(&db.pool)
            .await
            .unwrap(),
    }
}

/// A publish admitted before a Clear never recreates a widget after it.
async fn publish_admitted_before_clear_is_refused(store: &Store) {
    let id = "widget-clear-race";
    store.insert_session(&session(id)).await.unwrap();
    let admitted = store.session_widget_generation(id).await.unwrap();
    assert_eq!(admitted, 0);
    store.clear_events(id, 0).await.unwrap();
    assert_eq!(store.session_widget_generation(id).await.unwrap(), 1);
    assert_eq!(
        store
            .publish_session_widget_admitted(
                id,
                "fresh",
                &html_document(1),
                10,
                Some(&version(1, 10)),
                Some(admitted),
            )
            .await
            .unwrap(),
        PublishOutcome::Cleared
    );
    assert!(store.session_widget(id, "fresh").await.unwrap().is_none());
    assert_eq!(version_rows(store, id).await, 0, "no version after Clear");
    // A publish admitted after the Clear goes into the new transcript.
    let current = store.session_widget_generation(id).await.unwrap();
    assert!(matches!(
        store
            .publish_session_widget_admitted(
                id,
                "fresh",
                &html_document(1),
                11,
                Some(&version(1, 10)),
                Some(current),
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
}

/// Upgrade, publish, roll back to a predecessor whose Clear only tombstones
/// widgets, then upgrade again: the leftover versions neither count toward
/// the session's bound nor survive the collector.
async fn versions_left_by_a_predecessor_clear_are_reconciled(store: &Store) {
    let id = "widget-rollback";
    store.insert_session(&session(id)).await.unwrap();
    let half = HTML_BYTES_PER_SESSION / 2 + 1;
    assert!(matches!(
        store
            .publish_session_widget_with_html(
                id,
                "a",
                &html_document(1),
                10,
                Some(&version(1, half))
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    assert_eq!(store.session_html_bytes(id).await.unwrap(), half);
    // The predecessor's Clear (migrations 0078/0052 era): tombstone only.
    execute(
        store,
        "UPDATE session_widgets SET cleared = TRUE WHERE session_id = $1",
        id,
    )
    .await;
    assert_eq!(version_rows(store, id).await, 1, "the predecessor left it");
    // Re-upgraded: the cleared widget's version is not charged...
    assert_eq!(store.session_html_bytes(id).await.unwrap(), 0);
    assert!(matches!(
        store
            .publish_session_widget_with_html(
                id,
                "b",
                &html_document(1),
                11,
                Some(&version(2, half))
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    // ...and the collector's pass (startup and every sweep) deletes it.
    store.purge_deleted(3).await.unwrap();
    assert_eq!(version_rows(store, id).await, 1, "only b's version is left");
    assert!(
        store
            .session_widget_html_version(id, "b", 2)
            .await
            .unwrap()
            .is_some()
    );
    assert_eq!(store.reconcile_cleared_html_versions().await.unwrap(), 0);
    // An update of the tombstoned widget stays refused.
    assert!(matches!(
        store
            .update_session_widget_with_html(
                id,
                "a",
                1,
                WidgetWrite::Document(html_document(3)),
                12,
                Some(&version(3, 1)),
            )
            .await
            .unwrap(),
        super::super::session_widgets::UpdateOutcome::Unknown
    ));
}

#[tokio::test]
async fn sqlite_publish_admitted_before_clear_is_refused() {
    publish_admitted_before_clear_is_refused(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_publish_admitted_before_clear_is_refused() {
    publish_admitted_before_clear_is_refused(&test_support::postgres().await.store).await;
}

#[tokio::test]
async fn sqlite_versions_left_by_a_predecessor_clear_are_reconciled() {
    versions_left_by_a_predecessor_clear_are_reconciled(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_versions_left_by_a_predecessor_clear_are_reconciled() {
    versions_left_by_a_predecessor_clear_are_reconciled(&test_support::postgres().await.store)
        .await;
}

/// A recorded send whose widget a Clear tombstoned is no longer
/// deliverable, so a retried send answers from its record and queues
/// nothing into the new transcript.
async fn recorded_sends_of_cleared_widgets_are_not_deliverable(store: &Store) {
    use super::super::session_widgets::interactions::StoredInteraction;
    let id = "widget-send-clear";
    store.insert_session(&session(id)).await.unwrap();
    let document = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"divider"}});
    assert!(matches!(
        store
            .publish_session_widget(id, "w", &document, 1)
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    let record = StoredInteraction {
        cmid: "cmid-send-1".into(),
        revision: 1,
        node_id: "app".into(),
        group_key: "app".into(),
        signature: "sig".into(),
        labels: Vec::new(),
        message: "hello".into(),
        created_at_ms: 2,
    };
    assert!(
        store
            .record_widget_interaction(id, "w", &record)
            .await
            .unwrap()
            .is_some()
    );
    assert!(
        store
            .widget_interaction_deliverable(id, "cmid-send-1")
            .await
            .unwrap()
    );
    store.clear_events(id, 0).await.unwrap();
    assert!(
        store
            .widget_interaction(id, "cmid-send-1")
            .await
            .unwrap()
            .is_some(),
        "the record survives to answer retries"
    );
    assert!(
        !store
            .widget_interaction_deliverable(id, "cmid-send-1")
            .await
            .unwrap()
    );
    assert!(
        !store
            .widget_interaction_deliverable(id, "unknown")
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn sqlite_recorded_sends_of_cleared_widgets_are_not_deliverable() {
    recorded_sends_of_cleared_widgets_are_not_deliverable(&test_support::sqlite().await.store)
        .await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_recorded_sends_of_cleared_widgets_are_not_deliverable() {
    recorded_sends_of_cleared_widgets_are_not_deliverable(&test_support::postgres().await.store)
        .await;
}

/// Waits until `count` backends of this database wait on a lock.
async fn lock_waiters(pool: &sqlx::PgPool, count: i64) {
    for _ in 0..500 {
        let (waiting,): (i64,) = sqlx::query_as(
            "SELECT COUNT(*) FROM pg_stat_activity \
             WHERE datname = current_database() AND wait_event_type = 'Lock'",
        )
        .fetch_one(pool)
        .await
        .unwrap();
        if waiting >= count {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    panic!("{count} lock waiters never appeared");
}

/// Publish and Clear take the session row before the generation row, so
/// neither can hold one while waiting for the other. A third connection
/// holds the session row until Clear and then a publish queue behind it;
/// the old order (generation row first, then the session row through the
/// widget insert's foreign key) deadlocked here: the publish held the
/// generation row Clear's bump needed while waiting for the session row
/// Clear held.
#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_publish_and_clear_never_deadlock() {
    let fixture = test_support::postgres().await;
    let store = &fixture.store;
    let StorageBackend::Postgres(db) = &store.backend else {
        panic!("postgres fixture")
    };
    let id = "widget-lock-order";
    store.insert_session(&session(id)).await.unwrap();
    // The generation row exists, as it does after any earlier widget write.
    assert!(matches!(
        store
            .publish_session_widget_admitted(id, "first", &html_document(1), 1, None, Some(0))
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    let mut gate = db.pool.begin().await.unwrap();
    sqlx::query("SELECT id FROM sessions WHERE id = $1 FOR UPDATE")
        .bind(id)
        .execute(&mut *gate)
        .await
        .unwrap();
    let clear = tokio::spawn({
        let store = store.clone();
        async move { store.clear_events(id, 0).await }
    });
    lock_waiters(&db.pool, 1).await;
    let publish = tokio::spawn({
        let store = store.clone();
        async move {
            store
                .publish_session_widget_admitted(
                    id,
                    "second",
                    &html_document(1),
                    2,
                    Some(&version(1, 10)),
                    Some(0),
                )
                .await
        }
    });
    lock_waiters(&db.pool, 2).await;
    gate.commit().await.unwrap();
    let cleared = tokio::time::timeout(std::time::Duration::from_secs(20), clear)
        .await
        .expect("Clear finished")
        .unwrap();
    let published = tokio::time::timeout(std::time::Duration::from_secs(20), publish)
        .await
        .expect("publish finished")
        .unwrap();
    cleared.expect("Clear committed without a deadlock");
    // Clear queued first, so the publish admitted before it is refused.
    assert_eq!(published.unwrap(), PublishOutcome::Cleared);
    assert!(store.session_widget(id, "second").await.unwrap().is_none());
    assert_eq!(version_rows(store, id).await, 0);
}
