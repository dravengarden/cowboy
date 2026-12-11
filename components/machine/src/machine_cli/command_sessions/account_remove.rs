//! Revocation removal of a named-only account's persistent direct home
//! (`AccountSandboxRemove`), serialized with fences and gated on full
//! process quiescence.
use super::*;
use crate::provider_account::AccountRemoveRequest;

/// Spawn account removal serialized under the per-account fence gate.
pub(super) fn spawn(
    providers: Arc<MachinePluginStore>,
    durable_state: crate::machine_broker::DurableStateView,
    login_sessions: LoginSessions,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    request_id: String,
    request: AccountRemoveRequest,
) {
    tokio::spawn(remove(
        providers,
        durable_state,
        login_sessions,
        events,
        request_id,
        request,
    ));
}

/// Remove a revoked account's direct home after verifying quiescence across
/// logins, usage collectors, workers, and legacy units.
async fn remove(
    providers: Arc<MachinePluginStore>,
    durable_state: crate::machine_broker::DurableStateView,
    login_sessions: LoginSessions,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    request_id: String,
    remove: AccountRemoveRequest,
) {
    let result: anyhow::Result<crate::provider_account::AccountRemoveObservation> = async {
        let _account_gate = providers.lock_account_fence_gate(&remove.account_id).await;
        // Fast-path idempotent replay of an already-completed removal without
        // running live process/systemd probes (R2-M4).
        let providers_for_replay = Arc::clone(&providers);
        let remove_for_replay = remove.clone();
        if let Some(replayed) = tokio::task::spawn_blocking(move || {
            providers_for_replay.replay_completed_account_removal(&remove_for_replay)
        })
        .await
        .map_err(anyhow::Error::from)??
        {
            return Ok(replayed);
        }
        // Establish a local revocation fence without modifying Controller
        // `disposition`, then perform full teardown so unblocked accounts
        // revoke cleanly (R2-H3).
        let providers_for_fence = Arc::clone(&providers);
        let remove_for_fence = remove.clone();
        tokio::task::spawn_blocking(move || {
            providers_for_fence.fence_for_removal(&remove_for_fence)
        })
        .await
        .map_err(anyhow::Error::from)??;
        cancel_and_wait_account_logins(&login_sessions, &remove.provider_id, &remove.account_id)
            .await?;
        providers
            .cancel_and_drain_native_usage(&remove.account_id)
            .await?;
        let _usage_guard = providers.try_lock_native_usage(&remove.account_id)?;
        // Held until the account is removed: no translation starts meanwhile.
        let _translation_slot = providers
            .cancel_and_drain_translation(&remove.account_id)
            .await?;
        durable_state
            .stop_account_sessions(&remove.provider_id, &remove.account_id)
            .await?;
        durable_state
            .account_workers_quiesced(&remove.provider_id, &remove.account_id)
            .await?;
        providers
            .for_account_readonly(&remove.account_id)
            .recover_fenced_native_auth_processes(&remove.provider_id)
            .await?;
        anyhow::ensure!(
            !has_active_account_login(&login_sessions, &remove.provider_id, &remove.account_id),
            "account {} still has an active login",
            remove.account_id.as_str()
        );
        let providers_for_remove = Arc::clone(&providers);
        tokio::task::spawn_blocking(move || providers_for_remove.account_sandbox_remove(&remove))
            .await
            .map_err(anyhow::Error::from)
            .and_then(std::convert::identity)
    }
    .await;
    let (observation, detail) = match result {
        Ok(observation) => (Some(observation), None),
        Err(error) => (None, Some(format!("{error:#}"))),
    };
    let _ = events.send(MachineEvent::AccountSandboxRemoveObserved {
        request_id,
        observation,
        detail,
    });
}
