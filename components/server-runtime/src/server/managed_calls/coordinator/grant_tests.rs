use super::*;

fn authority(epoch: &str) -> Authority {
    let mut parent: crate::core::SessionMeta = serde_json::from_value(json!({
        "id":"parent", "provider":"claude-code", "machine_id":"ovh",
        "workspace_id":"cowboy", "cwd":"/runtime/session", "title":"MCP",
        "status":"running", "provider_version":"1.0.0",
        "provider_generation_digest":"generation"
    }))
    .unwrap();
    let binding = crate::execution_environment::fixture();
    let mut behavior = crate::provider::legacy_behavior("claude-code");
    behavior.execution = Some(cowboy_provider_sdk::ExecutionBehavior::JsonrpcV1 {
        executor_digests: [binding.decode().unwrap().environment.executor_digest].into(),
    });
    parent.provider_behavior = Some(behavior);
    parent.execution_binding = Some(binding);
    let worker = serde_json::from_value(json!({
        "session_id":parent.id,"worker_epoch":epoch,"generation":"build","state":"running",
        "launch":{"session_id":parent.id,"provider":parent.provider,
            "provider_version":parent.provider_version,"provider_generation_digest":parent.provider_generation_digest,
            "provider_behavior":parent.provider_behavior,"cwd":parent.cwd,"system":false,
            "generation":"build","execution_binding":parent.execution_binding}
    })).unwrap();
    Authority::for_worker("service-test", &parent, &worker).unwrap()
}

#[test]
fn late_install_ack_requires_the_original_authority_epoch_and_connection() {
    let entry = GrantEntry {
        grant: Grant {
            grant_id: "grant-test".into(),
            parent_session_id: "parent".into(),
            agent_api: true,
            agent_actions: true,
            mcp: true,
        },
        authority: authority("worker-one"),
        mcp_epoch: Some("policy-one".into()),
        installed_on: None,
        retry_after: None,
    };
    let current = (authority("worker-one"), Some("policy-one".into()));
    assert!(entry.accepts_installation(Some(&current), true, true));
    assert!(!entry.accepts_installation(Some(&current), false, true));
    assert!(!entry.accepts_installation(Some(&current), true, false));
    assert!(!entry.accepts_installation(None, true, true));
    assert!(!entry.accepts_installation(
        Some(&(authority("worker-two"), current.1.clone())),
        true,
        true
    ));
    assert!(!entry.accepts_installation(Some(&(current.0.clone(), None)), true, true));
    assert!(!entry.accepts_installation(
        Some(&(current.0, Some("policy-restored".into()))),
        true,
        true
    ));
}

/// A Clear fences the worker it discards for good, even when no
/// replacement starts; another worker is admitted; a Clear that failed
/// lifts only the fence it added; a fence persisted by a committed Clear
/// holds without any in-memory fence (after a Controller restart).
#[test]
fn a_cleared_worker_never_acts_again_and_failed_clears_lift_only_their_fence() {
    let fences = super::super::cleared_workers::ClearedWorkers::default();
    let (old, new) = (authority("worker-old"), authority("worker-new"));
    let admits = |authority: &Authority, persisted: &[String]| {
        fences.admits("parent", authority.worker_epoch(), persisted)
    };
    assert!(admits(&old, &[]));
    assert!(fences.fence("parent", old.worker_epoch()));
    assert!(!admits(&old, &[]), "the discarded worker is fenced");
    assert!(admits(&new, &[]));
    assert!(fences.admits("other", old.worker_epoch(), &[]));
    // A later Clear of the same worker adds nothing, so its failure lifts
    // nothing.
    assert!(!fences.fence("parent", old.worker_epoch()));
    // A failed Clear of another worker lifts only its own fence.
    assert!(fences.fence("parent", new.worker_epoch()));
    fences.lift("parent", new.worker_epoch());
    assert!(!admits(&old, &[]));
    assert!(admits(&new, &[]));
    fences.forget("parent");
    assert!(admits(&old, &[]));
    // After a restart only the persisted epochs remain, and they hold.
    assert!(!admits(&old, &["worker-old".to_owned()]));
    assert!(admits(&new, &["worker-old".to_owned()]));
}
