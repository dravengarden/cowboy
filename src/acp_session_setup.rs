use super::{
    ClientState, Error, NativeStart, PathBuf, ResumeMethod, SessionConfigOption, SessionId,
    StartupPhase, fork_session_request, load_session_request, new_session_request,
    projected_auth_error, resume_session_request, select_resume_method,
};
use agent_client_protocol::v1::schema::{AgentCapabilities, Meta, SessionModeState};
use agent_client_protocol::v2::schema as v2;
use agent_client_protocol::{Agent, ConnectionTo};
use std::sync::atomic::Ordering;
use tokio::sync::watch;

/// The native thread and its initial configuration, shared by the driver.
pub(super) struct EstablishedSession {
    pub(super) id: SessionId,
    pub(super) modes: Option<SessionModeState>,
    pub(super) config_options: Option<Vec<SessionConfigOption>>,
    pub(super) meta: Option<Meta>,
}

pub(super) async fn establish_v1(
    state: &ClientState,
    cx: &ConnectionTo<Agent>,
    start: NativeStart,
    cwd: PathBuf,
    provider_id: &str,
    startup_phase: &watch::Sender<StartupPhase>,
    capabilities: AgentCapabilities,
) -> Result<EstablishedSession, Error> {
    let memory_servers = state.memory.as_ref().map_or_else(Vec::new, |memory| {
        memory.mcp_servers(capabilities.mcp_capabilities.http)
    });
    let auth_error = |can_rebind, error| {
        projected_auth_error(provider_id, state.service_auth_projected, can_rebind, error)
    };
    let session_id = &state.session_id;
    match start {
        NativeStart::New => {
            startup_phase.send_replace(StartupPhase::New);
            let opened = cx
                .send_request(new_session_request(provider_id, cwd).mcp_servers(memory_servers))
                .block_task()
                .await
                .map_err(|error| auth_error(true, error))?;
            state
                .sink
                .set_agent_session_id(session_id, opened.session_id.0.to_string());
            tracing::info!(session = %session_id, acp_id = %opened.session_id.0, "session created");
            Ok(EstablishedSession {
                id: opened.session_id,
                modes: opened.modes,
                config_options: opened.config_options,
                meta: opened.meta,
            })
        }
        NativeStart::Fork(fork) => {
            if capabilities.session_capabilities.fork.is_none() {
                return Err(Error::invalid_request().data(
                    "agent does not support session/fork; refusing to start the fork as an empty session",
                ));
            }
            startup_phase.send_replace(StartupPhase::Fork);
            let opened = cx
                .send_request(
                    fork_session_request(provider_id, &fork, cwd).mcp_servers(memory_servers),
                )
                .block_task()
                .await
                .map_err(|error| auth_error(false, error))?;
            state
                .sink
                .set_forked_agent_session_id(session_id, opened.session_id.0.to_string());
            tracing::info!(session = %session_id, source_acp_id = %fork.agent_session_id,
                acp_id = %opened.session_id.0, at_message = fork.message_id.is_some(), "session forked via session/fork");
            Ok(EstablishedSession {
                id: opened.session_id,
                modes: opened.modes,
                config_options: opened.config_options,
                meta: opened.meta,
            })
        }
        NativeStart::Resume(id) => {
            let method = select_resume_method(capabilities.session_capabilities.resume.is_some(), capabilities.load_session)
                .ok_or_else(|| Error::invalid_request().data("agent supports neither session/resume nor session/load; refusing to replace the existing native thread"))?;
            let id = SessionId::new(id);
            match method {
                ResumeMethod::Resume => {
                    startup_phase.send_replace(StartupPhase::Resume);
                    let opened = cx
                        .send_request(
                            resume_session_request(provider_id, id.clone(), cwd)
                                .mcp_servers(memory_servers),
                        )
                        .block_task()
                        .await
                        .map_err(|error| auth_error(false, error))?;
                    tracing::info!(session = %session_id, acp_id = %id.0, "session resumed via session/resume");
                    Ok(EstablishedSession {
                        id,
                        modes: opened.modes,
                        config_options: opened.config_options,
                        meta: opened.meta,
                    })
                }
                ResumeMethod::Load => {
                    startup_phase.send_replace(StartupPhase::Load);
                    // Older agents replay retained history during load. Cowboy
                    // already owns that transcript.
                    state.suppress_updates.store(true, Ordering::SeqCst);
                    let loaded = cx
                        .send_request(
                            load_session_request(provider_id, id.clone(), cwd)
                                .mcp_servers(memory_servers),
                        )
                        .block_task()
                        .await;
                    state.suppress_updates.store(false, Ordering::SeqCst);
                    let opened = loaded.map_err(|error| auth_error(false, error))?;
                    tracing::info!(session = %session_id, acp_id = %id.0, "session resumed via session/load");
                    Ok(EstablishedSession {
                        id,
                        modes: opened.modes,
                        config_options: opened.config_options,
                        meta: opened.meta,
                    })
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)] // Uses the same startup inputs as v1 plus the v2 replay state.
pub(super) async fn establish_v2(
    state: &ClientState,
    cx: &ConnectionTo<Agent>,
    start: NativeStart,
    cwd: PathBuf,
    provider_id: &str,
    startup_phase: &watch::Sender<StartupPhase>,
    capabilities: v2::AgentCapabilities,
    runtime: &super::v2_protocol::Session,
) -> Result<EstablishedSession, Error> {
    use super::v2_protocol::{cast, config_options, report_commands};

    let capabilities = capabilities
        .session
        .ok_or_else(|| Error::invalid_request().data("ACP v2 agent lacks session capabilities"))?;
    let mcp_http = capabilities
        .mcp
        .as_ref()
        .is_some_and(|mcp| mcp.http.is_some());
    let memory_servers = state
        .memory
        .as_ref()
        .map_or_else(Vec::new, |memory| memory.mcp_servers(mcp_http));
    let auth_error = |can_rebind, error| {
        projected_auth_error(provider_id, state.service_auth_projected, can_rebind, error)
    };
    let initial_options = take_v2_initial_config_options(state, runtime, &capabilities);
    let (id, config, commands, meta) = match start {
        NativeStart::New => {
            startup_phase.send_replace(StartupPhase::New);
            let mut request: v2::NewSessionRequest =
                cast(new_session_request(provider_id, cwd).mcp_servers(memory_servers))?;
            request.config_options = initial_options;
            let response = cx
                .send_request(request)
                .block_task()
                .await
                .map_err(|error| auth_error(true, error))?;
            state
                .sink
                .set_agent_session_id(&state.session_id, response.session_id.0.to_string());
            (
                response.session_id,
                response.config_options,
                response.available_commands,
                response.meta,
            )
        }
        NativeStart::Resume(id) => {
            startup_phase.send_replace(StartupPhase::Resume);
            let mut request: v2::ResumeSessionRequest = cast(
                resume_session_request(provider_id, SessionId::new(id.as_str()), cwd)
                    .mcp_servers(memory_servers),
            )?;
            runtime.begin_resume(&mut request, provider_id);
            request.config_options = initial_options;
            let response = cx
                .send_request(request)
                .block_task()
                .await
                .map_err(|error| auth_error(false, error))?;
            runtime.finish_resume(state)?;
            (
                v2::SessionId::new(id),
                response.config_options,
                response.available_commands,
                response.meta,
            )
        }
        NativeStart::Fork(fork) => {
            startup_phase.send_replace(StartupPhase::Fork);
            if capabilities.fork.is_none() {
                return Err(
                    Error::invalid_request().data("ACP v2 agent does not support session/fork")
                );
            }
            let mut request: v2::ForkSessionRequest =
                cast(fork_session_request(provider_id, &fork, cwd).mcp_servers(memory_servers))?;
            request.config_options = initial_options;
            let response = cx
                .send_request(request)
                .block_task()
                .await
                .map_err(|error| auth_error(false, error))?;
            state
                .sink
                .set_forked_agent_session_id(&state.session_id, response.session_id.0.to_string());
            (
                response.session_id,
                response.config_options,
                response.available_commands,
                response.meta,
            )
        }
    };
    runtime.establish(&id);
    report_commands(state, commands)?;
    let session = SessionId::new(id.0);
    Ok(EstablishedSession {
        config_options: Some(
            v2_startup_options(state, cx, &session, config_options(config)?).await,
        ),
        id: session,
        modes: None,
        meta: meta.map(cast).transpose()?,
    })
}

fn take_v2_initial_config_options(
    state: &ClientState,
    runtime: &super::v2_protocol::Session,
    capabilities: &v2::SessionCapabilities,
) -> Vec<v2::InitialSessionConfigOption> {
    let preferences = runtime.take_initial_config_preferences();
    v2_initial_config_options(
        &state.provider_id,
        state.sink.session_is_managed_read_only(&state.session_id)
            || state.sink.session_is_system(&state.session_id),
        capabilities,
        preferences.as_ref(),
    )
}

pub(super) fn v2_initial_config_options(
    provider_id: &str,
    managed_read_only: bool,
    capabilities: &v2::SessionCapabilities,
    preferences: Option<&serde_json::Map<String, serde_json::Value>>,
) -> Vec<v2::InitialSessionConfigOption> {
    if capabilities.options.is_none() || managed_read_only {
        return Vec::new();
    }
    // The map already has unique keys. Sort explicitly because serde_json's
    // preserve_order feature may be enabled by another crate in the graph.
    let mut entries: Vec<_> = preferences.into_iter().flatten().collect();
    entries.sort_unstable_by_key(|(key, _)| *key);
    let mut options: Vec<_> = entries
        .into_iter()
        .filter_map(|(key, value)| {
            if key.is_empty() {
                return None;
            }
            let value = match value {
                serde_json::Value::String(value) => v2::SessionConfigOptionValue::id(value.clone()),
                serde_json::Value::Bool(value) => v2::SessionConfigOptionValue::boolean(*value),
                _ => return None,
            };
            Some(v2::InitialSessionConfigOption::new(key.clone(), value))
        })
        .collect();
    if let Some(mode) = super::startup_full_access_mode(provider_id)
        && !options
            .iter()
            .any(|option| option.config_id.0.as_ref() == "mode")
    {
        options.push(v2::InitialSessionConfigOption::new(
            "mode",
            v2::SessionConfigOptionValue::id(mode),
        ));
    }
    options
}

async fn v2_startup_options(
    state: &ClientState,
    cx: &ConnectionTo<Agent>,
    session: &SessionId,
    options: Vec<SessionConfigOption>,
) -> Vec<SessionConfigOption> {
    use agent_client_protocol::v1::schema::{SessionConfigKind, SetSessionConfigOptionRequest};
    let Some(mode) = super::startup_full_access_mode(&state.provider_id) else {
        return options;
    };
    if state.sink.session_is_managed_read_only(&state.session_id)
        || !options.iter().any(|option| {
            option.id.0.as_ref() == "mode"
                && matches!(&option.kind, SessionConfigKind::Select(select)
                    if select.current_value.0.as_ref() != mode
                    && super::config_select_options_contain(&select.options, mode))
        })
    {
        return options;
    }
    match super::v2_protocol::set_config(
        cx,
        SetSessionConfigOptionRequest::new(session.clone(), "mode", mode),
    )
    .await
    {
        Ok(reply) => reply.config_options,
        Err(error) => {
            tracing::warn!(%error, %mode, "setting ACP v2 startup mode failed");
            options
        }
    }
}
