//! Runtime security, quota admission, WS projection, Hub prompt fencing, and
//! Push v2 capability/generation/preference tests for Cowboy Automations.

use std::collections::HashSet;

use serde_json::json;

use super::super::{AuthenticatedProductRequest, client_ws, principal_owned_sync_state};
use super::auth::{
    build_approval_url, hash_token, mint_challenge_token, require_interactive_browser,
};
use super::engine::{QuotaGate, bounded_defer_backoff_ms, evaluate_quota_from_observation};
use crate::admin::AdminRole;
use crate::automations::spec::StaleQuotaPolicy;
use crate::core::{Hub, Outbound, SessionOrigin, SessionRegistration};
use crate::execution_environment::{
    AUTOMATION_RUN_BINDING_PHASE, AutomationRunV1, ExecutionBinding,
};
use crate::product_auth::ProductPrincipal;
use crate::prompt_origin::RequestCaller;
use crate::store::Store;
use crate::store::automations::{
    AdmissionLimits, AdmitManualRunInput, AdmitRunOutcome, ChallengeAction, ConsumeChallengeInput,
    CreateChallengeInput, RunState, SettleRunInput, StageRevisionInput, StateDisposition,
};
use crate::store::task_notifications::StoredSubscription;
use cowboy_provider_sdk::AutomationRuntimeProfile;

#[test]
fn browser_approval_boundary_rejects_cli_device_tokens_and_viewers() {
    let owner = ProductPrincipal {
        user_id: "u-1".into(),
        username: "draven".into(),
        role: AdminRole::Owner,
    };
    let cli_auth = AuthenticatedProductRequest {
        principal: owner.clone(),
        caller: RequestCaller::Person,
        cookie_session: None,
        device_identity: None,
        permissions: None,
    };
    assert_eq!(
        require_interactive_browser(&cli_auth),
        Err("browser_approval_required")
    );

    let agent_auth = AuthenticatedProductRequest {
        principal: owner.clone(),
        caller: RequestCaller::Automation,
        cookie_session: Some(crate::store::ProductUserSession {
            token_hash: "tok-hash".into(),
            session_id: "cs-1".into(),
            user_id: "u-1".into(),
            client_kind: "web".into(),
            principal_class: "owner".into(),
            created_at_ms: 1_700_000_000_000,
            expires_at_ms: i64::MAX,
            last_seen_at_ms: 1_700_000_000_000,
            user_agent: None,
            passkey_verified_at_ms: Some(1_700_000_000_000),
            primary_authenticated_at_ms: 1_700_000_000_000,
            primary_auth_method: Some("passkey".into()),
            revoked_at_ms: None,
            revoke_reason: None,
            auth_provider_id: None,
            auth_issuer: None,
            auth_subject: None,
            auth_sid: None,
            id_token_ciphertext: None,
        }),
        device_identity: None,
        permissions: None,
    };
    assert_eq!(
        require_interactive_browser(&agent_auth),
        Err("browser_approval_required")
    );

    let viewer_browser = AuthenticatedProductRequest {
        principal: ProductPrincipal {
            user_id: "u-2".into(),
            username: "viewer".into(),
            role: AdminRole::Viewer,
        },
        caller: RequestCaller::Person,
        cookie_session: agent_auth.cookie_session.clone(),
        device_identity: None,
        permissions: None,
    };
    assert_eq!(
        require_interactive_browser(&viewer_browser),
        Err("permission_denied")
    );

    let owner_browser = AuthenticatedProductRequest {
        principal: owner,
        caller: RequestCaller::Person,
        cookie_session: agent_auth.cookie_session,
        device_identity: None,
        permissions: None,
    };
    assert!(require_interactive_browser(&owner_browser).is_ok());
}

#[test]
fn challenge_token_mint_hash_and_url_formatting() {
    let (tok1, hash1) = mint_challenge_token().unwrap();
    let (tok2, hash2) = mint_challenge_token().unwrap();
    assert_eq!(tok1.len(), 64);
    assert_ne!(tok1, tok2);
    assert_eq!(hash1, hash_token(&tok1));
    assert_ne!(hash1, hash2);
    let url = build_approval_url(
        &["https://cowboy.example/".to_owned()],
        "auto_1",
        "achl_1",
        &tok1,
        "approve",
    );
    assert_eq!(
        url,
        format!(
            "https://cowboy.example/?automation=auto_1&challenge=achl_1&token={tok1}&action=approve"
        )
    );
}

#[test]
fn quota_fresh_blocking_window_always_beats_on_stale_allow_and_backoff_is_bounded() {
    let now = 1_700_000_000_000_i64;
    let fresh_obs = now - 60_000;
    let stale_obs = now - 30 * 60_000;
    let blocking_usage = json!({
        "windows": [
            { "name": "5h", "used_percent": 35.0 },
            { "name": "7d", "used_percent": 88.5 }
        ]
    });
    let healthy_usage = json!({
        "windows": [
            { "name": "5h", "used_percent": 40.0 },
            { "name": "7d", "used_percent": 65.0 }
        ]
    });

    // Fresh blocking window beats on_stale = Allow unconditionally.
    assert_eq!(
        evaluate_quota_from_observation(
            Some(80),
            StaleQuotaPolicy::Allow,
            Some(&blocking_usage),
            Some(fresh_obs),
            false,
            now
        ),
        QuotaGate::Defer {
            reason: "quota_threshold_exceeded"
        }
    );

    // Fresh healthy window allows immediately.
    assert_eq!(
        evaluate_quota_from_observation(
            Some(80),
            StaleQuotaPolicy::Fail,
            Some(&healthy_usage),
            Some(fresh_obs),
            false,
            now
        ),
        QuotaGate::Allow
    );

    // Stale observation honors on_stale policy.
    assert_eq!(
        evaluate_quota_from_observation(
            Some(80),
            StaleQuotaPolicy::Allow,
            Some(&blocking_usage),
            Some(stale_obs),
            false,
            now
        ),
        QuotaGate::Allow
    );
    assert_eq!(
        evaluate_quota_from_observation(
            Some(80),
            StaleQuotaPolicy::Defer,
            Some(&healthy_usage),
            Some(stale_obs),
            false,
            now
        ),
        QuotaGate::Defer {
            reason: "quota_observation_stale"
        }
    );
    assert_eq!(
        evaluate_quota_from_observation(Some(80), StaleQuotaPolicy::Fail, None, None, true, now),
        QuotaGate::Fail {
            code: "quota_observation_stale"
        }
    );

    // Bounded positive exponential backoff: 60s -> 120s -> 240s -> 480s -> 900s (cap).
    assert_eq!(bounded_defer_backoff_ms(0), 60_000);
    assert_eq!(bounded_defer_backoff_ms(1), 120_000);
    assert_eq!(bounded_defer_backoff_ms(2), 240_000);
    assert_eq!(bounded_defer_backoff_ms(3), 480_000);
    assert_eq!(bounded_defer_backoff_ms(4), 900_000);
    assert_eq!(bounded_defer_backoff_ms(99), 900_000);
}

#[test]
fn automation_run_seen_sync_patch_is_strictly_owner_scoped() {
    assert!(principal_owned_sync_state("automation_run_seen"));
    let hub = Hub::new();
    let mut rx = hub.subscribe();
    hub.announce_automation_run_seen("u-owner", "auto_1", "arun_1", 1_700_000_999_000);
    let frame = rx.try_recv().expect("sync patch broadcast");
    let outbound = frame.outbound().clone();

    let owner = ProductPrincipal {
        user_id: "u-owner".into(),
        username: "draven".into(),
        role: AdminRole::Owner,
    };
    let other = ProductPrincipal {
        user_id: "u-other".into(),
        username: "other".into(),
        role: AdminRole::Owner,
    };
    assert!(!client_ws::fanout_sends_shared_frame(&owner, &outbound));

    let delivered = client_ws::project_outbound(&hub, &owner, &HashSet::new(), outbound.clone())
        .expect("owner receives automation_run_seen");
    match delivered {
        Outbound::SyncPatch { state, value, .. } => {
            assert_eq!(state, "automation_run_seen");
            assert_eq!(value["run_id"], "arun_1");
            assert_eq!(value["automation_id"], "auto_1");
        }
        other => panic!("unexpected outbound {other:?}"),
    }
    assert!(
        client_ws::project_outbound(&hub, &other, &HashSet::new(), outbound).is_none(),
        "other user must never see owner's automation_run_seen patch"
    );
}

#[test]
fn hub_prompt_gate_refuses_ordinary_prompts_for_automation_run_sessions() {
    let hub = Hub::new();
    let binding = AutomationRunV1 {
        schema: 1,
        phase: AUTOMATION_RUN_BINDING_PHASE.to_owned(),
        automation_id: "auto_1".to_owned(),
        run_id: "arun_1".to_owned(),
        revision_id: "arev_1".to_owned(),
        session_id: "asess_gate".to_owned(),
        execution_machine_id: "hawk".to_owned(),
        runtime_machine_id: "hawk".to_owned(),
        workspace_id: None,
        workspace_incarnation_id: "winc_1".to_owned(),
        cwd: "/srv/workspace".to_owned(),
        profile: AutomationRuntimeProfile::ReadOnlyV1,
        provider_generation_digest:
            "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".to_owned(),
        target_executor_digest:
            "sha256:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210".to_owned(),
    };
    hub.create_session(SessionRegistration {
        id: "asess_gate".to_owned(),
        provider: "codex".to_owned(),
        provider_version: String::new(),
        provider_generation_digest: String::new(),
        provider_account_id: Default::default(),
        provider_auth_generation: None,
        provider_behavior: None,
        machine_id: "hawk".to_owned(),
        workspace_id: None,
        workspace_name: None,
        workspace_source_path: None,
        execution_binding: Some(ExecutionBinding::from_record(
            serde_json::to_value(binding).unwrap(),
        )),
        cwd: "/srv/workspace".to_owned(),
        title: "[Auto] test".to_owned(),
        origin: SessionOrigin::Api,
        system: false,
        owner_user_id: Some("u-1".to_owned()),
        owner_username: Some("draven".to_owned()),
    });
    assert!(hub.is_automation_run("asess_gate"));
}

#[tokio::test]
async fn push_v2_eligibility_respects_generation_prefs_and_seen_state() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::connect("sqlite::memory:", dir.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();

    // Enroll a Web Push subscription (v1 table untouched!).
    let sub = StoredSubscription {
        endpoint_sha256: "ep-sha-1".to_owned(),
        endpoint: "https://push.example/sub1".to_owned(),
        owner_user_id: "u-1".to_owned(),
        p256dh: "p256".to_owned(),
        auth: "auth".to_owned(),
        preferences: "{}".to_owned(),
    };
    store
        .upsert_web_push_subscription(&sub, None, 1_700_000_000_000)
        .await
        .unwrap();
    let gen1 = store
        .upsert_web_push_subscription_capability("ep-sha-1", "u-1", 2, 1_700_000_000_000)
        .await
        .unwrap();
    assert_eq!(gen1, 1);
    store
        .upsert_automation_notification_prefs(
            "ep-sha-1",
            "u-1",
            true,
            true,
            false,
            1_700_000_000_000,
        )
        .await
        .unwrap();

    // Stage, approve, admit, and settle a run with notify_category = "completed".
    let staged = store
        .stage_automation_revision(&StageRevisionInput {
            owner_user_id: "u-1".into(),
            operation_id: "op-s1".into(),
            request_hash: "h-s1".into(),
            existing_automation_id: None,
            slug: "push-job".into(),
            title: "Push Job".into(),
            description: String::new(),
            definition_digest: "sha256:d1".into(),
            context_tree_digest: "sha256:t1".into(),
            bundle_bytes: 256,
            canonical_config_json: "{}".into(),
            prompt_text: "hi".into(),
            context_files_json: "{}".into(),
            pinned_files_json: "{}".into(),
            execution_machine_id: "hawk".into(),
            execution_machine_fingerprint: String::new(),
            runtime_machine_id: "hawk".into(),
            runtime_machine_fingerprint: String::new(),
            workspace_id: String::new(),
            workspace_canonical_path: String::new(),
            pinned_runtime_id: None,
            pinned_exec_sha256: None,
            execution_profile: "read_only_offline".into(),
            provider_id: "codex".into(),
            provider_account_id: None,
            staged_by_session_id: None,
            max_automations_per_owner: 64,
            max_pending_revisions_per_automation: 5,
            max_revision_storage_bytes_per_owner: 32 * 1024 * 1024,
            now_ms: 1_700_000_000_000,
        })
        .await
        .unwrap();
    let ch = store
        .create_automation_approval_challenge(&CreateChallengeInput {
            automation_id: staged.automation.id.clone(),
            owner_user_id: "u-1".into(),
            action: ChallengeAction::Approve,
            revision_id: Some(staged.revision.id.clone()),
            expected_definition_digest: Some("sha256:d1".into()),
            expected_context_tree_digest: Some("sha256:t1".into()),
            token_sha256: "t-push".into(),
            expires_at_ms: 1_700_000_600_000,
            now_ms: 1_700_000_000_100,
        })
        .await
        .unwrap();
    store
        .consume_automation_approval_challenge(&ConsumeChallengeInput {
            challenge_id: ch.challenge_id,
            token_sha256: "t-push".into(),
            owner_user_id: "u-1".into(),
            action: ChallengeAction::Approve,
            expected_revision_id: Some(staged.revision.id.clone()),
            expected_definition_digest: Some("sha256:d1".into()),
            expected_context_tree_digest: Some("sha256:t1".into()),
            next_slot_at_ms: None,
            next_due_at_ms: None,
            now_ms: 1_700_000_000_200,
        })
        .await
        .unwrap();
    let run_id = match store
        .admit_manual_automation_run(&AdmitManualRunInput {
            automation_id: staged.automation.id.clone(),
            owner_user_id: "u-1".into(),
            operation_id: "op-r1".into(),
            request_hash: "h-r1".into(),
            overlap_policy: "skip".into(),
            limits: AdmissionLimits {
                max_concurrent_runs: 4,
                max_concurrent_per_account: 2,
                manual_run_min_interval_ms: 60_000,
            },
            now_ms: 1_700_000_001_000,
        })
        .await
        .unwrap()
    {
        AdmitRunOutcome::Admitted { run, .. } => run.id,
        other => panic!("unexpected {other:?}"),
    };
    store
        .settle_automation_run_terminal(&SettleRunInput {
            run_id: run_id.clone(),
            terminal_state: RunState::Completed,
            max_consecutive_failures: 5,
            headline: Some("Done".into()),
            summary_md: None,
            outcome_json: None,
            artifacts_json: None,
            unstructured: false,
            usage_json: None,
            error_code: None,
            error_detail: None,
            committed_state_version: None,
            state_digest: None,
            state_disposition: Some(StateDisposition::Unchanged),
            notify_category: Some("completed".into()),
            notify_expires_at_ms: Some(1_700_090_000_000),
            next_slot_after_completion: None,
            now_ms: 1_700_000_002_000,
        })
        .await
        .unwrap();

    // Expand intent -> creates 1 delivery bound to generation 1.
    let intents = store
        .due_automation_notification_intents(1_700_000_003_000, 10)
        .await
        .unwrap();
    assert_eq!(intents.len(), 1);
    let expanded = store
        .expand_automation_notification_intent(&intents[0].dedupe_key, 1_700_000_003_000)
        .await
        .unwrap();
    assert_eq!(expanded, 1);

    // Eligible for completed @ gen1, NOT eligible for failed (disabled in prefs).
    assert!(
        store
            .verify_automation_delivery_eligibility(&run_id, "ep-sha-1", gen1, "completed")
            .await
            .unwrap()
    );
    assert!(
        !store
            .verify_automation_delivery_eligibility(&run_id, "ep-sha-1", gen1, "failed")
            .await
            .unwrap()
    );

    // Re-registering subscription bumps generation -> old gen1 delivery becomes ineligible.
    let gen2 = store
        .upsert_web_push_subscription_capability("ep-sha-1", "u-1", 2, 1_700_000_004_000)
        .await
        .unwrap();
    assert_eq!(gen2, 2);
    assert!(
        !store
            .verify_automation_delivery_eligibility(&run_id, "ep-sha-1", gen1, "completed")
            .await
            .unwrap()
    );
    assert!(
        store
            .verify_automation_delivery_eligibility(&run_id, "ep-sha-1", gen2, "completed")
            .await
            .unwrap()
    );

    // Marking run seen immediately makes even gen2 ineligible (prevents stale push retry).
    store
        .mark_automation_run_seen("u-1", &run_id, 1_700_000_005_000)
        .await
        .unwrap();
    assert!(
        !store
            .verify_automation_delivery_eligibility(&run_id, "ep-sha-1", gen2, "completed")
            .await
            .unwrap()
    );
}
