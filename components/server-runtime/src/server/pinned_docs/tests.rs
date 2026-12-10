use super::*;

#[test]
fn pinned_doc_ids_are_opaque_short_ids() {
    assert!(valid_doc_id("doc-0123abcd"));
    for invalid in [
        "doc-",
        "doc-0123ABCD",
        "doc-0123abci",
        "widget-0123abcd",
        "doc-0123abcd9",
    ] {
        assert!(!valid_doc_id(invalid));
    }
}

use crate::core::{Envelope, Event, SessionOrigin, SessionRegistration};
use crate::server::capability_exposure::test_support::{Fixture, OWNER_ID};
use crate::store::{ProductApiToken, ProductUser};
use axum::{
    body::{Body, to_bytes},
    http::{Method, Request, header},
};
use std::{collections::HashMap, path::Path, process::Command};
use tower::ServiceExt as _;

const OTHER_OWNER: &str = "ffffffffffffffffffffffffffffffff";
const SESSION: &str = "sess-pinned-test";
const OTHER_SESSION: &str = "sess-pinned-other";
const SPEC: &str = "specs/changes/chg-a1b2c3-example/spec.md";
const SPEC_TS: &str = "specs/changes/chg-a1b2c3-example/spec.ts";

struct Test {
    fixture: Fixture,
    token: String,
    other_token: String,
    _commands: tokio::sync::mpsc::UnboundedReceiver<crate::machine_protocol::MachineCommand>,
}

impl Test {
    async fn new() -> Self {
        let fixture = super::super::peer_notices::tests::document_fixture().await;
        let state = &fixture.state;
        state.hub.set_setting(
            crate::admin::PERMISSIONS_SETTING.into(),
            json!({
                "default_role":"operator","grants":[{"account":"owner","role":"owner"}]
            }),
        );
        let store = state.store.as_ref().unwrap();
        store
            .insert_user(&ProductUser {
                id: OTHER_OWNER.into(),
                username: "other".into(),
                password_algo: "fixture".into(),
                password_hash: "unused".into(),
                created_at_ms: 1,
                updated_at_ms: 1,
                disabled_at_ms: None,
            })
            .await
            .unwrap();
        let token = issue_token(store, OWNER_ID, "pinned-a").await;
        let other_token = issue_token(store, OTHER_OWNER, "pinned-b").await;
        let (tx, commands) = tokio::sync::mpsc::unbounded_channel();
        state
            .machine_control
            .install("hawk".into(), "epoch".into(), true, 70, tx);
        let test = Self {
            fixture,
            token,
            other_token,
            _commands: commands,
        };
        test.register(SESSION, OWNER_ID, "hawk").await;
        test.register(OTHER_SESSION, OTHER_OWNER, "hawk").await;
        test
    }

    fn state(&self) -> &Arc<AppState> {
        &self.fixture.state
    }
    fn store(&self) -> &Store {
        self.state().store.as_ref().unwrap()
    }
    fn root(&self, session: &str) -> std::path::PathBuf {
        self.fixture._root.path().join(session)
    }

    async fn register(&self, id: &str, owner: &str, machine: &str) -> SessionMeta {
        let cwd = self.root(id);
        std::fs::create_dir_all(&cwd).unwrap();
        self.state().hub.create_session(SessionRegistration {
            id: id.into(),
            provider: "codex".into(),
            provider_version: String::new(),
            provider_generation_digest: String::new(),
            provider_account_id: Default::default(),
            provider_auth_generation: None,
            provider_behavior: None,
            machine_id: machine.into(),
            workspace_id: None,
            workspace_name: None,
            workspace_source_path: None,
            execution_binding: None,
            cwd: cwd.to_str().unwrap().into(),
            title: "Review fixture".into(),
            origin: SessionOrigin::Web,
            system: false,
            owner_user_id: Some(owner.into()),
            owner_username: None,
        });
        let meta = self.state().hub.session_info(id).unwrap().meta;
        self.store().insert_session(&meta).await.unwrap();
        meta
    }

    fn write(&self, path: &str, text: &str) {
        let file = self.root(SESSION).join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    fn git(&self, args: &[&str]) -> String {
        git(&self.root(SESSION), args)
    }

    fn init_git(&self) {
        self.git(&["init", "-q", "-b", "main", "--object-format=sha1"]);
        self.git(&["config", "user.email", "pinned@example.invalid"]);
        self.git(&["config", "user.name", "Pinned Docs"]);
        self.git(&["config", "core.autocrlf", "false"]);
        self.write("README.md", "# Base\n");
        self.commit("Base");
    }

    fn commit(&self, title: &str) {
        self.git(&["add", "-A"]);
        self.git(&["commit", "-qm", title]);
    }

    async fn request(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
        token: Option<&str>,
    ) -> (StatusCode, Value) {
        let mut req = Request::builder().method(method.clone()).uri(path);
        if let Some(token) = token {
            req = req.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        let mut req = req
            .header(header::CONTENT_TYPE, "application/json")
            .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
            .unwrap();
        // Exercise real product credentials and permission observations. The
        // mounted route's Authority also rechecks them after live reads.
        if let Some(auth) = crate::server::resolve_product_api_request_principal(
            crate::server::ProductRequestAuth::from(self.state().as_ref()),
            &method,
            req.uri(),
            req.headers(),
        )
        .await
        .unwrap()
        {
            req.extensions_mut().insert(auth);
        }
        let router = routes()
            .with_state(Arc::clone(self.state()))
            .merge(spec_review::routes().with_state(Arc::clone(&self.state().code)));
        let response = router.oneshot(req).await.unwrap();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), 20 * 1024 * 1024)
            .await
            .unwrap();
        let value = serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
        (status, value)
    }

    async fn owner(&self, method: Method, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        self.request(method, path, body, Some(&self.token)).await
    }

    async fn create(&self, source: Value) -> Value {
        let (status, detail) = self
            .owner(
                Method::POST,
                &format!("/api/sessions/{SESSION}/pinned-docs"),
                Some(source),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{detail}");
        detail
    }

    async fn detail(&self, id: &str, reload: bool) -> Value {
        let (method, suffix) = if reload {
            (Method::POST, "/reload")
        } else {
            (Method::GET, "")
        };
        let (status, value) = self
            .owner(method, &format!("/api/pinned-docs/{id}{suffix}"), None)
            .await;
        assert_eq!(status, StatusCode::OK, "{value}");
        value
    }

    async fn patch(&self, id: &str, patch: Value) -> Value {
        let (status, value) = self
            .owner(
                Method::PATCH,
                &format!("/api/pinned-docs/{id}"),
                Some(patch),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{value}");
        value
    }

    fn doc_path(id: &str) -> String {
        format!("/api/pinned-docs/{id}")
    }

    async fn event(&self, session: &str, seq: u64, message_id: &str, text: &str) {
        self.store().upsert_event_batch(&[Envelope {
            session_id:session.into(), seq, cmid:None,
            event:Event::Update { update:json!({
                "sessionUpdate":"agent_message_chunk","messageId":message_id,"content":{"type":"text","text":text}
            }) },
        }], &HashMap::from([(session.into(),seq+1)])).await.unwrap();
    }
}

async fn issue_token(store: &Store, owner: &str, label: &str) -> String {
    let token = format!("cow_test-{label}");
    store
        .insert_user_api_token(&ProductApiToken {
            id: sha(&token)[..32].into(),
            user_id: owner.into(),
            name: "Pinned docs fixture".into(),
            token_prefix: "cow_test".into(),
            token_hash: crate::admin::hex_sha256(token.as_bytes()),
            created_at_ms: now_ms(),
            expires_at_ms: None,
            last_used_at_ms: None,
            revoked_at_ms: None,
        })
        .await
        .unwrap();
    token
}

fn git(root: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .args([
            "-c",
            "commit.gpgSign=false",
            "-c",
            "core.hooksPath=/dev/null",
        ])
        .args(args)
        .current_dir(root)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap().trim().into()
}

fn doc_id(detail: &Value) -> &str {
    detail["doc"]["id"].as_str().unwrap()
}

#[tokio::test]
async fn pinned_docs_rest_live_reload_removed_and_hard_delete() {
    let test = Test::new().await;
    test.init_git();
    test.write("review.md", "# First\n");
    let first = test
        .create(json!({"source_kind":"workspace_file","path":"review.md","title":"Review"}))
        .await;
    let id = doc_id(&first);
    assert_eq!(first["state"], "live");
    assert_eq!(first["doc"]["presented_by"], "human");
    assert_eq!(first["doc"]["title_source"], "human");
    assert_eq!(
        first["provenance"],
        json!({"machine_id":"hawk","branch":"main","head_sha":test.git(&["rev-parse","HEAD"])})
    );
    assert_eq!(first["doc"]["snapshot_sha"], sha("# First\n"));
    test.write("review.md", "# Second\n");
    let updated = test.detail(id, false).await;
    assert_eq!(updated["text"], "# Second\n");
    assert_eq!(updated["previous_text"], "# First\n");
    assert_eq!(updated["disk_changed"], true);
    assert_eq!(updated["doc"]["snapshot_sha"], first["doc"]["snapshot_sha"]);
    let reloaded = test.detail(id, true).await;
    assert_eq!(
        reloaded["doc"]["previous_snapshot_sha"],
        first["doc"]["snapshot_sha"]
    );
    assert_eq!(reloaded["previous_text"], "# First\n");
    assert_eq!(reloaded["disk_changed"], false);
    std::fs::remove_file(test.root(SESSION).join("review.md")).unwrap();
    let removed = test.detail(id, false).await;
    assert_eq!(removed["state"], "removed");
    assert_eq!(removed["text"], "# Second\n");
    assert_eq!(test.detail(id, true).await["state"], "removed");
    assert_eq!(
        test.owner(Method::DELETE, &Test::doc_path(id), None)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        test.owner(Method::GET, &Test::doc_path(id), None).await.0,
        StatusCode::NOT_FOUND
    );
    assert!(
        test.store()
            .get_pinned_doc_snapshot(OWNER_ID, first["doc"]["snapshot_sha"].as_str().unwrap())
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        test.store()
            .get_pinned_doc_snapshot(OWNER_ID, reloaded["doc"]["snapshot_sha"].as_str().unwrap())
            .await
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
async fn pinned_docs_rest_large_utf8_pin_keeps_truncation_and_reload_diff() {
    let test = Test::new().await;
    // Cross both the 256 KiB transport page and the UTF-8 snapshot cap.
    let content = format!("{}🌱tail", "x".repeat(MAX_SNAPSHOT_BYTES - 1));
    test.write("large.md", &content);
    let first = test
        .create(json!({"source_kind":"workspace_file","path":"large.md"}))
        .await;
    let id = doc_id(&first);
    assert_eq!(first["snapshot_truncated"], true);
    assert_eq!(
        first["text"].as_str().unwrap().len(),
        MAX_SNAPSHOT_BYTES - 1
    );
    let stored = test
        .store()
        .get_pinned_doc_snapshot(OWNER_ID, first["doc"]["snapshot_sha"].as_str().unwrap())
        .await
        .unwrap()
        .unwrap();
    assert!(stored.truncated);
    assert_eq!(stored.sha256, sha(&content[..MAX_SNAPSHOT_BYTES - 1]));
    test.write("large.md", "Complete text");
    let fresh = test.detail(id, true).await;
    assert_eq!(fresh["text"], "Complete text");
    assert_eq!(fresh["snapshot_truncated"], false);
    assert_eq!(fresh["disk_changed"], false);
}

#[tokio::test]
async fn pinned_docs_rest_draft_deleted_message_snapshot_detached_and_scope() {
    use crate::store::draft_documents::{DraftChange, DraftKind, DraftMutation, DraftResult};
    let test = Test::new().await;
    let draft = test
        .store()
        .mutate_draft_document(
            OWNER_ID,
            &DraftMutation {
                operation_id: "draft-create".into(),
                document_id: "draft-a".into(),
                expected_revision: 0,
                change: DraftChange::Create {
                    kind: DraftKind::Document,
                    title: "Draft".into(),
                    parent_id: None,
                    body: "# Draft\n".into(),
                    attachments: vec![],
                    trashed: false,
                    source_session_id: None,
                },
            },
        )
        .await
        .unwrap();
    let DraftResult::Applied(draft) = draft else {
        panic!("draft fixture: {draft:?}");
    };
    let pin = test
        .create(json!({"source_kind":"draft_ref","draft_id":"draft-a"}))
        .await;
    assert_eq!(pin["text"], "# Draft\n");
    let result = test
        .store()
        .mutate_draft_document(
            OWNER_ID,
            &DraftMutation {
                operation_id: "draft-trash".into(),
                document_id: "draft-a".into(),
                expected_revision: draft.revision,
                change: DraftChange::Trash,
            },
        )
        .await
        .unwrap();
    assert!(matches!(result, DraftResult::Applied(_)), "{result:?}");
    assert_eq!(
        test.detail(doc_id(&pin), false).await["state"],
        "deleted_draft"
    );
    test.event(SESSION, 0, "native-message", "# Plan\n").await;
    test.event(SESSION, 1, "native-message", "More text").await;
    test.event(SESSION, 2, "another", "Other response").await;
    test.event(OTHER_SESSION, 0, "foreign", "Foreign secret")
        .await;
    let message = test
        .create(json!({"source_kind":"session_message","message_id":"native-message"}))
        .await;
    assert_eq!(message["text"], "# Plan\nMore text");
    let anchored = test
        .create(json!({"source_kind":"session_message","message_id":format!("{SESSION}:0")}))
        .await;
    assert_eq!(anchored["text"], message["text"]);
    let (status, _) = test
        .owner(
            Method::POST,
            &format!("/api/sessions/{SESSION}/pinned-docs"),
            Some(json!({"source_kind":"session_message","message_id":"foreign"})),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let id = doc_id(&message);
    let path = Test::doc_path(id);
    for method in [Method::GET, Method::PATCH, Method::DELETE] {
        let body = (method == Method::PATCH).then(|| json!({"trashed":true}));
        assert_eq!(
            test.request(method, &path, body, Some(&test.other_token))
                .await
                .0,
            StatusCode::NOT_FOUND
        );
    }
    assert_eq!(
        test.request(Method::GET, &path, None, None).await.0,
        StatusCode::UNAUTHORIZED
    );
    // Even the Owner-role product user cannot read another user's Session pin.
    assert_eq!(
        test.owner(
            Method::GET,
            &format!("/api/sessions/{OTHER_SESSION}/pinned-docs"),
            None
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    test.patch(id, json!({"promoted_to_sidebar":true})).await;
    let (_, sidebar) = test.owner(Method::GET, "/api/pinned-docs", None).await;
    assert_eq!(sidebar["docs"].as_array().unwrap().len(), 1);
    test.patch(id, json!({"trashed":true})).await;
    assert_eq!(
        test.owner(Method::GET, "/api/pinned-docs", None).await.1["docs"],
        json!([])
    );
    assert_eq!(
        test.owner(Method::GET, "/api/pinned-docs?include_trashed=true", None)
            .await
            .1["docs"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    test.patch(id, json!({"trashed":false})).await;
    test.store().clear_events(SESSION, now_ms()).await.unwrap();
    assert_eq!(test.detail(id, false).await["state"], "live");
    assert_eq!(test.detail(id, false).await["text"], message["text"]);
    test.store().delete_session(SESSION).await.unwrap();
    assert!(test.state().hub.detach_session(SESSION));
    assert_eq!(
        test.detail(id, false).await["originating_session_status"],
        "deleted"
    );
    assert_eq!(
        test.owner(Method::GET, "/api/pinned-docs", None).await.1["docs"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    test.store().purge_deleted(-1).await.unwrap();
    let detached = test.detail(id, false).await;
    assert_eq!(detached["state"], "detached");
    assert!(detached["doc"]["session_id"].is_null());
    assert_eq!(detached["text"], message["text"]);
    assert_eq!(test.detail(id, true).await["state"], "detached");
    assert_eq!(
        test.owner(Method::GET, &Test::doc_path(doc_id(&anchored)), None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
}

fn spec_meta(id: &str, title: &str, targets: &[&str]) -> String {
    format!(
        "import {{ defineSpecChange }} from \"vasco/dsl\";\nexport default defineSpecChange({});\n",
        json!({"version":1,"id":id,"title":title,"kind":"other","areas":[],"targets":targets,"created":"2026-12-09T00:00:00Z"})
    )
}

fn vasco_installed() -> bool {
    std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .any(|dir| dir.join("vasco").is_file())
}

#[tokio::test]
async fn pinned_docs_rest_vasco_closed_sticky_and_authoritative_digest() {
    let test = Test::new().await;
    test.init_git();
    test.write(SPEC, "# Checkpoint\n");
    test.write(
        SPEC_TS,
        &spec_meta("chg-a1b2c3", "Checkpoint", &["specs/domains/reader.md"]),
    );
    test.commit("Checkpoint");
    let pin = test
        .create(json!({"source_kind":"vasco_spec","change_id":"chg-a1b2c3"}))
        .await;
    let id = doc_id(&pin);
    assert_eq!(pin["doc"]["workspace_path"], SPEC);
    assert_eq!(pin["doc"]["change_id"], "chg-a1b2c3");
    assert_eq!(pin["spec"]["text"], "# Checkpoint\n");
    if vasco_installed() {
        assert!(pin["spec"]["digest"].as_str().is_some(), "{}", pin["spec"]);
        assert_eq!(pin["doc"]["spec_digest"], pin["spec"]["digest"]);
        assert_eq!(pin["spec"]["derived_state"], "Draft");
        assert_eq!(pin["doc"]["title"], "Checkpoint");
    }
    test.git(&["rm", "-rq", "specs/changes/chg-a1b2c3-example"]);
    test.commit("Close checkpoint\n\nVasco-Closed: chg-a1b2c3");
    let closing_commit = test.git(&["rev-parse", "HEAD"]);
    let closed = test.detail(id, false).await;
    assert_eq!(closed["state"], "closed_in_git", "{closed}");
    assert_eq!(closed["closed_in"], closing_commit);
    assert_eq!(closed["doc"]["closed_commit_sha"], closing_commit);
    assert_eq!(closed["text"], "# Checkpoint\n");
    if vasco_installed() {
        assert_eq!(
            closed["living_spec_targets"],
            json!(["specs/domains/reader.md"])
        );
    }
    std::fs::remove_dir_all(test.root(SESSION)).unwrap();
    let sticky = test.detail(id, false).await;
    assert_eq!(sticky["state"], "closed_in_git");
    assert_eq!(sticky["closed_in"], closing_commit);
    assert_eq!(sticky["text"], "# Checkpoint\n");
}

#[tokio::test]
async fn pinned_docs_human_active_spec_wins_over_agent_then_worktree() {
    let test = Test::new().await;
    test.init_git();
    test.write(SPEC, "# Human pin\n");
    test.write(SPEC_TS, &spec_meta("chg-a1b2c3", "Human", &[]));
    let second = "specs/changes/chg-b1c2d3-second/spec.md";
    let second_meta = "specs/changes/chg-b1c2d3-second/spec.ts";
    test.write(second, "# Agent plan\n");
    test.write(second_meta, &spec_meta("chg-b1c2d3", "Agent", &[]));
    let human = test
        .create(json!({"source_kind":"vasco_spec","path":SPEC}))
        .await;
    assert_eq!(human["doc"]["presented_by"], "human");
    let meta = test.state().hub.session_info(SESSION).unwrap().meta;
    let result = present(test.state(), &meta, json!({
        "source":{"kind":"vasco_spec","path":second},"title":"Agent proposal","request_feedback":true
    }), "agent-spec", None).await.unwrap();
    assert_eq!(result["value"]["status"], "committed", "{result}");
    assert_eq!(result["value"]["card"], "cleared");
    let agent_doc = result["value"]["doc_id"].as_str().unwrap();
    // A pin committed with no timeline writer has a separate refused card.
    let refused = present(
        test.state(),
        &meta,
        json!({
            "source":{"kind":"workspace_file","path":"README.md"}
        }),
        "refused-card",
        test.state().hub.clear_epoch(SESSION),
    )
    .await
    .unwrap();
    assert_eq!(refused["value"]["status"], "committed");
    assert_eq!(refused["value"]["card"], "refused");
    assert!(refused["value"]["doc"]["card_event_seq"].is_null());
    assert_eq!(
        receipt(test.state(), &meta, "refused-card").await.unwrap()["value"]["card"],
        "refused"
    );
    // The agent pin is never written into session_active_spec.
    assert!(
        test.store()
            .get_session_active_spec(SESSION)
            .await
            .unwrap()
            .is_none()
    );
    let specs = format!("/api/sessions/{SESSION}/specs");
    let docs = format!("/api/sessions/{SESSION}/pinned-docs");
    assert_eq!(
        test.owner(Method::GET, &specs, None).await.1["active_spec_id"],
        "chg-b1c2d3"
    );
    assert_eq!(
        test.owner(Method::GET, &docs, None).await.1["active_spec_id"],
        "chg-b1c2d3"
    );
    let pin_url = format!("{specs}/pin");
    assert_eq!(
        test.owner(
            Method::PUT,
            &pin_url,
            Some(json!({"active_spec_id":"chg-a1b2c3"}))
        )
        .await
        .0,
        StatusCode::OK
    );
    for url in [&specs, &docs] {
        assert_eq!(
            test.owner(Method::GET, url, None).await.1["active_spec_id"],
            "chg-a1b2c3"
        );
    }
    assert_eq!(
        test.owner(Method::PUT, &pin_url, Some(json!({"active_spec_id":null})))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        test.owner(Method::GET, &docs, None).await.1["active_spec_id"],
        "chg-b1c2d3"
    );
    test.patch(agent_doc, json!({"status":"unpinned"})).await;
    let (_, listed) = test.owner(Method::GET, &specs, None).await;
    if vasco_installed() {
        assert_eq!(
            listed["active_spec_id"],
            listed["worktree_changes"][0]["id"]
        );
    } else {
        assert!(listed["active_spec_id"].is_null()); // human-only doc isn't a human spec selection
    }
}

#[tokio::test]
async fn pinned_docs_rest_owner_folder_cleanup_and_viewer_isolation() {
    use crate::session_folders::SessionFolder;
    let test = Test::new().await;
    test.write("review.md", "# Content");
    let doc = test
        .create(json!({"source_kind":"workspace_file","path":"review.md"}))
        .await;
    let folder = SessionFolder {
        id: "f-0123ab".into(),
        owner_user_id: Some(OWNER_ID.into()),
        name: "Pin folder".into(),
        parent: None,
        project: None,
        position: 0,
        defaults: Default::default(),
        trashed_at_ms: None,
    };
    let foreign = SessionFolder {
        id: "f-0123ac".into(),
        owner_user_id: Some(OTHER_OWNER.into()),
        ..folder.clone()
    };
    test.store()
        .replace_session_folders(Some(OWNER_ID), std::slice::from_ref(&folder))
        .await
        .unwrap();
    test.store()
        .replace_session_folders(Some(OTHER_OWNER), std::slice::from_ref(&foreign))
        .await
        .unwrap();
    test.state()
        .hub
        .restore_session_folders(vec![folder.clone(), foreign.clone()]);
    let id = doc_id(&doc);
    assert_eq!(
        test.owner(
            Method::PATCH,
            &Test::doc_path(id),
            Some(json!({"sidebar_folder_id":foreign.id}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    test.patch(
        id,
        json!({"promoted_to_sidebar":true,"sidebar_folder_id":folder.id,"trashed":true}),
    )
    .await;
    // Exercise the real ordered persistence hook used by both remove and
    // deferred permanent folder deletion.
    test.state().hub.restore_session_folders(vec![foreign]);
    crate::server::apply_store_write(
        test.store(),
        &crate::core::StoreWrite::ReplaceSessionFolders {
            owner_user_id: Some(OWNER_ID.into()),
            folders: vec![],
        },
    )
    .await
    .unwrap();
    let result = test.detail(id, false).await;
    assert_eq!(result["doc"]["sidebar_folder_id"], "");
    assert!(result["doc"]["trashed_at_ms"].is_number());
    test.state().hub.set_setting(
        crate::admin::PERMISSIONS_SETTING.into(),
        json!({"default_role":"viewer","grants":[]}),
    );
    assert_eq!(
        test.owner(Method::GET, &Test::doc_path(id), None).await.0,
        StatusCode::OK
    );
    assert_eq!(
        test.owner(
            Method::POST,
            &format!("{}/reload", Test::doc_path(id)),
            None
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        test.owner(Method::DELETE, &Test::doc_path(id), None)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn gated_vasco_driver_emits_zero_recognizers_when_unavailable() {
    let disabled = super::resources::active_recognizers_with_vasco_flag(false).await;
    assert!(disabled.is_empty());
    let enabled = super::resources::active_recognizers_with_vasco_flag(true).await;
    assert_eq!(enabled.len(), 1);
    assert_eq!(enabled[0].plugin_id, "vasco");
    // Without active recognizers, a spec path falls back cleanly to workspace_file.
    let fallback = super::resources::resolve_resource_uri_with(
        &disabled,
        "specs/changes/chg-a1b2c3-demo/spec.md",
    )
    .unwrap();
    assert_eq!(fallback.kind, PinnedDocSourceKind::WorkspaceFile);
    assert!(fallback.change_id.is_none());
}

#[test]
fn declarative_recognizers_enforce_bounds_precedence_and_plugin_conflict() {
    use super::resources::{
        DeclarativeRecognizer, MatcherSegment, RecognizerKind, RecognizerMatch, VarClass,
        resolve_recognizers, validate_plugin_recognizers, vasco_change_recognizer,
    };
    let vasco = vasco_change_recognizer();
    // Active Plugin matcher takes precedence over Core workspace_file fallback.
    assert!(matches!(
        resolve_recognizers(std::slice::from_ref(&vasco), "specs/changes/chg-a1b2c3-demo/spec.md"),
        RecognizerMatch::Plugin(r) if r.plugin_id == "vasco"
    ));
    assert_eq!(
        resolve_recognizers(std::slice::from_ref(&vasco), "docs/design.md"),
        RecognizerMatch::CoreWorkspaceFallback
    );
    // Overlapping matchers from distinct Plugins fail closed to Conflict.
    let rival = DeclarativeRecognizer {
        id: "rival.spec".into(),
        plugin_id: "rival".into(),
        ..vasco.clone()
    };
    assert_eq!(
        resolve_recognizers(
            &[vasco.clone(), rival],
            "specs/changes/chg-a1b2c3-demo/spec.md"
        ),
        RecognizerMatch::Conflict(vec!["rival".into(), "vasco".into()])
    );
    // Segment count cap (>12) is rejected.
    let too_many_segments = DeclarativeRecognizer {
        id: "bad.deep".into(),
        plugin_id: "bad".into(),
        label: "Too deep".into(),
        kind: RecognizerKind::WorkspacePath,
        scheme: None,
        segments: (0..13)
            .map(|i| MatcherSegment::Literal {
                value: format!("seg{i}"),
            })
            .collect(),
        companion_token: None,
    };
    assert!(too_many_segments.validate().is_err());
    // Per-plugin recognizer count cap (>16) is rejected.
    let too_many: Vec<_> = (0..17)
        .map(|i| DeclarativeRecognizer {
            id: format!("p.{i}"),
            plugin_id: "p".into(),
            label: format!("P {i}"),
            kind: RecognizerKind::Uri,
            scheme: Some("https".into()),
            segments: vec![
                MatcherSegment::Literal {
                    value: "example.com".into(),
                },
                MatcherSegment::Var {
                    name: "id".into(),
                    class: VarClass::Uint,
                    prefix: None,
                    suffix: None,
                },
            ],
            companion_token: None,
        })
        .collect();
    assert!(validate_plugin_recognizers(&too_many).is_err());
}

#[tokio::test]
async fn delegated_reviews_authorize_direct_planner_only_and_preserve_active_spec() {
    use crate::core::settings_keys::DELEGATION_TASK_PREFIX;
    let test = Test::new().await;
    test.write("plan.md", "# Child Plan\n");
    let planner = "sess-planner";
    let unrelated = "sess-unrelated";
    for id in [planner, unrelated] {
        test.register(id, OWNER_ID, "hawk").await;
    }
    test.state().hub.set_setting(
        format!("{DELEGATION_TASK_PREFIX}{SESSION}"),
        json!({"planner": planner, "task_id": "t-rename"}),
    );
    let child_meta = test.state().hub.session_info(SESSION).unwrap().meta;
    let presented = present(
        test.state(),
        &child_meta,
        json!({
            "source": { "kind": "resource", "uri": "plan.md" },
            "title": "Rename Plan",
            "request_feedback": true
        }),
        "child-resource-present",
        None,
    )
    .await
    .unwrap();
    assert_eq!(presented["value"]["status"], "committed", "{presented}");
    assert_eq!(presented["value"]["doc"]["request_feedback"], true);
    let doc_id = presented["value"]["doc_id"].as_str().unwrap();

    // Direct Planner sees the delegated child pin; unrelated same-owner session sees none.
    let (status, planner_view) = test
        .owner(
            Method::GET,
            &format!("/api/sessions/{planner}/delegated-reviews"),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(planner_view["children"].as_array().unwrap().len(), 1);
    assert_eq!(planner_view["children"][0]["session_id"], SESSION);
    assert_eq!(planner_view["children"][0]["pending_feedback_count"], 1);
    assert_eq!(
        planner_view["children"][0]["approval_target_session_id"],
        planner
    );
    assert_eq!(planner_view["children"][0]["docs"][0]["id"], doc_id);

    let (_, unrelated_view) = test
        .owner(
            Method::GET,
            &format!("/api/sessions/{unrelated}/delegated-reviews"),
            None,
        )
        .await;
    assert!(unrelated_view["children"].as_array().unwrap().is_empty());

    // Planner's own active_spec_id is never polluted by child pins.
    let (_, planner_docs) = test
        .owner(
            Method::GET,
            &format!("/api/sessions/{planner}/pinned-docs"),
            None,
        )
        .await;
    assert!(planner_docs["active_spec_id"].is_null());

    // Detail projection carries relay directive and authoritative Planner target.
    let detail = test.detail(doc_id, false).await;
    assert_eq!(detail["review_projection"]["delegated"], true);
    assert_eq!(
        detail["review_projection"]["approval_target_session_id"],
        planner
    );
    assert_eq!(
        detail["review_projection"]["approval_action"]["kind"],
        "relay_directive"
    );
    assert!(
        detail["review_projection"]["approval_action"]["directive"]
            .as_str()
            .unwrap()
            .contains("Relay only to session")
    );

    // DB-only pending_reviews line reports the active agent feedback pin.
    let reviews_line = crate::server::peer_notices::pending::reviews_line(test.state(), SESSION)
        .await
        .expect("expected pending_reviews line");
    assert!(reviews_line.contains(doc_id));
    assert!(reviews_line.contains("Rename Plan"));
}

#[tokio::test]
async fn delegation_approval_target_routes_to_planner_replace_successor_and_fails_closed() {
    use crate::core::settings_keys::DELEGATION_TASK_PREFIX;
    let test = Test::new().await;
    let planner = "sess-planner-old";
    let successor = "sess-planner-new";
    let _old_meta = test.register(planner, OWNER_ID, "hawk").await;
    test.state().hub.set_setting(
        format!("{DELEGATION_TASK_PREFIX}{SESSION}"),
        json!({"planner": planner, "task_id": "t-replace"}),
    );

    // 1. Live Planner resolves directly.
    let res1 = super::delegation::resolve_approval_target(test.state(), OWNER_ID, SESSION);
    assert_eq!(res1.target_session_id.as_deref(), Some(planner));
    assert!(res1.delegated);

    // 2. Old Planner closing/unavailable, Replace successor live -> routes to successor.
    test.state().hub.set_closing(planner, true);
    let _next_meta = test.register(successor, OWNER_ID, "hawk").await;
    test.state()
        .hub
        .set_continued_from(successor, Some(planner.into()));
    let res2 = super::delegation::resolve_approval_target(test.state(), OWNER_ID, SESSION);
    assert_eq!(res2.target_session_id.as_deref(), Some(successor));

    // 3. Successor also closing -> fails closed (never falls back to SESSION child!).
    test.state().hub.set_closing(successor, true);
    let res3 = super::delegation::resolve_approval_target(test.state(), OWNER_ID, SESSION);
    assert!(res3.target_session_id.is_none());
    assert_eq!(res3.blocked_reason.as_deref(), Some("Planner unavailable"));
}

mod remote;
