//! `MachineCommand` family routed by `handle_machine_command`: Session execution, code buffers, project listing, worker exits, adapter and Plugin host requests, and reconciliation.

use super::*;

mod account_remove;
mod native_purge;

/// Run one execution request off the read loop and report its response.
/// The Session's workspace is admitted where this Machine prepared or
/// recovered it, bound to the Session and its binding: its root object is
/// what a worktree-only read (HTML widget sources) is bound to. Replaying
/// the same preparation keeps the recorded object.
fn spawn_execution(
    execution_manager: &Arc<execution::Manager>,
    workspaces: &Arc<WorkspaceConfig>,
    events: &tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    request_id: String,
    request: Box<crate::machine_protocol::execution::Request>,
) {
    use crate::machine_protocol::execution::{Action, Response};
    let session_identities = Arc::clone(&workspaces.session_identities);
    let workspaces = workspaces.snapshot().workspaces;
    let (execution_manager, events) = (Arc::clone(execution_manager), events.clone());
    let prepared_session = match &request.action {
        Action::Prepare { session_id, .. } | Action::Recover { session_id, .. } => {
            Some(session_id.clone())
        }
        _ => None,
    };
    tokio::spawn(async move {
        let response = execution_manager.request(*request, &workspaces).await;
        if let Response::Prepared { binding } = &response
            && let Some(session_id) = &prepared_session
            && let Err(error) = session_identities.lock().admit_prepared(
                session_id,
                &binding.workspace.cwd,
                workspace_identity::Preparation::Binding(binding.id.clone()),
            )
        {
            tracing::warn!(%error, "Session root not admitted");
        }
        let _ = events.send(MachineEvent::ExecutionResponse {
            request_id,
            response: Box::new(response),
        });
    });
}

pub(super) fn handle(
    command: MachineCommand,
    context: MachineCommandContext,
    execution: &PluginExecutionScope,
) {
    let MachineCommandContext {
        protocol,
        execution_manager,
        service_id,
        machine_id,
        events,
        components,
        providers,
        zed_adapter_socket,
        code_adapter_socket,
        worktree_roots,
        workspaces,
        login_sessions,
        durable_state,
        ..
    } = context;
    match command {
        MachineCommand::Execution {
            request_id,
            request,
        } => spawn_execution(
            &execution_manager,
            &workspaces,
            &events,
            request_id,
            request,
        ),
        MachineCommand::CodeBufferNavigation {
            request_id,
            request,
        } => {
            let invocation = execution.code_navigation(*request);
            tokio::spawn(async move {
                let result = async {
                    Ok::<_, anyhow::Error>(serde_json::to_value(
                        providers.navigate_code_buffer(invocation?).await?,
                    )?)
                }
                .await;
                let _ = events.send(MachineEvent::AdapterResponse {
                    request_id,
                    accepted: result.is_ok(),
                    payload: result.ok(),
                    detail: None,
                    refusal: None,
                });
            });
        }
        MachineCommand::CodeBufferSync {
            request_id,
            request,
        } => {
            // Capture the actual connection before spawning or waiting. Wire
            // data and a read lease alone cannot construct an invocation.
            let invocation = execution.code_buffer_sync(*request);
            tokio::spawn(async move {
                let result = async {
                    Ok::<_, anyhow::Error>(serde_json::to_value(
                        providers.synchronize_code_buffer(invocation?).await?,
                    )?)
                }
                .await;
                let _ = events.send(MachineEvent::AdapterResponse {
                    request_id,
                    accepted: result.is_ok(),
                    payload: result.ok(),
                    detail: None,
                    refusal: None,
                });
            });
        }
        MachineCommand::Projects {
            request_id,
            service_id: requested_service,
            machine_id: requested_machine,
            request,
        } => {
            if service_id.as_deref() != Some(requested_service.as_str())
                || machine_id != requested_machine
            {
                let _ = events.send(MachineEvent::AdapterResponse {
                    request_id,
                    accepted: false,
                    payload: None,
                    detail: Some("Project request site mismatch".into()),
                    refusal: None,
                });
                return;
            }
            tokio::spawn(async move {
                let mutation = matches!(
                    request,
                    crate::machine_protocol::projects::Request::Upsert { .. }
                        | crate::machine_protocol::projects::Request::Remove { .. }
                        | crate::machine_protocol::projects::Request::Adopt { .. }
                );
                let registry = Arc::clone(&workspaces);
                let result = tokio::task::spawn_blocking(move || registry.project_request(request))
                    .await
                    .map_err(anyhow::Error::from)
                    .and_then(std::convert::identity);
                if mutation && result.is_ok() {
                    let components =
                        collect_inventory(&components, zed_adapter_socket.as_deref()).await;
                    let (snapshot, identities) = workspaces.advertisement();
                    let _ = events.send(MachineEvent::Inventory {
                        components,
                        workspace_identities: Some(identities),
                        workspaces: Some(snapshot.workspaces),
                        workspace_revision: snapshot.revision,
                        workspace_owner: Some(snapshot.owner),
                        observed_at_ms: unix_ms(),
                    });
                }
                let _ = events.send(MachineEvent::AdapterResponse {
                    request_id,
                    accepted: result.is_ok(),
                    payload: result.as_ref().ok().cloned(),
                    detail: result.err().map(|error| format!("{error:#}")),
                    refusal: None,
                });
            });
        }
        MachineCommand::QueryWorkerExit { request_id, worker } => {
            query_worker_exit(protocol, &providers, &events, request_id, &worker);
        }
        MachineCommand::AccountSandboxFence { request_id, fence } => {
            spawn_fence(
                providers,
                durable_state,
                login_sessions,
                events,
                request_id,
                fence,
            );
        }
        MachineCommand::AccountSandboxRemove { request_id, remove } => {
            account_remove::spawn(
                providers,
                durable_state,
                login_sessions,
                events,
                request_id,
                remove,
            );
        }
        MachineCommand::PurgeNativeConversation { request_id, purge } => {
            native_purge::spawn(providers, durable_state, events, request_id, purge);
        }
        MachineCommand::AdapterRequest {
            request_id,
            adapter,
            payload,
            workspace_incarnation,
        } => {
            #[cfg(target_os = "linux")]
            let observer_grant = (adapter == crate::machine_protocol::code_observer::ADAPTER)
                .then(|| observation::capture(&payload, execution_manager.calls()))
                .flatten();
            #[cfg(not(target_os = "linux"))]
            let observer_grant = None;
            tokio::spawn(run_adapter_request(
                request_id,
                adapter,
                payload,
                AdapterRequestContext {
                    observer_grant,
                    providers,
                    zed_adapter_socket,
                    code_adapter_socket,
                    worktree_roots,
                    workspaces: workspaces.snapshot().workspaces,
                    // The live registry, not the advertised snapshot: the root
                    // may have been replaced since the last advertisement.
                    root_identities: workspaces.identities(),
                    session_identities: Arc::clone(&workspaces.session_identities),
                    session_workspaces: Arc::clone(&workspaces),
                    workspace_incarnation,
                    events,
                    durable_state,
                },
            ));
        }
        MachineCommand::InvokePluginHost {
            request_id,
            plugin_id,
            plugin_version,
            generation_digest,
            auth_generation,
            operation,
            payload,
        } => {
            spawn_plugin_host(
                providers,
                events,
                execution,
                request_id,
                crate::machine_plugins::PluginHostRequest {
                    plugin_id,
                    plugin_version,
                    generation_digest,
                    auth_generation,
                    operation,
                    payload,
                },
            );
        }
        MachineCommand::Reconcile {
            request_id,
            components: desired,
        } => {
            tokio::spawn(reconcile(request_id, desired, components, events));
        }
        other => tracing::error!(
            command = ?std::mem::discriminant(&other),
            "machine command routed to the wrong family (command_sessions)"
        ),
    }
}

async fn reconcile(
    request_id: String,
    desired: Vec<crate::machine_protocol::DesiredComponent>,
    components: Arc<ComponentStore>,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
) {
    let active = components.active().unwrap_or_default();
    let restart_host = desired.iter().any(|component| {
        component_requires_host_restart(&component.id.kind)
            && !active.iter().any(|(current, _)| {
                current.id == component.id && current.digest.eq_ignore_ascii_case(&component.digest)
            })
    });
    let result = reconcile_components(request_id, desired, components).await;
    let restart_host = accepted_component_restart(restart_host, &result);
    for event in result {
        let _ = events.send(event);
    }
    if restart_host {
        // The service manager owns host replacement. Payload processes and
        // state survive; exit only after the result has had a chance to
        // reach the controller.
        tokio::time::sleep(Duration::from_millis(500)).await;
        std::process::exit(75);
    }
}

/// Persist a monotonic account fence serialized with `Admit` and `Remove`
/// under the per-account fence gate. On `Stop`, cancel and confirm exit of
/// active logins, usage collectors, orphaned native auth processes, and every
/// worker session before reporting confirmation.
fn spawn_fence(
    providers: Arc<MachinePluginStore>,
    durable_state: crate::machine_broker::DurableStateView,
    login_sessions: LoginSessions,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    request_id: String,
    fence: crate::provider_account::AccountFenceRequest,
) {
    tokio::spawn(async move {
        let stop_after_fence = matches!(
            fence.action,
            crate::provider_account::AccountFenceAction::Stop
        );
        let provider_id = fence.provider_id.clone();
        let account_id = fence.account_id.clone();
        // Hold the per-account fence gate across persistence, teardown, and
        // confirmation so a newer `Admit` cannot interleave with an older `Stop`.
        let _account_gate = providers.lock_account_fence_gate(&account_id).await;
        let providers_for_write = Arc::clone(&providers);
        let persisted =
            tokio::task::spawn_blocking(move || providers_for_write.account_sandbox_fence(&fence))
                .await
                .map_err(anyhow::Error::from)
                .and_then(std::convert::identity);
        let result = match persisted {
            Ok(mut observation) if stop_after_fence => {
                let mut failures = Vec::new();
                if let Err(error) =
                    cancel_and_wait_account_logins(&login_sessions, &provider_id, &account_id).await
                {
                    failures.push(format!("native login stop: {error:#}"));
                }
                if let Err(error) = providers.cancel_and_drain_native_usage(&account_id).await {
                    failures.push(format!("native usage stop: {error:#}"));
                }
                match durable_state
                    .stop_account_sessions(&provider_id, &account_id)
                    .await
                {
                    Ok(stopped) => observation.stopped = stopped,
                    Err(error) => failures.push(format!("{error:#}")),
                }
                if let Err(error) = providers
                    .for_account_readonly(&account_id)
                    .recover_fenced_native_auth_processes(&provider_id)
                    .await
                {
                    failures.push(format!("native auth recovery: {error:#}"));
                }
                if failures.is_empty() {
                    Ok(observation)
                } else {
                    Err(anyhow::anyhow!("{}", failures.join("; ")))
                }
            }
            other => other,
        };
        let (observation, detail) = match result {
            Ok(observation) => (Some(observation), None),
            Err(error) => (None, Some(format!("{error:#}"))),
        };
        let _ = events.send(MachineEvent::AccountSandboxFenceObserved {
            request_id,
            observation,
            detail,
        });
    });
}

fn query_worker_exit(
    protocol: u16,
    providers: &MachinePluginStore,
    events: &tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    request_id: String,
    worker: &crate::provider_account::WorkerExitRequest,
) {
    let observation = (protocol >= crate::machine_protocol::PROVIDER_ACCOUNT_PROTOCOL_VERSION)
        .then(|| providers.observe_account_worker_exit(worker).ok().flatten())
        .flatten();
    let _ = events.send(MachineEvent::WorkerExitObserved {
        request_id,
        observation,
    });
}

fn spawn_plugin_host(
    providers: Arc<MachinePluginStore>,
    events: tokio::sync::mpsc::UnboundedSender<MachineEvent>,
    execution: &PluginExecutionScope,
    request_id: String,
    request: crate::machine_plugins::PluginHostRequest,
) {
    // Renewal has its own admission (`RenewPortableCredential`).
    if request.operation == crate::machine_protocol::PluginHostOperation::RenewCredential {
        let _ = events.send(MachineEvent::PluginHostResponse {
            request_id,
            accepted: false,
            started: false,
            payload: None,
            detail: Some("portable_renewal_unsupported".to_owned()),
        });
        return;
    }
    let invocation = execution.host(request);
    tokio::spawn(async move {
        let result = providers.invoke_host(invocation).await;
        let event = match result {
            Ok(payload) => MachineEvent::PluginHostResponse {
                request_id,
                accepted: true,
                started: true,
                payload: Some(payload),
                detail: None,
            },
            Err(failure) => MachineEvent::PluginHostResponse {
                request_id,
                accepted: false,
                started: failure.started,
                payload: None,
                detail: Some(format!("{:#}", failure.error)),
            },
        };
        let _ = events.send(event);
    });
}
