//! Native credential donor command preparation and runtime auth-expiration attribution.
#[cfg(test)]
use super::Hub;
use super::{
    CoreCommand, Result, RuntimeEvent, Shared, StartSession, WorkerState, native_admission,
    protocol_gate,
};

#[cfg(test)]
pub(super) fn projected_provider_auth_failure(
    hub: &Hub,
    session_id: &str,
    event: &RuntimeEvent,
) -> Option<(String, crate::provider_account::ProviderAccountId, u64)> {
    let RuntimeEvent::Status {
        detail: Some(detail),
        ..
    } = event
    else {
        return None;
    };
    if !crate::provider_behavior::is_provider_auth_required_error(detail) {
        return None;
    }
    let meta = hub.session_info(session_id)?.meta;
    Some((
        meta.provider,
        meta.provider_account_id,
        meta.provider_auth_generation?,
    ))
}

/// Apply a DB-admitted native credential donor generation to an outbound
/// launch or turn-boundary prompt command.
///
/// Returns `Ok(Some(donor))` when an idle live worker holds an older credential
/// lineage and must be reset onto `donor` before delivering the prompt.
pub(super) fn apply_native_donor_to_command(
    shared: &Shared,
    command: &mut CoreCommand,
    donor: Option<u64>,
) -> Result<Option<u64>> {
    let Some(donor) = donor else {
        if let Some(session) = protocol_gate::command_start_session_mut(command) {
            session.provider_credential_auth_generation = None;
        }
        return Ok(None);
    };
    anyhow::ensure!(
        shared.machine_protocol
            >= crate::machine_protocol::NATIVE_CREDENTIAL_DONOR_PROTOCOL_VERSION,
        "machine_runtime_upgrade_required"
    );
    if let Some(session) = protocol_gate::command_start_session_mut(command) {
        session.provider_credential_auth_generation = Some(donor);
        return Ok(None);
    }
    if let CoreCommand::Prompt { session_id, .. } = command {
        let stale_worker = shared.workers.lock().get(session_id).and_then(|worker| {
            let launch = worker.launch.as_ref()?;
            let effective = launch
                .provider_credential_auth_generation
                .or(launch.provider_auth_generation)
                .unwrap_or(0);
            (effective < donor).then_some((
                worker.state,
                worker.current_turn_id.is_none() && worker.pending_permissions.is_empty(),
            ))
        });
        if let Some((state, idle)) = stale_worker {
            return Ok(Some(if state == WorkerState::Running && idle {
                donor
            } else {
                0
            }));
        }
    }
    Ok(None)
}

/// Report a projected runtime or pre-launch provider auth failure.
/// Named native-only accounts (like Claude Code) do not use a Service vault;
/// they notify the Controller hook with their exact effective credential
/// generation instead of calling `ProviderAuthService::mark_expired`.
pub(super) fn mark_projected_provider_auth_expired(
    shared: &Shared,
    session_id: &str,
    event: &RuntimeEvent,
) {
    let RuntimeEvent::Status {
        detail: Some(detail),
        ..
    } = event
    else {
        return;
    };
    if !crate::provider_behavior::is_provider_auth_required_error(detail) {
        return;
    }
    let Some(meta) = shared.hub.session_info(session_id).map(|info| info.meta) else {
        return;
    };
    if !meta.provider_account_id.is_default()
        && crate::provider_account::native_only(&meta.provider)
    {
        notify_native_auth_expired_for_session(shared, session_id, None);
        return;
    }
    let Some(provider_auth) = shared.provider_auth.as_ref() else {
        return;
    };
    let Some(generation) = meta.provider_auth_generation else {
        return;
    };
    let scope = native_admission::credential_scope(
        shared,
        provider_auth,
        &meta.provider_account_id,
        &meta.provider,
    );
    match scope.and_then(|scope| scope.mark_expired(&meta.provider, generation)) {
        Ok(Some(status)) => tracing::warn!(
            session = session_id,
            provider = %meta.provider,
            auth_generation = generation,
            authentication_state = ?status.authentication_state,
            "Agent rejected the projected Provider credentials"
        ),
        Ok(None) => tracing::debug!(
            session = session_id,
            provider = %meta.provider,
            auth_generation = generation,
            "ignoring stale Provider credential rejection"
        ),
        Err(error) => tracing::error!(
            session = session_id,
            provider = %meta.provider,
            auth_generation = generation,
            %error,
            "persisting expired Provider authentication state"
        ),
    }
}

pub(super) fn notify_native_auth_expired_for_session(
    shared: &Shared,
    session_id: &str,
    explicit_launch: Option<&StartSession>,
) {
    let Some(meta) = shared.hub.session_info(session_id).map(|info| info.meta) else {
        return;
    };
    if meta.provider_account_id.is_default()
        || !crate::provider_account::native_only(&meta.provider)
    {
        return;
    }
    let Some(owner_user_id) = meta.owner_user_id else {
        return;
    };
    let effective_generation = explicit_launch
        .and_then(|launch| {
            launch
                .provider_credential_auth_generation
                .or(launch.provider_auth_generation)
        })
        .or_else(|| {
            shared
                .workers
                .lock()
                .get(session_id)
                .and_then(|worker| worker.launch.as_ref())
                .and_then(|launch| {
                    launch
                        .provider_credential_auth_generation
                        .or(launch.provider_auth_generation)
                })
        })
        .or_else(|| {
            shared
                .declarations
                .lock()
                .get(session_id)
                .and_then(|launch| {
                    launch
                        .provider_credential_auth_generation
                        .or(launch.provider_auth_generation)
                })
        })
        .or(meta.provider_auth_generation);
    let Some(generation) = effective_generation.filter(|generation| *generation > 0) else {
        return;
    };
    crate::controller_hooks::on_native_auth_expired(
        crate::controller_hooks::NativeAuthExpiredNotification {
            owner_user_id,
            account_id: meta.provider_account_id,
            machine_id: meta.machine_id,
            generation,
            observed_at_ms: chrono::Utc::now().timestamp_millis(),
        },
    );
}
