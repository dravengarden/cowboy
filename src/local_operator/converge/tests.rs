use super::{
    CatalogRelease, InstalledPlugin, MachineTarget, StepKind, SupportedPlatform, compare_versions,
    latest_ready, operation_id, plan_machine, rollout_order,
};
use crate::machine_convergence::{MachinePlugins, UnlistedPolicy};
use std::cmp::Ordering;

#[test]
fn removal_failure_is_not_erased_by_empty_post_inventory() {
    use serde_json::json;
    assert!(super::removal_failed(&[
        json!({"removed":false,"http_status":409,"detail":"needs_attention"})
    ]));
    assert!(super::removal_failed(&[
        json!({"removed":false,"reason":"session would be removed"})
    ]));
    assert!(!super::removal_failed(&[
        json!({"removed":true,"http_status":200})
    ]));
    assert!(!super::removal_failed(&[]));
}

fn left(steps: &[&str], removals: &[&str]) -> super::MachinePlan {
    super::MachinePlan {
        machine: "ovh".into(),
        steps: steps
            .iter()
            .map(|plugin| super::ConvergeStep {
                kind: StepKind::Upgrade,
                plugin: (*plugin).into(),
                from: Some("1.0.22".into()),
                to: "1.0.23".into(),
                digest: "sha256:00".into(),
                operation_id: operation_id("ovh", plugin, "1.0.23"),
            })
            .collect(),
        removals: removals
            .iter()
            .map(|plugin| super::RemovalStep {
                plugin: (*plugin).into(),
                version: "1.0.15".into(),
            })
            .collect(),
        skipped: Vec::new(),
    }
}

#[test]
fn a_lagging_report_is_awaited_only_for_work_this_run_completed() {
    use serde_json::json;
    let applied = [
        json!({"plugin":"codex","http_status":204}),
        json!({"plugin":"review","http_status":204}),
        json!({"plugin":"grok","http_status":409,"detail":{"code":"plugin_sdk_unsupported"}}),
    ];
    let removed = [
        json!({"plugin":"matrix","removed":true,"http_status":200}),
        json!({"plugin":"zed","removed":false,"reason":"1 session(s) would be removed with it"}),
    ];
    let completed = super::completed_plugins(&applied, &removed);
    assert_eq!(
        completed.iter().map(String::as_str).collect::<Vec<_>>(),
        ["codex", "matrix", "review"]
    );
    // The last installation completed but the Machine has not reported it yet.
    assert!(super::awaiting_report(&left(&["review"], &[]), &completed));
    assert!(super::awaiting_report(
        &left(&["codex"], &["matrix"]),
        &completed
    ));
    // A refused installation or a kept removal never appears by waiting.
    assert!(!super::awaiting_report(
        &left(&["review", "grok"], &[]),
        &completed
    ));
    assert!(!super::awaiting_report(&left(&[], &["zed"]), &completed));
    // Nothing left is converged, not awaited.
    assert!(!super::awaiting_report(&left(&[], &[]), &completed));
}

fn release(plugin: &str, version: &str, state: &str) -> CatalogRelease {
    CatalogRelease {
        plugin_id: plugin.to_owned(),
        plugin_version: version.to_owned(),
        artifact_digest: format!("sha256:{version}"),
        release_state: state.to_owned(),
        supported_platforms: vec![
            SupportedPlatform {
                os: "linux".to_owned(),
                architecture: "x86_64".to_owned(),
            },
            SupportedPlatform {
                os: "macos".to_owned(),
                architecture: "aarch64".to_owned(),
            },
        ],
    }
}

fn installed(plugin: &str, version: &str, leases: u64) -> InstalledPlugin {
    InstalledPlugin {
        plugin_id: plugin.to_owned(),
        plugin_version: version.to_owned(),
        active_session_leases: leases,
    }
}

fn hawk() -> MachineTarget {
    MachineTarget {
        id: "hawk".to_owned(),
        platform: "linux".to_owned(),
        architecture: "x86_64".to_owned(),
        connected: true,
    }
}

#[test]
fn nullable_catalog_digests_do_not_block_ready_releases() {
    let mut entries = Vec::new();
    for digest in [
        None,
        Some(serde_json::Value::Null),
        Some(serde_json::json!("")),
    ] {
        for state in ["unbound", "ready"] {
            let mut entry = serde_json::json!({
                "plugin_id": "unbound-plugin", "plugin_version": "99.0.0",
                "release_state": state,
                "supported_platforms": [{"os": "linux", "architecture": "x86_64"}]
            });
            if let Some(value) = &digest {
                entry["artifact_digest"] = value.clone();
            }
            entries.push(entry);
        }
    }
    entries.push(serde_json::json!({
        "plugin_id": "grok", "plugin_version": "3.1.25",
        "artifact_digest": "sha256:signed-release", "release_state": "ready",
        "supported_platforms": [{"os": "linux", "architecture": "x86_64"}]
    }));
    let releases: Vec<CatalogRelease> = super::decode(serde_json::json!(entries), "the Catalog")
        .expect("Catalog permits unbound entries with null or absent digests");
    let latest = latest_ready(&releases, "linux", "x86_64");
    assert_eq!(latest.len(), 1);
    assert_eq!(latest["grok"].artifact_digest, "sha256:signed-release");
    let malformed = serde_json::json!([{
        "plugin_id": "grok", "plugin_version": "3.1.25", "artifact_digest": 42
    }]);
    assert!(super::decode::<CatalogRelease>(malformed, "the Catalog").is_err());
}

#[test]
fn versions_compare_ordinally_and_survive_nonsense() {
    assert_eq!(compare_versions("3.1.9", "3.1.10"), Ordering::Less);
    assert_eq!(compare_versions("3.2.0", "3.1.99"), Ordering::Greater);
    assert_eq!(compare_versions("1.2.0", "1.2"), Ordering::Equal);
    assert_eq!(compare_versions("nightly", "0"), Ordering::Equal);
}

#[test]
fn only_a_ready_release_for_this_platform_is_a_target() {
    let mut elsewhere = release("codex", "3.2.0", "ready");
    elsewhere.supported_platforms = vec![SupportedPlatform {
        os: "macos".to_owned(),
        architecture: "aarch64".to_owned(),
    }];
    let mut undeclared = release("zed", "2.0.0", "ready");
    undeclared.supported_platforms.clear();
    let releases = vec![
        release("codex", "3.1.0", "ready"),
        release("codex", "3.1.22", "ready"),
        release("codex", "3.3.0", "pending"),
        elsewhere,
        undeclared,
    ];
    let latest = latest_ready(&releases, "linux", "x86_64");
    assert_eq!(latest["codex"].plugin_version, "3.1.22");
    assert!(
        !latest.contains_key("zed"),
        "an undeclared platform is not evidence"
    );
}

#[test]
fn an_upgrade_resolves_its_digest_from_the_catalog() {
    let releases = vec![release("codex", "3.1.22", "ready")];
    let plan = plan_machine(
        &hawk(),
        &releases,
        &[installed("codex", "3.1.3", 0)],
        &[],
        None,
    );
    assert_eq!(plan.steps.len(), 1);
    assert_eq!(plan.steps[0].to, "3.1.22");
    assert_eq!(plan.steps[0].digest, "sha256:3.1.22");
    assert_eq!(plan.steps[0].operation_id, "hawk-codex-3-1-22-converge");
    assert_eq!(plan.steps[0].kind, StepKind::Upgrade);
    assert_eq!(plan.steps[0].from.as_deref(), Some("3.1.3"));
    assert!(crate::plugin_operation::installation::valid_operation_id(
        &plan.steps[0].operation_id
    ));
}

#[test]
fn a_converged_machine_plans_nothing() {
    let releases = vec![release("codex", "3.1.22", "ready")];
    let plan = plan_machine(
        &hawk(),
        &releases,
        &[installed("codex", "3.1.22", 0)],
        &[],
        None,
    );
    assert!(plan.steps.is_empty());
    assert!(plan.skipped.is_empty());
}

#[test]
fn a_leased_plugin_is_reported_rather_than_recycled() {
    let releases = vec![release("codex", "3.1.22", "ready")];
    let plan = plan_machine(
        &hawk(),
        &releases,
        &[installed("codex", "3.1.3", 2)],
        &[],
        None,
    );
    assert!(plan.steps.is_empty());
    assert_eq!(plan.skipped[0].reason, "holds 2 active session lease(s)");
}

#[test]
fn convergence_never_downgrades() {
    let releases = vec![release("codex", "3.1.3", "ready")];
    let plan = plan_machine(
        &hawk(),
        &releases,
        &[installed("codex", "3.1.22", 0)],
        &[],
        None,
    );
    assert!(plan.steps.is_empty());
    assert!(plan.skipped[0].reason.contains("ahead of Catalog"));
}

#[test]
fn a_plugin_without_a_catalog_release_is_named_not_silently_ignored() {
    let plan = plan_machine(
        &hawk(),
        &[],
        &[installed("victoria", "1.1.0", 0)],
        &[],
        None,
    );
    assert!(plan.steps.is_empty());
    assert_eq!(plan.skipped[0].plugin, "victoria");
    assert!(plan.skipped[0].reason.contains("linux/x86_64"));
}

#[test]
fn convergence_installs_nothing_the_machine_does_not_already_run() {
    // A Plugin the Machine never installed is not "behind"; installing it is a
    // separate decision with its own confirmation.
    let releases = vec![release("grok", "3.1.19", "ready")];
    let plan = plan_machine(
        &hawk(),
        &releases,
        &[installed("codex", "3.1.22", 0)],
        &[],
        None,
    );
    assert!(plan.steps.is_empty());
    assert_eq!(plan.skipped.len(), 1);
    assert_eq!(plan.skipped[0].plugin, "codex");
}

#[test]
fn a_plugin_filter_bounds_the_run() {
    let releases = vec![
        release("codex", "3.1.22", "ready"),
        release("grok", "3.1.19", "ready"),
    ];
    let installed = vec![
        installed("codex", "3.1.3", 0),
        installed("grok", "3.1.0", 0),
    ];
    let plan = plan_machine(&hawk(), &releases, &installed, &["codex".to_owned()], None);
    assert_eq!(plan.steps.len(), 1);
    assert_eq!(plan.steps[0].plugin, "codex");
    assert!(plan.skipped.is_empty());
}

#[test]
fn the_requested_order_is_the_rollout_order() {
    let falcon = MachineTarget {
        id: "falcon".to_owned(),
        platform: "linux".to_owned(),
        architecture: "x86_64".to_owned(),
        connected: true,
    };
    let offline = MachineTarget {
        id: "macbook-air".to_owned(),
        platform: "macos".to_owned(),
        architecture: "aarch64".to_owned(),
        connected: false,
    };
    let registry = vec![falcon.clone(), hawk(), offline];
    let (ordered, skipped) = rollout_order(
        &registry,
        &[
            "hawk".to_owned(),
            "falcon".to_owned(),
            "macbook-air".to_owned(),
            "sparrow".to_owned(),
        ],
    );
    assert_eq!(
        ordered
            .iter()
            .map(|machine| machine.id.as_str())
            .collect::<Vec<_>>(),
        vec!["hawk", "falcon"],
        "the canary is whichever Machine was asked for first"
    );
    assert_eq!(skipped.len(), 2);
    assert!(
        skipped
            .iter()
            .any(|entry| entry.reason.contains("not connected"))
    );
    assert!(
        skipped
            .iter()
            .any(|entry| entry.reason.contains("no such registered Machine"))
    );
}

#[test]
fn without_a_request_every_connected_machine_converges() {
    let offline = MachineTarget {
        id: "macbook-air".to_owned(),
        platform: "macos".to_owned(),
        architecture: "aarch64".to_owned(),
        connected: false,
    };
    let (ordered, skipped) = rollout_order(&[hawk(), offline], &[]);
    assert_eq!(ordered.len(), 1);
    assert_eq!(skipped.len(), 1);
}

#[test]
fn an_operation_identity_is_stable_and_accepted() {
    let id = operation_id("macbook-air", "claude-code", "3.1.28");
    assert_eq!(id, "macbook-air-claude-code-3-1-28-converge");
    assert_eq!(id, operation_id("macbook-air", "claude-code", "3.1.28"));
    assert!(crate::plugin_operation::installation::valid_operation_id(
        &id
    ));
    // A hostile identifier cannot smuggle characters the Controller refuses.
    assert!(crate::plugin_operation::installation::valid_operation_id(
        &operation_id("m/../etc", "a b", "1.0")
    ));
}

fn declared(plugins: &[&str], unlisted: UnlistedPolicy) -> MachinePlugins {
    MachinePlugins {
        plugins: plugins.iter().map(|id| (*id).to_owned()).collect(),
        unlisted,
    }
}

#[test]
fn a_declared_plugin_the_machine_lacks_is_installed() {
    let releases = vec![release("codex", "3.1.22", "ready")];
    let plan = plan_machine(
        &hawk(),
        &releases,
        &[],
        &[],
        Some(&declared(&["codex"], UnlistedPolicy::Keep)),
    );
    assert_eq!(plan.steps.len(), 1);
    assert_eq!(plan.steps[0].kind, StepKind::Install);
    assert_eq!(plan.steps[0].from, None);
    assert_eq!(plan.steps[0].to, "3.1.22");
    assert_eq!(plan.steps[0].digest, "sha256:3.1.22");
}

#[test]
fn an_undeclared_plugin_is_kept_unless_the_policy_says_otherwise() {
    let releases = vec![release("codex", "3.1.22", "ready")];
    let installed = vec![installed("victoria", "1.1.0", 0)];
    let keep = plan_machine(
        &hawk(),
        &releases,
        &installed,
        &[],
        Some(&declared(&["codex"], UnlistedPolicy::Keep)),
    );
    assert!(
        keep.removals.is_empty(),
        "omission alone must not remove anything"
    );
    assert!(keep.skipped[0].reason.contains("unlisted Plugins are kept"));

    let remove = plan_machine(
        &hawk(),
        &releases,
        &installed,
        &[],
        Some(&declared(&["codex"], UnlistedPolicy::Uninstall)),
    );
    assert_eq!(remove.removals.len(), 1);
    assert_eq!(remove.removals[0].plugin, "victoria");
    assert_eq!(remove.removals[0].version, "1.1.0");
}

#[test]
fn an_unmanaged_machine_gains_and_loses_nothing() {
    // No declaration means "which Plugins belong here" was never stated, so
    // convergence only keeps what is already installed current.
    let releases = vec![
        release("codex", "3.1.22", "ready"),
        release("grok", "3.1.19", "ready"),
    ];
    let plan = plan_machine(
        &hawk(),
        &releases,
        &[installed("victoria", "1.1.0", 0)],
        &[],
        None,
    );
    assert!(plan.steps.is_empty());
    assert!(plan.removals.is_empty());
}

#[test]
fn a_declared_plugin_without_a_release_is_named_not_silently_dropped() {
    let plan = plan_machine(
        &hawk(),
        &[],
        &[],
        &[],
        Some(&declared(&["codex"], UnlistedPolicy::Uninstall)),
    );
    assert!(plan.steps.is_empty());
    assert!(plan.removals.is_empty());
    assert!(plan.skipped[0].reason.contains("declared but has no ready"));
}

#[test]
fn a_declared_plugin_that_is_current_needs_nothing() {
    let releases = vec![release("codex", "3.1.22", "ready")];
    let plan = plan_machine(
        &hawk(),
        &releases,
        &[installed("codex", "3.1.22", 0)],
        &[],
        Some(&declared(&["codex"], UnlistedPolicy::Uninstall)),
    );
    assert!(plan.steps.is_empty());
    assert!(plan.removals.is_empty());
    assert!(plan.skipped.is_empty());
}

#[test]
fn a_plugin_filter_also_bounds_membership_changes() {
    let releases = vec![
        release("codex", "3.1.22", "ready"),
        release("grok", "3.1.19", "ready"),
    ];
    let plan = plan_machine(
        &hawk(),
        &releases,
        &[installed("victoria", "1.1.0", 0)],
        &["codex".to_owned()],
        Some(&declared(&["codex"], UnlistedPolicy::Uninstall)),
    );
    assert_eq!(plan.steps.len(), 1, "only the named Plugin is installed");
    assert!(
        plan.removals.is_empty(),
        "an unnamed Plugin is not removed by a bounded run"
    );
}
