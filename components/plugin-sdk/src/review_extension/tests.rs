use super::*;
use crate::{
    PluginArtifactFormat, PluginArtifactProbe, PluginCompatibilityCode,
    PluginCompatibilityRequirements, PluginComponentKind, PluginContractInventory, PluginManifest,
    PluginPackage, PluginPayload, PluginRelease, PluginRuntimeArtifacts, ReleasedPluginComponent,
    WorkspaceExtensionContract,
};
use serde_json::{Value, json};

fn vasco() -> ReviewExtensionContract {
    serde_json::from_str(include_str!("../../../../plugins/vasco/contract.json")).unwrap()
}

fn github() -> WorkspaceExtensionContract {
    serde_json::from_str(include_str!("../../../../plugins/github/contract.json")).unwrap()
}

fn package(payload: PluginPayload, sdk: &str) -> Result<PluginPackage> {
    let mut manifest: PluginManifest = serde_json::from_str(match payload {
        PluginPayload::WorkspaceExtension(_) => {
            include_str!("../../../../plugins/github/plugin.json")
        }
        PluginPayload::ReviewExtension(_) => include_str!("../../../../plugins/vasco/plugin.json"),
        _ => unreachable!("review contract fixture"),
    })?;
    manifest
        .components
        .iter_mut()
        .find(|component| component.id == "cowboy.plugin-sdk")
        .unwrap()
        .version = sdk.into();
    PluginPackage::new(manifest.clone(), manifest.component_release, payload)
}

fn release(package: &PluginPackage) -> PluginRelease {
    let supported_platforms: Vec<_> = package.expected_platforms().into_iter().collect();
    let runtime_artifacts = supported_platforms
        .iter()
        .map(|target| PluginRuntimeArtifacts {
            os: target.os.clone(),
            architecture: target.architecture.clone(),
            components: Vec::new(),
        })
        .collect();
    let mut release = PluginRelease {
        release_schema: package.minimum_release_schema(),
        plugin_id: package.manifest.id.clone(),
        plugin_version: package.manifest.version.clone(),
        plugin_kind: package.manifest.kind,
        package_digest: PluginPackage::artifact_digest(&package.canonical_bytes().unwrap()),
        artifact_digest: String::new(),
        artifact_url: "https://plugins.example.test/review.cowboy-plugin".into(),
        publisher: package.manifest.publisher.clone(),
        contract_fingerprint: package.contract_fingerprint.clone(),
        component_release: package.component_release.clone(),
        host_bundle_digest: None,
        signature: "fixture".into(),
        supported_platforms,
        runtime_artifacts,
    };
    resign_identity(&mut release);
    release
}

fn resign_identity(release: &mut PluginRelease) {
    release.artifact_digest = release.computed_artifact_digest().unwrap();
}

#[test]
fn first_party_review_declarations_round_trip_and_match_the_closed_grammar() {
    let contract = vasco();
    contract.validate().unwrap();
    assert_eq!(contract.driver, ReviewDriverProtocol::VascoSpecV1);
    assert_eq!(contract.recognizers.len(), 2);
    assert_eq!(
        serde_json::to_value(&contract).unwrap(),
        serde_json::from_str::<Value>(include_str!("../../../../plugins/vasco/contract.json"))
            .unwrap()
    );
    for (recognizer, count) in contract.recognizers.iter().zip([4, 3]) {
        assert_eq!(recognizer.segments.len(), count);
        assert_eq!(
            recognizer.companion_token,
            Some(ReviewCompanionTokenKind::Sha256Hex64)
        );
        assert_eq!(recognizer.kind, ReviewRecognizerKind::WorkspacePath);
        assert_eq!(
            recognizer.segments[2].capture("chg-wh6gjz-plugin-review-extensions"),
            Some(Some(("change_dir", "wh6gjz-plugin-review-extensions")))
        );
        assert!(!recognizer.segments[2].matches("chg-../etc"));
        assert!(!recognizer.segments[2].matches("chg-"));
    }

    let contract = github();
    contract.validate().unwrap();
    assert_eq!(contract.schema_version, 3);
    assert_eq!(contract.review_recognizers.len(), 2);
    assert_eq!(
        serde_json::to_value(&contract).unwrap(),
        serde_json::from_str::<Value>(include_str!("../../../../plugins/github/contract.json"))
            .unwrap()
    );
    for (recognizer, view) in contract
        .review_recognizers
        .iter()
        .zip(["pull-requests", "issues"])
    {
        assert_eq!(recognizer.scheme.as_deref(), Some("https"));
        assert_eq!(recognizer.view_id.as_deref(), Some(view));
        assert!(recognizer.segments[0].matches("github.com"));
        assert!(recognizer.segments[1].matches("Owner.Name"));
        assert!(recognizer.segments[2].matches("Repo_Name-1"));
        assert!(recognizer.segments[4].matches("42"));
        assert!(!recognizer.segments[4].matches("42x"));
    }
}

#[test]
fn variable_classes_enforce_ascii_and_byte_bounds() {
    for class in [
        ReviewVarClass::AlnumDash,
        ReviewVarClass::Hex64,
        ReviewVarClass::Uint,
        ReviewVarClass::Slug,
        ReviewVarClass::HostLabel,
        ReviewVarClass::RepoSegment,
    ] {
        for invalid in ["", "/", "\\", "\n", "é", &"a".repeat(129)] {
            assert!(!class.matches(invalid), "{class:?} accepted {invalid:?}");
        }
    }
    assert!(ReviewVarClass::RepoSegment.matches(&"X".repeat(100)));
    assert!(!ReviewVarClass::RepoSegment.matches(&"X".repeat(101)));
    for invalid in [".", "..", "a/b", "a%2Fb", "a b", "a?b"] {
        assert!(!ReviewVarClass::RepoSegment.matches(invalid));
    }
    assert!(ReviewVarClass::HostLabel.matches(&"a".repeat(128)));
    assert!(ReviewVarClass::HostLabel.matches("github.example-1.com"));
    for invalid in [
        ".host",
        "host.",
        "host..name",
        "GitHub.com",
        "host:123",
        "host@other",
    ] {
        assert!(!ReviewVarClass::HostLabel.matches(invalid));
    }
    assert!(ReviewVarClass::Hex64.matches(&"a".repeat(64)));
    assert!(!ReviewVarClass::Hex64.matches(&"A".repeat(64)));
    assert!(!ReviewVarClass::Slug.matches("a--b"));
    assert!(ReviewVarClass::Slug.matches("a-b"));
    assert!(ReviewVarClass::Uint.matches("123"));
}

#[test]
fn recognizer_rejects_unknown_types_and_unbounded_or_ambiguous_segments() {
    let good = vasco().recognizers.remove(0);
    for segment in [
        json!({"type":"regex","pattern":".*"}),
        json!({"type":"var","name":"a","class":"anything"}),
        json!({"type":"var","name":"a","class":"slug","other":{"name":"b","class":"slug"}}),
        json!({"type":"literal","value":"x","regex":"x"}),
    ] {
        assert!(serde_json::from_value::<ReviewMatcherSegment>(segment).is_err());
    }
    for segment in [
        json!({"type":"literal","value":""}),
        json!({"type":"literal","value":"a/b"}),
        json!({"type":"literal","value":"a\n"}),
        json!({"type":"literal","value":".."}),
        json!({"type":"literal","value":"é".repeat(65)}),
        json!({"type":"var","name":"","class":"slug"}),
        json!({"type":"var","name":"x".repeat(33),"class":"slug"}),
        json!({"type":"var","name":"foo/bar","class":"slug"}),
        json!({"type":"var","name":"x","class":"slug","prefix":"x".repeat(33)}),
        json!({"type":"var","name":"x","class":"slug","suffix":"x/y"}),
        json!({"type":"var","name":"x","class":"slug","prefix":"x\u{7}"}),
    ] {
        let mut recognizer = good.clone();
        recognizer.segments[0] = serde_json::from_value(segment.clone()).unwrap();
        assert!(recognizer.validate().is_err(), "accepted {segment}");
    }
    let mut recognizer = good.clone();
    recognizer.segments.clear();
    assert!(recognizer.validate().is_err());
    recognizer.segments = vec![good.segments[0].clone(); 13];
    assert!(recognizer.validate().is_err());
    recognizer.segments = vec![good.segments[2].clone(); 2];
    assert!(recognizer.validate().is_err());
    let mut recognizer = good;
    recognizer.kind = ReviewRecognizerKind::Uri;
    assert!(recognizer.validate().is_err());
    recognizer.scheme = Some("HTTPS".into());
    assert!(recognizer.validate().is_err());
}

#[test]
fn review_extension_rejects_unknown_driver_fields_templates_and_guidance() {
    let valid = serde_json::to_value(vasco()).unwrap();
    let mut bad = valid.clone();
    bad["driver"] = "exec".into();
    assert!(serde_json::from_value::<ReviewExtensionContract>(bad).is_err());
    let mut bad = valid.clone();
    bad["command"] = "arbitrary".into();
    assert!(serde_json::from_value::<ReviewExtensionContract>(bad).is_err());

    for (field, value) in [
        ("recognizers", json!([])),
        (
            "recognizers",
            json!([
                valid["recognizers"][0].clone(),
                valid["recognizers"][0].clone()
            ]),
        ),
        (
            "recognizers",
            json!(vec![valid["recognizers"][0].clone(); 17]),
        ),
        ("guidance", json!("x".repeat(4097))),
        ("guidance", json!("evil\u{7}")),
        ("supported_platforms", json!([])),
        ("schema_version", json!(2)),
    ] {
        let mut bad = valid.clone();
        bad[field] = value;
        assert!(
            serde_json::from_value::<ReviewExtensionContract>(bad)
                .unwrap()
                .validate()
                .is_err()
        );
    }
    for template in [
        "{{unknown}}".to_owned(),
        "{{digest".into(),
        "{{{digest}}}".into(),
        "{{ digest }}".into(),
        "{{digest}}}}".into(),
        "x".repeat(513),
        "x\r".into(),
    ] {
        for field in ["prompt_template", "relay_template"] {
            let mut contract = valid.clone();
            contract["approval"][field] = template.clone().into();
            assert!(
                serde_json::from_value::<ReviewExtensionContract>(contract)
                    .unwrap()
                    .validate()
                    .is_err(),
                "{field}: {template:?}"
            );
        }
    }
    let mut contract = vasco();
    contract.approval = None;
    contract.guidance = None;
    contract.validate().unwrap();
    contract.approval = Some(ReviewApprovalTemplate {
        prompt_template: REVIEW_APPROVAL_PLACEHOLDERS.join(" "),
        relay_template: format!("{}\n{}", "{{doc_id}}", "{{source_session_id}}"),
    });
    contract.guidance = Some("x".repeat(4096));
    contract.validate().unwrap();
}

#[test]
fn workspace_review_recognizers_must_bind_https_declared_views_in_schema_three() {
    let good = github();
    let mut old = good.clone();
    old.schema_version = 2;
    assert!(old.validate().is_err());
    let mut bad = good.clone();
    bad.review_recognizers[0].view_id = None;
    assert!(bad.validate().is_err());
    let mut bad = good.clone();
    bad.review_recognizers[0].view_id = Some("not-a-view".into());
    assert!(bad.validate().is_err());
    let mut bad = good.clone();
    bad.review_recognizers[0].scheme = Some("http".into());
    assert!(bad.validate().is_err());
    let mut bad = good.clone();
    bad.review_recognizers[0].kind = ReviewRecognizerKind::WorkspacePath;
    bad.review_recognizers[0].scheme = None;
    assert!(bad.validate().is_err());
    let mut bad = good.clone();
    bad.review_recognizers[1]
        .id
        .clone_from(&good.review_recognizers[0].id);
    assert!(bad.validate().is_err());
    let mut empty = good;
    empty.review_recognizers.clear();
    empty.validate().unwrap();
}

#[test]
fn schema_eight_requires_sdk_1_26_and_refuses_host_or_runtime_code() {
    for payload in [
        PluginPayload::WorkspaceExtension(github()),
        PluginPayload::ReviewExtension(vasco()),
    ] {
        assert!(package(payload.clone(), "1.25.1").is_err());
        let package = package(payload, "1.26.0").unwrap();
        assert!(package.agent_provider().is_none());
        assert!(package.authentication_provider().is_none());
        assert!(package.validate_host_contract(None).is_ok());
        assert!(
            package
                .validate_host_contract(Some(&std::collections::BTreeMap::new()))
                .is_err()
        );
        let good = release(&package);
        assert_eq!(good.release_schema, 8);
        assert_eq!(
            good.validate_bytes(&package.canonical_bytes().unwrap())
                .unwrap(),
            package
        );
        let requirements =
            PluginCompatibilityRequirements::for_release(&package, &good, None, None).unwrap();
        let mut inventory = PluginContractInventory::current_machine(1);
        let target = &good.supported_platforms[0];
        let problem = |inventory: &PluginContractInventory| {
            inventory
                .compatibility_problem(
                    &requirements,
                    &good.plugin_id,
                    &good.plugin_version,
                    &good.supported_platforms,
                    target,
                )
                .map(|p| p.code)
        };
        assert_eq!(problem(&inventory), None);
        inventory.max_release_schema = 7;
        assert_eq!(
            problem(&inventory),
            Some(PluginCompatibilityCode::ReleaseSchemaUnsupported)
        );
        inventory.max_release_schema = 8;
        inventory.plugin_sdk_version = "1.25.1".into();
        assert_eq!(
            problem(&inventory),
            Some(PluginCompatibilityCode::PayloadSchemaUnsupported)
        );

        let mut wrong = requirements.clone();
        wrong.release_schema = 3;
        assert!(wrong.validate().is_err());
        let mut wrong = requirements.clone();
        wrong.plugin_sdk_version = None;
        assert!(wrong.validate().is_err());
        let mut wrong = requirements;
        wrong.plugin_sdk_version = Some("1.25.1".into());
        assert!(wrong.validate().is_err());

        let mut downgraded = good.clone();
        downgraded.release_schema = 3;
        resign_identity(&mut downgraded);
        assert!(downgraded.validate_for(&package).is_err());
        let mut hosted = good.clone();
        hosted.host_bundle_digest = Some(format!("sha256:{}", "b".repeat(64)));
        resign_identity(&mut hosted);
        assert!(hosted.validate_for(&package).is_err());
        let mut missing_runtime = good.clone();
        missing_runtime.runtime_artifacts.clear();
        resign_identity(&mut missing_runtime);
        assert!(missing_runtime.validate_for(&package).is_err());

        let mut executable = good;
        executable.runtime_artifacts[0]
            .components
            .push(ReleasedPluginComponent {
                kind: PluginComponentKind::McpServer,
                slot: "fixture".into(),
                dependency: "fixture".into(),
                version: "1.0.0".into(),
                command: "fixture".into(),
                artifact_url: "https://plugins.example.test/fixture".into(),
                artifact_digest: format!("sha256:{}", "c".repeat(64)),
                artifact_format: PluginArtifactFormat::Raw,
                entrypoint: None,
                probe: PluginArtifactProbe {
                    args: vec![],
                    timeout_ms: 1000,
                },
            });
        resign_identity(&mut executable);
        assert!(executable.validate_for(&package).is_err());
    }
}

#[test]
fn historical_workspace_payload_schemas_keep_release_three_and_omit_empty_recognizers() {
    for (schema, sdk) in [(1, "1.9.0"), (2, "1.10.0")] {
        let mut contract = github();
        contract.schema_version = schema;
        contract.review_recognizers.clear();
        if schema == 1 {
            contract
                .views
                .iter_mut()
                .for_each(|view| view.review = None);
        }
        let package = package(PluginPayload::WorkspaceExtension(contract), sdk).unwrap();
        let mut release = release(&package);
        assert_eq!(release.release_schema, 3);
        let bytes = package.canonical_bytes().unwrap();
        let wire: Value = serde_json::from_slice(&bytes).unwrap();
        assert!(
            wire["payload"]["contract"]
                .get("review_recognizers")
                .is_none()
        );
        assert_eq!(
            release
                .validate_bytes(&bytes)
                .unwrap()
                .canonical_bytes()
                .unwrap(),
            bytes
        );
        let requirements =
            PluginCompatibilityRequirements::for_release(&package, &release, None, None).unwrap();
        let mut inventory = PluginContractInventory::current_machine(1);
        inventory.max_release_schema = 3;
        inventory.plugin_sdk_version = sdk.into();
        let target = &release.supported_platforms[0];
        assert!(
            inventory
                .compatibility_problem(
                    &requirements,
                    &release.plugin_id,
                    &release.plugin_version,
                    &release.supported_platforms,
                    target
                )
                .is_none()
        );
        release.release_schema = 8;
        resign_identity(&mut release);
        assert!(release.validate_for(&package).is_err());
    }
}
