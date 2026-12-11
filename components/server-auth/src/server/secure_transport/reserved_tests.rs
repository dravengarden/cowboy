//! Exercise the real pre-dispatch middleware with an isolated file-backed WAL
//! Store and synthetic browser credentials. No production routes or data.
use super::*;
use crate::{browser_device::tests::sign, store::fixtures::SqliteMainContention};
use p256::ecdsa::SigningKey;
use std::{
    sync::atomic::{AtomicUsize, Ordering},
    time::Duration,
};
use tokio::sync::Notify;
use tokio_tungstenite::tungstenite::client::IntoClientRequest as _;

const USER_COOKIE: &str = crate::product_auth::USER_SESSION_COOKIE;
const ADMIN_COOKIE: &str = crate::admin::ADMIN_SESSION_COOKIE;
const USER_TOKEN: &str = "reserved-user";
const ADMIN_TOKEN: &str = "reserved-admin";
const EXPIRED_TOKEN: &str = "reserved-expired";
const ISSUED_TOKEN: &str = "reserved-issued";

fn cookie_status(headers: &HeaderMap, name: &str) -> StatusCode {
    if crate::product_auth::cookie_value(headers, name).is_some() {
        StatusCode::OK
    } else {
        StatusCode::UNAUTHORIZED
    }
}

struct Fixture {
    _root: tempfile::TempDir,
    store: Store,
    transport: Arc<SecureTransport>,
    device: SigningKey,
    addr: SocketAddr,
    http: reqwest::Client,
    dispatched: Arc<AtomicUsize>,
    issued: Arc<Notify>,
    server: tokio::task::JoinHandle<()>,
}

impl Fixture {
    async fn open() -> Self {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let root = tempfile::tempdir().unwrap();
        let store = Store::connect(
            &format!("sqlite://{}", root.path().join("state.sqlite3").display()),
            root.path().join("artifacts"),
        )
        .await
        .unwrap();
        store.migrate().await.unwrap();
        let transport = Arc::new(
            SecureTransport::new(store.clone(), vec!["https://cowboy.example".to_owned()]).unwrap(),
        );
        let device = SigningKey::random(&mut rand::rngs::OsRng);
        let key = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(device.verifying_key().to_encoded_point(false).as_bytes());
        let now = auth_now_ms();
        for (cookie, token) in [(USER_COOKIE, USER_TOKEN), (ADMIN_COOKIE, ADMIN_TOKEN)] {
            store
                .bind_browser_device(
                    cookie,
                    &crate::admin::hex_sha256(token.as_bytes()),
                    &key,
                    now,
                    now + 3_600_000,
                )
                .await
                .unwrap();
        }
        // Retain an already expired row by binding with an earlier fixture
        // clock, after the other writes' expiry cleanup has finished.
        store
            .bind_browser_device(
                USER_COOKIE,
                &crate::admin::hex_sha256(EXPIRED_TOKEN.as_bytes()),
                &key,
                now - 1000,
                now - 1,
            )
            .await
            .unwrap();
        let dispatched = Arc::new(AtomicUsize::new(0));
        let issued = Arc::new(Notify::new());
        let app = fixture_router(transport.clone(), dispatched.clone(), issued.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap();
        });
        Self {
            _root: root,
            store,
            transport,
            device,
            addr,
            http: reqwest::Client::new(),
            dispatched,
            issued,
            server,
        }
    }

    fn proof(&self, method: &str, path: &str) -> String {
        sign(
            &self.device,
            &self.transport.devices.epoch,
            method,
            path,
            auth_now_ms(),
        )
    }

    fn request(
        &self,
        path: &str,
        cookie: &str,
        token: &str,
        proof: &str,
    ) -> reqwest::RequestBuilder {
        self.http
            .get(format!("http://{}{path}", self.addr))
            .header("x-forwarded-proto", "https")
            .header(header::COOKIE, format!("{cookie}={token}"))
            .header(HEADER, proof)
    }

    async fn get(&self, path: &str, cookie: &str, token: &str) -> StatusCode {
        self.request(path, cookie, token, &self.proof("GET", path))
            .send()
            .await
            .unwrap()
            .status()
    }

    async fn upgrade(&self) {
        let mut request = format!("ws://{}/ws", self.addr)
            .into_client_request()
            .unwrap();
        request
            .headers_mut()
            .insert("x-forwarded-proto", "https".parse().unwrap());
        request.headers_mut().insert(
            header::COOKIE,
            format!("{USER_COOKIE}={USER_TOKEN}").parse().unwrap(),
        );
        request.headers_mut().insert(
            header::SEC_WEBSOCKET_PROTOCOL,
            format!("cowboy-fixture, {WS_PREFIX}{}", self.proof("GET", "/ws"))
                .parse()
                .unwrap(),
        );
        let (mut socket, response) = tokio_tungstenite::connect_async(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::SWITCHING_PROTOCOLS);
        assert_eq!(
            response.headers()[header::SEC_WEBSOCKET_PROTOCOL],
            "cowboy-fixture"
        );
        assert_eq!(
            socket.next().await.unwrap().unwrap().into_text().unwrap(),
            "authenticated"
        );
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.server.abort();
    }
}

fn fixture_router(
    transport: Arc<SecureTransport>,
    dispatched: Arc<AtomicUsize>,
    issued: Arc<Notify>,
) -> Router {
    Router::new()
        .route(
            "/api/private",
            get(move |headers: HeaderMap| {
                let dispatched = dispatched.clone();
                async move {
                    dispatched.fetch_add(1, Ordering::Relaxed);
                    cookie_status(&headers, USER_COOKIE)
                }
            }),
        )
        .route(
            "/api/admin/private",
            get(|headers: HeaderMap| async move { cookie_status(&headers, ADMIN_COOKIE) }),
        )
        .route(
            "/ws",
            get(|ws: WebSocketUpgrade, headers: HeaderMap| async move {
                if cookie_status(&headers, USER_COOKIE) != StatusCode::OK {
                    return StatusCode::UNAUTHORIZED.into_response();
                }
                ws.protocols(["cowboy-fixture"])
                    .on_upgrade(|mut socket| async move {
                        let _ = socket.send(Message::Text("authenticated".into())).await;
                        let _ = socket.recv().await;
                    })
            }),
        )
        .route(
            "/api/auth/login",
            post(move || {
                let issued = issued.clone();
                async move {
                    issued.notify_one();
                    [(
                        header::SET_COOKIE,
                        format!("{USER_COOKIE}={ISSUED_TOKEN}; Max-Age=300; Path=/"),
                    )]
                }
            }),
        )
        .layer(middleware::from_fn_with_state(transport, enforce))
}

#[tokio::test]
async fn sqlite_reserved_browser_binding_progress_before_writer_release() {
    let f = Fixture::open().await;
    let mut held = SqliteMainContention::hold(&f.store).await;
    let result = tokio::time::timeout(Duration::from_secs(5), async {
        assert_eq!(
            f.get("/api/private", USER_COOKIE, USER_TOKEN).await,
            StatusCode::OK
        );
        assert_eq!(
            f.get("/api/admin/private", ADMIN_COOKIE, ADMIN_TOKEN).await,
            StatusCode::OK
        );
        f.upgrade().await;
        // A missing or expired binding strips the cookie rather than
        // dispatching an authorized credential or retrying writer admission.
        for token in ["missing", EXPIRED_TOKEN, ADMIN_TOKEN] {
            assert_eq!(
                f.get("/api/private", USER_COOKIE, token).await,
                StatusCode::UNAUTHORIZED
            );
        }
    })
    .await;
    held.assert_held();
    held.release().await;
    result.expect("pre-dispatch binding reads must finish before the main writer releases");
}

#[tokio::test]
async fn sqlite_reserved_browser_binding_unavailable_fails_before_dispatch() {
    let f = Fixture::open().await;
    f.store.close_control_reads_for_test().await;
    // Main remains usable: a fallback would authorize this request.
    assert!(
        f.store
            .browser_device_key(
                USER_COOKIE,
                &crate::admin::hex_sha256(USER_TOKEN.as_bytes()),
                auth_now_ms()
            )
            .await
            .unwrap()
            .is_some()
    );
    let proof = f.proof("GET", "/api/private");
    let response = f
        .request("/api/private", USER_COOKIE, USER_TOKEN, &proof)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(f.dispatched.load(Ordering::Relaxed), 0);
    let now = auth_now_ms();
    let verified = f
        .transport
        .devices
        .verify(&proof, "GET", "/api/private", &f.transport.origins, now)
        .unwrap();
    assert!(
        f.transport
            .devices
            .consume(&verified, true, now, f.addr.ip())
            .is_ok(),
        "failed lookup must not consume the fixture proof"
    );
}

#[tokio::test]
async fn sqlite_reserved_browser_binding_issuance_still_uses_main_writer() {
    let f = Fixture::open().await;
    let mut held = SqliteMainContention::hold(&f.store).await;
    let request = f
        .http
        .post(format!("http://{}/api/auth/login", f.addr))
        .header("x-forwarded-proto", "https")
        .header(HEADER, f.proof("POST", "/api/auth/login"));
    let mut issuing = tokio::spawn(request.send());
    tokio::time::timeout(Duration::from_secs(5), f.issued.notified())
        .await
        .expect("fixture login dispatch");
    assert!(
        tokio::time::timeout(Duration::from_millis(100), &mut issuing)
            .await
            .is_err(),
        "post-dispatch binding commit must remain a main-pool write"
    );
    held.assert_held();
    held.release().await;
    assert_eq!(issuing.await.unwrap().unwrap().status(), StatusCode::OK);
    assert!(
        f.store
            .browser_device_key(
                USER_COOKIE,
                &crate::admin::hex_sha256(ISSUED_TOKEN.as_bytes()),
                auth_now_ms(),
            )
            .await
            .unwrap()
            .is_some()
    );
}
