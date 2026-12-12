use super::*;
use crate::store::fixtures::{SqliteWriteLatch, session};
use std::time::Duration;

pub(super) fn lifetime(dir: &tempfile::TempDir) -> PersistenceLifetime {
    let plugins = crate::plugin_dir::PluginDir::open(dir.path()).unwrap();
    let mut owner = PersistenceLifetime::default();
    owner.install_lock(ControllerLock::acquire(&plugins).unwrap());
    owner
}

pub(super) const WATCHDOG: Duration = Duration::from_secs(5);

fn primary_runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
}

pub(super) async fn wal_store(dir: &tempfile::TempDir) -> Store {
    let store = Store::connect(
        &format!(
            "sqlite://{}?mode=rwc",
            dir.path().join("state.db").display()
        ),
        dir.path().join("artifacts"),
    )
    .await
    .unwrap();
    store.migrate().await.unwrap();
    store
}

fn competitor_before_primary_resumes(
    store: &Store,
    latch: &SqliteWriteLatch,
) -> (bool, std::thread::JoinHandle<()>) {
    let store = store.clone();
    let (completed, result) = std::sync::mpsc::channel();
    let competitor = std::thread::spawn(move || {
        primary_runtime()
            .block_on(store.insert_session(&session("sess-competing-writer")))
            .unwrap();
        let _ = completed.send(());
    });
    latch.release();
    // The sole primary executor thread is parked here. SQLx's driver and a
    // second application executor keep running, with the same WAL database.
    (result.recv_timeout(WATCHDOG).is_ok(), competitor)
}

#[test]
fn sqlite_wal_event_writer_releases_lock_during_primary_stall() {
    let dir = tempfile::tempdir().unwrap();
    let primary = primary_runtime();
    let latch = SqliteWriteLatch::new("sessions::upsert_event_batch");
    let (store, mut owner) = primary.block_on(async {
        let store = wal_store(&dir).await;
        store.insert_session(&session("sess-persistence-writer")).await.unwrap();
        let health = Arc::new(PersistenceHealth::default());
        let (sink, receiver) = StoreSink::channel(8, health.clone());
        let hub = Hub::with_store(Some(sink.clone()));
        assert!(sink.send(StoreWrite::AppendEvent(Envelope {
            session_id: "sess-persistence-writer".to_owned(),
            seq: 1,
            cmid: None,
            event: Event::Update { update: serde_json::json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"fixture"}}) },
        })));
        let mut owner = lifetime(&dir);
        latch.scope(owner.start_writer(store.clone(), receiver, &hub, Arc::new(RuntimeHealth::default()), health)).await.unwrap();
        tokio::time::timeout(WATCHDOG, latch.reached()).await.unwrap();
        (store, owner)
    });
    let (progress, competitor) = competitor_before_primary_resumes(&store, &latch);
    primary.block_on(async {
        owner.finish(Ok(())).await.unwrap();
        assert_eq!(
            store
                .load_restore_tail("sess-persistence-writer", 1)
                .await
                .unwrap()
                .events
                .len(),
            1
        );
    });
    competitor.join().unwrap();
    assert!(
        progress,
        "competing WAL writer must commit before the primary runtime resumes"
    );
}

pub(super) async fn pending_purge(store: &Store, session_id: &str) -> String {
    let mut meta = session(session_id);
    meta.provider = "antigravity".to_owned();
    meta.provider_account_id = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    store.insert_session(&meta).await.unwrap();
    store
        .update_agent_session_id(&meta.id, Some(&uuid::Uuid::new_v4().to_string()))
        .await
        .unwrap();
    store.delete_session(&meta.id).await.unwrap();
    assert_eq!(store.purge_deleted(0).await.unwrap(), 1);
    store
        .list_due_native_conversation_purges(i64::MAX, 16)
        .await
        .unwrap()
        .pop()
        .unwrap()
        .operation_id
}

#[test]
fn sqlite_wal_purge_claim_releases_lock_during_primary_stall() {
    use crate::store::native_conversation_purges::{
        NativeConversationPurgeClaim, PURGE_CLAIM_LEASE_MS,
    };

    let dir = tempfile::tempdir().unwrap();
    let primary = primary_runtime();
    let latch = SqliteWriteLatch::new("native_conversation_purges::claim_sqlite");
    let (store, claim, mut owner, operation) = primary.block_on(async {
        let store = wal_store(&dir).await;
        let id = pending_purge(&store, "sess-persistence-purge").await;
        let health = Arc::new(PersistenceHealth::default());
        let (sink, receiver) = StoreSink::channel(8, health.clone());
        let hub = Hub::with_store(Some(sink));
        let mut owner = lifetime(&dir);
        owner
            .start_writer(
                store.clone(),
                receiver,
                &hub,
                Arc::new(RuntimeHealth::default()),
                health,
            )
            .await
            .unwrap();
        let claims = owner.domain.as_ref().unwrap().claims();
        let claim_latch = latch.clone();
        let claim_store = store.clone();
        let operation = id.clone();
        let claim = tokio::spawn(async move {
            claim_latch
                .scope(claims.claim(
                    &claim_store,
                    &id,
                    chrono::Utc::now().timestamp_millis() + 1000,
                    PURGE_CLAIM_LEASE_MS,
                ))
                .await
        });
        tokio::time::timeout(WATCHDOG, latch.reached())
            .await
            .unwrap();
        (store, claim, owner, operation)
    });
    let (progress, competitor) = competitor_before_primary_resumes(&store, &latch);
    primary.block_on(async {
        let result = tokio::time::timeout(WATCHDOG, claim)
            .await
            .unwrap()
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(matches!(
            result,
            NativeConversationPurgeClaim::Claimed {
                recovered: false,
                ..
            }
        ));
        let later = owner
            .domain
            .as_ref()
            .unwrap()
            .claims()
            .claim(
                &store,
                &operation,
                chrono::Utc::now().timestamp_millis() + 1000,
                PURGE_CLAIM_LEASE_MS,
            )
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(
            later,
            NativeConversationPurgeClaim::AlreadyClaimedOrSettled
        ));
        owner.finish(Ok(())).await.unwrap();
    });
    competitor.join().unwrap();
    assert!(
        progress,
        "competing WAL writer must commit before the primary runtime resumes"
    );
}
