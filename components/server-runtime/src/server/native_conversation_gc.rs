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
                // Machine explicitly proved nothing was unlinked; release claim
                // back to `pending` so writers are unblocked until the next try.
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
