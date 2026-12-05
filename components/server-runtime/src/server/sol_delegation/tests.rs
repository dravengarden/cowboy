use super::*;
use crate::config::{Config, Scope, schema};
use crate::core::{SessionOrigin, SessionRegistration};
use crate::server::capability_exposure::test_support::{Fixture, OWNER_ID};
use crate::server::peer_notices::tests::fixture;
use crate::server::{AuthenticatedProductRequest, session_api::apply_initial_creation_settings};
use crate::store::preferences::{PreferenceChange, PreferenceResult};
use cowboy_provider_sdk::{StandardProviderSource, build_package};

fn auth(state: &AppState, caller: RequestCaller) -> AuthenticatedProductRequest {
    AuthenticatedProductRequest {
        principal: crate::product_auth::ProductPrincipal {
            user_id: OWNER_ID.into(),
            username: "owner".into(),
            role: crate::admin::AdminRole::Owner,
        },
        caller,
        cookie_session: None,
        device_identity: None,
        permissions: None,
    }
    .observe_permissions(&state.hub)
    .unwrap()
}

async fn register(
    fixture: &Fixture,
    id: &str,
    provider: &str,
    behavior: Option<ProviderBehaviorContract>,
) -> SessionMeta {
    fixture.state.hub.create_session(SessionRegistration {
        id: id.into(),
        provider: provider.into(),
        provider_version: "1.2.3".into(),
        provider_generation_digest: "signed-generation".into(),
        provider_account_id: Default::default(),
        provider_auth_generation: None,
        provider_behavior: behavior,
        machine_id: "hawk".into(),
        workspace_id: Some("cowboy".into()),
        workspace_name: None,
        workspace_source_path: Some("/sources/cowboy".into()),
        execution_binding: None,
        cwd: "/tasks/cowboy".into(),
        title: "Planning".into(),
        origin: SessionOrigin::Web,
        system: false,
        owner_user_id: Some(OWNER_ID.into()),
        owner_username: Some("owner".into()),
    });
    let meta = fixture.state.hub.session_info(id).unwrap().meta;
    fixture
        .state
        .store
        .as_ref()
        .unwrap()
        .insert_session(&meta)
        .await
        .unwrap();
    meta
}

async fn with_model(fixture: &Fixture, id: &str, provider: &str, model: &str) -> SessionMeta {
    let meta = register(fixture, id, provider, None).await;
    fixture
        .state
        .hub
        .set_config_preference(id, "model".into(), json!(model))
        .unwrap();
    meta
}

async fn owner_default(state: &AppState, revision: i64, enabled: bool) {
    let change = PreferenceChange {
        scope: DELEGATION_SCOPE.into(),
        expected_revision: revision,
        changes: json!({PREFER_SOL_FOR_NEW_SESSIONS: enabled}),
    };
    let result = state
        .store
        .as_ref()
        .unwrap()
        .update_preferences(OWNER_ID, &format!("delegation-{revision}"), &change)
        .await
        .unwrap();
    assert!(matches!(result, PreferenceResult::Applied(_)));
}

#[tokio::test]
async fn sol_delegation_eligibility_table_and_child_fences() {
    let fixture = fixture().await;
    let state = &fixture.state;
    for (index, (provider, model, expected)) in [
        ("claude-code", "opus[1m]", true),
        ("claude-code", "claude-opus-5-5", true),
        ("claude-code", "claude-fable-5-2[1m]", true),
        ("claude-code", "fable", true),
        ("antigravity", "gemini-4-neon", true),
        ("antigravity", "gemini-4-orchestrator-neon", false),
        ("antigravity", "gemini-4-neon-orchestrator", false),
        ("antigravity", "claude-opus-5-5", false),
        ("codex", "gpt-6.2-astra", true),
        ("claude-code", "sonnet", false),
        ("antigravity", "gemini-4-hydrogen", false),
        ("codex", "gpt-6.2-sol", false),
        ("codex-deepseek", "gpt-6.2-astra", false),
        ("claude-deepseek", "opus", false),
    ]
    .into_iter()
    .enumerate()
    {
        let meta = with_model(&fixture, &format!("model-{index}"), provider, model).await;
        assert_eq!(eligible(state, &meta), expected, "{provider}/{model}");
    }
    let meta = with_model(&fixture, "ordinary", "claude-code", "opus").await;
    assert!(eligible(state, &meta));
    for fenced in [
        SessionMeta {
            system: true,
            ..meta.clone()
        },
        SessionMeta {
            closing: true,
            ..meta.clone()
        },
        SessionMeta {
            trashed_at_ms: Some(1),
            ..meta.clone()
        },
        SessionMeta {
            subagent_parent_id: Some("parent".into()),
            ..meta.clone()
        },
    ] {
        assert!(!eligible(state, &fenced));
    }
    for prefix in [
        DELEGATION_TASK_PREFIX,
        SESSION_CREATED_BY_PREFIX,
        SESSION_SPAWNED_FROM_PREFIX,
    ] {
        let marker = format!("{prefix}{}", meta.id);
        state
            .hub
            .load_settings(vec![(marker.clone(), json!("parent"))]);
        assert!(!eligible(state, &meta), "{prefix}");
        state.hub.load_settings(vec![(marker, Value::Null)]);
    }
    assert!(eligible(state, &meta));

    let mut managed = meta.clone();
    managed.id = "managed".into();
    managed.execution_binding = Some(crate::execution_environment::ExecutionBinding::from_record(
        json!({
            "schema":1, "phase":"managed_child", "session_id":managed.id,
            "parent_session_id":meta.id, "machine_id":managed.machine_id, "workspace_id":"cowboy",
            "cwd":managed.cwd, "profile":"read_only_v1",
        }),
    ));
    assert!(state.hub.project_persisted_session(managed.clone()));
    state
        .hub
        .set_config_preference(&managed.id, "model".into(), json!("opus"))
        .unwrap();
    assert!(state.hub.is_managed_child(&managed.id));
    assert!(!eligible(state, &managed));
}

#[test]
fn sol_delegation_creation_wire_preserves_the_tristate_and_cannot_defer_it() {
    for (value, wanted) in [
        (Value::Null, None),
        (json!(false), Some(false)),
        (json!(true), Some(true)),
    ] {
        let request: crate::server::NewSessionRequest = serde_json::from_value(json!({
            "sol_delegation":value, "defer_sol_delegation_snapshot":true,
        }))
        .unwrap();
        assert_eq!(request.sol_delegation, wanted);
        assert!(!request.defer_sol_delegation_snapshot);
    }
    let legacy: crate::server::NewSessionRequest = serde_json::from_value(json!({})).unwrap();
    assert!(legacy.sol_delegation.is_none());
}

#[tokio::test]
async fn sol_delegation_pinned_defaults_and_presets_resolve_without_a_worker() {
    let fixture = fixture().await;
    let state = &fixture.state;
    owner_default(state, 0, true).await;
    let auth = auth(state, RequestCaller::Person);
    for (provider, source, expected, wanted) in [
        (
            "claude-code",
            include_str!("../../../../../plugins/claude-code/provider.json"),
            "opus",
            true,
        ),
        (
            "antigravity",
            include_str!("../../../../../plugins/antigravity/provider.json"),
            "gemini-4-neon",
            true,
        ),
        (
            "codex",
            include_str!("../../../../../plugins/codex/provider.json"),
            "gpt-6.2-sol",
            false,
        ),
    ] {
        let source: StandardProviderSource = serde_json::from_str(source).unwrap();
        let package = build_package(source.compile().unwrap()).unwrap();
        let meta = register(
            &fixture,
            provider,
            provider,
            Some(package.manifest.runtime.behavior.clone()),
        )
        .await;
        assert!(state.supervisor.observed_configuration(&meta.id).is_none());
        assert_eq!(resolved_model(state, &meta).as_deref(), Some(expected));
        // A newly restored pinned meta can resolve the package's model even
        // without a cached config preference or a native observation.
        let missing_prefs = SessionMeta {
            id: format!("{provider}-preview"),
            ..meta.clone()
        };
        assert_eq!(
            resolved_model(state, &missing_prefs).as_deref(),
            Some(expected)
        );
        apply_initial_creation_settings(
            state,
            &auth,
            &meta.id,
            None,
            Default::default(),
            None,
            (None, false),
        )
        .await
        .unwrap();
        assert_eq!(eligible(state, &meta), wanted);
        assert_eq!(
            setting(&state.hub, &meta.id).map(|doc| doc.enabled),
            wanted.then_some(true)
        );

        if provider == "codex" {
            let astra = package
                .manifest
                .configuration
                .presets
                .iter()
                .find(|preset| {
                    preset
                        .values
                        .get("model")
                        .is_some_and(|model| model == "gpt-6.2-astra")
                })
                .expect("signed Astra preset");
            let target = register(
                &fixture,
                "astra",
                provider,
                Some(package.manifest.runtime.behavior),
            )
            .await;
            apply_initial_creation_settings(
                state,
                &auth,
                &target.id,
                None,
                astra.values.clone(),
                None,
                (None, false),
            )
            .await
            .unwrap();
            assert!(eligible(state, &target));
            assert!(effective(state, &target));
            assert!(!state.supervisor.has_live_worker(&target.id));
        }
    }
}

#[tokio::test]
async fn sol_delegation_observed_model_wins_and_switching_preserves_stored_preference() {
    let fixture = fixture().await;
    let state = &fixture.state;
    let meta = with_model(&fixture, "astra", "codex", "gpt-6.2-astra").await;
    snapshot_on_create(state, &meta.id, Some(true), &RequestCaller::Person).await;
    assert!(effective(state, &meta));
    let worker = serde_json::from_value(json!({
        "session_id":meta.id,"worker_epoch":"epoch","generation":"test",
        "state":"running","config_options":[{"id":"model","currentValue":"gpt-6.2-sol"}]
    }))
    .unwrap();
    let runtime = crate::remote_runtime::RemoteRuntime::for_test(state.hub.clone(), vec![worker]);
    runtime.connect_for_test();
    state
        .runtime_router
        .install(meta.machine_id.clone(), runtime.clone());
    assert_eq!(resolved_model(state, &meta).as_deref(), Some("gpt-6.2-sol"));
    assert!(!eligible(state, &meta));
    assert!(!effective(state, &meta));
    assert!(source_value(&state.hub, &meta.id));
    assert!(status(state, &meta).is_none());
    runtime.disconnect_for_test();
    assert!(effective(state, &meta));
    assert_eq!(
        status(state, &meta),
        Some(json!({"available":null,"reason":"unknown"}))
    );
}

#[tokio::test]
async fn sol_delegation_creation_snapshots_person_only_with_explicit_false() {
    let fixture = fixture().await;
    let state = &fixture.state;
    let store = state.store.as_ref().unwrap();
    let owner = RequestCaller::Person;
    let off = with_model(&fixture, "off", "claude-code", "opus").await;
    snapshot_on_create(state, &off.id, None, &owner).await;
    assert!(!setting(&state.hub, &off.id).unwrap().enabled);
    let explicit_on = with_model(&fixture, "explicit-on", "claude-code", "opus").await;
    snapshot_on_create(state, &explicit_on.id, Some(true), &owner).await;
    assert!(effective(state, &explicit_on));

    owner_default(state, 0, true).await;
    let cases = [
        ("default-on", None, owner.clone(), Some(true)),
        ("explicit-off", Some(false), owner.clone(), Some(false)),
        (
            "agent-created",
            Some(true),
            RequestCaller::agent("parent"),
            None,
        ),
        ("delegated", None, RequestCaller::agent("parent"), None),
        ("automation", Some(true), RequestCaller::Automation, None),
        ("internal", None, RequestCaller::cowboy("schedule"), None),
    ];
    for (id, explicit, caller, expected) in cases {
        let meta = with_model(&fixture, id, "claude-code", "opus").await;
        snapshot_on_create(state, id, explicit, &caller).await;
        let actual = setting(&state.hub, id);
        assert_eq!(actual.map(|doc| doc.enabled), expected, "{id}");
        assert_eq!(
            store.get_setting(&key(id)).await.unwrap(),
            actual.map(|doc| json!(doc)),
            "{id}"
        );
        assert_eq!(effective(state, &meta), expected == Some(true));
    }
    let ineligible = with_model(&fixture, "sol", "codex", "gpt-6.2-sol").await;
    snapshot_on_create(state, &ineligible.id, Some(true), &owner).await;
    assert!(setting(&state.hub, &ineligible.id).is_none());
    assert!(!source_value(&state.hub, &off.id));
    snapshot_on_create(state, &off.id, None, &owner).await;
    assert!(
        !source_value(&state.hub, &off.id),
        "retry must not reapply the default"
    );
}

#[tokio::test]
async fn sol_delegation_cas_conflict_and_durable_projection() {
    let fixture = fixture().await;
    let state = &fixture.state;
    let meta = with_model(&fixture, "cas", "claude-code", "opus").await;
    let id = &meta.id;
    let (first, second) = tokio::join!(set(state, id, 0, true), set(state, id, 0, false));
    let (committed, conflict) = if first.is_ok() {
        (first, second)
    } else {
        (second, first)
    };
    let committed = committed.unwrap();
    assert_eq!(committed.revision, 1);
    assert_eq!(conflict, Err(SetError::Conflict(committed)));
    assert_eq!(setting(&state.hub, id), Some(committed));
    let store = state.store.as_ref().unwrap();
    assert_eq!(
        store.get_setting(&key(id)).await.unwrap(),
        Some(json!(committed))
    );

    let durable = Setting {
        revision: 2,
        enabled: true,
        ..Setting::default()
    };
    store.put_setting(&key(id), &json!(durable)).await.unwrap();
    assert_eq!(
        set(state, id, 1, false).await,
        Err(SetError::Conflict(durable))
    );
    assert_eq!(setting(&state.hub, id), Some(durable));
    assert_eq!(
        set(state, id, 2, false).await.unwrap(),
        Setting {
            revision: 3,
            enabled: false,
            ..Setting::default()
        }
    );
}

#[test]
fn sol_delegation_service_keys_have_live_defaults_and_validated_integer_ranges() {
    let config = Config::defaults(Scope::Service);
    assert_eq!(
        config.get(&schema::DELEGATION_CODEX_MIN_REMAINING_PERCENT),
        1
    );
    assert_eq!(config.get(&schema::DELEGATION_SOL_MAX_ACTIVE_PER_PARENT), 3);
    for (percent, max, valid) in [
        ("0", "1", true),
        ("100", "16", true),
        ("-1", "3", false),
        ("101", "3", false),
        ("1", "0", false),
        ("1", "17", false),
        ("1.5", "3", false),
    ] {
        let text = format!(
            "schema = 1\n[delegation]\ncodex_min_remaining_percent = {percent}\nsol_max_active_per_parent = {max}\n"
        );
        assert_eq!(
            crate::config::check_text(Scope::Service, &text, None).is_valid(),
            valid,
            "{text}"
        );
    }
}

#[tokio::test]
async fn sol_delegation_http_owner_cas_and_agent_scope() {
    use axum::{
        Json,
        extract::{Extension, Path, State},
        http::StatusCode,
        response::Response,
    };

    async fn body(response: Response) -> (StatusCode, Value) {
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }

    let fixture = fixture().await;
    let state = &fixture.state;
    state.hub.set_setting(
        crate::admin::PERMISSIONS_SETTING.into(),
        json!({"default_role":"operator","grants":[{"account":"owner","role":"owner"}]}),
    );
    let owner = auth(state, RequestCaller::Person);
    let agent = auth(state, RequestCaller::agent("caller"));
    let meta = with_model(&fixture, "caller", "claude-code", "opus").await;
    with_model(&fixture, "other", "claude-code", "opus").await;
    let get = |auth, id: &str| session(State(state.clone()), Extension(auth), Path(id.to_owned()));
    let put = |auth, id: &str, revision, enabled| {
        configure_session(
            State(state.clone()),
            Extension(auth),
            Path(id.to_owned()),
            Json(Update { revision, enabled }),
        )
    };
    let (status, initial) = body(get(owner.clone(), &meta.id).await).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        initial,
        json!({
            "enabled":false,"eligible":true,"effective":false,"revision":0,
            "gate":{"available":null,"reason":"unknown","active":0,"max":3}
        })
    );
    let (status, updated) = body(put(owner.clone(), &meta.id, 0, true).await).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["effective"], true);
    assert_eq!(updated["revision"], 1);

    for (id, enabled, code) in [
        ("caller", true, "tools_widening_denied"),
        ("other", false, "not_owner"),
    ] {
        let (status, refused) = body(put(agent.clone(), id, 1, enabled).await).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(refused["error"]["code"], code);
    }
    let (status, refused) = body(get(agent.clone(), "other").await).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(refused["error"]["code"], "not_owner");
    let (status, conflict) = body(put(owner.clone(), &meta.id, 0, false).await).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(conflict["error"]["code"], "revision_conflict");
    assert_eq!(
        conflict["current"],
        json!({"schema":1,"revision":1,"enabled":true})
    );
    let (status, narrowed) = body(put(agent, &meta.id, 1, false).await).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(narrowed["revision"], 2);
    assert_eq!(narrowed["enabled"], false);
    assert!(!effective(state, &meta));

    let automation = auth(state, RequestCaller::Automation);
    let (status, refused) = body(put(automation, &meta.id, 2, true).await).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(refused["error"]["code"], "owner_only_preference");
}
