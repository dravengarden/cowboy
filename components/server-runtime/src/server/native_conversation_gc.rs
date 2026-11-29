//! Controller-authoritative background garbage collector for deleted sessions'
//! native conversation artifacts (starting with Antigravity shared-home DBs,
//! brain directories, and annotations).
//!
//! Reads the durable `native_conversation_purges` outbox, re-checks both
//! in-memory `Hub` state and durable `Store` tables (active, hibernated,
//! trashed sessions, pending/staging native forks, native subagents, and
//! non-terminal managed calls), and only then dispatches
//! `MachineCommand::PurgeNativeConversation` to the owning Machine.

use super::*;
use crate::provider_account::{
    NativeConversationPurgeOutcome, NativeConversationPurgeRequest, ProviderAccountId,
};
use crate::store::native_conversation_purges::{
    NativeConversationPurgeRecord, NativeConversationReferenceState,
};

const STARTUP_DELAY: std::time::Duration = std::time::Duration::from_secs(10);
const SWEEP_INTERVAL: std::time::Duration = std::time::Duration::from_secs(60);
const BATCH_LIMIT: i64 = 32;
const BASE_BACKOFF_MS: i64 = 30_000;
const MAX_BACKOFF_MS: i64 = 15 * 60 * 1_000;

static WAKE: std::sync::LazyLock<tokio::sync::Notify> = std::sync::LazyLock::new(Default::default);

/// Wake the sweeper after a session permanent deletion commits so reclaimed
/// artifacts are collected promptly once the worker exits.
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
    if hub_has_live_reference(&state.hub, record) {
        let _ = store
            .settle_native_conversation_purge(
                &record.operation_id,
                "retained",
                Some("referenced by live hub session"),
                now,
            )
            .await;
        return;
    }
    match store
        .check_native_conversation_references(
            &record.machine_id,
            &record.provider_id,
            &record.account_id,
            &record.source_session_id,
            &record.native_conversation_id,
        )
        .await
    {
        Ok(NativeConversationReferenceState::RetainedByLiveSession) => {
            let _ = store
                .settle_native_conversation_purge(
                    &record.operation_id,
                    "retained",
                    Some("referenced by surviving session, subagent, or fork"),
                    now,
                )
                .await;
            return;
        }
        Ok(NativeConversationReferenceState::ActiveManagedCall) => {
            let next = now.saturating_add(backoff_ms(record.attempts));
            let _ = store
                .reschedule_native_conversation_purge(
                    &record.operation_id,
                    next,
                    Some("source session still pinned by active managed call"),
                    now,
                )
                .await;
            return;
        }
        Ok(NativeConversationReferenceState::Unreferenced) => {}
        Err(error) => {
            tracing::warn!(
                operation = %record.operation_id,
                %error,
                "failed checking native conversation references"
            );
            let next = now.saturating_add(backoff_ms(record.attempts));
            let _ = store
                .reschedule_native_conversation_purge(
                    &record.operation_id,
                    next,
                    Some("reference check error"),
                    now,
                )
                .await;
            return;
        }
    }

    let Ok(account_id) = ProviderAccountId::try_from(record.account_id.clone()) else {
        let _ = store
            .settle_native_conversation_purge(
                &record.operation_id,
                "retained",
                Some("invalid account_id"),
                now,
            )
            .await;
        return;
    };
    let request = NativeConversationPurgeRequest {
        operation_id: record.operation_id.clone(),
        provider_id: record.provider_id.clone(),
        account_id,
        source_session_id: record.source_session_id.clone(),
        native_conversation_id: record.native_conversation_id.clone(),
    };
    let outcome = state
        .machine_control
        .purge_native_conversation(&record.machine_id, &request)
        .await;
    apply_purge_result(store, record, outcome, now).await;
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
                let next = now.saturating_add(backoff_ms(record.attempts));
                let _ = store
                    .reschedule_native_conversation_purge(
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
                    "machine refused native conversation purge; keeping pending for inspection"
                );
                let next = now.saturating_add(MAX_BACKOFF_MS);
                let _ = store
                    .reschedule_native_conversation_purge(
                        &record.operation_id,
                        next,
                        observation.detail.as_deref(),
                        now,
                    )
                    .await;
            }
        },
        Err(detail) => {
            let next = now.saturating_add(backoff_ms(record.attempts));
            let _ = store
                .reschedule_native_conversation_purge(
                    &record.operation_id,
                    next,
                    Some(&detail),
                    now,
                )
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
                // Brief settle so the async store writer commits `delete_session`
                // and the Machine stops the worker before the first GC attempt.
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            }
        }
    }
}
