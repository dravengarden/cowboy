//! Native command runner and scoped post-logout home cleanup.
use super::*;
use std::process::Stdio;

/// Historical native command success, never whole-account revocation.
pub(super) struct Outcome {
    pub succeeded: Option<bool>,
}

/// Run the logout and project its outcome for the Controller.
pub(super) async fn observe(
    store: &MachinePluginStore,
    logout: crate::provider_account::NativeLogoutRequest,
) -> Option<crate::provider_account::NativeLogoutObservation> {
    let observation = store.native_observation_guard().await;
    if crate::provider_account::named_only(&logout.provider_id) {
        store
            .reconcile_direct_usage_unit_locked(&logout.account_id, &observation)
            .await
            .ok()?;
    }
    let outcome = run(
        store,
        &logout.provider_id,
        logout.generation,
        &logout.login_request_id,
        &logout.operation_id,
    )
    .await
    .ok()?;
    let succeeded = outcome.succeeded;
    let persistent_local =
        succeeded == Some(true) && crate::provider_account::named_only(&logout.provider_id);
    Some(crate::provider_account::NativeLogoutObservation {
        process_trees_exited: succeeded.is_some()
            && store
                .native_auth_trees_exited(
                    &logout.provider_id,
                    logout.generation,
                    &logout.login_request_id,
                    &logout.operation_id,
                )
                .unwrap_or(false),
        request: logout,
        succeeded,
        profile_cleaned: succeeded == Some(true),
        credential_cleared: persistent_local.then_some(true),
        history_retained: persistent_local.then_some(true),
    })
}

pub(super) async fn run(
    providers: &MachinePluginStore,
    provider: &str,
    generation: u64,
    login: &str,
    operation: &str,
) -> Result<Outcome, String> {
    providers
        .recover_native_auth_processes(provider, generation, login, operation)
        .await
        .map_err(|_| "native auth process recovery unconfirmed".to_owned())?;
    let prepared = providers
        .prepare_native_logout(provider, generation, login, operation)
        .map_err(|_| "native logout preparation failed".to_owned())?;
    let crate::machine_plugins::LogoutPreparation::Execute(prepared) = prepared else {
        let crate::machine_plugins::LogoutPreparation::Observed(outcome) = prepared else {
            unreachable!()
        };
        if outcome == Some(true) {
            cleanup(providers, provider, generation, login, operation)?;
        }
        return Ok(Outcome { succeeded: outcome });
    };
    let cowboy_provider_sdk::AuthExecutor::CommandV1 {
        arguments,
        environment,
        ..
    } = prepared.method.executor
    else {
        let _ = providers.record_native_logout_unstarted(provider, generation, operation);
        return Err("native logout command required".into());
    };
    let (mut command, mut unit_guard) = network_policy::authentication_process_with_network(
        &prepared.command,
        &arguments,
        &environment,
        &cowboy_provider_sdk::AuthTerminal::Pipes,
        &prepared.home,
        prepared.network,
    );
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if unit_guard.bind_cgroup(providers).await.is_err() {
        unit_guard.disarm();
        let _ = providers.record_native_logout_unstarted(provider, generation, operation);
        return Err("native logout unit cgroup unavailable".to_owned());
    }
    let Ok(containment) = login_process::Containment::prepare(&mut command) else {
        unit_guard.disarm();
        let _ = providers.record_native_logout_unstarted(provider, generation, operation);
        return Err("native logout containment unavailable".to_owned());
    };
    let unit = unit_guard
        .unit_binding()
        .map(|(name, path)| (name.to_owned(), path.map(str::to_owned)));
    let mut spawn = || {
        providers.bind_and_spawn_native_logout_process(
            provider,
            generation,
            operation,
            containment.identity(),
            unit_guard.unit_binding(),
            || command.spawn(),
        )
    };
    let child = match if let Some(lease) = crate::account_admission::current() {
        lease.spawn_bound(
            containment.identity(),
            unit.as_ref()
                .map(|(unit, path)| (unit.as_str(), path.as_deref())),
            None,
            spawn,
        )
    } else {
        spawn()
    } {
        Ok(child) => child,
        Err(_) => {
            unit_guard.disarm();
            return Err("native logout spawn unconfirmed".into());
        }
    };
    let (_cancel_owner, mut cancel) = tokio::sync::watch::channel(false);
    let (_input_owner, mut input) = tokio::sync::mpsc::channel(1);
    let status = match login_process::run_contained(
        child,
        &mut cancel,
        &mut input,
        tokio::time::Instant::now() + Duration::from_secs(120),
        |_| {},
        containment,
    )
    .await
    {
        Ok(status) => status,
        Err(failure) => {
            let unit_stopped = unit_guard.finish(providers, true).await.is_ok();
            // Preserve confirmed tree + unit exit on timeout/cancel while
            // keeping `succeeded = None` (R3-M2).
            if !matches!(failure, login_process::Failure::Cleanup) && unit_stopped {
                let _ = providers
                    .record_native_logout_tree_exited_unknown(provider, generation, operation);
            }
            return Err("native logout outcome unconfirmed".to_owned());
        }
    };
    unit_guard
        .finish(providers, false)
        .await
        .map_err(|_| "native logout unit exit unconfirmed".to_owned())?;
    providers
        .record_native_logout_tree_exit(provider, generation, operation, status.success())
        .map_err(|_| "native logout outcome persistence failed".to_owned())?;
    if status.success() {
        cleanup(providers, provider, generation, login, operation)?;
    }
    Ok(Outcome {
        succeeded: Some(status.success()),
    })
}

fn cleanup(
    providers: &MachinePluginStore,
    provider: &str,
    generation: u64,
    login: &str,
    operation: &str,
) -> Result<(), String> {
    providers
        .cleanup_logged_out_native_profile(provider, generation, login, operation)
        .map_err(|_| "native profile cleanup unconfirmed".to_owned())
}
