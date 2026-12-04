use std::path::Path;
use std::sync::Arc;

use axum::{Extension, http::StatusCode};
use serde_json::{Value, json};

use crate::config::{Config, Handle, Scope};
use crate::core::{Hub, Inbound, Outbound, SessionOrigin, SessionRegistration};
use crate::machine_convergence::{
    ConvergenceFreeze, ConvergenceState, DesiredComponentSource, PluginDesiredSource,
};
use crate::server::agent_api_bridge::Invocation;
use crate::server::machine_connection::MachineSnapshots;
use crate::server::{
    AppState, AuthenticatedProductRequest, MachineControl, Observability, ProductPrincipal,
    RuntimeRouter, Supervisor, UsageService, WebPushService, client_ws, provider_accounts,
    session_tasks, state::AppStateInputs, subagents,
};
use crate::store::subagents::{
    AdmitSubagentStart, AdmitSubagentStartOutcome, AdmitSubagentTurn, AdmitSubagentTurnOutcome,
    SettleSubagentTurn, SubagentState, SubagentStopTarget, SubagentTurnState,
    SubagentWorkspaceMode,
};
use crate::store::{ProductUser, Store};

const OWNER: &str = "11111111111111111111111111111111";
const PARENT: &str = "sess-stop-parent";
const CHILD: &str = "sess-stop-child";
const SUBAGENT: &str = "sub-22222222222222222222222222222222";
const MACHINE: &str = "hawk";

async fn app_state(store: Store, data: &Path) -> Arc<AppState> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let hub = Hub::new();
    let service = crate::service_identity::load_or_create(data).unwrap();
    let service_id = service.as_str().to_owned();
    let machine_control = Arc::new(MachineControl::new(service));
    let runtime_router = RuntimeRouter::new();
    let service_config = Handle::new(Config::defaults(Scope::Service));
    let plugin_catalog = Arc::new(crate::plugin_catalog::PluginCatalog::open(data, None).unwrap());
    let desired_components = Arc::new(DesiredComponentSource::load(None, 0).unwrap());
    let component_convergence = Arc::new(ConvergenceState::default());
    let convergence_freeze = Arc::new(ConvergenceFreeze::new(data));
    let desired_plugins = Arc::new(PluginDesiredSource::new(data));
    let machine_snapshots = MachineSnapshots {
        store: Some(store.clone()),
        hub: hub.clone(),
        machine_control: Arc::clone(&machine_control),
        runtime_router: Arc::clone(&runtime_router),
        desired_components: Arc::clone(&desired_components),
        component_convergence: Arc::clone(&component_convergence),
        convergence_freeze: Arc::clone(&convergence_freeze),
        desired_plugins: Arc::clone(&desired_plugins),
        product_auth_enabled: true,
        revision: Arc::default(),
        service_config: service_config.clone(),
    };
    AppState::build(AppStateInputs {
        service_id: service_id.clone(),
        service_config_path: Scope::Service.path_in(data),
        service_config,
        supervisor: Arc::new(Supervisor::new(
            hub.clone(),
            data.to_path_buf(),
            0,
            Arc::clone(&runtime_router),
        )),
        hub,
        store: Some(store.clone()),
        persistence_health: None,
        shutdown: tokio::sync::watch::channel(false).1,
        runtime_health: Arc::default(),
        runtime_router,
        machine_control,
        machine_snapshots,
        plugin_storage: store.plugin_storage(plugin_catalog.plugin_dir.clone()),
        provider_catalog: Arc::new(
            crate::provider_catalog::ProviderCatalog::open(data, Arc::clone(&plugin_catalog))
                .unwrap(),
        ),
        plugin_catalog,
        provider_auth: provider_accounts::retirement::open_provider_auth(data).unwrap(),
        telemetry_binding_fence: crate::telemetry_binding::LegacyFence::recover(None, &service_id)
            .await
            .unwrap(),
        telemetry_writer_admission: None,
        plugin_lifecycle_fences: Arc::default(),
        desired_machine_components: desired_components,
        component_convergence,
        convergence_freeze,
        desired_machine_plugins: desired_plugins,
        web_root: data.join("web"),
        usage: UsageService::new(Some(store), None),
        code_cache: crate::code_cache::CodeCache::open(data.join("code-cache"), 1_000_000).unwrap(),
        code_navigation_admission: false,
        project_placement: crate::project_placement::Store::new(data, None).unwrap(),
        colocated_machines: Default::default(),
        allow_colocated_trusted_unattended: false,
        zed_adapter_socket: None,
        observability: Observability::start(None, crate::logs::Fanout(Vec::new()), None),
        ui_logs: crate::ui_logs::UiLogWriter::disabled(),
        web_push: WebPushService::open(data).unwrap(),
        product_auth_enabled: true,
        product_authentication: Arc::new(crate::auth_plugins::ProductAuthentication::disabled()),
        agent_api: Arc::new(cowboy_server_agent_api::server::agent_api::Bridge),
    })
}

async fn register_sessions(hub: &Hub, store: &Store) {
    store
        .insert_user(&ProductUser {
            id: OWNER.into(),
            username: "stop-test-owner".into(),
            password_algo: "disabled".into(),
            password_hash: "!test-login-disabled".into(),
            created_at_ms: 1,
            updated_at_ms: 1,
            disabled_at_ms: None,
        })
        .await
        .unwrap();
    for id in [PARENT, CHILD] {
        hub.create_session(SessionRegistration {
            id: id.into(),
            provider: "antigravity".into(),
            provider_version: "1.0.0".into(),
            provider_generation_digest: "fixture".into(),
            provider_account_id: Default::default(),
            provider_auth_generation: None,
            provider_behavior: None,
            machine_id: MACHINE.into(),
            workspace_id: Some("test-workspace".into()),
            workspace_name: None,
            workspace_source_path: None,
            execution_binding: None,
            cwd: "/tmp/stop-fixture".into(),
            title: "Stop fixture".into(),
            origin: SessionOrigin::Web,
            system: false,
            owner_user_id: Some(OWNER.into()),
            owner_username: None,
        });
        store
            .insert_session(&hub.session_info(id).unwrap().meta)
            .await
            .unwrap();
    }
}

async fn start_subagent(store: &Store) {
    let start = store
        .admit_subagent_start(AdmitSubagentStart {
            subagent_id: SUBAGENT.into(),
            parent_session_id: PARENT.into(),
            child_session_id: CHILD.into(),
            operation_id: "start-first".into(),
            args_hash: "first-args".into(),
            owner_user_id: OWNER.into(),
            provider_account_id: String::new(),
            runtime_machine_id: MACHINE.into(),
            target_machine_id: MACHINE.into(),
            type_name: "research".into(),
            role: "Inspect".into(),
            workspace_mode: SubagentWorkspaceMode::Branch,
            model: None,
            enable_write_tools: true,
            enable_mcp_tools: false,
            prompt_preview: "First".into(),
            clear_generation: 0,
            now_ms: 2,
        })
        .await
        .unwrap();
    assert!(matches!(start, AdmitSubagentStartOutcome::Admitted(_)));
    store
        .mark_subagent_running(SUBAGENT, 1, Some("/tmp/child-fixture"), None, 6)
        .await
        .unwrap()
        .unwrap();
    record_turn_delivery(store, 1).await;
}

async fn record_turn_delivery(store: &Store, seq: i64) {
    store
        .record_subagent_turn_delivery(
            CHILD,
            &format!("subagent-turn:{SUBAGENT}:{seq}"),
            "worker-1",
            &format!("turn-{seq}"),
        )
        .await
        .unwrap();
}

async fn advance_child(store: &Store) {
    store
        .settle_subagent_turn(SettleSubagentTurn {
            subagent_id: SUBAGENT.into(),
            expected_turn_seq: 1,
            next_session_state: SubagentState::Idle,
            turn_state: SubagentTurnState::Completed,
            report: None,
            error: None,
            notice_text: None,
            current_parent_clear_generation: 0,
            now_ms: 7,
        })
        .await
        .unwrap()
        .unwrap();
    let second = store
        .admit_subagent_turn(AdmitSubagentTurn {
            parent_session_id: PARENT.into(),
            subagent_id: SUBAGENT.into(),
            operation_id: "start-second".into(),
            args_hash: "second-args".into(),
            prompt_preview: "Second".into(),
            now_ms: 8,
        })
        .await
        .unwrap();
    assert!(matches!(second, AdmitSubagentTurnOutcome::Admitted { .. }));
    record_turn_delivery(store, 2).await;
}

async fn http_stop(
    state: &Arc<AppState>,
    auth: &AuthenticatedProductRequest,
    target: &SubagentStopTarget,
) {
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .unwrap();
    let address = listener.local_addr().unwrap();
    let router = session_tasks::routes()
        .with_state(Arc::clone(state))
        .layer(Extension(auth.clone()));
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let reply = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap()
        .post(format!(
            "http://{address}/api/sessions/{PARENT}/tasks/tier_b_durable:{SUBAGENT}:1/stop"
        ))
        .json(&json!({"expected_target": target, "operation_id": "stop-http"}))
        .send()
        .await
        .unwrap();
    assert_eq!(reply.status(), StatusCode::CONFLICT);
    let payload: Value = reply.json().await.unwrap();
    assert_eq!(payload["status"], "stale");
    server.abort();
    assert!(server.await.unwrap_err().is_cancelled());
}

async fn ws_stop(
    state: &Arc<AppState>,
    auth: &AuthenticatedProductRequest,
    target: &SubagentStopTarget,
) {
    for target in [Some(target.clone()), None] {
        let message = serde_json::to_string(&Inbound::CancelSubagent {
            session_id: PARENT.into(),
            subagent_session_id: SUBAGENT.into(),
            expected_target: target,
            operation_id: Some("stop-ws".into()),
        })
        .unwrap();
        let mut frames = state.hub.subscribe();
        assert!(
            !client_ws::handle_command(
                state,
                &auth.principal,
                &auth.caller,
                &message,
                &mut Default::default(),
                None,
            )
            .await
        );
        let frame = frames.try_recv().unwrap();
        assert!(
            matches!(frame.outbound(), Outbound::Error { session_id: Some(id), message }
            if id == PARENT && message.starts_with("command failed: stale:")),
            "{frame:?}"
        );
    }
}

async fn mcp_stop(state: &Arc<AppState>, store: Store, target: &SubagentStopTarget) {
    let parent = state.hub.session_info(PARENT).unwrap().meta;
    let ledger =
        crate::managed_calls::service::Ledger::for_parent(store, &state.service_id, &parent)
            .unwrap();
    let reply = state
        .agent_api
        .invoke(
            state,
            &parent,
            &ledger,
            "subagents.stop",
            json!({"expected_target": target, "subagent_id": SUBAGENT}),
            Some("stop-mcp"),
            Invocation {
                clear_epoch: None,
                grant_id: "stop-fixture-grant".into(),
                worker_epoch: None,
                peer_wait_ms: 0,
                peer_wait_supported: false,
            },
        )
        .await;
    assert_eq!(reply["error"]["code"], "stale", "{reply}");
}

async fn turn_scoped_stop_entrypoints(url: &str) {
    let scratch = tempfile::tempdir().unwrap();
    let store = Store::connect(url, scratch.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    let state = app_state(store.clone(), scratch.path()).await;
    register_sessions(&state.hub, &store).await;
    start_subagent(&store).await;
    let target = store
        .subagent_turn(SUBAGENT, 1)
        .await
        .unwrap()
        .unwrap()
        .stop_target()
        .unwrap();
    let mut plan_stops = subagents::plan_mode_stop_requests(&store, PARENT).await;
    assert_eq!(plan_stops.len(), 1);
    advance_child(&store).await;

    let auth = AuthenticatedProductRequest {
        principal: ProductPrincipal {
            user_id: OWNER.into(),
            username: "stop-test-owner".into(),
            role: crate::admin::AdminRole::Owner,
        },
        caller: crate::prompt_origin::RequestCaller::Person,
        cookie_session: None,
        device_identity: None,
        permissions: None,
    };
    http_stop(&state, &auth, &target).await;
    ws_stop(&state, &auth, &target).await;
    mcp_stop(&state, store.clone(), &target).await;
    assert_eq!(
        plan_stops
            .pop()
            .unwrap()
            .request(&state)
            .await
            .unwrap_err()
            .code,
        "stale"
    );

    let current = store.subagent_turn(SUBAGENT, 2).await.unwrap().unwrap();
    assert_eq!(current.state, SubagentTurnState::Running);
    assert_eq!(current.delivery_turn_id.as_deref(), Some("turn-2"));
    assert_eq!(current.cancel_operation_id, None);
    assert_eq!(current.cancel_state, None);
    state.observability.drain().await;
}

#[tokio::test]
async fn sqlite_turn_scoped_stop_entrypoints() {
    turn_scoped_stop_entrypoints("sqlite::memory:").await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres"]
async fn postgres_turn_scoped_stop_entrypoints() {
    turn_scoped_stop_entrypoints(&std::env::var("COWBOY_TEST_POSTGRES_URL").unwrap()).await;
}
