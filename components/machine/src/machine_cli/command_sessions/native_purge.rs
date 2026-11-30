//! Controller-authoritative native conversation purge (`PurgeNativeConversation`),
//! serialized under the per-account fence gate and `auth_candidates` launch lock,
//! gated on confirmed writer exit, durable per-operation journaling, and
//! descriptor-confined removal.

use super::*;
use crate::machine_plugins::native_profile::purge::{
    NativePurgeDispatchResult, NativePurgeOpState,
};
use crate::provider_account::{
    NativeConversationPurgeObservation, NativeConversationPurgeOutcome,
    NativeConversationPurgeRequest,
};

pub(super) fn spawn(
    providers: Arc<MachinePluginStore>,
    durable_state: crate::machine_broker::DurableStateView,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    request_id: String,
    purge: NativeConversationPurgeRequest,
) {
    // R3-F1: Advance the per-operation monotonic attempt fence synchronously
    // on the command reader before spawning so an earlier queued dispatch can
    // never outrace a newer attempt into unlinking or reporting `Busy`.
    if !providers.fence_native_purge_attempt(&purge.operation_id, purge.attempt) {
        let _ = events.send(MachineEvent::NativeConversationPurged {
            request_id,
            observation: None,
            detail: Some(format!(
                "purge attempt {} is invalid or superseded for {}",
                purge.attempt, purge.operation_id
            )),
        });
        return;
    }
    tokio::spawn(run(providers, durable_state, events, request_id, purge));
}

async fn run(
    providers: Arc<MachinePluginStore>,
    durable_state: crate::machine_broker::DurableStateView,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    request_id: String,
    purge: NativeConversationPurgeRequest,
) {
    let (observation, detail) = match execute(&providers, &durable_state, &purge).await {
        NativePurgeDispatchResult::Observation(obs) => (Some(obs), None),
        NativePurgeDispatchResult::Uncertain(detail) => (None, Some(detail)),
    };
    let _ = events.send(MachineEvent::NativeConversationPurged {
        request_id,
        observation,
        detail,
    });
}

fn validate_purge_request(purge: &NativeConversationPurgeRequest) -> Option<String> {
    if purge.operation_id.trim().is_empty() || purge.source_session_id.trim().is_empty() {
        return Some("operation_id and source_session_id are required".into());
    }
    if purge.provider_id != "antigravity" {
        return Some(format!(
            "native conversation purge unsupported for provider {}",
            purge.provider_id
        ));
    }
    if purge.account_id.is_default() {
        return Some("named account required".into());
    }
    let Ok(parsed) = uuid::Uuid::parse_str(&purge.native_conversation_id) else {
        return Some("native_conversation_id must be a canonical UUID".into());
    };
    if parsed.hyphenated().to_string() != purge.native_conversation_id {
        return Some("native_conversation_id must be canonical lowercase hyphenated UUID".into());
    }
    None
}

async fn execute(
    providers: &Arc<MachinePluginStore>,
    durable_state: &crate::machine_broker::DurableStateView,
    purge: &NativeConversationPurgeRequest,
) -> NativePurgeDispatchResult {
    let refused = |detail: String| {
        NativePurgeDispatchResult::Observation(NativeConversationPurgeObservation {
            request: purge.clone(),
            outcome: NativeConversationPurgeOutcome::Refused,
            detail: Some(detail),
        })
    };
    let busy = |detail: String| {
        NativePurgeDispatchResult::Observation(NativeConversationPurgeObservation {
            request: purge.clone(),
            outcome: NativeConversationPurgeOutcome::Busy,
            detail: Some(detail),
        })
    };
    if let Some(reason) = validate_purge_request(purge) {
        return refused(reason);
    }

    let _account_gate = providers.lock_account_fence_gate(&purge.account_id).await;
    if !providers.is_current_native_purge_attempt(&purge.operation_id, purge.attempt) {
        return NativePurgeDispatchResult::Uncertain(format!(
            "purge attempt {} superseded before execution",
            purge.attempt
        ));
    }

    // Reconcile any persisted operation journal BEFORE checking live writers:
    // an already-completed operation replays `Purged` immediately, while an
    // interrupted `started` operation must NEVER report `Busy`.
    let providers_journal = Arc::clone(providers);
    let purge_journal = purge.clone();
    let prior_state = match tokio::task::spawn_blocking(move || {
        providers_journal.read_native_purge_op_state(&purge_journal)
    })
    .await
    {
        Ok(Ok(state)) => state,
        Ok(Err(error)) => {
            let msg = format!("{error:#}");
            return if msg.contains("scope mismatch") {
                refused(msg)
            } else {
                NativePurgeDispatchResult::Uncertain(format!(
                    "native purge op journal check failed: {msg}"
                ))
            };
        }
        Err(error) => {
            return NativePurgeDispatchResult::Uncertain(format!(
                "native purge op journal join error: {error}"
            ));
        }
    };
    if prior_state == Some(NativePurgeOpState::Completed) {
        return NativePurgeDispatchResult::Observation(NativeConversationPurgeObservation {
            request: purge.clone(),
            outcome: NativeConversationPurgeOutcome::Purged,
            detail: None,
        });
    }
    let already_started = prior_state == Some(NativePurgeOpState::Started);
    let defer_or_uncertain = |detail: String| {
        if already_started
            || !providers.can_publish_native_purge_busy(&purge.operation_id, purge.attempt)
        {
            NativePurgeDispatchResult::Uncertain(format!(
                "purge operation cannot safely release claim; {detail}"
            ))
        } else {
            busy(detail)
        }
    };

    // Fast pre-check before arming the account purge guard so busy accounts
    // defer without briefly rejecting concurrent session starts.
    match durable_state
        .native_conversation_writer_quiesced(
            &purge.provider_id,
            &purge.account_id,
            &purge.source_session_id,
            &purge.native_conversation_id,
        )
        .await
    {
        Ok(true) => {}
        Ok(false) => {
            return defer_or_uncertain(format!(
                "account writers for {} are not yet quiesced",
                purge.source_session_id
            ));
        }
        Err(error) => {
            return defer_or_uncertain(format!("writer quiescence check failed: {error:#}"));
        }
    }

    // Hold the purge guard across final writer revalidation and blocking unlink
    // so no worker launch, adoption, reconnect, or auth/usage probe can race.
    let _purge_guard = providers.acquire_native_purge_guard(&purge.account_id);
    if !providers.is_current_native_purge_attempt(&purge.operation_id, purge.attempt) {
        return NativePurgeDispatchResult::Uncertain(format!(
            "purge attempt {} superseded before purge guard revalidation",
            purge.attempt
        ));
    }
    match durable_state
        .native_conversation_writer_quiesced(
            &purge.provider_id,
            &purge.account_id,
            &purge.source_session_id,
            &purge.native_conversation_id,
        )
        .await
    {
        Ok(true) => {}
        Ok(false) => {
            return defer_or_uncertain(format!(
                "account writers for {} became active before purge",
                purge.source_session_id
            ));
        }
        Err(error) => {
            return defer_or_uncertain(format!("writer quiescence revalidation failed: {error:#}"));
        }
    }

    let providers_blocking = Arc::clone(providers);
    let purge_blocking = purge.clone();
    match tokio::task::spawn_blocking(move || {
        providers_blocking.purge_native_conversation_fenced(&purge_blocking)
    })
    .await
    {
        Ok(Ok(result)) => result,
        Ok(Err(error)) => refused(format!("{error:#}")),
        Err(error) => {
            NativePurgeDispatchResult::Uncertain(format!("purge task join error: {error}"))
        }
    }
}
