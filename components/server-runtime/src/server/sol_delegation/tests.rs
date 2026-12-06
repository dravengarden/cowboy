use super::*;
use crate::config::{Config, Scope, schema};
use crate::prompt_origin::RequestCaller;
use crate::server::capability_exposure::test_support::OWNER_ID;
use crate::server::peer_notices::tests::fixture;
use crate::server::{
    AuthenticatedProductRequest, NewSessionRequest, session_api::apply_creation_settings,
};
use axum::{
    extract::{Extension, Path, State},
    http::StatusCode,
    response::Response,
};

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

async fn body(response: Response) -> (StatusCode, Value) {
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), 4096)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[test]
fn sol_delegation_service_keys_remain_accepted_on_startup() {
    let config = Config::defaults(Scope::Service);
    assert_eq!(
        config.get(&schema::DELEGATION_CODEX_MIN_REMAINING_PERCENT),
        1
    );
    assert_eq!(config.get(&schema::DELEGATION_SOL_MAX_ACTIVE_PER_PARENT), 3);
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("service.toml");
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
        std::fs::write(&path, &text).unwrap();
        let loaded = crate::config::load(Scope::Service, &path);
        assert_eq!(loaded.is_ok(), valid, "{text}");
        if let Ok(config) = loaded {
            assert_eq!(
                config.get(&schema::DELEGATION_CODEX_MIN_REMAINING_PERCENT),
                percent.parse::<i64>().unwrap()
            );
            assert_eq!(
                config.get(&schema::DELEGATION_SOL_MAX_ACTIVE_PER_PARENT),
                max.parse::<i64>().unwrap()
            );
        }
    }
}

#[tokio::test]
async fn sol_delegation_creation_never_snapshots_a_legacy_true_default_or_explicit_flag() {
    let fixture = fixture().await;
    let state = &fixture.state;
    let store = state.store.as_ref().unwrap();
    // Data left by an old Controller. Do not exercise a new toggle writer.
    let legacy =
        json!({"scope":"delegation","revision":4,"values":{"prefer_sol_for_new_sessions":true}});
    store.execute_for_test(&format!(
        "INSERT INTO user_preferences (owner_user_id, scope, value) VALUES ('{OWNER_ID}', 'delegation', '{legacy}')"
    )).await.unwrap();
    let owner = auth(state, RequestCaller::Person);
    for (index, (value, wanted)) in [
        (Value::Null, None),
        (json!(true), Some(true)),
        (json!(false), Some(false)),
    ]
    .into_iter()
    .enumerate()
    {
        let request: NewSessionRequest = serde_json::from_value(json!({
            "provider":"claude-code", "sol_delegation":value, "defer_sol_delegation_snapshot":true
        }))
        .unwrap();
        assert_eq!(request.sol_delegation, wanted);
        assert!(!request.defer_sol_delegation_snapshot);
        let id = format!("new-{index}");
        fixture.add(&id, &request.provider, false).await;
        apply_creation_settings(
            state,
            &owner.principal,
            &id,
            None,
            std::collections::BTreeMap::from([("model".into(), "opus".into())]),
            None,
        )
        .await
        .unwrap();
        assert!(!has_legacy_context(&state.hub, &id));
        for key in [
            sol_delegation_delivery::key(&id),
            sol_delegation_delivery::setting_key(&id),
        ] {
            assert!(state.hub.setting(&key).is_none());
            assert!(store.get_setting(&key).await.unwrap().is_none());
        }
    }
}

#[tokio::test]
async fn sol_delegation_http_view_is_retired_and_put_never_changes_legacy_state() {
    let fixture = fixture().await;
    let state = &fixture.state;
    state.hub.set_setting(
        crate::admin::PERMISSIONS_SETTING.into(),
        json!({"default_role":"operator","grants":[{"account":"owner","role":"owner"}]}),
    );
    let owner = auth(state, RequestCaller::Person);
    let agent = auth(state, RequestCaller::agent("caller"));
    let meta = fixture.add("caller", "claude-code", false).await;
    fixture.add("other", "claude-code", false).await;
    seed_legacy_setting(state, &meta.id, true).await;
    let get = |auth, id: &str| session(State(state.clone()), Extension(auth), Path(id.to_owned()));
    let response = get(owner, &meta.id).await;
    assert_eq!(
        response.headers()[axum::http::header::CACHE_CONTROL],
        "no-store"
    );
    let (status, retired) = body(response).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(retired["retired"], true);
    assert_eq!(retired["enabled"], false);
    assert_eq!(retired["eligible"], false);
    assert_eq!(retired["effective"], false);
    assert_eq!(retired["revision"], 1);
    assert!(retired["gate"].is_object());
    let (status, refused) = body(configure_session().await).await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(refused["error"]["code"], "operation_retired");
    let stored = setting(&state.hub, &meta.id).unwrap();
    assert!(stored.enabled);
    assert_eq!(stored.revision, 1);
    assert_eq!(
        state
            .store
            .as_ref()
            .unwrap()
            .get_setting(&sol_delegation_delivery::setting_key(&meta.id))
            .await
            .unwrap(),
        Some(json!(stored)),
    );
    let (status, refused) = body(get(agent, "other").await).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(refused["error"]["code"], "not_owner");
}
