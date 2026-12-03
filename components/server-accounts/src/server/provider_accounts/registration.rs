//! Shared account-aware registration for local-tool and split-execution sessions.
use super::*;

pub async fn generation(
    state: &AppState,
    inventory: &[crate::machine_protocol::PluginInventory],
    provider: &str,
    owner: &str,
    account: &crate::provider_account::ProviderAccountId,
    machine: &str,
) -> Result<ResolvedProviderGeneration, String> {
    if account.is_default() {
        return resolve_provider_generation(
            &state.provider_catalog,
            &state.plugin_catalog,
            inventory,
            provider,
            state.provider_auth.status(provider).as_ref(),
        );
    }
    if portable::provider(state, provider) {
        if !portable::machine_ready(state, machine, provider) {
            return Err(MACHINE_UPDATE_REQUIRED.into());
        }
        // Never falls back to the default account or a native login.
        let status = portable::admitted_status(state, owner, account, provider).await?;
        return resolve_provider_generation_with_auth(
            &state.provider_catalog,
            &state.plugin_catalog,
            inventory,
            provider,
            SchedulingAuthentication::Portable(&status),
        );
    }
    let store = state.store.as_ref().ok_or("account_store_unavailable")?;
    let Some((operation, completion)) = store
        .native_login_for_session(owner, account, machine)
        .await
        .map_err(|error| error.to_string())?
    else {
        let pending = store
            .native_login_pending(owner, account, machine)
            .await
            .unwrap_or(false);
        return Err(login_message(if pending {
            "native_login_pending"
        } else {
            "native_login_required"
        }));
    };
    store
        .with_native_login_binding(owner, &operation, &completion, || {
            resolve_provider_generation_with_auth(
                &state.provider_catalog,
                &state.plugin_catalog,
                inventory,
                provider,
                SchedulingAuthentication::Native(&completion.profile),
            )
            .map_err(|error| anyhow::Error::msg(login_message(&error)))
        })
        .await
        .map_err(|error| error.to_string())
}

/// A vault subscription session needs a Machine that runs account replicas.
pub const MACHINE_UPDATE_REQUIRED: &str =
    "The selected Machine needs a Cowboy update to run this subscription.";

/// Creation errors are shown to people; keep other codes for diagnostics.
fn login_message(code: &str) -> String {
    match code {
        "native_login_required" => {
            "This subscription is not signed in on the selected Machine. Sign in from Settings → Subscriptions.".into()
        }
        "native_login_pending" => {
            "A newer sign-in for this subscription has not finished on the selected Machine. Finish or cancel it in Settings → Subscriptions.".into()
        }
        "native_provider_generation_mismatch" => {
            "The Provider was updated on the selected Machine after this subscription signed in. Sign in again from Settings → Subscriptions.".into()
        }
        other => other.to_owned(),
    }
}

/// Shown when a fork cannot reuse its source's login: a named subscription's
/// generation advances only on a real sign-in, whose old tokens may be gone.
pub const SIGNED_IN_AGAIN: &str =
    "This subscription was signed in again since the session started; use Continue in new agent";

/// Keep a creation on an older `retained` auth generation (a native fork runs
/// in its source's generation home). A Service-managed lineage (the default
/// account or a named portable account) advances its generation on every
/// token refresh or key change, and each retained home is re-projected with
/// the newest credentials, so the older generation is as current as resuming
/// the source. Native subscriptions advance only on a new sign-in and are
/// refused.
pub fn retain_auth_generation(
    generation: &mut ResolvedProviderGeneration,
    account: &crate::provider_account::ProviderAccountId,
    retained: u64,
) -> Result<(), String> {
    let service = account.is_default() || generation.service_lineage;
    if !retainable(generation.auth_generation, service, retained) {
        return Err(SIGNED_IN_AGAIN.into());
    }
    generation.auth_generation = Some(retained);
    Ok(())
}

fn retainable(current: Option<u64>, service_account: bool, retained: u64) -> bool {
    current.is_some_and(|current| current == retained || (service_account && retained < current))
}

/// Build live multi-endpoint readiness & experiment enrollment context for a
/// newly created session across runtime Machine, memory home Machine, and
/// Cowboy MCP profiles.
pub(crate) fn build_session_enrollment_input(
    state: &AppState,
    meta: &crate::core::SessionMeta,
) -> crate::store::experiments::SessionEnrollmentInput {
    let enabled = state
        .service_config
        .get(&crate::config::schema::EXPERIMENTS_ENABLED);
    let mut readiness = std::collections::BTreeMap::new();
    // Cowboy MCP profiles are served directly by Controller + `cowboy mcp` shim.
    readiness.insert(
        "cowboy_mcp:v1_current".to_owned(),
        crate::store::experiments::EndpointReadiness::ready(),
    );
    readiness.insert(
        "cowboy_mcp:v2_compact".to_owned(),
        crate::store::experiments::EndpointReadiness::ready(),
    );
    // Matrix surfaces require a connected memory home Machine (or local Machine
    // running the session).
    let home_machine = state
        .service_config
        .get(&crate::config::schema::MEMORY_HOME_MACHINES)
        .into_iter()
        .next();
    let home_connected = home_machine
        .as_deref()
        .and_then(|id| state.machine_control.connection_protocol(id))
        .is_some();
    let runtime_connected = state
        .machine_control
        .connection_protocol(&meta.machine_id)
        .is_some();
    let matrix_ready = if home_connected || runtime_connected {
        crate::store::experiments::EndpointReadiness::ready()
    } else {
        crate::store::experiments::EndpointReadiness::unavailable("stale_or_missing_readiness")
    };
    for surface in ["legacy_hybrid", "direct_v1", "blitz_lean"] {
        readiness.insert(format!("matrix_mcp:{surface}"), matrix_ready.clone());
    }
    crate::store::experiments::SessionEnrollmentInput {
        enabled,
        model: None,
        folder_id: None,
        execution_machine_id: Some(meta.machine_id.clone()),
        memory_home_machine_id: home_machine,
        endpoint_readiness: readiness,
        debug_pin: state.hub.take_experiment_debug_pin(&meta.id),
        parent_assignments: Vec::new(),
    }
}

/// Register while `scheduling` — the Service generation creation resolved —
/// stays immutable; the session may record an older retained generation.
pub async fn register(
    state: &AppState,
    registration: crate::core::SessionRegistration,
    scheduling: Option<u64>,
) -> Result<(), String> {
    let key = (
        registration.machine_id.clone(),
        registration.provider.clone(),
    );
    if registration.provider_account_id.is_default() {
        return register_in_scope(state, &state.provider_auth, registration, scheduling).await;
    }
    if portable::provider(state, &registration.provider) {
        // The account's own vault, persisted under the owner lock first;
        // never the default account.
        return portable::register(state, registration, scheduling).await;
    }
    let owner = registration
        .owner_user_id
        .clone()
        .ok_or("account_owner_required")?;
    let store = state.store.as_ref().ok_or("account_store_unavailable")?;
    let (connection, _) = state
        .machine_control
        .connection_protocol(&registration.machine_id)
        .ok_or("machine_unavailable")?;
    let (operation, completion) = store
        .native_login_for_session(
            &owner,
            &registration.provider_account_id,
            &registration.machine_id,
        )
        .await
        .map_err(|error| error.to_string())?
        .ok_or("native_login_required")?;
    let meta = crate::core::Hub::prepare_session(registration);
    let session_id = meta.id.clone();
    let enrollment = build_session_enrollment_input(state, &meta);
    store
        .register_native_session_with_projection_and_enrollment(
            &owner,
            &operation,
            &completion,
            meta,
            Some(&enrollment),
            |meta| {
                let fence = state.plugin_lifecycle_fences.read();
                anyhow::ensure!(
                    !fence.contains_key(&key),
                    "Provider is changing on the selected Machine"
                );
                anyhow::ensure!(
                    state.machine_control.is_current(&connection),
                    "machine_connection_changed"
                );
                anyhow::ensure!(
                    state
                        .supervisor
                        .runtime_allowed(&meta.provider, &meta.machine_id),
                    "runtime_not_allowed"
                );
                anyhow::ensure!(
                    state.hub.project_persisted_session(meta),
                    "session_projection_conflict"
                );
                Ok(())
            },
        )
        .await
        .map_err(|error| error.to_string())?;
    if let Ok(assignments) = store.list_session_experiment_assignments(&session_id).await {
        state
            .hub
            .apply_session_experiment_assignments(&session_id, &assignments);
    }
    Ok(())
}

/// Register while the Service-held generation of `scope` stays immutable.
async fn register_in_scope(
    state: &AppState,
    scope: &crate::provider_service::ProviderAuthService,
    registration: crate::core::SessionRegistration,
    scheduling: Option<u64>,
) -> Result<(), String> {
    let key = (
        registration.machine_id.clone(),
        registration.provider.clone(),
    );
    let provider = registration.provider.clone();
    if let Some(store) = state.store.as_ref()
        && registration.owner_user_id.is_some()
    {
        // Atomic durable session creation + experiment enrollment BEFORE Hub publication (H10).
        let meta = crate::core::Hub::prepare_session(registration);
        let enrollment = build_session_enrollment_input(state, &meta);
        let assignments = store
            .insert_session_with_enrollment(&meta, Some(&enrollment))
            .await
            .map_err(|error| error.to_string())?;
        state
            .hub
            .apply_session_experiment_assignments(&meta.id, &assignments);
        let fence = state.plugin_lifecycle_fences.read();
        if fence.contains_key(&key) {
            return Err("Provider is changing on the selected Machine".into());
        }
        let retained = meta.provider_auth_generation;
        if let (Some(current), Some(retained)) = (scheduling, retained)
            && current != retained
        {
            return scope
                .with_retained_scheduling_generation(&provider, current, retained, || {
                    state.hub.project_persisted_session(meta)
                })
                .map_err(|error| error.to_string())
                .and_then(|ok| {
                    if ok {
                        Ok(())
                    } else {
                        Err("session_projection_conflict".into())
                    }
                });
        }
        return scope
            .with_scheduling_generation(&provider, retained.is_some(), retained, || {
                state.hub.project_persisted_session(meta)
            })
            .map_err(|error| error.to_string())
            .and_then(|ok| {
                if ok {
                    Ok(())
                } else {
                    Err("session_projection_conflict".into())
                }
            });
    }
    let fence = state.plugin_lifecycle_fences.read();
    if fence.contains_key(&key) {
        return Err("Provider is changing on the selected Machine".into());
    }
    if let (Some(current), Some(retained)) = (scheduling, registration.provider_auth_generation)
        && current != retained
    {
        return scope
            .with_retained_scheduling_generation(&provider, current, retained, || {
                state.hub.create_session(registration)
            })
            .map_err(|error| error.to_string());
    }
    scope
        .with_scheduling_generation(
            &provider,
            registration.provider_auth_generation.is_some(),
            registration.provider_auth_generation,
            || state.hub.create_session(registration),
        )
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_fork_keeps_only_a_service_refresh_generation() {
        // Service (default) account: a token refresh advanced 76 -> 180.
        assert!(super::retainable(Some(180), true, 76));
        assert!(super::retainable(Some(76), true, 76));
        // Never ahead of the current generation, never without one.
        assert!(!super::retainable(Some(76), true, 180));
        assert!(!super::retainable(None, true, 76));
        // A named subscription moves only on a real sign-in.
        assert!(super::retainable(Some(6), false, 6));
        assert!(!super::retainable(Some(7), false, 6));
    }

    #[test]
    fn login_refusals_tell_people_how_to_recover() {
        for code in [
            "native_login_required",
            "native_login_pending",
            "native_provider_generation_mismatch",
        ] {
            let message = super::login_message(code);
            assert!(message.contains("Settings → Subscriptions"), "{message}");
        }
        assert_eq!(
            super::login_message("machine_unavailable"),
            "machine_unavailable"
        );
    }
}
