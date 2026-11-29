//! `MachineCommand` family routed by `handle_machine_command`: Provider login and logout flows.

use super::*;

pub(super) fn handle(command: MachineCommand, context: MachineCommandContext) {
    let MachineCommandContext {
        protocol,
        events,
        components,
        providers,
        durable_state,
        zed_adapter_socket,
        login_sessions,
        ..
    } = context;
    match command {
        MachineCommand::QueryLoginStop { request_id, login } => {
            let observation = login_account_store(&providers, &login.account_id, protocol)
                .and_then(|store| {
                    anyhow::ensure!(!login.account_id.is_default(), "named account required");
                    store.observe_login_stop(&login)
                })
                .ok()
                .flatten();
            let _ = events.send(MachineEvent::LoginStopObserved {
                request_id,
                observation,
            });
        }
        MachineCommand::NativeLogout { request_id, logout } => {
            spawn_native_logout(
                protocol,
                request_id,
                logout,
                providers,
                durable_state,
                login_sessions,
                events,
            );
        }
        MachineCommand::BeginNativeLogin {
            request_id,
            provider,
            account_id,
            spec,
        } => {
            let scoped = login_account_store(&providers, &account_id, protocol).and_then(|store| {
                // The native login itself requires a signed identity recipe
                // of the installed Provider; only named accounts own one.
                anyhow::ensure!(!account_id.is_default(), "native account required");
                Ok(store)
            });
            match scoped {
                Ok(providers) => native_login::start(
                    request_id,
                    provider,
                    spec,
                    providers,
                    events,
                    login_sessions,
                ),
                Err(error) => {
                    let _ = events.send(MachineEvent::CommandResult {
                        request_id,
                        accepted: false,
                        detail: Some(error.to_string()),
                    });
                }
            }
        }
        MachineCommand::BeginLogin {
            request_id,
            provider,
            account_id,
            auth_method,
        } => {
            let providers = match login_account_store(&providers, &account_id, protocol) {
                Ok(providers) => providers,
                Err(error) => {
                    let _ = events.send(MachineEvent::CommandResult {
                        request_id,
                        accepted: false,
                        detail: Some(error.to_string()),
                    });
                    return;
                }
            };
            let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
            let (input_tx, input_rx) = tokio::sync::mpsc::channel(1);
            let done_guard = {
                let mut sessions = login_sessions.lock();
                let std::collections::hash_map::Entry::Vacant(entry) =
                    sessions.entry(request_id.clone())
                else {
                    let _ = events.send(MachineEvent::CommandResult {
                        request_id,
                        accepted: false,
                        detail: Some("authentication request is already active".into()),
                    });
                    return;
                };
                let (session, done_guard) = LoginSession::for_account(
                    provider.clone(),
                    providers.account_id().clone(),
                    cancel_tx,
                    input_tx,
                );
                entry.insert(session);
                done_guard
            };
            tokio::spawn(async move {
                let _done_guard = done_guard;
                run_login(
                    request_id,
                    provider,
                    auth_method,
                    events,
                    components,
                    providers,
                    zed_adapter_socket,
                    LoginIo {
                        cancel: cancel_rx,
                        input: input_rx,
                        sessions: login_sessions,
                    },
                )
                .await;
            });
        }
        MachineCommand::CancelLogin { request_id } => {
            let accepted = request_login_cancel(&login_sessions, &request_id);
            let _ = events.send(MachineEvent::CommandResult {
                request_id,
                accepted,
                detail: (!accepted).then_some(
                    "login request is inactive or cleanup remains unconfirmed".to_owned(),
                ),
            });
        }
        MachineCommand::CancelLoginRequest {
            request_id,
            login_request_id,
        } => {
            let accepted = request_login_cancel(&login_sessions, &login_request_id);
            let _ = events.send(MachineEvent::CommandResult {
                request_id,
                accepted,
                detail: (!accepted).then_some(
                    "login request is inactive or cleanup remains unconfirmed".to_owned(),
                ),
            });
        }
        MachineCommand::SubmitLoginCode { request_id, code } => {
            let accepted = submit_login_code(&login_sessions, &request_id, &code);
            let _ = events.send(MachineEvent::CommandResult {
                request_id,
                accepted,
                detail: (!accepted).then_some("login request is not accepting a code".to_owned()),
            });
        }
        other => tracing::error!(
            command = ?std::mem::discriminant(&other),
            "machine command routed to the wrong family (command_login)"
        ),
    }
}

fn spawn_native_logout(
    protocol: u16,
    request_id: String,
    logout: crate::provider_account::NativeLogoutRequest,
    providers: Arc<MachinePluginStore>,
    durable_state: crate::machine_broker::DurableStateView,
    login_sessions: LoginSessions,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
) {
    let scoped = login_account_store(&providers, &logout.account_id, protocol).and_then(|store| {
        anyhow::ensure!(
            !logout.account_id.is_default()
                && !login_sessions.lock().contains_key(&logout.login_request_id),
            "native login must be stopped before logout"
        );
        Ok(store)
    });
    tokio::spawn(async move {
        let mut observation = match scoped {
            Ok(store) if crate::provider_account::named_only(&logout.provider_id) => {
                let _account_gate = store.lock_account_fence_gate(&logout.account_id).await;
                let store_for_fence = Arc::clone(&store);
                let account_for_fence = logout.account_id.clone();
                let provider_for_fence = logout.provider_id.clone();
                let fenced = tokio::task::spawn_blocking(move || {
                    store_for_fence
                        .ensure_account_fenced_for_logout(&account_for_fence, &provider_for_fence)
                })
                .await
                .is_ok_and(|res| res.is_ok());
                let quiesced = fenced
                    && !has_active_account_login(
                        &login_sessions,
                        &logout.provider_id,
                        &logout.account_id,
                    )
                    && durable_state
                        .account_workers_quiesced(&logout.provider_id, &logout.account_id)
                        .await
                        .is_ok()
                    && store
                        .recover_fenced_native_auth_processes(&logout.provider_id)
                        .await
                        .is_ok();
                if quiesced {
                    native_logout::observe(&store, logout).await
                } else {
                    None
                }
            }
            Ok(store) => native_logout::observe(&store, logout).await,
            Err(_) => None,
        };
        // A Controller below the account-sandbox protocol denies the
        // sandbox cleanup fields; it never sent a sandboxed logout.
        if protocol < crate::machine_protocol::ACCOUNT_FENCE_PROTOCOL_VERSION
            && let Some(observation) = observation.as_mut()
        {
            observation.credential_cleared = None;
            observation.history_retained = None;
        }
        let _ = events.send(MachineEvent::NativeLogoutObserved {
            request_id,
            observation,
        });
    });
}

/// The login scope of `account`: the default store, or a named account
/// scope admitted only from an account-aware Controller.
pub(super) fn login_account_store(
    providers: &Arc<MachinePluginStore>,
    account: &crate::provider_account::ProviderAccountId,
    protocol: u16,
) -> anyhow::Result<Arc<MachinePluginStore>> {
    if account.is_default() {
        anyhow::ensure!(
            providers.account_id().is_default(),
            "login account scope mismatch"
        );
        return Ok(Arc::clone(providers));
    }
    anyhow::ensure!(
        protocol >= crate::machine_protocol::PROVIDER_ACCOUNT_PROTOCOL_VERSION,
        "named account login requires an account-aware Controller"
    );
    Ok(Arc::new(providers.for_account(account)?))
}
