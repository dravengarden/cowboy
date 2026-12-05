//! Native-owned login. Credential files remain in the reserved runtime home.
use super::*;
use crate::provider_account::NativeLoginSpec;

pub(super) fn start(
    request: String,
    provider: String,
    spec: NativeLoginSpec,
    providers: Arc<MachinePluginStore>,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    sessions: LoginSessions,
    lease: Option<crate::account_admission::Lease>,
) {
    let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
    let (input_tx, input_rx) = tokio::sync::mpsc::channel(1);
    let done_guard = {
        let mut entries = sessions.lock();
        let std::collections::hash_map::Entry::Vacant(entry) = entries.entry(request.clone())
        else {
            let _ = events.send(MachineEvent::CommandResult {
                busy: None,
                request_id: request,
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
        let mut login = LoginIo {
            cancel: cancel_rx,
            input: input_rx,
            sessions,
        };
        let result = crate::account_admission::finite(
            lease,
            &providers,
            run(&request, &provider, &spec, &providers, &events, &mut login),
        )
        .await;
        login.sessions.lock().remove(&request);
        let _ = events.send(MachineEvent::LoginState {
            busy: None,
            request_id: request,
            provider,
            state: if result.is_ok() {
                AuthState::Pending
            } else {
                AuthState::Error
            },
            account_label: None,
            detail: Some(result.err().unwrap_or_else(|| {
                "native completion recorded locally; awaiting Controller admission".into()
            })),
        });
    });
}

#[allow(clippy::too_many_lines)]
async fn run(
    request: &str,
    provider: &str,
    spec: &NativeLoginSpec,
    providers: &MachinePluginStore,
    events: &tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    login: &mut LoginIo,
) -> Result<(), String> {
    let deadline = tokio::time::Instant::now() + login_process::TIMEOUT;
    login_process::check(&login.cancel, deadline).map_err(|error| error.detail().to_owned())?;
    providers
        .recover_abandoned_native_logins(provider, request)
        .await
        .map_err(|_| "an interrupted native login is still running; retry shortly".to_owned())?;
    let prepared = providers
        .prepare_native_profile(provider, request, spec)
        .map_err(|_| {
            "native login preparation failed; reconcile any reserved profile".to_owned()
        })?;
    let cowboy_provider_sdk::AuthExecutor::CommandV1 {
        arguments,
        terminal,
        challenge,
        mut environment,
        preflight,
        ..
    } = prepared.method.executor
    else {
        let _ = providers.record_native_login_unstarted(provider, spec.generation, request);
        return Err("native command login required".into());
    };
    let mut relay = ChallengeRelay {
        request,
        provider,
        device: challenge == cowboy_provider_sdk::AuthChallenge::DeviceCode,
        events,
        url: None,
        code: None,
        sent: false,
        expires_at_ms: unix_ms().saturating_add(login_process::TIMEOUT.as_millis() as i64),
    };
    if apply_auth_preflight(&prepared.home, &preflight).is_err() {
        let _ = providers.record_native_login_unstarted(provider, spec.generation, request);
        return Err("native login preflight failed; profile remains reserved".to_owned());
    }
    for step in &preflight {
        if let cowboy_provider_sdk::AuthPreflight::EnvFileKeyRequiredV1 { key, .. } = step
            && let Ok(value) = std::env::var(key)
        {
            environment.entry(key.clone()).or_insert(value);
        }
    }
    let (mut process, mut unit_guard) = network_policy::authentication_process_with_network(
        &prepared.command,
        &arguments,
        &environment,
        &terminal,
        &prepared.home,
        prepared.network,
    );
    process
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    if unit_guard.bind_cgroup(providers).await.is_err() {
        unit_guard.disarm();
        let _ = providers.record_native_login_unstarted(provider, spec.generation, request);
        return Err("native login unit cgroup unavailable; profile remains reserved".to_owned());
    }
    let Ok(containment) = login_process::Containment::prepare(&mut process) else {
        unit_guard.disarm();
        let _ = providers.record_native_login_unstarted(provider, spec.generation, request);
        return Err("native login containment unavailable; profile remains reserved".to_owned());
    };
    let child = spawn_admitted_login(
        login,
        providers,
        provider,
        spec.generation,
        request,
        deadline,
        containment.identity(),
        &mut unit_guard,
        &mut process,
    )?;
    relay.starting();
    let status = login_process::run_contained(
        child,
        &mut login.cancel,
        &mut login.input,
        deadline,
        |line| relay.line(&line),
        containment,
    )
    .await;
    // run() returns Cleanup whenever the leader's wait is unconfirmed. All
    // other returned outcomes have reaped the leader, including cancellation.
    // Confirm the transient systemd unit exited BEFORE recording tree exit.
    if matches!(status, Err(login_process::Failure::Cleanup)) {
        let _ = unit_guard.finish(providers, true).await;
    } else {
        unit_guard
            .finish(providers, status.is_err())
            .await
            .map_err(|_| {
                "native login unit exit unconfirmed; reconciliation required".to_owned()
            })?;
        providers
            .record_native_login_tree_exit(
                provider,
                spec.generation,
                request,
                matches!(&status, Ok(exit) if exit.success()),
            )
            .map_err(|_| {
                "native login exit persistence failed; reconciliation required".to_owned()
            })?;
    }
    let sessions = login.sessions.lock();
    let status = login_process::reconcile(
        status,
        sessions.contains_key(request),
        &login.cancel,
        deadline,
    )
    .map_err(|error| format!("{}; native profile remains reserved", error.detail()))?;
    if !status.success() {
        return Err("native login did not complete; profile remains reserved".into());
    }
    // Serialize completion with cancellation. Failure, task abortion and a
    // lost event all retain the native home; none rerun login or export tokens.
    let profile = providers
        .complete_native_profile(provider, spec.generation, request)
        .map_err(|_| "native identity verification failed; profile remains reserved".to_owned())?;
    events
        .send(MachineEvent::NativeProfileCompleted { profile })
        .map_err(|_| "Controller disconnected; native completion retained locally".into())
}

#[allow(clippy::too_many_arguments)]
fn spawn_bound_login(
    login: &LoginIo,
    providers: &MachinePluginStore,
    provider: &str,
    generation: u64,
    request: &str,
    deadline: tokio::time::Instant,
    identity: &crate::cgroup::ContainmentIdentity,
    unit_guard: &mut network_policy::TransientUnitGuard,
    process: &mut tokio::process::Command,
) -> Result<tokio::process::Child, String> {
    // Canonical lock order: `login_sessions` -> `auth_candidates`. Holding both
    // across cancel/fence checks, reservation persistence, and synchronous spawn
    // prevents a login from starting after cancellation or an account Stop fence.
    let sessions = login.sessions.lock();
    if !sessions.contains_key(request) {
        drop(sessions);
        unit_guard.disarm();
        let _ = providers.record_native_login_unstarted(provider, generation, request);
        return Err(login_process::Failure::Cancelled.detail().into());
    }
    if let Err(error) = login_process::check(&login.cancel, deadline) {
        drop(sessions);
        unit_guard.disarm();
        let _ = providers.record_native_login_unstarted(provider, generation, request);
        return Err(error.detail().to_owned());
    }
    providers
        .bind_and_spawn_native_login_process(
            provider,
            generation,
            request,
            identity,
            unit_guard.unit_binding(),
            || process.spawn(),
        )
        .map_err(|_| {
            unit_guard.disarm();
            "native login process launch refused".to_owned()
        })
}

/// Publishes the login challenge once its URL (and, for a device flow, its
/// code) appeared in the authentication process's output.
struct ChallengeRelay<'a> {
    request: &'a str,
    provider: &'a str,
    device: bool,
    events: &'a tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    url: Option<String>,
    code: Option<String>,
    sent: bool,
    expires_at_ms: i64,
}

impl ChallengeRelay<'_> {
    fn starting(&self) {
        let _ = self.events.send(MachineEvent::LoginState {
            busy: None,
            request_id: self.request.into(),
            provider: self.provider.into(),
            state: AuthState::Pending,
            account_label: None,
            detail: Some("starting native browser authorization".into()),
        });
    }

    fn line(&mut self, line: &str) {
        let (next_url, next_code) = login_challenge_tokens(line);
        if next_url.is_some() {
            self.url = next_url;
        }
        if next_code.is_some() {
            self.code = next_code;
        }
        if !self.sent
            && (!self.device || self.code.is_some())
            && let Some(url) = self.url.clone()
        {
            let _ = self.events.send(MachineEvent::LoginChallenge {
                request_id: self.request.into(),
                provider: self.provider.into(),
                verification_url: url,
                user_code: self.code.clone(),
                input_required: !self.device,
                input_label: None,
                secret_input: false,
                expires_at_ms: self.expires_at_ms,
            });
            self.sent = true;
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn spawn_admitted_login(
    login: &LoginIo,
    providers: &MachinePluginStore,
    provider: &str,
    generation: u64,
    request: &str,
    deadline: tokio::time::Instant,
    identity: &crate::cgroup::ContainmentIdentity,
    unit_guard: &mut network_policy::TransientUnitGuard,
    process: &mut tokio::process::Command,
) -> Result<tokio::process::Child, String> {
    let unit = unit_guard
        .unit_binding()
        .map(|(name, path)| (name.to_owned(), path.map(str::to_owned)));
    let mut spawn = || {
        spawn_bound_login(
            login, providers, provider, generation, request, deadline, identity, unit_guard,
            process,
        )
    };
    if let Some(lease) = crate::account_admission::current() {
        lease
            .spawn_bound(
                identity,
                unit.as_ref()
                    .map(|(unit, path)| (unit.as_str(), path.as_deref())),
                None,
                || spawn().map_err(anyhow::Error::msg),
            )
            .map_err(|error| error.to_string())
    } else {
        spawn()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec() -> NativeLoginSpec {
        NativeLoginSpec {
            generation: 1,
            method: "native".into(),
            provider_version: "fixture".into(),
            generation_digest: "sha256:fixture".into(),
        }
    }

    #[test]
    fn native_dispatch_requires_account_protocol_and_rejects_secret_fields() {
        let command = MachineCommand::BeginNativeLogin {
            request_id: "request".into(),
            provider: "claude-code".into(),
            account_id: uuid::Uuid::new_v4().to_string().try_into().unwrap(),
            spec: spec(),
        };
        assert_eq!(
            command.minimum_protocol(),
            crate::machine_protocol::PROVIDER_ACCOUNT_PROTOCOL_VERSION
        );
        let encoded = serde_json::to_value(command).unwrap();
        assert!(serde_json::from_value::<MachineCommand>(encoded).is_ok());
        let mut invalid = serde_json::to_value(spec()).unwrap();
        invalid["token"] = serde_json::json!("must not be accepted");
        assert!(serde_json::from_value::<NativeLoginSpec>(invalid).is_err());
    }

    #[tokio::test]
    async fn cancelled_native_login_never_prepares_or_dispatches() {
        let temp = tempfile::tempdir().unwrap();
        let root = MachinePluginStore::new(
            temp.path(),
            crate::machine_protocol::Platform::Linux,
            "x86_64".into(),
        )
        .unwrap();
        let store = root
            .for_account(&uuid::Uuid::new_v4().to_string().try_into().unwrap())
            .unwrap();
        let (_cancel_tx, cancel) = tokio::sync::watch::channel(true);
        let (_input_tx, input) = tokio::sync::mpsc::channel(1);
        let (events, mut received) = tokio::sync::mpsc::unbounded_channel();
        let mut login = LoginIo {
            cancel,
            input,
            sessions: Default::default(),
        };
        assert_eq!(
            run(
                "request",
                "claude-code",
                &spec(),
                &store,
                &events,
                &mut login,
            )
            .await
            .unwrap_err(),
            "login cancelled"
        );
        assert!(received.try_recv().is_err());
    }
}
