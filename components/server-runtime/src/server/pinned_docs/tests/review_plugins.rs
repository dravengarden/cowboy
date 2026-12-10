//! Exercise real signed Catalog packages, authenticated session routes, and
//! Machine adapter replies. No external repository or login is involved.

use super::*;
use crate::{
    machine_auth::MachineIdentity,
    machine_control::ConnectionToken,
    machine_protocol::{MachineCommand, MachineEvent, PluginInventory},
    plugin_catalog::PluginCatalog,
    workspace_extensions::{
        Extension, Identity, Metadata, Operation, Remote, Request as ExtensionRequest, Resource,
        Response as ExtensionResponse, View,
    },
};
use cowboy_plugin_sdk::{
    PLUGIN_RELEASE_SIGNATURE_NAMESPACE, PluginManifest, PluginPackage, PluginPayload,
    PluginRelease, PluginRuntimeArtifacts, ReviewApprovalTemplate, ReviewExtensionContract,
    WorkspaceExtensionContract,
};
use tokio::sync::mpsc;

const VASCO_MANIFEST: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../plugins/vasco/plugin.json"
));
const VASCO_CONTRACT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../plugins/vasco/contract.json"
));
const GITHUB_MANIFEST: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../plugins/github/plugin.json"
));
const GITHUB_CONTRACT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../plugins/github/contract.json"
));

const SIGNED_GUIDANCE: &str = "Fixture-specific signed review guidance.";
const SIGNED_PROMPT: &str =
    "Signed review {{change_id}} {{digest}} {{source_session_id}} {{title}}";
const SIGNED_RELAY: &str =
    "Signed relay {{change_id}} {{digest}} {{doc_id}} {{source_session_id}} {{title}}";

fn package_pair(id: &str) -> (PluginManifest, PluginPayload) {
    let (manifest, payload) = if id == "github" {
        (
            GITHUB_MANIFEST,
            PluginPayload::WorkspaceExtension(
                serde_json::from_str::<WorkspaceExtensionContract>(GITHUB_CONTRACT).unwrap(),
            ),
        )
    } else {
        let mut contract: ReviewExtensionContract = serde_json::from_str(VASCO_CONTRACT).unwrap();
        contract.id = id.into();
        contract.guidance = Some(SIGNED_GUIDANCE.into());
        contract.approval = Some(ReviewApprovalTemplate {
            prompt_template: SIGNED_PROMPT.into(),
            relay_template: SIGNED_RELAY.into(),
        });
        (VASCO_MANIFEST, PluginPayload::ReviewExtension(contract))
    };
    let mut manifest: PluginManifest = serde_json::from_str(manifest).unwrap();
    manifest.id = id.into();
    (manifest, payload)
}

fn publish_fixture(root: &Path, publisher: &MachineIdentity, id: &str) -> PluginInventory {
    let (manifest, payload) = package_pair(id);
    let supported_platforms = match &payload {
        PluginPayload::WorkspaceExtension(contract) => contract.supported_platforms.clone(),
        PluginPayload::ReviewExtension(contract) => contract.supported_platforms.clone(),
        _ => unreachable!(),
    };
    let package = PluginPackage::new(
        manifest.clone(),
        manifest.component_release.clone(),
        payload,
    )
    .unwrap();
    let bytes = package.canonical_bytes().unwrap();
    let mut release = PluginRelease {
        release_schema: package.minimum_release_schema(),
        plugin_id: manifest.id,
        plugin_version: manifest.version,
        plugin_kind: manifest.kind,
        package_digest: PluginPackage::artifact_digest(&bytes),
        artifact_digest: String::new(),
        artifact_url: format!("https://fixtures.example/{id}.cowboy-plugin"),
        publisher: manifest.publisher,
        contract_fingerprint: package.contract_fingerprint,
        component_release: package.component_release,
        host_bundle_digest: None,
        signature: String::new(),
        runtime_artifacts: supported_platforms
            .iter()
            .map(|target| PluginRuntimeArtifacts {
                os: target.os.clone(),
                architecture: target.architecture.clone(),
                components: vec![],
            })
            .collect(),
        supported_platforms,
    };
    release.artifact_digest = release.computed_artifact_digest().unwrap();
    release.signature = publisher
        .sign_namespaced(PLUGIN_RELEASE_SIGNATURE_NAMESPACE, &release.proof())
        .unwrap();
    std::fs::write(root.join(format!("{id}.cowboy-plugin")), bytes).unwrap();
    std::fs::write(
        root.join(format!("{id}.release.json")),
        serde_json::to_vec(&release).unwrap(),
    )
    .unwrap();
    serde_json::from_value(json!({
        "plugin_id":release.plugin_id,
        "plugin_version":release.plugin_version,
        "plugin_kind":release.plugin_kind,
        "generation_digest":release.artifact_digest,
        "contract_fingerprint":release.contract_fingerprint,
        "state":"active",
    }))
    .unwrap()
}

fn publish(test: &Test, ids: &[&str]) -> Vec<PluginInventory> {
    let root = test.state().plugin_catalog.catalog_root();
    let trust = root.join("trusted-publishers");
    std::fs::create_dir_all(&trust).unwrap();
    let publisher =
        MachineIdentity::load_or_create(&test.fixture._root.path().join("review-publisher"))
            .unwrap();
    std::fs::write(trust.join("cowboy-first-party.pub"), publisher.public_key()).unwrap();
    let plugins = ids
        .iter()
        .map(|id| publish_fixture(&root, &publisher, id))
        .collect();
    // Load through the production signature-verifying Catalog reader. Only
    // swap the verified snapshot in this isolated Controller fixture.
    let catalog = PluginCatalog::inspect(test.fixture._root.path(), Some(root)).unwrap();
    *test.state().plugin_catalog.state.write() = catalog.state.read().clone();
    plugins
}

fn report(test: &Test, token: &ConnectionToken, plugins: Vec<PluginInventory>) {
    test.state().machine_control.record_remote(
        token,
        MachineEvent::PluginInventory {
            plugins,
            observed_at_ms: now_ms(),
        },
    );
}

async fn connect(
    test: &Test,
    machine: &str,
    max_schema: u16,
    plugins: Vec<PluginInventory>,
) -> (ConnectionToken, mpsc::UnboundedReceiver<MachineCommand>) {
    let epoch = format!("fixture-{machine}-{max_schema}");
    set_machine_inventory(test.state(), machine, &epoch, max_schema).await;
    let (tx, rx) = mpsc::unbounded_channel();
    let token = test
        .state()
        .machine_control
        .install(machine.into(), epoch, true, 70, tx);
    report(test, &token, plugins);
    (token, rx)
}

fn meta(test: &Test) -> SessionMeta {
    test.state().hub.session_info(SESSION).unwrap().meta
}

fn spec_fixture(test: &Test) {
    test.init_git();
    test.write(SPEC, "# Fixture spec\n");
    test.write(SPEC_TS, &spec_meta("chg-a1b2c3", "Fixture spec", &[]));
}

async fn recognizers(test: &Test, session: Option<&str>) -> Vec<Value> {
    let path = match session {
        Some(id) => format!("/api/review-recognizers?session_id={id}"),
        None => "/api/review-recognizers".into(),
    };
    let (status, value) = test.owner(Method::GET, &path, None).await;
    assert_eq!(status, StatusCode::OK, "{value}");
    value["recognizers"].as_array().unwrap().clone()
}

async fn help(test: &Test, meta: &SessionMeta, topic: &str) -> Value {
    let mut value = crate::agent_api::help(topic, &crate::agent_api::HelpExposure::ALL).unwrap();
    crate::agent_api::append_docs_guidance(topic, &mut value, || {
        review_guidance(test.state(), meta)
    })
    .await;
    value
}

pub(super) async fn assert_disabled_vasco() {
    let test = Test::new().await;
    spec_fixture(&test);
    let _published = publish(&test, &["vasco"]); // being in the Catalog is not active
    let old = test
        .create(json!({"source_kind":"vasco_spec","path":SPEC}))
        .await;
    let old_id = doc_id(&old);
    let pin_url = format!("/api/sessions/{SESSION}/specs/pin");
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
    let (_, mut commands) = connect(&test, "hawk", 8, vec![]).await;
    assert!(recognizers(&test, Some(SESSION)).await.is_empty());
    assert!(recognizers(&test, None).await.is_empty());
    let (_, specs) = test
        .owner(Method::GET, &format!("/api/sessions/{SESSION}/specs"), None)
        .await;
    assert_eq!(specs["available"], false);
    assert!(specs["vasco_version"].is_null() && specs["diagnostic"].is_null());
    for key in ["worktree_changes", "active_changes", "living_specs"] {
        assert_eq!(specs[key], json!([]));
    }
    assert!(specs["active_spec_id"].is_null() && specs["pinned_spec_id"].is_null());
    assert_eq!(
        test.store()
            .get_session_active_spec(SESSION)
            .await
            .unwrap()
            .as_deref(),
        Some("chg-a1b2c3")
    );
    let list = agent_list(test.state(), &meta(&test)).await.unwrap();
    assert!(list["active_spec_id"].is_null());
    assert_eq!(list["specs"]["active_change_count"], 0);
    assert!(list["specs"]["diagnostic"].is_null());
    let help = help(&test, &meta(&test), "docs").await;
    assert!(help["review_guidance"].is_null());
    assert!(!help.to_string().to_ascii_lowercase().contains("vasco"));
    let detail = test.detail(old_id, true).await;
    assert_eq!(detail["state"], "unavailable");
    assert_eq!(detail["text"], "# Fixture spec\n");
    assert!(detail["spec"].is_null());
    assert!(
        detail
            .pointer("/review_projection/verification/canonical_digest")
            .is_none()
    );
    assert_eq!(
        detail["review_projection"]["verification"]["approvable"],
        false
    );
    assert!(detail["review_projection"]["approval_action"].is_null());
    let (status, _) = test
        .owner(
            Method::POST,
            &format!("/api/sessions/{SESSION}/pinned-docs"),
            Some(json!({"source_kind":"vasco_spec","change_id":"chg-a1b2c3"})),
        )
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    let generic = test
        .create(json!({"source":{"kind":"resource","uri":SPEC}}))
        .await;
    assert_eq!(generic["doc"]["source_kind"], "workspace_file");
    assert_eq!(
        generic["review_projection"]["resource"]["kind"],
        "workspace_file"
    );
    assert!(generic["spec"].is_null() && generic["doc"]["spec_digest"].is_null());
    assert!(commands.try_recv().is_err());
}

#[tokio::test]
async fn review_recognizers_signed_vasco_driver_templates_guidance_and_retirement() {
    let test = Test::new().await;
    spec_fixture(&test);
    let plugin = publish(&test, &["vasco"]).pop().unwrap();
    let (token, _commands) = connect(&test, "hawk", 8, vec![plugin.clone()]).await;
    let recognized = recognizers(&test, Some(SESSION)).await;
    assert_eq!(recognized.len(), 2);
    assert!(recognized.iter().any(|r| r["id"] == "vasco-change-dir"));
    assert_eq!(
        help(&test, &meta(&test), "docs").await["review_guidance"],
        json!([SIGNED_GUIDANCE])
    );
    let batch = help(&test, &meta(&test), "calls,docs.present").await;
    assert_eq!(
        batch["topics"]["docs.present"]["review_guidance"],
        json!([SIGNED_GUIDANCE])
    );
    assert!(batch["topics"]["calls"]["review_guidance"].is_null());
    let pin = test
        .create(json!({"source":{"kind":"resource","uri":SPEC.strip_suffix("/spec.md").unwrap()}}))
        .await;
    assert_eq!(pin["doc"]["workspace_path"], SPEC);
    assert_eq!(pin["doc"]["change_id"], "chg-a1b2c3");
    assert_eq!(pin["doc"]["source_kind"], "vasco_spec");
    let id = doc_id(&pin);
    let digest = pin["spec"]["digest"]
        .as_str()
        .expect("pinned shell provides Vasco");
    assert_eq!(
        pin["review_projection"]["verification"]["canonical_digest"],
        digest
    );
    assert_eq!(pin["review_projection"]["verification"]["approvable"], true);
    assert_eq!(
        pin["review_projection"]["resource"]["plugin"]["version"],
        plugin.plugin_version
    );
    let prompt = format!("Signed review chg-a1b2c3 {digest} {SESSION} Fixture spec");
    assert_eq!(
        pin["review_projection"]["approval_action"]["directive"],
        prompt
    );
    let (_, file) = test
        .owner(
            Method::GET,
            &format!("/api/sessions/{SESSION}/specs/file?path={SPEC}"),
            None,
        )
        .await;
    assert_eq!(file["approval_action"]["directive"], prompt);
    let planner = "sess-signed-planner";
    test.register(planner, OWNER_ID, "hawk").await;
    test.state().hub.set_setting(
        format!(
            "{}{SESSION}",
            crate::core::settings_keys::DELEGATION_TASK_PREFIX
        ),
        json!({"planner":planner,"task_id":"t-signed"}),
    );
    let delegated = test.detail(id, false).await;
    assert_eq!(
        delegated["review_projection"]["approval_target_session_id"],
        planner
    );
    let directive = delegated["review_projection"]["approval_action"]["directive"]
        .as_str()
        .unwrap();
    assert!(
        directive.contains(&format!(
            "Signed relay chg-a1b2c3 {digest} {id} {SESSION} Fixture spec"
        )),
        "{directive}"
    );
    assert!(directive.contains("Relay only to session"));
    let mut retiring = plugin;
    retiring.state = crate::machine_protocol::PluginInstallationState::Uninstalling;
    report(&test, &token, vec![retiring]);
    assert!(recognizers(&test, Some(SESSION)).await.is_empty());
    assert!(help(&test, &meta(&test), "docs").await["review_guidance"].is_null());
    let retired = test.detail(id, false).await;
    assert_eq!(retired["state"], "unavailable");
    assert!(retired["review_projection"]["approval_action"].is_null());
}

#[tokio::test]
async fn review_recognizers_legacy_union_scopes_to_online_machine_and_exact_release() {
    let test = Test::new().await;
    spec_fixture(&test);
    let plugins = publish(&test, &["vasco", "github"]);
    let (legacy, _legacy_commands) = connect(&test, "hawk", 7, vec![]).await;
    let (upgraded, _new_commands) = connect(&test, "ovh", 8, plugins.clone()).await;
    let other = test.register("sess-upgraded", OWNER_ID, "ovh").await;
    let old_recognizers = recognizers(&test, Some(SESSION)).await;
    assert_eq!(old_recognizers.len(), 1);
    assert_eq!(old_recognizers[0]["plugin_id"], "vasco");
    assert!(
        help(&test, &meta(&test), "docs").await["review_guidance"][0]
            .as_str()
            .unwrap()
            .contains("Vasco change spec")
    );
    let old_pin = test
        .create(json!({"source":{"kind":"resource","uri":SPEC}}))
        .await;
    assert_eq!(old_pin["doc"]["source_kind"], "vasco_spec");
    assert!(
        old_pin["review_projection"]["approval_action"]["directive"]
            .as_str()
            .unwrap()
            .contains("vasco spec approve chg-a1b2c3")
    );
    assert_eq!(recognizers(&test, Some(&other.id)).await.len(), 4);
    assert_eq!(recognizers(&test, None).await.len(), 4); // same file matcher deduplicated
    assert_eq!(
        help(&test, &other, "docs").await["review_guidance"],
        json!([SIGNED_GUIDANCE])
    );
    test.state().hub.create_session(SessionRegistration {
        id: "sess-split-review".into(),
        provider: "codex".into(),
        provider_version: String::new(),
        provider_generation_digest: String::new(),
        provider_account_id: Default::default(),
        provider_auth_generation: None,
        provider_behavior: None,
        machine_id: "ovh".into(),
        workspace_id: Some("cowboy".into()),
        workspace_name: None,
        workspace_source_path: Some("/sources/cowboy".into()),
        execution_binding: Some(crate::execution_environment::fixture()),
        cwd: "/runtime/session".into(),
        title: "Split review fixture".into(),
        origin: SessionOrigin::Api,
        system: false,
        owner_user_id: Some(OWNER_ID.into()),
        owner_username: None,
    });
    let split = test
        .state()
        .hub
        .session_info("sess-split-review")
        .unwrap()
        .meta;
    test.store().insert_session(&split).await.unwrap();
    assert_eq!(split.machine_id, "ovh");
    assert_eq!(split.execution_machine().as_deref(), Some("hawk"));
    assert_eq!(recognizers(&test, Some(&split.id)).await, old_recognizers);
    let (status, _) = test
        .request(
            Method::GET,
            &format!("/api/review-recognizers?session_id={SESSION}"),
            None,
            Some(&test.other_token),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    test.state().machine_control.remove_if_current(&legacy);
    assert_eq!(recognizers(&test, None).await.len(), 4);
    // Any mismatch of the signed generation, fingerprint, version or duplicate
    // slot is not an active verified declaration.
    for field in ["digest", "fingerprint", "version", "duplicate"] {
        let mut wrong = plugins[0].clone();
        let mut inventory = vec![];
        match field {
            "digest" => wrong.generation_digest = format!("sha256:{}", "0".repeat(64)),
            "fingerprint" => wrong.contract_fingerprint = format!("sha256:{}", "1".repeat(64)),
            "version" => wrong.plugin_version = "9.0.0".into(),
            "duplicate" => inventory.push(wrong.clone()),
            _ => unreachable!(),
        }
        inventory.push(wrong);
        report(&test, &upgraded, inventory);
        assert!(
            recognizers(&test, Some(&other.id)).await.is_empty(),
            "{field}"
        );
        assert!(help(&test, &other, "docs").await["review_guidance"].is_null());
    }
    test.state().machine_control.remove_if_current(&upgraded);
    assert!(recognizers(&test, None).await.is_empty());
}

#[tokio::test]
async fn review_recognizers_conflicting_verified_plugins_refuse_resource() {
    let test = Test::new().await;
    spec_fixture(&test);
    let plugins = publish(&test, &["vasco", "rival-review"]);
    let (_, mut commands) = connect(&test, "hawk", 8, plugins).await;
    assert_eq!(recognizers(&test, Some(SESSION)).await.len(), 4);
    let (status, detail) = test
        .owner(
            Method::POST,
            &format!("/api/sessions/{SESSION}/pinned-docs"),
            Some(json!({"source":{"kind":"resource","uri":SPEC}})),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{detail}");
    assert!(
        detail["error"]
            .as_str()
            .unwrap()
            .contains("Multiple review plugins")
    );
    assert!(commands.try_recv().is_err());
}

fn github_inventory(plugin: &PluginInventory, remotes: Vec<Remote>) -> ExtensionResponse {
    let contract: WorkspaceExtensionContract = serde_json::from_str(GITHUB_CONTRACT).unwrap();
    ExtensionResponse::Inventory {
        extensions: vec![Extension {
            identity: Identity {
                plugin_id: plugin.plugin_id.clone(),
                plugin_version: plugin.plugin_version.clone(),
                generation_digest: plugin.generation_digest.clone(),
            },
            label: contract.display_name,
            description: contract.description,
            views: contract
                .views
                .into_iter()
                .map(|view| View {
                    id: view.id,
                    label: view.label,
                    filters: view.filters,
                    review: view.review,
                    discovery: None,
                })
                .collect(),
            available: true,
        }],
        remotes,
    }
}

fn remote(name: &str, host: &str, owner: &str, repository: &str) -> Remote {
    Remote {
        name: name.into(),
        host: host.into(),
        owner: owner.into(),
        repository: repository.into(),
    }
}

struct GithubRead<'a> {
    test: &'a Test,
    token: &'a ConnectionToken,
    plugin: &'a PluginInventory,
    rx: &'a mut mpsc::UnboundedReceiver<MachineCommand>,
}

impl GithubRead<'_> {
    async fn drive<T>(
        &mut self,
        future: impl std::future::Future<Output = T>,
        remotes: Vec<Remote>,
        view: &str,
        item: Option<Resource>,
    ) -> T {
        let wants_read = item.is_some();
        let mut reply_item = item;
        let mut steps = 0;
        tokio::pin!(future);
        loop {
            tokio::select! {
                value = &mut future => {
                    assert_eq!(steps, if wants_read { 2 } else { 1 });
                    return value;
                },
                command = self.rx.recv() => {
                    let MachineCommand::AdapterRequest { adapter, payload, request_id, .. } = command.unwrap() else { panic!("unexpected command"); };
                    assert_eq!(adapter, "workspace-extension");
                    let request: ExtensionRequest = serde_json::from_value(payload).unwrap();
                    assert_eq!(request.root, self.test.root(SESSION).to_str().unwrap());
                    steps += 1;
                    let response = match request.operation {
                        Operation::Inventory => {
                            assert_eq!(steps, 1);
                            github_inventory(self.plugin, remotes.clone())
                        }
                        Operation::Read {identity, remote, view: read_view, item, filter, page, review, discovery} => {
                            assert_eq!(steps, 2);
                            assert!(wants_read, "unmatched remote must not be read");
                            assert_eq!(identity.plugin_id, self.plugin.plugin_id);
                            assert_eq!(identity.plugin_version, self.plugin.plugin_version);
                            assert_eq!(identity.generation_digest, self.plugin.generation_digest);
                            assert_eq!(remote, "upstream");
                            assert_eq!(read_view, view);
                            assert_eq!(item.as_deref(), Some("42"));
                            assert!(filter.is_none() && review.is_none() && discovery.is_none());
                            assert_eq!(page, 1);
                            ExtensionResponse::Detail { item: reply_item.take().unwrap() }
                        }
                    };
                    self.test.state().machine_control.record_remote(self.token, MachineEvent::AdapterResponse {
                        request_id, accepted:true, payload:Some(serde_json::to_value(response).unwrap()), detail:None, refusal:None,
                    });
                }
            }
        }
    }
}

fn github_item(kind: &str, body: &str) -> Resource {
    Resource {
        id: "42".into(),
        title: "Review me".into(),
        url: Some(format!("https://github.com/Owner/Repo/{kind}/42")),
        body: Some(body.into()),
        body_truncated: false,
        state: Some("open".into()),
        updated_at: Some("2026-12-10".into()),
        metadata: vec![
            Metadata {
                label: "Comments".into(),
                value: "1".into(),
            },
            Metadata {
                label: "Author".into(),
                value: "Alice|Bob".into(),
            },
        ],
    }
}

fn matching_remotes() -> Vec<Remote> {
    vec![
        remote("origin", "other.example", "owner", "repo"),
        remote("upstream", "github.com", "Owner", "Repo"),
    ]
}

#[tokio::test]
async fn review_recognizers_github_pr_issue_snapshots_are_read_only_and_durable() {
    let test = Test::new().await;
    let plugin = publish(&test, &["github"]).pop().unwrap();
    let (token, mut rx) = connect(&test, "hawk", 8, vec![plugin.clone()]).await;
    let mut machine = GithubRead {
        test: &test,
        token: &token,
        plugin: &plugin,
        rx: &mut rx,
    };
    assert_eq!(recognizers(&test, Some(SESSION)).await.len(), 2);
    let uri = "https://github.com/OWNER/repo/pull/42?tab=conversation#body";
    let result = machine
        .drive(
            present(
                test.state(),
                &meta(&test),
                json!({"source":{"kind":"resource","uri":uri}}),
                "github-pr-present",
                None,
            ),
            matching_remotes(),
            "pull-requests",
            Some(github_item("pull", "# PR body")),
        )
        .await
        .unwrap();
    assert_eq!(result["value"]["status"], "committed", "{result}");
    let doc = &result["value"]["doc"];
    let id = doc["id"].as_str().unwrap();
    assert_eq!(doc["source_kind"], "plugin_resource");
    assert_eq!(doc["resource_plugin_id"], "github");
    assert_eq!(doc["resource_kind"], "pull_request");
    assert_eq!(doc["resource_uri"], "https://github.com/Owner/Repo/pull/42");
    assert_eq!(
        doc["resource_key"],
        "github.com/owner/repo:pull-requests/42"
    );
    assert!(doc["workspace_path"].is_null() && doc["spec_digest"].is_null());
    let detail = machine
        .drive(
            test.detail(id, false),
            matching_remotes(),
            "pull-requests",
            Some(github_item("pull", "# PR body")),
        )
        .await;
    assert_eq!(detail["state"], "live");
    assert_eq!(detail["disk_changed"], false);
    assert_eq!(
        detail["text"],
        "# Review me\n\nURL: <https://github.com/Owner/Repo/pull/42>\n\nState: open\n\n| Metadata | Value |\n| --- | --- |\n| Updated | 2026-12-10 |\n| Author | Alice\\|Bob |\n| Comments | 1 |\n\n## Body\n\n# PR body"
    );
    let projection = &detail["review_projection"];
    assert_eq!(projection["resource"]["canonical_uri"], doc["resource_uri"]);
    assert_eq!(projection["resource"]["plugin"]["id"], "github");
    assert_eq!(
        projection["verification"]["blocked_reason"],
        "read_only_resource"
    );
    assert_eq!(projection["verification"]["approvable"], false);
    assert!(projection["verification"]["canonical_digest"].is_null());
    assert!(projection["verification"]["canonical_digest_kind"].is_null());
    assert!(projection["approval_action"].is_null());
    let mut issue_item = github_item("issues", "# Issue body");
    issue_item.body_truncated = true;
    let issue = machine.drive(
        test.create(json!({"source":{"kind":"resource","uri":"https://github.com/owner/repo/issues/42"}})),
        matching_remotes(), "issues", Some(issue_item),
    ).await;
    assert_eq!(issue["doc"]["resource_kind"], "issue");
    assert_eq!(issue["snapshot_truncated"], true);
    assert_eq!(issue["review_projection"]["content"]["truncated"], true);
    assert_eq!(
        issue["review_projection"]["verification"]["blocked_reason"],
        "read_only_resource"
    );
    let changed = machine
        .drive(
            test.detail(id, true),
            matching_remotes(),
            "pull-requests",
            Some(github_item("pull", "Updated body")),
        )
        .await;
    assert_eq!(changed["disk_changed"], false);
    assert!(changed["text"].as_str().unwrap().ends_with("Updated body"));
    assert_ne!(changed["doc"]["snapshot_sha"], doc["snapshot_sha"]);
    assert_eq!(changed["doc"]["previous_snapshot_sha"], doc["snapshot_sha"]);
    report(&test, &token, vec![]);
    assert!(recognizers(&test, Some(SESSION)).await.is_empty());
    let unavailable = test.detail(id, false).await;
    assert_eq!(unavailable["state"], "unavailable");
    assert_eq!(unavailable["text"], changed["text"]);
    assert!(unavailable["review_projection"]["approval_action"].is_null());
    // Promotion and detachment use the same durable owner-scoped snapshot.
    test.patch(id, json!({"promoted_to_sidebar":true})).await;
    test.store().delete_session(SESSION).await.unwrap();
    assert!(test.state().hub.detach_session(SESSION));
    test.store().purge_deleted(-1).await.unwrap();
    let detached = test.detail(id, true).await;
    assert_eq!(detached["state"], "detached");
    assert_eq!(detached["doc"]["resource_uri"], doc["resource_uri"]);
    assert_eq!(detached["text"], changed["text"]);
    assert_eq!(
        detached["review_projection"]["verification"]["blocked_reason"],
        "read_only_resource"
    );
    assert!(rx.try_recv().is_err());
}

#[tokio::test]
async fn review_recognizers_github_unmatched_remote_and_changed_identity_fail_closed() {
    let test = Test::new().await;
    let plugin = publish(&test, &["github"]).pop().unwrap();
    let (token, mut rx) = connect(&test, "hawk", 8, vec![plugin.clone()]).await;
    let mut machine = GithubRead {
        test: &test,
        token: &token,
        plugin: &plugin,
        rx: &mut rx,
    };
    let input =
        || json!({"source":{"kind":"resource","uri":"https://github.com/owner/repo/pull/42"}});
    let endpoint = format!("/api/sessions/{SESSION}/pinned-docs");
    let (status, detail) = machine
        .drive(
            test.owner(Method::POST, &endpoint, Some(input())),
            vec![
                remote("origin", "github.com", "other", "repo"),
                remote("upstream", "other.example", "owner", "repo"),
            ],
            "pull-requests",
            None,
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{detail}");
    assert!(
        detail["error"]
            .as_str()
            .unwrap()
            .contains("configured workspace remote")
    );
    let mut mismatched = github_item("pull", "Different resource body");
    mismatched.url = Some("https://github.com/Owner/Different/pull/42".into());
    let (status, _) = machine
        .drive(
            test.owner(Method::POST, &endpoint, Some(input())),
            matching_remotes(),
            "pull-requests",
            Some(mismatched),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(
        test.store()
            .list_session_pinned_docs(OWNER_ID, SESSION)
            .await
            .unwrap()
            .is_empty()
    );
    report(&test, &token, vec![]);
    assert_eq!(
        test.owner(Method::POST, &endpoint, Some(input())).await.0,
        StatusCode::BAD_REQUEST
    );
    assert!(rx.try_recv().is_err());
}
