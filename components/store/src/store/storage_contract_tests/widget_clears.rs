//! Widget writes against Clear, and HTML versions after a Controller
//! rollback (docs/widget-html.md §12.2), on both backends.
use super::super::session_widgets::html_versions::{HTML_BYTES_PER_SESSION, HtmlVersionWrite};
use super::super::session_widgets::order::OrderedWidgetWrite;
use super::super::session_widgets::{
    PublishOutcome, UpdateOutcome, WidgetWrite, WriteExtras, html_versions::HtmlBound,
};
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
        html: vec![b'x'; usize::try_from(bytes).unwrap()],
        frame_css: None,
        design: None,
        warnings: None,
        controller_bytes: i64::MAX,
    }
}

fn html(version: &HtmlVersionWrite) -> WriteExtras<'_> {
    WriteExtras {
        html: Some(version),
        ..Default::default()
    }
}

async fn now(store: &Store, id: &str) -> OrderedWidgetWrite {
    store.widget_write_now(id).await.unwrap()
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

/// Writes admitted before a Clear never commit after it: a publish does not
/// recreate a widget, an update does not change one, a decision is not
/// recorded, and nothing of their bytes stays.
async fn writes_admitted_before_clear_are_refused(store: &Store) {
    let id = "widget-clear-race";
    store.insert_session(&session(id)).await.unwrap();
    assert!(matches!(
        store
            .publish_session_widget(
                &now(store, id).await,
                "kept",
                &html_document(1),
                1,
                html(&version(1, 10))
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    let admitted = store.admit_widget_write(id).await.unwrap();
    assert_eq!(admitted.generation(), 0);
    store.clear_events(id, 0).await.unwrap();
    assert_eq!(store.session_widget_generation(id).await.unwrap(), 1);
    let stale = store.order_widget_write(&admitted).await;
    assert_eq!(
        store
            .publish_session_widget(
                &stale,
                "fresh",
                &html_document(1),
                10,
                html(&version(1, 10))
            )
            .await
            .unwrap(),
        PublishOutcome::Cleared
    );
    assert_eq!(
        store
            .update_session_widget(
                &stale,
                "kept",
                1,
                WidgetWrite::Document(html_document(2)),
                10,
                html(&version(2, 10))
            )
            .await
            .unwrap(),
        UpdateOutcome::Cleared
    );
    let record = super::super::session_widgets::interactions::StoredInteraction {
        cmid: "cmid-stale".into(),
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
            .record_widget_interaction(&stale, "kept", &record)
            .await
            .unwrap()
            .is_none()
    );
    drop(stale);
    assert!(store.session_widget(id, "fresh").await.unwrap().is_none());
    assert_eq!(version_rows(store, id).await, 0, "Clear deleted the bytes");
    assert_eq!(store.total_html_bytes().await.unwrap(), 0);
    // A write admitted after the Clear goes into the new transcript.
    assert!(matches!(
        store
            .publish_session_widget(
                &now(store, id).await,
                "fresh",
                &html_document(1),
                11,
                html(&version(1, 10))
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
}

/// The Controller-wide bound counts every session's stored bytes and is
/// checked in the write's transaction; concurrent writers of different
/// sessions serialize on it, so they never both pass on the same headroom.
async fn the_controller_bound_is_checked_in_the_transaction(store: &Store) {
    let ids = ["widget-total-a", "widget-total-b", "widget-total-c"];
    for id in ids {
        store.insert_session(&session(id)).await.unwrap();
    }
    let base = store.total_html_bytes().await.unwrap();
    let cap = |bytes: i64| {
        let mut write = version(1, bytes);
        write.controller_bytes = base + 150;
        write
    };
    let first = cap(100);
    assert!(matches!(
        store
            .publish_session_widget(
                &now(store, ids[0]).await,
                "w",
                &html_document(1),
                1,
                html(&first)
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    // Two writers that each fit alone but not together: exactly one wins.
    let (left, right) = (cap(40), cap(40));
    let (a, b) = (now(store, ids[1]).await, now(store, ids[2]).await);
    let document = html_document(1);
    let (left, right) = tokio::join!(
        store.publish_session_widget(&a, "w", &document, 2, html(&left)),
        store.publish_session_widget(&b, "w", &document, 2, html(&right)),
    );
    let outcomes = [left.unwrap(), right.unwrap()];
    assert_eq!(
        outcomes
            .iter()
            .filter(|outcome| matches!(outcome, PublishOutcome::Committed(_)))
            .count(),
        1,
        "{outcomes:?}"
    );
    assert!(
        outcomes
            .iter()
            .any(|outcome| *outcome == PublishOutcome::HtmlLimit(HtmlBound::Controller))
    );
    assert_eq!(store.total_html_bytes().await.unwrap(), base + 140);
    // Clear frees its session's bytes in its own transaction.
    store.clear_events(ids[0], 0).await.unwrap();
    assert_eq!(store.total_html_bytes().await.unwrap(), base + 40);
}

#[tokio::test]
async fn sqlite_the_controller_bound_is_checked_in_the_transaction() {
    the_controller_bound_is_checked_in_the_transaction(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_the_controller_bound_is_checked_in_the_transaction() {
    the_controller_bound_is_checked_in_the_transaction(&test_support::postgres().await.store).await;
}

/// Upgrade, publish, roll back to a predecessor whose Clear only tombstones
/// widgets, then upgrade again: the leftover versions neither count toward
/// the session's bound nor survive the collector.
async fn versions_left_by_a_predecessor_clear_are_reconciled(store: &Store) {
    let id = "widget-rollback";
    store.insert_session(&session(id)).await.unwrap();
    assert!(matches!(
        store
            .publish_session_widget(
                &now(store, id).await,
                "a",
                &html_document(1),
                10,
                html(&version(1, 10))
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    // Recorded at the whole bound: if it were still charged, no other
    // version would fit.
    execute(
        store,
        &format!(
            "UPDATE session_widget_html_versions SET bytes = {HTML_BYTES_PER_SESSION} WHERE session_id = $1"
        ),
        id,
    )
    .await;
    assert_eq!(
        store.session_html_bytes(id).await.unwrap(),
        HTML_BYTES_PER_SESSION
    );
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
            .publish_session_widget(
                &now(store, id).await,
                "b",
                &html_document(1),
                11,
                html(&version(2, 10))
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
            .update_session_widget(
                &now(store, id).await,
                "a",
                1,
                WidgetWrite::Document(html_document(3)),
                12,
                html(&version(3, 1)),
            )
            .await
            .unwrap(),
        UpdateOutcome::Unknown
    ));
}

#[tokio::test]
async fn sqlite_writes_admitted_before_clear_are_refused() {
    writes_admitted_before_clear_are_refused(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_writes_admitted_before_clear_are_refused() {
    writes_admitted_before_clear_are_refused(&test_support::postgres().await.store).await;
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

/// A recorded send is deliverable only under an admission of the current
/// generation and while it was recorded in that generation: after a Clear a
/// retried send answers from its record and queues nothing into the new
/// transcript, and neither does startup recovery.
async fn recorded_sends_of_cleared_widgets_are_not_deliverable(store: &Store) {
    use super::super::session_widgets::interactions::StoredInteraction;
    let id = "widget-send-clear";
    store.insert_session(&session(id)).await.unwrap();
    let document = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"divider"}});
    assert!(matches!(
        store
            .publish_session_widget(
                &now(store, id).await,
                "w",
                &document,
                1,
                WriteExtras::default()
            )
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
    let admitted = store.admit_widget_write(id).await.unwrap();
    assert!(
        store
            .record_widget_interaction(&store.order_widget_write(&admitted).await, "w", &record)
            .await
            .unwrap()
            .is_some()
    );
    assert!(
        store
            .widget_prompt_deliverable(&now(store, id).await, "cmid-send-1")
            .await
            .unwrap()
    );
    let recovered = store.undelivered_widget_decisions(0).await.unwrap();
    assert!(
        recovered
            .iter()
            .any(|(admission, cmid, _)| cmid == "cmid-send-1" && admission.generation() == 0)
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
    // Neither a fresh admission nor the record's own (recovery) delivers it.
    assert!(
        !store
            .widget_prompt_deliverable(&now(store, id).await, "cmid-send-1")
            .await
            .unwrap()
    );
    assert!(
        !store
            .widget_prompt_deliverable(&store.order_widget_write(&admitted).await, "cmid-send-1")
            .await
            .unwrap()
    );
    assert!(
        !store
            .widget_prompt_deliverable(&now(store, id).await, "unknown")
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
            .publish_session_widget(
                &now(store, id).await,
                "first",
                &html_document(1),
                1,
                WriteExtras::default()
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    let admitted = store.admit_widget_write(id).await.unwrap();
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
            let write = store.order_widget_write(&admitted).await;
            store
                .publish_session_widget(
                    &write,
                    "second",
                    &html_document(1),
                    2,
                    html(&version(1, 10)),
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

/// Fails any insert of a version row for `session_id`, so a write that
/// reaches the body insert errors instead of being refused by a bound.
async fn refuse_version_inserts(store: &Store, session_id: &str) {
    assert!(
        session_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    );
    match &store.backend {
        StorageBackend::Postgres(db) => {
            sqlx::query(
                "CREATE OR REPLACE FUNCTION refuse_html_body() RETURNS trigger LANGUAGE plpgsql \
                 AS $$ BEGIN RAISE EXCEPTION 'html body inserted'; END $$",
            )
            .execute(&db.pool)
            .await
            .unwrap();
            sqlx::query(&format!(
                "CREATE TRIGGER refuse_html_body BEFORE INSERT ON session_widget_html_versions \
                 FOR EACH ROW WHEN (NEW.session_id = '{session_id}') EXECUTE FUNCTION refuse_html_body()"
            ))
            .execute(&db.pool)
            .await
            .unwrap();
        }
        StorageBackend::Sqlite(db) => {
            sqlx::query(&format!(
                "CREATE TRIGGER refuse_html_body BEFORE INSERT ON session_widget_html_versions \
                 WHEN NEW.session_id = '{session_id}' BEGIN SELECT RAISE(ABORT, 'html body inserted'); END"
            ))
            .execute(&db.pool)
            .await
            .unwrap();
        }
    }
}

/// Both stored-bytes bounds are decided before a version's body is
/// inserted: a refused publish or update never writes its bytes (no WAL,
/// heap or TOAST tuple for a refusal), it is refused rather than failed.
async fn refused_writes_never_insert_their_bytes(store: &Store) {
    let id = "widget-no-body";
    store.insert_session(&session(id)).await.unwrap();
    assert!(matches!(
        store
            .publish_session_widget(
                &now(store, id).await,
                "a",
                &html_document(1),
                1,
                html(&version(1, 10))
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    // The bound counts recorded sizes: record this version at 10 bytes short
    // of it rather than allocating and storing hundreds of MiB.
    execute(
        store,
        &format!(
            "UPDATE session_widget_html_versions SET bytes = {} WHERE session_id = $1",
            HTML_BYTES_PER_SESSION - 10
        ),
        id,
    )
    .await;
    refuse_version_inserts(store, id).await;
    assert_eq!(
        store
            .publish_session_widget(
                &now(store, id).await,
                "b",
                &html_document(1),
                2,
                html(&version(1, 11))
            )
            .await
            .unwrap(),
        PublishOutcome::HtmlLimit(HtmlBound::Session)
    );
    assert_eq!(
        store
            .update_session_widget(
                &now(store, id).await,
                "a",
                1,
                WidgetWrite::Document(html_document(2)),
                3,
                html(&version(2, 11))
            )
            .await
            .unwrap(),
        UpdateOutcome::HtmlLimit(HtmlBound::Session)
    );
    let mut tight = version(2, 5);
    tight.controller_bytes = store.total_html_bytes().await.unwrap();
    assert_eq!(
        store
            .update_session_widget(
                &now(store, id).await,
                "a",
                1,
                WidgetWrite::Document(html_document(2)),
                4,
                html(&tight)
            )
            .await
            .unwrap(),
        UpdateOutcome::HtmlLimit(HtmlBound::Controller)
    );
    assert_eq!(version_rows(store, id).await, 1);
    assert!(store.session_widget(id, "b").await.unwrap().is_none());
    // Clear releases the session's bytes; its own deletes still run.
    store.clear_events(id, 0).await.unwrap();
    assert_eq!(version_rows(store, id).await, 0);
}

#[tokio::test]
async fn sqlite_refused_writes_never_insert_their_bytes() {
    refused_writes_never_insert_their_bytes(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_refused_writes_never_insert_their_bytes() {
    refused_writes_never_insert_their_bytes(&test_support::postgres().await.store).await;
}

/// The Controller-wide bound holds when the database's default isolation is
/// REPEATABLE READ: a widget write pins READ COMMITTED, so the sum it takes
/// after the advisory lock sees every writer that committed before it.
#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_the_controller_bound_holds_under_a_repeatable_read_default() {
    let fixture = test_support::postgres().await;
    let StorageBackend::Postgres(db) = &fixture.store.backend else {
        panic!("postgres fixture")
    };
    let (database,): (String,) = sqlx::query_as("SELECT current_database()")
        .fetch_one(&db.pool)
        .await
        .unwrap();
    let alter = |value: &str| {
        format!(
            "ALTER DATABASE \"{}\" SET default_transaction_isolation TO '{value}'",
            database.replace('"', "\"\"")
        )
    };
    sqlx::query(&alter("repeatable read"))
        .execute(&db.pool)
        .await
        .unwrap();
    // New connections take the database default.
    let repeatable = test_support::postgres().await;
    let StorageBackend::Postgres(rr) = &repeatable.store.backend else {
        panic!("postgres fixture")
    };
    let (isolation,): (String,) = sqlx::query_as("SHOW transaction_isolation")
        .fetch_one(&rr.pool)
        .await
        .unwrap();
    assert_eq!(isolation, "repeatable read");
    // Both writers take their first snapshot before either is granted the
    // lock; only READ COMMITTED lets the second see the first's bytes.
    the_controller_bound_is_checked_in_the_transaction(&repeatable.store).await;
    sqlx::query(&alter("read committed"))
        .execute(&db.pool)
        .await
        .unwrap();
}

/// A live widget's document is a collector root: an image (or HTML poster)
/// named only by its widget row, its notice lost or pruned, survives the
/// collector; one named only by a cleared widget is collected.
async fn live_widget_documents_root_their_artifacts(store: &Store) {
    let artifacts = store.artifacts();
    let old = std::time::SystemTime::now() - std::time::Duration::from_hours(48);
    let mut urls = Vec::new();
    for (session_id, bytes) in [
        ("widget-root-live", b"png-live"),
        ("widget-root-gone", b"png-gone"),
    ] {
        store.insert_session(&session(session_id)).await.unwrap();
        let url = artifacts.put_bytes(bytes, "image/png").unwrap();
        let name = url.strip_prefix("/api/artifacts/").unwrap().to_owned();
        std::fs::File::options()
            .write(true)
            .open(artifacts.path(&name).unwrap())
            .unwrap()
            .set_modified(old)
            .unwrap();
        let document = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"html_app",
            "id":"p","title":"P","fallback":"f","html":{"sha256":"a".repeat(64),"bytes":10,"version":1},
            "poster":{"kind":"artifact","url":url}}});
        assert!(matches!(
            store
                .publish_session_widget(
                    &now(store, session_id).await,
                    "w",
                    &document,
                    1,
                    WriteExtras::default()
                )
                .await
                .unwrap(),
            PublishOutcome::Committed(_)
        ));
        urls.push(name);
    }
    store.clear_events("widget-root-gone", 0).await.unwrap();
    store.purge_deleted(3).await.unwrap();
    assert!(
        artifacts.path(&urls[0]).is_some(),
        "a live widget's poster was collected"
    );
    assert!(
        artifacts.path(&urls[1]).is_none(),
        "a cleared widget's poster was kept"
    );
}

#[tokio::test]
async fn sqlite_live_widget_documents_root_their_artifacts() {
    live_widget_documents_root_their_artifacts(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_live_widget_documents_root_their_artifacts() {
    live_widget_documents_root_their_artifacts(&test_support::postgres().await.store).await;
}

/// A live widget whose document PostgreSQL's JSON types would refuse (an
/// escaped NUL in opaque app props is valid JSON) never stops the
/// collector: documents are parsed in Rust, so the sweep completes and
/// still roots the artifacts the widget names.
async fn a_widget_the_database_cannot_cast_never_stops_collection(store: &Store) {
    let artifacts = store.artifacts();
    let id = "widget-root-nul";
    store.insert_session(&session(id)).await.unwrap();
    let mut names = Vec::new();
    for bytes in [b"png-nul-kept".as_slice(), b"png-nul-loose".as_slice()] {
        let url = artifacts.put_bytes(bytes, "image/png").unwrap();
        let name = url.strip_prefix("/api/artifacts/").unwrap().to_owned();
        std::fs::File::options()
            .write(true)
            .open(artifacts.path(&name).unwrap())
            .unwrap()
            .set_modified(std::time::SystemTime::now() - std::time::Duration::from_hours(48))
            .unwrap();
        names.push((url, name));
    }
    let document = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"app","id":"a",
        "title":"A","fallback":"f","code":"export default () => null",
        "props":{"text":"before\u{0}after"},"images":{"i":{"kind":"artifact","url":names[0].0}}}});
    assert!(
        serde_json::to_string(&document)
            .unwrap()
            .contains("\\u0000")
    );
    assert!(matches!(
        store
            .publish_session_widget(
                &now(store, id).await,
                "w",
                &document,
                1,
                WriteExtras::default()
            )
            .await
            .unwrap(),
        PublishOutcome::Committed(_)
    ));
    store.purge_deleted(3).await.unwrap();
    assert!(
        artifacts.path(&names[0].1).is_some(),
        "the widget's image was collected"
    );
    assert!(
        artifacts.path(&names[1].1).is_none(),
        "the sweep stopped before pruning"
    );
}

#[tokio::test]
async fn sqlite_a_widget_the_database_cannot_cast_never_stops_collection() {
    a_widget_the_database_cannot_cast_never_stops_collection(&test_support::sqlite().await.store)
        .await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_a_widget_the_database_cannot_cast_never_stops_collection() {
    a_widget_the_database_cannot_cast_never_stops_collection(&test_support::postgres().await.store)
        .await;
}
