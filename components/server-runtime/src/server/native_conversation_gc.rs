//! Controller-authoritative background garbage collector for hard-deleted or
//! context-renewed native conversation artifacts (starting with Antigravity
//! shared-home DBs, brain directories, and annotations).
//!
//! Reads the durable `native_conversation_purges` outbox, transactionally
//! claims each unreferenced UUID (`state = 'purging'`) so reference writers
//! cannot attach it mid-purge, re-verifies in-memory `Hub` state before the
//! first dispatch, and reconciles the exact Machine outcome before releasing
//! or settling the claim.

use super::*;
use crate::provider_account::{
    NativeConversationPurgeOutcome, NativeConversationPurgeRequest, ProviderAccountId,
};
use crate::store::native_conversation_purges::{
    DEFERRED_RECHECK_MS, NativeConversationPurgeClaim, NativeConversationPurgeRecord,
    PURGE_CLAIM_LEASE_MS,
};

const STARTUP_DELAY: std::time::Duration = std::time::Duration::from_secs(10);
const SWEEP_INTERVAL: std::time::Duration = std::time::Duration::from_secs(60);
const BATCH_LIMIT: i64 = 32;
const BASE_BACKOFF_MS: i64 = 30_000;
const MAX_BACKOFF_MS: i64 = 15 * 60 * 1_000;

static WAKE: std::sync::LazyLock<tokio::sync::Notify> = std::sync::LazyLock::new(Default::default);

/// Wake the sweeper after hard-deletion (`purge_deleted`) commits so reclaimed
/// native artifacts are collected promptly once account writers quiesce.
pub fn nudge() {
    WAKE.notify_one();
}

fn backoff_ms(attempts: i32) -> i64 {
    let shift = u32::try_from(attempts.clamp(0, 6)).unwrap_or(0);
    BASE_BACKOFF_MS
        .saturating_mul(1_i64 << shift)
        .min(MAX_BACKOFF_MS)
}

fn hub_has_live_reference(hub: &Hub, record: &NativeConversationPurgeRecord) -> bool {
    for meta in hub.session_list() {
        if meta.machine_id != record.machine_id
            || meta.provider != record.provider_id
            || meta.provider_account_id.as_str() != record.account_id
        {
            continue;
        }
        if meta.agent_session_id.as_deref() == Some(record.native_conversation_id.as_str()) {
            return true;
        }
        if hub
            .pending_native_fork(&meta.id)
            .is_some_and(|fork| fork.agent_session_id == record.native_conversation_id)
        {
            return true;
        }
        if hub.subagent_observations(&meta.id).is_some_and(|obs| {
            obs.items.iter().any(|(_, update)| {
                update.get("sessionId").and_then(serde_json::Value::as_str)
                    == Some(record.native_conversation_id.as_str())
            })
        }) {
            return true;
        }
    }
    false
}

/// Process one bounded batch of due `native_conversation_purges` rows.
pub async fn sweep_once(state: &Arc<AppState>) {
    let Some(store) = &state.store else {
        return;
    };
    let now = chrono::Utc::now().timestamp_millis();
    let due = match store
        .list_due_native_conversation_purges(now, BATCH_LIMIT)
        .await
    {
        Ok(rows) => rows,
        Err(error) => {
            tracing::warn!(%error, "listing due native conversation purges failed");
            return;
        }
    };
    for record in due {
        process_record(state, store, &record).await;
    }
}

async fn process_record(
    state: &Arc<AppState>,
    store: &Store,
    record: &NativeConversationPurgeRecord,
) {
    let now = chrono::Utc::now().timestamp_millis();
    let recovering_claim = record.state == "purging";
    if !recovering_claim && hub_has_live_reference(&state.hub, record) {
        let _ = store
            .defer_native_conversation_purge(
                &record.operation_id,
                now.saturating_add(DEFERRED_RECHECK_MS),
                Some("referenced by live hub session"),
                now,
            )
            .await;
        return;
    }

    let claimed = match store
        .claim_native_conversation_purge(&record.operation_id, now, PURGE_CLAIM_LEASE_MS)
        .await
    {
        Ok(NativeConversationPurgeClaim::Claimed(claimed)) => claimed,
        Ok(
            NativeConversationPurgeClaim::Deferred { .. }
            | NativeConversationPurgeClaim::AlreadyClaimedOrSettled,
        ) => return,
        Err(error) => {
            tracing::warn!(
                operation = %record.operation_id,
                %error,
                "failed claiming native conversation purge"
            );
            let next = now.saturating_add(backoff_ms(record.attempts));
            if recovering_claim {
                let _ = store
                    .keep_purge_claim_with_backoff(
                        &record.operation_id,
                        next,
                        Some("claim lease extension error"),
                        now,
                    )
                    .await;
            } else {
                let _ = store
                    .reschedule_native_conversation_purge(
                        &record.operation_id,
                        next,
                        Some("claim error"),
                        now,
                    )
                    .await;
            }
            return;
        }
    };

    // Re-check in-memory Hub state on a fresh claim before the first Machine
    // dispatch so an un-flushed Hub reference aborts cleanly without ever
    // asking the Machine to unlink.
    if !recovering_claim && hub_has_live_reference(&state.hub, &claimed) {
        let _ = store
            .release_undispatched_claim_to_deferred(
                &claimed.operation_id,
                now.saturating_add(DEFERRED_RECHECK_MS),
                Some("referenced by live hub session before dispatch"),
                now,
            )
            .await;
        return;
    }

    let Ok(account_id) = ProviderAccountId::try_from(claimed.account_id.clone()) else {
        let _ = store
            .release_undispatched_claim_to_deferred(
                &claimed.operation_id,
                now.saturating_add(DEFERRED_RECHECK_MS),
                Some("invalid account_id"),
                now,
            )
            .await;
        return;
    };
    let request = NativeConversationPurgeRequest {
        operation_id: claimed.operation_id.clone(),
        provider_id: claimed.provider_id.clone(),
        account_id,
        source_session_id: claimed.source_session_id.clone(),
        native_conversation_id: claimed.native_conversation_id.clone(),
    };
    let outcome = state
        .machine_control
        .purge_native_conversation(&claimed.machine_id, &request)
        .await;
    apply_purge_result(store, &claimed, outcome, now).await;
}

async fn apply_purge_result(
    store: &crate::store::Store,
    record: &NativeConversationPurgeRecord,
    result: Result<crate::provider_account::NativeConversationPurgeObservation, String>,
    now: i64,
) {
    match result {
        Ok(observation) => match observation.outcome {
            NativeConversationPurgeOutcome::Purged => {
                tracing::info!(
                    operation = %record.operation_id,
                    machine = %record.machine_id,
                    native_id = %record.native_conversation_id,
                    "purged deleted native conversation artifacts"
                );
                let _ = store
                    .settle_native_conversation_purge(
                        &record.operation_id,
                        "completed",
                        observation.detail.as_deref(),
                        now,
                    )
                    .await;
            }
            NativeConversationPurgeOutcome::Busy => {
                // Machine verified by operation ID (absent durable `started`
                // journal) that this operation never began unlinking; release
                // the claim back to `pending` so writers are unblocked until
                // the next retry.
                let next = now.saturating_add(backoff_ms(record.attempts));
                let _ = store
                    .release_purge_claim_to_pending(
                        &record.operation_id,
                        next,
                        observation.detail.as_deref(),
                        now,
                    )
                    .await;
            }
            NativeConversationPurgeOutcome::Refused => {
                tracing::warn!(
                    operation = %record.operation_id,
                    machine = %record.machine_id,
                    detail = ?observation.detail,
                    "machine refused native conversation purge; keeping claim fenced for inspection"
                );
                let next = now.saturating_add(MAX_BACKOFF_MS);
                let _ = store
                    .keep_purge_claim_with_backoff(
                        &record.operation_id,
                        next,
                        observation.detail.as_deref(),
                        now,
                    )
                    .await;
            }
        },
        Err(detail) => {
            // Transport failure / offline Machine: outcome is uncertain, so keep
            // `state = 'purging'` active until the Machine reconciles it.
            let next = now.saturating_add(backoff_ms(record.attempts));
            let _ = store
                .keep_purge_claim_with_backoff(&record.operation_id, next, Some(&detail), now)
                .await;
        }
    }
}

/// Long-running Controller loop draining `native_conversation_purges`.
pub async fn run(state: Arc<AppState>) {
    tokio::time::sleep(STARTUP_DELAY).await;
    let mut tick = tokio::time::interval(SWEEP_INTERVAL);
    loop {
        sweep_once(&state).await;
        tokio::select! {
            _ = tick.tick() => {}
            () = WAKE.notified() => {
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider_account::NativeConversationPurgeObservation;

    #[tokio::test]
    async fn apply_purge_result_keeps_claim_fenced_on_unknown_and_refused_and_releases_on_busy() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("store.sqlite");
        let store = Store::connect(
            &format!("sqlite://{}?mode=rwc", db.display()),
            dir.path().join("artifacts"),
        )
        .await
        .unwrap();
        store.migrate().await.unwrap();
        let now = chrono::Utc::now().timestamp_millis() + 1_000;
        let acct = uuid::Uuid::new_v4().to_string();
        let conv = uuid::Uuid::new_v4().to_string();
        let mut meta = super::store_writer_tests::test_session_meta("sess-gc-apply");
        meta.provider = "antigravity".into();
        meta.provider_account_id = acct.clone().try_into().unwrap();
        meta.status = crate::core::Status::Exited;
        store.insert_session(&meta).await.unwrap();
        store
            .update_agent_session_id(&meta.id, Some(&conv))
            .await
            .unwrap();
        // Release root to enqueue pending purge row.
        let conv2 = uuid::Uuid::new_v4().to_string();
        store
            .update_agent_session_id(&meta.id, Some(&conv2))
            .await
            .unwrap();
        let due = store
            .list_due_native_conversation_purges(i64::MAX, 10)
            .await
            .unwrap();
        assert_eq!(due.len(), 1);
        let op_id = due[0].operation_id.clone();

        let claim = store
            .claim_native_conversation_purge(&op_id, now, PURGE_CLAIM_LEASE_MS)
            .await
            .unwrap();
        let NativeConversationPurgeClaim::Claimed(claimed) = claim else {
            panic!("expected Claimed");
        };

        // Unknown / transport / blocking-task join failure keeps claim fenced in 'purging'.
        apply_purge_result(&store, &claimed, Err("purge task join error".into()), now).await;
        let row = store
            .list_due_native_conversation_purges(i64::MAX, 10)
            .await
            .unwrap();
        assert_eq!(row[0].state, "purging");

        // Refused also keeps claim fenced in 'purging'.
        let req = NativeConversationPurgeRequest {
            operation_id: op_id.clone(),
            provider_id: "antigravity".into(),
            account_id: acct.clone().try_into().unwrap(),
            source_session_id: meta.id.clone(),
            native_conversation_id: conv.clone(),
        };
        apply_purge_result(
            &store,
            &claimed,
            Ok(NativeConversationPurgeObservation {
                request: req.clone(),
                outcome: NativeConversationPurgeOutcome::Refused,
                detail: Some("symlink".into()),
            }),
            now,
        )
        .await;
        let row = store
            .list_due_native_conversation_purges(i64::MAX, 10)
            .await
            .unwrap();
        assert_eq!(row[0].state, "purging");

        // Busy (Machine verified op never started unlinking) releases back to 'pending'.
        apply_purge_result(
            &store,
            &claimed,
            Ok(NativeConversationPurgeObservation {
                request: req.clone(),
                outcome: NativeConversationPurgeOutcome::Busy,
                detail: Some("busy".into()),
            }),
            now,
        )
        .await;
        let row = store
            .list_due_native_conversation_purges(i64::MAX, 10)
            .await
            .unwrap();
        assert_eq!(row[0].state, "pending");

        // Re-claim and settle Purged -> completed (no longer due).
        let claim2 = store
            .claim_native_conversation_purge(
                &op_id,
                i64::MAX - PURGE_CLAIM_LEASE_MS - 1,
                PURGE_CLAIM_LEASE_MS,
            )
            .await
            .unwrap();
        let NativeConversationPurgeClaim::Claimed(claimed2) = claim2 else {
            panic!("expected Claimed");
        };
        apply_purge_result(
            &store,
            &claimed2,
            Ok(NativeConversationPurgeObservation {
                request: req,
                outcome: NativeConversationPurgeOutcome::Purged,
                detail: None,
            }),
            now,
        )
        .await;
        let due_after = store
            .list_due_native_conversation_purges(i64::MAX, 10)
            .await
            .unwrap();
        assert!(due_after.is_empty());
        meta.id.clear();
    }
}
