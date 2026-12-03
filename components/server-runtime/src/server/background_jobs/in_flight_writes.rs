//! In-flight prompt atomic store writes and store-write session/ack routing helpers.

use crate::core::StoreWrite;
use crate::store::Store;

use super::NonEventWriteOutcome;

pub(super) fn store_write_session_id(write: &StoreWrite) -> Option<&str> {
    match write {
        StoreWrite::InsertSession(meta)
        | StoreWrite::ReloadProvider(meta)
        | StoreWrite::ReloadProviderWithRollback { meta, .. }
        | StoreWrite::RollbackProvider { meta, .. } => Some(&meta.id),
        StoreWrite::AppendEvent(env) => Some(&env.session_id),
        StoreWrite::RecordOccurrence(occ) => Some(&occ.session_id),
        StoreWrite::UpdateStatus { session_id, .. }
        | StoreWrite::RecordSessionError { session_id, .. }
        | StoreWrite::UpdateTitle { session_id, .. }
        | StoreWrite::UpdateCwd { session_id, .. }
        | StoreWrite::SetAgentSessionId { session_id, .. }
        | StoreWrite::ClearAgentSession { session_id, .. }
        | StoreWrite::UpdateConfigOptions { session_id, .. }
        | StoreWrite::UpdateConfigPreferences { session_id, .. }
        | StoreWrite::UpdateSessionUsage { session_id, .. }
        | StoreWrite::ClearEvents { session_id, .. }
        | StoreWrite::DeleteSession(session_id)
        | StoreWrite::FreezeLineagePrefix { session_id, .. }
        | StoreWrite::UpdatePending { session_id, .. }
        | StoreWrite::MarkReloadStopAttempted { session_id, .. }
        | StoreWrite::UpdatePendingInFlight { session_id, .. }
        | StoreWrite::MutateInFlightPrompts { session_id, .. }
        | StoreWrite::UpdateMobileReviewState { session_id, .. }
        | StoreWrite::UpsertWakeup { session_id, .. }
        | StoreWrite::DeleteWakeup { session_id } => Some(session_id),
        StoreWrite::RecordTurnCompletion(row) => Some(&row.session_id),
        StoreWrite::PutSetting { key, .. } => crate::core::settings_keys::session_setting_id(key),
        StoreWrite::Barrier { .. }
        | StoreWrite::UpdateWorkspaceOrder { .. }
        | StoreWrite::UpdateSessionOrder { .. }
        | StoreWrite::ReplaceSessionFolders { .. }
        | StoreWrite::UpdateSessionPlacement { .. }
        | StoreWrite::SetSessionsTrashed { .. } => None,
    }
}

pub(super) fn store_write_ack_id(write: &StoreWrite) -> Option<u64> {
    match write {
        StoreWrite::Barrier { ack_id }
        | StoreWrite::ClearEvents { ack_id, .. }
        | StoreWrite::FreezeLineagePrefix { ack_id, .. }
        | StoreWrite::UpdatePending { ack_id, .. }
        | StoreWrite::ReloadProviderWithRollback { ack_id, .. }
        | StoreWrite::MarkReloadStopAttempted { ack_id, .. }
        | StoreWrite::RollbackProvider { ack_id, .. }
        | StoreWrite::UpdatePendingInFlight { ack_id, .. } => *ack_id,
        _ => None,
    }
}

pub(super) fn fail_write_ack(
    write: &StoreWrite,
    acks: Option<&crate::core::StoreAckSink>,
    reason: &str,
) {
    if let (Some(id), Some(acks)) = (store_write_ack_id(write), acks) {
        acks.complete(id, Err(reason.to_owned()));
    }
}

pub(super) async fn apply_update_pending_in_flight(
    store: &Store,
    acks: Option<&crate::core::StoreAckSink>,
    session_id: &str,
    queue: &[crate::core::QueuedMessage],
    drafts: &[crate::core::QueuedMessage],
    op: &crate::store::InFlightPromptOp,
    ack_id: Option<u64>,
) -> NonEventWriteOutcome {
    let outcome = retry_in_flight_pending_write(store, session_id, queue, drafts, op).await;
    let ok = outcome.is_ok();
    if let (Some(id), Some(acks)) = (ack_id, acks) {
        acks.complete(id, outcome);
    }
    if ok {
        NonEventWriteOutcome::Committed
    } else {
        NonEventWriteOutcome::RetryableFailure
    }
}

async fn retry_in_flight_pending_write(
    store: &Store,
    session_id: &str,
    queue: &[crate::core::QueuedMessage],
    drafts: &[crate::core::QueuedMessage],
    op: &crate::store::InFlightPromptOp,
) -> Result<bool, String> {
    let mut last_error = None;
    for attempt in 0..4 {
        match store
            .update_pending_with_in_flight_op(session_id, queue, drafts, op)
            .await
        {
            Ok(true) => return Ok(true),
            Ok(false) => {
                if attempt > 0
                    && let crate::store::InFlightPromptOp::Salvage { receipt_key, .. } = op
                {
                    match store
                        .in_flight_prompt_receipt_seen(session_id, receipt_key)
                        .await
                    {
                        Ok(true) => return Ok(true),
                        Ok(false) => return Ok(false),
                        Err(e) => {
                            last_error = Some(e);
                            tokio::time::sleep(std::time::Duration::from_millis(
                                50 * (1 << attempt),
                            ))
                            .await;
                            continue;
                        }
                    }
                }
                return Ok(false);
            }
            Err(e) => {
                last_error = Some(e);
                tokio::time::sleep(std::time::Duration::from_millis(50 * (1 << attempt))).await;
            }
        }
    }
    let error = last_error
        .map(|e| e.to_string())
        .unwrap_or_else(|| "durable in-flight prompt write failed".to_owned());
    tracing::error!(%error, session_id, "in-flight prompt pending write exhausted retries");
    Err(error)
}

pub(super) async fn apply_in_flight_store_write(
    store: &Store,
    write: &StoreWrite,
) -> anyhow::Result<()> {
    match write {
        StoreWrite::UpdatePendingInFlight {
            session_id,
            queue,
            drafts,
            op,
            ..
        } => store
            .update_pending_with_in_flight_op(session_id, queue, drafts, op)
            .await
            .map(|_| ()),
        StoreWrite::MutateInFlightPrompts {
            session_id,
            mutation,
        } => store.mutate_in_flight_prompts(session_id, mutation).await,
        _ => Ok(()),
    }
}
