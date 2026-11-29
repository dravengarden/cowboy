//! Controller-authoritative native conversation purge (`PurgeNativeConversation`),
//! serialized under the per-account fence gate and `auth_candidates` launch lock,
//! gated on confirmed writer exit and descriptor-confined removal.

use super::*;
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
    tokio::spawn(run(providers, durable_state, events, request_id, purge));
}

async fn run(
    providers: Arc<MachinePluginStore>,
    durable_state: crate::machine_broker::DurableStateView,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    request_id: String,
    purge: NativeConversationPurgeRequest,
) {
    let observation = execute(&providers, &durable_state, &purge).await;
    let _ = events.send(MachineEvent::NativeConversationPurged {
        request_id,
        observation: Some(observation),
        detail: None,
    });
}

async fn execute(
    providers: &Arc<MachinePluginStore>,
    durable_state: &crate::machine_broker::DurableStateView,
    purge: &NativeConversationPurgeRequest,
) -> NativeConversationPurgeObservation {
    let refused = |detail: String| NativeConversationPurgeObservation {
        request: purge.clone(),
        outcome: NativeConversationPurgeOutcome::Refused,
        detail: Some(detail),
    };
    let busy = |detail: String| NativeConversationPurgeObservation {
        request: purge.clone(),
        outcome: NativeConversationPurgeOutcome::Busy,
        detail: Some(detail),
    };
    if purge.operation_id.trim().is_empty() || purge.source_session_id.trim().is_empty() {
        return refused("operation_id and source_session_id are required".into());
    }
    if purge.provider_id != "antigravity" {
        return refused(format!(
            "native conversation purge unsupported for provider {}",
            purge.provider_id
        ));
    }
    if purge.account_id.is_default() {
        return refused("named account required".into());
    }
    let Ok(parsed) = uuid::Uuid::parse_str(&purge.native_conversation_id) else {
        return refused("native_conversation_id must be a canonical UUID".into());
    };
    if parsed.hyphenated().to_string() != purge.native_conversation_id {
        return refused(
            "native_conversation_id must be canonical lowercase hyphenated UUID".into(),
        );
    }

    let _account_gate = providers.lock_account_fence_gate(&purge.account_id).await;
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
            return busy(format!(
                "account writers for {} are not yet quiesced",
                purge.source_session_id
            ));
        }
        Err(error) => return busy(format!("writer quiescence check failed: {error:#}")),
    }

    // Hold the purge guard across final writer revalidation and blocking unlink
    // so no worker launch, adoption, reconnect, or auth/usage probe can race.
    let _purge_guard = providers.acquire_native_purge_guard(&purge.account_id);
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
            return busy(format!(
                "account writers for {} became active before purge",
                purge.source_session_id
            ));
        }
        Err(error) => return busy(format!("writer quiescence revalidation failed: {error:#}")),
    }

    let providers_blocking = Arc::clone(providers);
    let purge_blocking = purge.clone();
    match tokio::task::spawn_blocking(move || {
        providers_blocking.purge_native_conversation_fenced(&purge_blocking)
    })
    .await
    {
        Ok(Ok(outcome)) => outcome,
        Ok(Err(error)) => refused(format!("{error:#}")),
        Err(error) => busy(format!("purge task join error: {error}")),
    }
}
