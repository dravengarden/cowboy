//! Regression tests for Phase 0A native conversation GC:
//! H1 (soft delete retention & uninstall protection; hard delete eligibility),
//! H4 (transactional `'purging'` claim & reference-writer participation),
//! H8 (unbackfilled legacy `cowboy_subagent` events in `events`),
//! M17 (non-terminal `'deferred'` rows & explicit rearm on reference release),
//! M18 (root UUID ownership tracking across context renewal),
//! M19 (staging `session_fork:` settings before destination session creation).

use super::*;
use crate::agent_model::{Event, Status};
use crate::model::{Envelope, SessionMeta};
use crate::provider_account::ProviderAccountId;
use crate::store::session_metadata::{NullableFieldUpdate, SessionMetadataBatchEntry};
use crate::transcript_anchors::AnchorWrite;

async fn test_sqlite_store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("store.sqlite");
    let url = format!("sqlite://{}?mode=rwc", db.display());
    let store = Store::connect(&url, dir.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    (dir, store)
}

fn agy_session(id: &str, account: &ProviderAccountId) -> SessionMeta {
    SessionMeta {
        id: id.to_owned(),
        provider: "antigravity".to_owned(),
        provider_account_id: account.clone(),
        machine_id: "hawk".to_owned(),
        status: Status::Exited,
        ..crate::store::fixtures::session(id)
    }
}

#[tokio::test]
async fn h1_soft_delete_retains_conversation_until_hard_purge_and_uninstall_completes() {
    let (_dir, store) = test_sqlite_store().await;
    let account: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let root_uuid = uuid::Uuid::new_v4().to_string();
    let child_uuid = uuid::Uuid::new_v4().to_string();

    store
        .insert_session(&agy_session("sess-h1", &account))
        .await
        .unwrap();
    store
        .update_agent_session_id("sess-h1", Some(&root_uuid))
        .await
        .unwrap();
    store
        .upsert_subagent_events(&[crate::store::subagent_events::ObservedRow {
            session_id: "sess-h1".to_owned(),
            child_id: child_uuid.clone(),
            seq: 1,
            ts_ms: 1000,
            worker_epoch: "epoch-1".to_owned(),
            runtime_seq: 1,
            payload: serde_json::json!({"sessionUpdate": "cowboy_subagent"}),
        }])
        .await
        .unwrap();

    // Soft deletion must NOT enqueue purge work, and reference checks MUST retain
    // the recoverable soft-deleted session during the retention window.
    store.delete_session("sess-h1").await.unwrap();
    assert!(
        store
            .list_due_native_conversation_purges(i64::MAX, 32)
            .await
            .unwrap()
            .is_empty(),
        "soft delete must not enqueue native conversation purges"
    );
    assert_eq!(
        store
            .check_native_conversation_references(
                "hawk",
                "antigravity",
                account.as_str(),
                "sess-h1",
                &root_uuid,
            )
            .await
            .unwrap(),
        NativeConversationReferenceState::RetainedByLiveSession
    );
    assert_eq!(
        store
            .check_native_conversation_references(
                "hawk",
                "antigravity",
                account.as_str(),
                "sess-h1",
                &child_uuid,
            )
            .await
            .unwrap(),
        NativeConversationReferenceState::RetainedByLiveSession
    );

    // Still inside retention window: purge_deleted(3) removes nothing and enqueues nothing.
    assert_eq!(store.purge_deleted(3).await.unwrap(), 0);
    assert!(
        store
            .list_due_native_conversation_purges(i64::MAX, 32)
            .await
            .unwrap()
            .is_empty()
    );

    // Hard deletion past retention enqueues BOTH root and subagent, and marks unreferenced.
    assert_eq!(store.purge_deleted(-1).await.unwrap(), 1);
    let due = store
        .list_due_native_conversation_purges(i64::MAX, 32)
        .await
        .unwrap();
    let ids: BTreeSet<_> = due
        .iter()
        .map(|r| r.native_conversation_id.as_str())
        .collect();
    assert_eq!(
        ids,
        BTreeSet::from([root_uuid.as_str(), child_uuid.as_str()])
    );
    assert_eq!(
        store
            .check_native_conversation_references(
                "hawk",
                "antigravity",
                account.as_str(),
                "sess-h1",
                &root_uuid,
            )
            .await
            .unwrap(),
        NativeConversationReferenceState::Unreferenced
    );
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn h4_transactional_purging_claim_blocks_reference_writers_until_reconciled() {
    let (_dir, store) = test_sqlite_store().await;
    let account: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let target_uuid = uuid::Uuid::new_v4().to_string();

    store
        .insert_session(&agy_session("sess-gone", &account))
        .await
        .unwrap();
    store
        .update_agent_session_id("sess-gone", Some(&target_uuid))
        .await
        .unwrap();
    store.delete_session("sess-gone").await.unwrap();
    assert_eq!(store.purge_deleted(-1).await.unwrap(), 1);

    let due = store
        .list_due_native_conversation_purges(i64::MAX, 32)
        .await
        .unwrap();
    assert_eq!(due.len(), 1);
    let op_id = due[0].operation_id.clone();

    let now = Utc::now().timestamp_millis();
    let claim = store
        .claim_native_conversation_purge(&op_id, now, PURGE_CLAIM_LEASE_MS)
        .await
        .unwrap();
    assert!(matches!(claim, NativeConversationPurgeClaim::Claimed(_)));

    // Surviving session cannot acquire the claimed UUID via ANY reference writer!
    store
        .insert_session(&agy_session("sess-live", &account))
        .await
        .unwrap();
    assert!(
        store
            .update_agent_session_id("sess-live", Some(&target_uuid))
            .await
            .is_err(),
        "update_agent_session_id must reject UUID claimed for purge"
    );
    assert!(
        store
            .apply_session_metadata_batch(&[SessionMetadataBatchEntry {
                session_id: "sess-live".to_owned(),
                agent_session_id: NullableFieldUpdate::Set(Some(target_uuid.clone())),
                ..SessionMetadataBatchEntry::default()
            }])
            .await
            .is_err(),
        "apply_session_metadata_batch must reject UUID claimed for purge"
    );
    assert!(
        store
            .upsert_subagent_events(&[crate::store::subagent_events::ObservedRow {
                session_id: "sess-live".to_owned(),
                child_id: target_uuid.clone(),
                seq: 1,
                ts_ms: now,
                worker_epoch: "ep-1".to_owned(),
                runtime_seq: 1,
                payload: serde_json::json!({"sessionUpdate": "cowboy_subagent"}),
            }])
            .await
            .is_err(),
        "upsert_subagent_events must reject UUID claimed for purge"
    );
    assert!(
        store
            .upsert_event_batch_with_anchors(
                &[Envelope {
                    session_id: "sess-live".to_owned(),
                    seq: 1,
                    cmid: None,
                    event: Event::Update {
                        update: serde_json::json!({
                            "sessionUpdate": "cowboy_subagent",
                            "sessionId": target_uuid,
                        }),
                    },
                }],
                &std::collections::HashMap::new(),
                &[AnchorWrite {
                    session_id: "sess-live".to_owned(),
                    key: format!("subagent:{target_uuid}"),
                    seq: 1,
                    rebase: false,
                }],
                &[],
            )
            .await
            .is_err(),
        "upsert_event_batch_with_anchors must reject UUID claimed for purge"
    );
    assert!(
        store
            .put_setting(
                "session_fork:sess-dest-staging",
                &serde_json::json!({
                    "source_session_id": "sess-live",
                    "source_agent_session_id": target_uuid,
                    "operation": "op-fork",
                    "state": "staging",
                }),
            )
            .await
            .is_err(),
        "staging fork setting must reject UUID claimed for purge"
    );

    // After lease expiry without Machine confirmation, the claim remains `'purging'`
    // and is surfaced by `list_due_native_conversation_purges` for reconciliation.
    let after_lease = now + PURGE_CLAIM_LEASE_MS + 1;
    let expired = store
        .list_due_native_conversation_purges(after_lease, 32)
        .await
        .unwrap();
    assert_eq!(expired.len(), 1);
    assert_eq!(expired[0].state, "purging");

    // Once Machine reports `Busy` and releases claim to `pending`, writers work again.
    store
        .release_purge_claim_to_pending(&op_id, after_lease + 60_000, Some("busy"), after_lease)
        .await
        .unwrap();
    store
        .update_agent_session_id("sess-live", Some(&target_uuid))
        .await
        .unwrap();
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn h8_m17_m18_m19_legacy_events_staging_forks_context_renewal_and_rearm() {
    let (_dir, store) = test_sqlite_store().await;
    let account: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let root_a = uuid::Uuid::new_v4().to_string();
    let root_b = uuid::Uuid::new_v4().to_string();
    let legacy_child = uuid::Uuid::new_v4().to_string();
    let staged_uuid = uuid::Uuid::new_v4().to_string();

    // H8: Surviving session has legacy `cowboy_subagent` in canonical `events`
    // with NO `subagent_events` and NO `transcript_anchors` backfill sentinel.
    store
        .insert_session(&agy_session("sess-legacy", &account))
        .await
        .unwrap();
    store
        .upsert_event_batch_with_anchors(
            &[Envelope {
                session_id: "sess-legacy".to_owned(),
                seq: 1,
                cmid: None,
                event: Event::Update {
                    update: serde_json::json!({
                        "sessionUpdate": "cowboy_subagent",
                        "sessionId": legacy_child,
                    }),
                },
            }],
            &std::collections::HashMap::new(),
            &[],
            &[],
        )
        .await
        .unwrap();
    assert_eq!(
        store
            .check_native_conversation_references(
                "hawk",
                "antigravity",
                account.as_str(),
                "sess-other",
                &legacy_child,
            )
            .await
            .unwrap(),
        NativeConversationReferenceState::RetainedByLiveSession,
        "H8: legacy unbackfilled cowboy_subagent event must retain child UUID"
    );

    // M19: Staging fork setting written BEFORE destination session exists must retain!
    store
        .insert_session(&agy_session("sess-fork-src", &account))
        .await
        .unwrap();
    store
        .put_setting(
            "session_fork:sess-not-created-yet",
            &serde_json::json!({
                "source_session_id": "sess-fork-src",
                "source_agent_session_id": staged_uuid,
                "operation": "op-stage",
                "state": "staging",
            }),
        )
        .await
        .unwrap();
    assert_eq!(
        store
            .check_native_conversation_references(
                "hawk",
                "antigravity",
                account.as_str(),
                "sess-del",
                &staged_uuid,
            )
            .await
            .unwrap(),
        NativeConversationReferenceState::RetainedByLiveSession,
        "M19: staging fork without destination row must retain source UUID"
    );

    // M18 + M17: Context renewal A -> B enqueues A; another session holding A defers
    // it (NOT terminal), and when that second session switches away, A is immediately
    // rearmed back to due `pending`!
    store
        .insert_session(&agy_session("sess-renew", &account))
        .await
        .unwrap();
    store
        .insert_session(&agy_session("sess-holder", &account))
        .await
        .unwrap();
    store
        .update_agent_session_id("sess-renew", Some(&root_a))
        .await
        .unwrap();
    store
        .update_agent_session_id("sess-holder", Some(&root_a))
        .await
        .unwrap();

    // Context renewal moves sess-renew from A to B -> enqueues A!
    store
        .update_agent_session_id("sess-renew", Some(&root_b))
        .await
        .unwrap();
    let due = store
        .list_due_native_conversation_purges(i64::MAX, 32)
        .await
        .unwrap();
    let op_a = due
        .iter()
        .find(|r| r.native_conversation_id == root_a)
        .expect("M18: replaced root A must be enqueued on context renewal")
        .operation_id
        .clone();

    // Claiming A sees sess-holder still owns A -> transitions to non-terminal `'deferred'`.
    let claim_now = Utc::now().timestamp_millis() + 1_000;
    let claim1 = store
        .claim_native_conversation_purge(&op_a, claim_now, PURGE_CLAIM_LEASE_MS)
        .await
        .unwrap();
    assert!(matches!(
        claim1,
        NativeConversationPurgeClaim::Deferred {
            state: NativeConversationReferenceState::RetainedByLiveSession,
            ..
        }
    ));
    // Deferred rows are NEVER pruned by `prune_settled_native_conversation_purges`.
    assert_eq!(
        store
            .prune_settled_native_conversation_purges(0)
            .await
            .unwrap(),
        0
    );
    // Deferred row is still eligible once DEFERRED_RECHECK_MS elapses.
    assert!(
        store
            .list_due_native_conversation_purges(claim_now + DEFERRED_RECHECK_MS + 1, 32)
            .await
            .unwrap()
            .iter()
            .any(|r| r.operation_id == op_a && r.state == "deferred")
    );

    // M17: When sess-holder releases A (clear/renew), op_a is IMMEDIATELY rearmed to `pending`!
    store
        .update_agent_session_id("sess-holder", None)
        .await
        .unwrap();
    let rearmed = store
        .list_due_native_conversation_purges(Utc::now().timestamp_millis() + 1_000, 32)
        .await
        .unwrap();
    assert!(
        rearmed
            .iter()
            .any(|r| r.operation_id == op_a && r.state == "pending"),
        "M17: releasing last reference must immediately rearm deferred purge to pending"
    );
    let claim2 = store
        .claim_native_conversation_purge(
            &op_a,
            Utc::now().timestamp_millis() + 1_000,
            PURGE_CLAIM_LEASE_MS,
        )
        .await
        .unwrap();
    assert!(matches!(claim2, NativeConversationPurgeClaim::Claimed(_)));
}
