use super::*;
use crate::core::{Hub, SessionOrigin, SessionRegistration};
use axum::{
    Extension, Router,
    body::{Body, to_bytes},
    http::{Request, header},
    routing::get,
};
use serde_json::{Value, json};
use std::fs;
use std::os::unix::fs::symlink;
use tower::ServiceExt as _;

mod remote;

struct Fixture {
    _temp: tempfile::TempDir,
    workspace: std::path::PathBuf,
    state: Arc<CodeState>,
}

impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let workspace = temp.path().join("workspace");
        fs::create_dir(&workspace).unwrap();
        let hub = Hub::new();
        let supervisor = Arc::new(crate::supervisor::Supervisor::new(
            hub.clone(),
            temp.path().to_path_buf(),
            0,
            crate::runtime_router::RuntimeRouter::new(),
        ));
        let state = Arc::new(CodeState {
            service_id: "service-test".into(),
            hub,
            store: None,
            supervisor,
            machine_control: Arc::new(crate::machine_control::MachineControl::default()),
            code_cache: crate::code_cache::CodeCache::open(temp.path().join("cache"), 1024)
                .unwrap(),
            diff_snapshots: Default::default(),
            file_cursors: Default::default(),
            zed_adapter_socket: None,
            colocated_machines: Default::default(),
            code_navigation_admission: false,
            product_auth_enabled: false,
            device_access: Arc::default(),
            product_authentication: Arc::new(
                crate::auth_plugins::ProductAuthentication::test_default(None),
            ),
        });
        Self {
            _temp: temp,
            workspace,
            state,
        }
    }

    fn register(&self, machine_id: &str, cwd: &str) {
        self.state.hub.create_session(SessionRegistration {
            id: "session".into(),
            provider: "codex".into(),
            provider_version: String::new(),
            provider_generation_digest: String::new(),
            provider_account_id: Default::default(),
            provider_auth_generation: None,
            provider_behavior: None,
            machine_id: machine_id.into(),
            workspace_id: None,
            workspace_name: None,
            workspace_source_path: None,
            execution_binding: None,
            cwd: cwd.into(),
            title: "artifact fixture".into(),
            origin: SessionOrigin::Web,
            system: false,
            owner_user_id: None,
            owner_username: None,
        });
    }

    fn local(&self) {
        self.register("local", self.workspace.to_str().unwrap());
    }

    fn router(&self) -> Router {
        self.unauthed_router()
            .layer(Extension(super::super::AuthenticatedProductRequest {
                principal: crate::product_auth::local_product_principal(),
                caller: crate::prompt_origin::RequestCaller::Person,
                cookie_session: None,
                device_identity: None,
                permissions: None,
            }))
    }

    fn unauthed_router(&self) -> Router {
        Router::new()
            .route("/api/sessions/{id}/artifacts/tree", get(tree))
            .route("/api/sessions/{id}/artifacts/file", get(file))
            .with_state(Arc::clone(&self.state))
    }

    fn write(&self, path: &str, bytes: impl AsRef<[u8]>) {
        let path = self.workspace.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    async fn get(&self, query: &str) -> (StatusCode, Value) {
        json_response(self.router().oneshot(request(query)).await.unwrap()).await
    }
}

fn request(query: &str) -> Request<Body> {
    Request::builder()
        .uri(format!("/api/sessions/session/artifacts/{query}"))
        .body(Body::empty())
        .unwrap()
}

async fn json_response(response: Response) -> (StatusCode, Value) {
    let status = response.status();
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let body = to_bytes(response.into_body(), 16 * 1024 * 1024)
        .await
        .unwrap();
    (status, serde_json::from_slice(&body).unwrap())
}

#[test]
fn portable_relative_paths_are_normalized_and_traversal_is_rejected() {
    assert_eq!(
        relative_path("work-items//active/./a/", true).unwrap(),
        "work-items/active/a"
    );
    assert_eq!(relative_path(".", true).unwrap(), "");
    assert_eq!(relative_path("", true).unwrap(), "");
    for path in [
        "../a",
        "a/../b",
        "/absolute",
        "C:/file",
        "./C:relative",
        "a\\b",
        "\0",
        "x\ny",
    ] {
        assert_eq!(
            relative_path(path, true),
            Err(ReadError::InvalidPath),
            "{path:?}"
        );
    }
    assert_eq!(relative_path("", false), Err(ReadError::InvalidPath));
    assert_eq!(relative_path(".", false), Err(ReadError::InvalidPath));
    assert!(child_path("dir", "next/child").is_none());
    assert!(child_path("", "../x").is_none());
    assert_eq!(
        child_path("dir", "中文 & notes.md").as_deref(),
        Some("dir/中文 & notes.md")
    );
}

#[tokio::test]
async fn colocated_tree_lists_children_with_complete_metadata() {
    let fixture = Fixture::new();
    fixture.register("hawk", fixture.workspace.to_str().unwrap());
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    fixture
        .state
        .machine_control
        .install("hawk".into(), "epoch".into(), true, 70, tx);
    fixture.write("artifact/item.ts", b"export const item = {};\n");
    fixture.write("artifact/decision.md", b"# Decision\n");
    fixture.write("artifact/evidence/result.json", b"{}");
    let (status, tree) = fixture.get("tree?root=artifact%2F").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(tree["root"], "artifact");
    assert_eq!(tree["total_count"], 3);
    assert_eq!(tree["truncated"], false);
    let entries = tree["entries"].as_array().unwrap();
    assert_eq!(entries[0]["kind"], "dir");
    assert_eq!(entries[0]["path"], "artifact/evidence");
    assert!(entries[0]["mtime_ms"].as_u64().is_some());
    assert!(entries[0]["size"].as_u64().is_some());
    assert_eq!(entries[1]["path"], "artifact/decision.md");
    assert_eq!(entries[1]["mime_hint"], "text/markdown");
    assert_eq!(entries[2]["name"], "item.ts");
    assert_eq!(entries[2]["size"], 24);
    assert_eq!(entries[2]["mime_hint"], "text/typescript");
    let (_, child) = fixture.get("tree?root=artifact%2Fevidence").await;
    assert_eq!(child["entries"][0]["path"], "artifact/evidence/result.json");
    let (status, file) = fixture.get("file?path=artifact%2Fdecision.md").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(file["text"], "# Decision\n");
    assert!(
        rx.try_recv().is_err(),
        "colocated reads must not call a remote adapter"
    );
}

#[tokio::test]
async fn directory_limit_preserves_exact_local_count() {
    let fixture = Fixture::new();
    fixture.local();
    for index in (0..TREE_LIMIT + 3).rev() {
        fixture.write(&format!("artifact/{index:04}.log"), b"");
    }
    let (status, tree) = fixture.get("tree?root=artifact").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(tree["total_count"], (TREE_LIMIT + 3) as u64);
    assert_eq!(tree["truncated"], true);
    let entries = tree["entries"].as_array().unwrap();
    assert_eq!(entries.len(), TREE_LIMIT);
    assert_eq!(entries[0]["name"], "0000.log");
    assert_eq!(entries.last().unwrap()["name"], "0499.log");
}

#[tokio::test]
async fn local_file_encodings_and_byte_limits() {
    let fixture = Fixture::new();
    fixture.local();
    for (path, mime) in [
        ("notes.md", "text/markdown"),
        ("item.ts", "text/typescript"),
        ("receipt.json", "application/json"),
        ("events.jsonl", "application/x-ndjson"),
        ("run.log", "text/plain"),
        ("diff.patch", "text/x-diff"),
        ("source.rs", "text/x-rust"),
    ] {
        fixture.write(path, "中文\n");
        let (status, file) = fixture.get(&format!("file?path={path}&max_bytes=7")).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(file["encoding"], "utf8");
        assert_eq!(file["text"], "中文\n");
        assert_eq!(file["size"], 7);
        assert_eq!(file["mime_hint"], mime, "{path}");
        assert_eq!(file["truncated"], false);
        assert!(file["mtime_ms"].as_u64().is_some());
    }
    fixture.write("image.png", [0x89, b'P', b'N', b'G', 0]);
    let (_, image) = fixture.get("file?path=image.png&max_bytes=5").await;
    assert_eq!(image["encoding"], "base64");
    assert_eq!(image["base64"], "iVBORwA=");
    assert_eq!(image["mime_hint"], "image/png");
    let (_, oversized_image) = fixture.get("file?path=image.png&max_bytes=4").await;
    assert_eq!(oversized_image["encoding"], "binary");
    assert_eq!(oversized_image["truncated"], true);
    assert_eq!(oversized_image["size"], 5);
    assert!(oversized_image.get("base64").is_none());
    fixture.write("data.bin", [0xff, 0, 1]);
    let (_, binary) = fixture.get("file?path=data.bin").await;
    assert_eq!(binary["encoding"], "binary");
    assert_eq!(binary["truncated"], false);
    assert_eq!(binary["size"], 3);
    assert!(binary.get("text").is_none());
    let (_, truncated) = fixture.get("file?path=notes.md&max_bytes=6").await;
    assert_eq!(truncated["encoding"], "binary");
    assert_eq!(truncated["truncated"], true);
    assert!(truncated.get("text").is_none());
    fixture.write("empty.txt", b"");
    let (_, empty) = fixture.get("file?path=empty.txt&max_bytes=0").await;
    assert_eq!(empty["encoding"], "utf8");
    assert_eq!(empty["text"], "");
}

#[tokio::test]
async fn local_preview_cap_cannot_be_lifted_by_the_caller() {
    let fixture = Fixture::new();
    fixture.local();
    let oversized = fs::File::create(fixture.workspace.join("large.log")).unwrap();
    oversized.set_len(MAX_FILE_BYTES + 1).unwrap();
    let (status, file) = fixture
        .get(&format!("file?path=large.log&max_bytes={}", u64::MAX))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(file["size"], MAX_FILE_BYTES + 1);
    assert_eq!(file["encoding"], "binary");
    assert_eq!(file["truncated"], true);
    assert!(file.get("text").is_none());
}

#[tokio::test]
async fn local_paths_never_leave_the_physical_workspace() {
    let fixture = Fixture::new();
    fixture.local();
    fixture.write("artifact/visible.md", b"visible");
    let outside = fixture._temp.path().join("workspace-other");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("outside.md"), b"outside").unwrap();
    symlink(
        outside.join("outside.md"),
        fixture.workspace.join("artifact/link.md"),
    )
    .unwrap();
    symlink(&outside, fixture.workspace.join("alias")).unwrap();
    symlink("visible.md", fixture.workspace.join("artifact/inside.md")).unwrap();
    symlink("missing", fixture.workspace.join("artifact/dangling")).unwrap();
    crate::test_fifo(fixture.workspace.join("artifact/pipe")).unwrap();
    let (_, tree) = fixture.get("tree?root=artifact").await;
    assert_eq!(tree["total_count"], 2);
    let entries = tree["entries"].as_array().unwrap();
    assert_eq!(entries[0]["name"], "inside.md");
    assert_eq!(entries[1]["name"], "visible.md");
    let (status, inside) = fixture.get("file?path=artifact%2Finside.md").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(inside["text"], "visible");
    for query in [
        "file?path=artifact%2Flink.md",
        "file?path=alias%2Foutside.md",
        "tree?root=alias",
        "file?path=artifact%2Fdangling",
        "file?path=artifact%2Fpipe",
        "file?path=artifact",
        "tree?root=artifact%2Fvisible.md",
    ] {
        assert_eq!(fixture.get(query).await.0, StatusCode::NOT_FOUND, "{query}");
    }
    for query in [
        "file?path=..%2Fworkspace-other%2Foutside.md",
        "file?path=%2Fetc%2Fignored",
        "tree?root=artifact%2F..%2F..",
    ] {
        assert_eq!(
            fixture.get(query).await.0,
            StatusCode::BAD_REQUEST,
            "{query}"
        );
    }
    fs::remove_file(fixture.workspace.join("artifact/visible.md")).unwrap();
    assert_eq!(
        fixture.get("file?path=artifact%2Fvisible.md").await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn artifact_routes_require_the_original_product_and_a_real_session() {
    let fixture = Fixture::new();
    fixture.local();
    let unauthorized = fixture
        .unauthed_router()
        .oneshot(request("tree?root="))
        .await
        .unwrap();
    assert_eq!(unauthorized.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        fixture.get("file?path=unknown.md").await.0,
        StatusCode::NOT_FOUND
    );
    let unknown = fixture
        .router()
        .oneshot(
            Request::builder()
                .uri("/api/sessions/workspace::hawk::other/artifacts/tree")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unknown.status(), StatusCode::NOT_FOUND);
}
