//! Staged HTML uploads (docs/widget-html.md §9.2) on both backends: chunk
//! rows, the admitted generation, expiry and its refunds, begin receipts and
//! the seal's validation.
use super::super::session_widgets::html_stages::{
    HTML_STAGE_CHUNKS, HTML_STAGE_TTL_MS, StageAppend, StageBegin, StageBound, StageOwner,
    StageSeal, StagedClaim, wall_clock_ms,
};
use super::super::session_widgets::{PublishOutcome, WriteExtras};
use super::{Store, session, test_support};
use crate::store::StorageBackend;
use serde_json::json;

fn owner(id: &str, generation: i64) -> StageOwner<'_> {
    StageOwner {
        session_id: id,
        grant_id: "grant",
        generation,
    }
}

#[expect(
    clippy::unnecessary_wraps,
    reason = "the byte charge's signature: this one never refuses"
)]
fn free(_: i64) -> Result<(), ()> {
    Ok(())
}

fn sha(bytes: &[u8]) -> String {
    use sha2::{Digest as _, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

async fn count(store: &Store, sql: &str) -> i64 {
    match &store.backend {
        StorageBackend::Postgres(db) => sqlx::query_scalar(sql).fetch_one(&db.pool).await.unwrap(),
        StorageBackend::Sqlite(db) => sqlx::query_scalar(sql).fetch_one(&db.pool).await.unwrap(),
    }
}

async fn execute(store: &Store, sql: &str) {
    match &store.backend {
        StorageBackend::Postgres(db) => {
            sqlx::query(sql).execute(&db.pool).await.unwrap();
        }
        StorageBackend::Sqlite(db) => {
            sqlx::query(sql).execute(&db.pool).await.unwrap();
        }
    }
}

async fn begun(store: &Store, owner: StageOwner<'_>, operation: &str, now: i64) -> String {
    match store
        .begin_html_stage(owner, operation, &move || now)
        .await
        .unwrap()
    {
        StageBegin::Begun { staged_id, .. } => staged_id,
        other => panic!("not begun: {other:?}"),
    }
}

/// Clear deletes the session's staged HTML uploads and their chunks with
/// its transcript, and staged bytes count toward the Controller-wide bound.
async fn clear_deletes_staged_uploads(store: &Store) {
    let id = "widget-clear-stages";
    store.insert_session(&session(id)).await.unwrap();
    let staged = begun(store, owner(id, 0), "op", 1).await;
    let base = store.total_html_bytes().await.unwrap();
    assert_eq!(
        store
            .append_html_stage(
                owner(id, 0),
                &staged,
                0,
                b"0123456789",
                i64::MAX,
                &|| 1,
                free
            )
            .await
            .unwrap(),
        StageAppend::Appended { bytes: 10 }
    );
    assert_eq!(store.total_html_bytes().await.unwrap(), base + 10);
    assert_eq!(
        store
            .append_html_stage(owner(id, 0), &staged, 10, b"x", base + 10, &|| 1, free)
            .await
            .unwrap(),
        StageAppend::Limit(StageBound::Controller)
    );
    store.clear_events(id, 0).await.unwrap();
    assert_eq!(store.total_html_bytes().await.unwrap(), base);
    assert_eq!(
        count(
            store,
            "SELECT COUNT(*) FROM session_widget_html_stage_chunks WHERE session_id = 'widget-clear-stages'"
        )
        .await,
        0
    );
    assert_eq!(
        store
            .append_html_stage(owner(id, 1), &staged, 10, b"x", i64::MAX, &|| 1, free)
            .await
            .unwrap(),
        StageAppend::Unknown
    );
}

/// Fails any update of upload bytes: an append that rewrote what an
/// upload holds would error instead of succeeding.
async fn refuse_rewrites(store: &Store) {
    match &store.backend {
        StorageBackend::Postgres(_) => {
            execute(
                store,
                "CREATE OR REPLACE FUNCTION refuse_stage_rewrite() RETURNS trigger LANGUAGE plpgsql \
                 AS $$ BEGIN RAISE EXCEPTION 'staged bytes rewritten'; END $$",
            )
            .await;
            execute(
                store,
                "CREATE TRIGGER refuse_stage_rewrite BEFORE UPDATE OF content ON session_widget_html_stages \
                 FOR EACH ROW EXECUTE FUNCTION refuse_stage_rewrite()",
            )
            .await;
            execute(
                store,
                "CREATE TRIGGER refuse_chunk_rewrite BEFORE UPDATE ON session_widget_html_stage_chunks \
                 FOR EACH ROW EXECUTE FUNCTION refuse_stage_rewrite()",
            )
            .await;
        }
        StorageBackend::Sqlite(_) => {
            execute(
                store,
                "CREATE TRIGGER refuse_stage_rewrite BEFORE UPDATE OF content ON session_widget_html_stages \
                 BEGIN SELECT RAISE(ABORT, 'staged bytes rewritten'); END",
            )
            .await;
            execute(
                store,
                "CREATE TRIGGER refuse_chunk_rewrite BEFORE UPDATE ON session_widget_html_stage_chunks \
                 BEGIN SELECT RAISE(ABORT, 'staged bytes rewritten'); END",
            )
            .await;
        }
    }
}

/// An append inserts its chunk as a row of its own and never reads or
/// rewrites what the upload holds (a trigger refuses any rewrite); an
/// upload holds at most `HTML_STAGE_CHUNKS` chunks; seal assembles them in
/// order.
async fn appends_insert_chunks_and_never_rewrite_the_upload(store: &Store) {
    let id = "widget-stage-chunks";
    store.insert_session(&session(id)).await.unwrap();
    refuse_rewrites(store).await;
    let staged = begun(store, owner(id, 0), "op", 1).await;
    let mut body = b"<!doctype html>".to_vec();
    assert!(matches!(
        store
            .append_html_stage(owner(id, 0), &staged, 0, &body, i64::MAX, &|| 1, free)
            .await
            .unwrap(),
        StageAppend::Appended { .. }
    ));
    for index in 1..HTML_STAGE_CHUNKS {
        let offset = i64::try_from(body.len()).unwrap();
        let chunk = [b'a' + u8::try_from(index % 26).unwrap()];
        assert_eq!(
            store
                .append_html_stage(owner(id, 0), &staged, offset, &chunk, i64::MAX, &|| 1, free)
                .await
                .unwrap(),
            StageAppend::Appended { bytes: offset + 1 }
        );
        body.extend_from_slice(&chunk);
    }
    let chunks = count(
        store,
        "SELECT COUNT(*) FROM session_widget_html_stage_chunks WHERE session_id = 'widget-stage-chunks'",
    )
    .await;
    assert_eq!(chunks, HTML_STAGE_CHUNKS);
    let offset = i64::try_from(body.len()).unwrap();
    assert_eq!(
        store
            .append_html_stage(owner(id, 0), &staged, offset, b"z", i64::MAX, &|| 1, free)
            .await
            .unwrap(),
        StageAppend::Limit(StageBound::Chunks)
    );
    let sealed = store
        .seal_html_stage(
            owner(id, 0),
            &staged,
            offset,
            &sha(&body),
            &|| 1,
            |_| Ok(()),
        )
        .await
        .unwrap();
    assert_eq!(sealed, StageSeal::Sealed { content: body });
}

/// A step admitted before a Clear that committed since is refused as
/// cleared in its own transaction and stages nothing.
async fn steps_admitted_before_a_clear_stage_nothing(store: &Store) {
    let id = "widget-stage-admitted";
    store.insert_session(&session(id)).await.unwrap();
    let staged = begun(store, owner(id, 0), "op-before", 1).await;
    store.clear_events(id, 0).await.unwrap();
    assert_eq!(
        store
            .begin_html_stage(owner(id, 0), "op-after", &|| 1)
            .await
            .unwrap(),
        StageBegin::Cleared
    );
    assert_eq!(
        store
            .append_html_stage(owner(id, 0), &staged, 0, b"x", i64::MAX, &|| 1, free)
            .await
            .unwrap(),
        StageAppend::Cleared
    );
    assert_eq!(
        store
            .seal_html_stage(owner(id, 0), &staged, 0, &sha(b""), &|| 1, |_| Ok(()))
            .await
            .unwrap(),
        StageSeal::Cleared
    );
    assert_eq!(
        count(
            store,
            "SELECT COUNT(*) FROM session_widget_html_stages WHERE session_id = 'widget-stage-admitted'"
        )
        .await,
        0
    );
}

/// Expiry is judged with the clock read at the locked row: a step or a
/// publish whose request time predates the expiry, but which reaches the
/// row after it, finds the upload gone.
async fn expiry_is_judged_at_the_locked_row(store: &Store) {
    let id = "widget-stage-clock";
    store.insert_session(&session(id)).await.unwrap();
    let begun_at = wall_clock_ms() - HTML_STAGE_TTL_MS - 1_000;
    let staged = begun(store, owner(id, 0), "op", begun_at).await;
    let body = b"<!doctype html><p>late</p>";
    store
        .append_html_stage(owner(id, 0), &staged, 0, body, i64::MAX, &|| begun_at, free)
        .await
        .unwrap();
    assert!(matches!(
        store
            .seal_html_stage(owner(id, 0), &staged, 26, &sha(body), &|| begun_at, |_| Ok(
                ()
            ))
            .await
            .unwrap(),
        StageSeal::Sealed { .. }
    ));
    // An append that reads the clock at its row sees the upload expired.
    let expired = begun_at + HTML_STAGE_TTL_MS;
    assert_eq!(
        store
            .append_html_stage(owner(id, 0), &staged, 26, b"x", i64::MAX, &|| expired, free)
            .await
            .unwrap(),
        StageAppend::Unknown
    );
    // A publish stamped with its stale request time still finds the upload
    // expired at the consuming delete.
    let claim = StagedClaim {
        staged_id: staged,
        grant_id: "grant".to_owned(),
        sha256: sha(body),
    };
    let document = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"html_app","id":"p",
        "title":"P","fallback":"f","html":{"sha256":sha(body),"bytes":body.len(),"version":1}}});
    assert_eq!(
        store
            .publish_session_widget(
                &store.widget_write_now(id).await.unwrap(),
                "w",
                &document,
                begun_at,
                WriteExtras {
                    staged: Some(&claim),
                    ..Default::default()
                },
            )
            .await
            .unwrap(),
        PublishOutcome::StagedGone
    );
}

/// The one expiry path deletes expired uploads with their chunks, chunks a
/// predecessor's Clear left without an upload and expired receipts, and
/// returns each session's freed bytes.
async fn expiry_returns_each_sessions_bytes(store: &Store) {
    let ids = ["widget-stage-exp-a", "widget-stage-exp-b"];
    for id in ids {
        store.insert_session(&session(id)).await.unwrap();
        for (operation, bytes) in [("one", 3_usize), ("two", 4)] {
            let staged = begun(store, owner(id, 0), operation, 1).await;
            store
                .append_html_stage(
                    owner(id, 0),
                    &staged,
                    0,
                    &vec![b'x'; bytes],
                    i64::MAX,
                    &|| 1,
                    free,
                )
                .await
                .unwrap();
        }
    }
    let live = begun(store, owner(ids[0], 0), "live", 2).await;
    // A predecessor's Clear deletes upload rows only.
    execute(
        store,
        "INSERT INTO session_widget_html_stage_chunks (session_id, staged_id, chunk_offset, content) \
         VALUES ('widget-stage-exp-b', 'stg-00000000000000000000000000000000', 0, 'x')",
    )
    .await;
    let mut freed = store
        .expire_html_stages(1 + HTML_STAGE_TTL_MS)
        .await
        .unwrap();
    freed.sort();
    assert_eq!(freed, vec![(ids[0].to_owned(), 7), (ids[1].to_owned(), 7)]);
    let chunks = count(store, "SELECT COUNT(*) FROM session_widget_html_stage_chunks WHERE session_id LIKE 'widget-stage-exp-%'").await;
    assert_eq!(chunks, 0);
    let receipts = count(store, "SELECT COUNT(*) FROM session_widget_html_stage_begins WHERE session_id LIKE 'widget-stage-exp-%'").await;
    assert_eq!(receipts, 1, "only the live upload's receipt stays");
    assert!(matches!(
        store
            .begin_html_stage(owner(ids[0], 0), "live", &|| 2)
            .await
            .unwrap(),
        StageBegin::Existing { staged_id, .. } if staged_id == live
    ));
}

/// A seal checks the bytes before it sets the seal marker: bytes that are
/// not a source are deleted, chunks included, in the seal's transaction
/// and never sealed.
async fn invalid_seals_delete_the_upload_in_their_transaction(store: &Store) {
    let id = "widget-stage-invalid";
    store.insert_session(&session(id)).await.unwrap();
    let staged = begun(store, owner(id, 0), "op", 1).await;
    store
        .append_html_stage(
            owner(id, 0),
            &staged,
            0,
            b"<p>no doctype</p>",
            i64::MAX,
            &|| 1,
            free,
        )
        .await
        .unwrap();
    let mut seen = None;
    assert_eq!(
        store
            .seal_html_stage(
                owner(id, 0),
                &staged,
                17,
                &sha(b"<p>no doctype</p>"),
                &|| 1,
                |bytes| {
                    seen = Some(bytes.to_vec());
                    Err("the document must start with <!doctype html>".to_owned())
                }
            )
            .await
            .unwrap(),
        StageSeal::Invalid {
            message: "the document must start with <!doctype html>".to_owned(),
            bytes: 17
        }
    );
    assert_eq!(seen.as_deref(), Some(b"<p>no doctype</p>".as_slice()));
    for table in [
        "session_widget_html_stages",
        "session_widget_html_stage_chunks",
    ] {
        let rows = count(
            store,
            &format!("SELECT COUNT(*) FROM {table} WHERE session_id = 'widget-stage-invalid'"),
        )
        .await;
        assert_eq!(rows, 0, "{table}");
    }
}

/// A retried append the upload already holds is answered without calling
/// the byte charge; an append that adds data calls it once, under the
/// upload's lock, and its refusal stores nothing.
async fn only_appends_that_add_data_are_charged(store: &Store) {
    let id = "widget-stage-charge";
    store.insert_session(&session(id)).await.unwrap();
    let staged = begun(store, owner(id, 0), "op", 1).await;
    let charged = std::sync::atomic::AtomicI64::new(0);
    let charge = |bytes: i64| -> Result<(), &'static str> {
        charged.fetch_add(bytes, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    };
    for _ in 0..2 {
        store
            .append_html_stage(owner(id, 0), &staged, 0, b"abc", i64::MAX, &|| 1, charge)
            .await
            .unwrap();
    }
    assert_eq!(charged.load(std::sync::atomic::Ordering::SeqCst), 3);
    assert_eq!(
        store
            .append_html_stage(owner(id, 0), &staged, 3, b"d", i64::MAX, &|| 1, |_| Err(
                "empty"
            ))
            .await
            .unwrap(),
        StageAppend::Charge("empty")
    );
    assert_eq!(
        store
            .append_html_stage(owner(id, 0), &staged, 3, b"d", i64::MAX, &|| 1, free)
            .await
            .unwrap(),
        StageAppend::Appended { bytes: 4 }
    );
}

#[tokio::test]
async fn sqlite_clear_deletes_staged_uploads() {
    clear_deletes_staged_uploads(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_clear_deletes_staged_uploads() {
    clear_deletes_staged_uploads(&test_support::postgres().await.store).await;
}

#[tokio::test]
async fn sqlite_appends_insert_chunks_and_never_rewrite_the_upload() {
    appends_insert_chunks_and_never_rewrite_the_upload(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_appends_insert_chunks_and_never_rewrite_the_upload() {
    appends_insert_chunks_and_never_rewrite_the_upload(&test_support::postgres().await.store).await;
}

#[tokio::test]
async fn sqlite_steps_admitted_before_a_clear_stage_nothing() {
    steps_admitted_before_a_clear_stage_nothing(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_steps_admitted_before_a_clear_stage_nothing() {
    steps_admitted_before_a_clear_stage_nothing(&test_support::postgres().await.store).await;
}

#[tokio::test]
async fn sqlite_expiry_is_judged_at_the_locked_row() {
    expiry_is_judged_at_the_locked_row(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_expiry_is_judged_at_the_locked_row() {
    expiry_is_judged_at_the_locked_row(&test_support::postgres().await.store).await;
}

#[tokio::test]
async fn sqlite_expiry_returns_each_sessions_bytes() {
    expiry_returns_each_sessions_bytes(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_expiry_returns_each_sessions_bytes() {
    expiry_returns_each_sessions_bytes(&test_support::postgres().await.store).await;
}

#[tokio::test]
async fn sqlite_invalid_seals_delete_the_upload_in_their_transaction() {
    invalid_seals_delete_the_upload_in_their_transaction(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_invalid_seals_delete_the_upload_in_their_transaction() {
    invalid_seals_delete_the_upload_in_their_transaction(&test_support::postgres().await.store)
        .await;
}

#[tokio::test]
async fn sqlite_only_appends_that_add_data_are_charged() {
    only_appends_that_add_data_are_charged(&test_support::sqlite().await.store).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_only_appends_that_add_data_are_charged() {
    only_appends_that_add_data_are_charged(&test_support::postgres().await.store).await;
}
