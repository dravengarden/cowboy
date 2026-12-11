use super::*;
use crate::admin::AdminRole;
use crate::server::product_continuation::tests::Harness;

#[tokio::test]
async fn revoked_reads_discard_success_conditional_and_error_bodies() {
    for kind in [
        "cookie",
        "token",
        "disabled",
        "visibility",
        "permission_aba",
    ] {
        for status in [
            StatusCode::OK,
            StatusCode::NOT_MODIFIED,
            StatusCode::BAD_GATEWAY,
        ] {
            let h = Harness::new().await;
            if kind == "visibility" {
                h.role(AdminRole::Owner);
            }
            let headers = if kind == "token" {
                h.token().await
            } else {
                h.cookie().await
            };
            let product = h.capture(&headers).await;
            let owner = if kind == "visibility" {
                "other-user"
            } else {
                &h.user.id
            };
            let (started, waiting) = oneshot::channel();
            let (release, released) = oneshot::channel();
            let read = guarded_response(
                || authorized(h.auth(), &product, Some(owner), false),
                || async {
                    started.send(()).unwrap();
                    released.await.unwrap();
                    (
                        status,
                        [
                            (header::ETAG, "\"private-revision\""),
                            (header::CACHE_CONTROL, "private"),
                        ],
                        "private bytes",
                    )
                        .into_response()
                },
            );
            let change = async {
                waiting.await.unwrap();
                h.revoke(kind).await;
                release.send(()).unwrap();
            };
            let (response, ()) = tokio::join!(read, change);
            assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            assert!(!response.headers().contains_key(header::ETAG));
            assert_ne!(
                to_bytes(response.into_body(), 1024).await.unwrap(),
                "private bytes"
            );
        }
    }
}

#[tokio::test]
async fn a_worktree_read_needs_a_principal_who_sees_every_session() {
    let h = Harness::new().await;
    let product = h.capture(&h.cookie().await).await;
    assert!(matches!(
        authorized(h.auth(), &product, None, true).await,
        Err(Denial::Visibility)
    ));
    assert!(authorized(h.auth(), &product, None, false).await.is_ok());
    let h = Harness::new().await;
    h.role(AdminRole::Owner);
    let product = h.capture(&h.cookie().await).await;
    assert!(authorized(h.auth(), &product, None, true).await.is_ok());
}

#[tokio::test]
async fn revocation_before_read_never_invokes_even_synchronous_setup() {
    let h = Harness::new().await;
    let product = h.capture(&h.cookie().await).await;
    h.revoke("cookie").await;
    let invoked = Cell::new(false);
    let response = guarded_response(
        || authorized(h.auth(), &product, Some(&h.user.id), false),
        || {
            invoked.set(true);
            async { "private".into_response() }
        },
    )
    .await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert!(!invoked.get());
}

#[tokio::test]
async fn viewer_own_and_shared_reads_keep_success_and_conditional_responses() {
    let h = Harness::new().await;
    let product = h.capture(&h.cookie().await).await;
    for owner in [None, Some(h.user.id.as_str())] {
        for status in [StatusCode::OK, StatusCode::NOT_MODIFIED] {
            let response = guarded_response(
                || authorized(h.auth(), &product, owner, false),
                || async { (status, [(header::ETAG, "\"current\"")], "current").into_response() },
            )
            .await;
            assert_eq!(response.status(), status);
            assert_eq!(response.headers()[header::ETAG], "\"current\"");
        }
    }
}

fn register_remote_session(hub: &Hub, id: &str, owner: &str) {
    hub.create_session(crate::core::SessionRegistration {
        id: id.into(),
        provider: "codex".into(),
        provider_version: String::new(),
        provider_generation_digest: String::new(),
        provider_account_id: Default::default(),
        provider_auth_generation: None,
        provider_behavior: None,
        machine_id: "fixture-machine".into(),
        workspace_id: Some("fixture-workspace".into()),
        workspace_name: None,
        workspace_source_path: None,
        execution_binding: None,
        cwd: "/fixture/worktree".into(),
        title: "fixture".into(),
        origin: SessionOrigin::default(),
        system: false,
        owner_user_id: Some(owner.into()),
        owner_username: None,
    });
}

#[tokio::test]
async fn disconnected_review_is_retryable_only_for_a_current_visible_session() {
    let h = Harness::new().await;
    let headers = h.cookie().await;
    let root = tempfile::tempdir().unwrap();
    register_remote_session(&h.hub, "own", &h.user.id);
    register_remote_session(&h.hub, "other", "another-user");
    let state = Arc::new(AppState {
        service_id: "service-test".into(),
        hub: h.hub.clone(),
        store: Some(h.store.clone()),
        supervisor: Arc::new(crate::supervisor::Supervisor::new(
            h.hub.clone(),
            root.path().to_path_buf(),
            0,
            cowboy::runtime_router::RuntimeRouter::new(),
        )),
        machine_control: Arc::default(),
        code_cache: crate::code_cache::CodeCache::open(root.path().join("cache"), 1024).unwrap(),
        diff_snapshots: Default::default(),
        file_cursors: Default::default(),
        zed_adapter_socket: None,
        colocated_machines: Default::default(),
        code_navigation_admission: false,
        product_auth_enabled: true,
        device_access: Arc::default(),
        product_authentication: Arc::new(crate::auth_plugins::ProductAuthentication::test_default(
            None,
        )),
    });
    for (id, status) in [
        ("own", StatusCode::SERVICE_UNAVAILABLE),
        ("other", StatusCode::NOT_FOUND),
        ("missing", StatusCode::NOT_FOUND),
    ] {
        let authority = Authority {
            owner: state.clone(),
            product: h.capture(&headers).await,
        };
        let response = scoped(authority, id, |_| async {
            panic!("an unresolved route must never invoke a reader or a local fallback")
        })
        .await;
        assert_eq!(response.status(), status, "{id}");
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert!(!response.headers().contains_key(header::ETAG));
    }
    // The unchanged worktree is readable again on an ordinary retry; a
    // replacement connection is captured only by a new request.
    let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
    state
        .machine_control
        .install("fixture-machine".into(), "epoch".into(), false, 21, tx);
    let authority = Authority {
        owner: state.clone(),
        product: h.capture(&headers).await,
    };
    let response = scoped(authority, "own", |_| async { "current".into_response() }).await;
    assert_eq!(response.status(), StatusCode::OK);

    state.machine_control.disconnect("fixture-machine");
    let authority = Authority {
        owner: state,
        product: h.capture(&headers).await,
    };
    h.revoke("cookie").await;
    let response = scoped(authority, "own", |_| async {
        panic!("revoked credentials must not resolve a route")
    })
    .await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
}
