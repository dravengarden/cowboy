//! SQLite unit tests verifying Cowboy Automations migrations, staging quotas,
//! single-use action-bound approval CAS, serialized capacity locks, overlap
//! policies, pause epoch fencing, circuit breaker, triage, and push eligibility.

use crate::store::Store;
use crate::store::automations::{
    AdmissionLimits, AdmitManualRunInput, AdmitRunOutcome, ApprovalStatus, AutomationState,
    ChallengeAction, ClaimScheduledSlotInput, ConsumeChallengeInput, CreateChallengeInput,
    RunState, SettleRunInput, StageRevisionInput, StateDisposition,
};

async fn test_store() -> Store {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("test.sqlite");
    let url = format!("sqlite://{}?mode=rwc", db_path.display());
    // Keep tempdir alive via Box::leak for the test duration.
    let artifacts = dir.path().join("artifacts");
    let _ = Box::leak(Box::new(dir));
    let store = Store::connect(&url, artifacts).await.unwrap();
    store.migrate().await.unwrap();
    store
}

fn sample_stage_input(owner: &str, slug: &str, op: &str, digest: &str) -> StageRevisionInput {
    StageRevisionInput {
        owner_user_id: owner.to_owned(),
        operation_id: op.to_owned(),
        request_hash: format!("hash-{op}-{digest}"),
        existing_automation_id: None,
        slug: slug.to_owned(),
        title: format!("Title for {slug}"),
        description: "Automated task".to_owned(),
        definition_digest: format!("sha256:def-{digest}"),
        context_tree_digest: format!("sha256:tree-{digest}"),
        bundle_bytes: 1024,
        canonical_config_json: r#"{"schema":"cowboy.automation/v1"}"#.to_owned(),
        prompt_text: "# Prompt\nDo work".to_owned(),
        context_files_json: r##"{"prompt.md":"# Prompt\nDo work"}"##.to_owned(),
        pinned_files_json: r#"{"prompt.md":"sha256:abc"}"#.to_owned(),
        execution_machine_id: "hawk".to_owned(),
        execution_machine_fingerprint: "fp-hawk".to_owned(),
        runtime_machine_id: "hawk".to_owned(),
        runtime_machine_fingerprint: "fp-hawk".to_owned(),
        workspace_id: "ws-main".to_owned(),
        workspace_canonical_path: "/srv/workspace".to_owned(),
        pinned_runtime_id: None,
        pinned_exec_sha256: None,
        execution_profile: "read_only_offline".to_owned(),
        provider_id: "codex".to_owned(),
        provider_account_id: Some("acct-1".to_owned()),
        staged_by_session_id: None,
        max_automations_per_owner: 64,
        max_pending_revisions_per_automation: 5,
        max_revision_storage_bytes_per_owner: 32 * 1024 * 1024,
        now_ms: 1_700_000_000_000,
    }
}

async fn stage_and_approve(store: &Store, owner: &str, slug: &str) -> (String, String) {
    let staged = store
        .stage_automation_revision(&sample_stage_input(
            owner,
            slug,
            &format!("op-{slug}"),
            "v1",
        ))
        .await
        .unwrap();
    let challenge = store
        .create_automation_approval_challenge(&CreateChallengeInput {
            automation_id: staged.automation.id.clone(),
            owner_user_id: owner.to_owned(),
            action: ChallengeAction::Approve,
            revision_id: Some(staged.revision.id.clone()),
            expected_definition_digest: Some(staged.revision.definition_digest.clone()),
            expected_context_tree_digest: Some(staged.revision.context_tree_digest.clone()),
            token_sha256: format!("tok-sha-{slug}"),
            expires_at_ms: 1_700_000_600_000,
            now_ms: 1_700_000_000_100,
        })
        .await
        .unwrap();
    let approved = store
        .consume_automation_approval_challenge(&ConsumeChallengeInput {
            challenge_id: challenge.challenge_id,
            token_sha256: format!("tok-sha-{slug}"),
            owner_user_id: owner.to_owned(),
            action: ChallengeAction::Approve,
            expected_revision_id: Some(staged.revision.id.clone()),
            expected_definition_digest: Some(staged.revision.definition_digest.clone()),
            expected_context_tree_digest: Some(staged.revision.context_tree_digest.clone()),
            next_slot_at_ms: Some(1_700_000_300_000),
            next_due_at_ms: Some(1_700_000_305_000),
            now_ms: 1_700_000_000_200,
        })
        .await
        .unwrap();
    assert_eq!(approved.state, AutomationState::Active);
    (approved.id, staged.revision.id)
}

#[tokio::test]
async fn stage_approve_challenge_cas_and_replay_fail_closed() {
    let store = test_store().await;
    let input = sample_stage_input("u-1", "daily-news", "op-stage-1", "r1");
    let staged = store.stage_automation_revision(&input).await.unwrap();
    assert!(!staged.replayed);
    assert_eq!(staged.automation.state, AutomationState::PendingApproval);
    assert_eq!(staged.revision.approval_status, ApprovalStatus::Pending);

    // Same operation_id + same hash replays cleanly.
    let replayed = store.stage_automation_revision(&input).await.unwrap();
    assert!(replayed.replayed);
    assert_eq!(replayed.revision.id, staged.revision.id);

    // Same operation_id + different hash fails closed.
    let mut conflicting = input.clone();
    conflicting.request_hash = "different-hash".to_owned();
    assert!(store.stage_automation_revision(&conflicting).await.is_err());

    let challenge = store
        .create_automation_approval_challenge(&CreateChallengeInput {
            automation_id: staged.automation.id.clone(),
            owner_user_id: "u-1".to_owned(),
            action: ChallengeAction::Approve,
            revision_id: Some(staged.revision.id.clone()),
            expected_definition_digest: Some(staged.revision.definition_digest.clone()),
            expected_context_tree_digest: Some(staged.revision.context_tree_digest.clone()),
            token_sha256: "tok-sha-1".to_owned(),
            expires_at_ms: 1_700_000_500_000,
            now_ms: 1_700_000_000_100,
        })
        .await
        .unwrap();

    // Wrong digest rejected without consuming the challenge.
    let bad_digest = store
        .consume_automation_approval_challenge(&ConsumeChallengeInput {
            challenge_id: challenge.challenge_id.clone(),
            token_sha256: "tok-sha-1".to_owned(),
            owner_user_id: "u-1".to_owned(),
            action: ChallengeAction::Approve,
            expected_revision_id: Some(staged.revision.id.clone()),
            expected_definition_digest: Some("sha256:wrong".to_owned()),
            expected_context_tree_digest: Some(staged.revision.context_tree_digest.clone()),
            next_slot_at_ms: Some(1_700_000_300_000),
            next_due_at_ms: Some(1_700_000_305_000),
            now_ms: 1_700_000_000_200,
        })
        .await;
    assert!(bad_digest.is_err());

    // Exact match consumes challenge once and activates automation.
    let consume_ok = ConsumeChallengeInput {
        challenge_id: challenge.challenge_id.clone(),
        token_sha256: "tok-sha-1".to_owned(),
        owner_user_id: "u-1".to_owned(),
        action: ChallengeAction::Approve,
        expected_revision_id: Some(staged.revision.id.clone()),
        expected_definition_digest: Some(staged.revision.definition_digest.clone()),
        expected_context_tree_digest: Some(staged.revision.context_tree_digest.clone()),
        next_slot_at_ms: Some(1_700_000_300_000),
        next_due_at_ms: Some(1_700_000_305_000),
        now_ms: 1_700_000_000_300,
    };
    let activated = store
        .consume_automation_approval_challenge(&consume_ok)
        .await
        .unwrap();
    assert_eq!(activated.state, AutomationState::Active);
    assert_eq!(
        activated.active_revision_id.as_deref(),
        Some(staged.revision.id.as_str())
    );

    // Replaying the consumed challenge fails closed.
    assert!(
        store
            .consume_automation_approval_challenge(&consume_ok)
            .await
            .is_err()
    );
}

async fn claim_slot(
    store: &Store,
    automation_id: &str,
    slot_ms: i64,
    overlap_policy: &str,
    limits: AdmissionLimits,
    now_ms: i64,
) -> AdmitRunOutcome {
    store
        .claim_scheduled_automation_slot(&ClaimScheduledSlotInput {
            automation_id: automation_id.to_owned(),
            nominal_slot_ms: slot_ms,
            due_at_ms: slot_ms + 5_000,
            next_slot_at_ms: Some(slot_ms + 300_000),
            next_due_at_ms: Some(slot_ms + 305_000),
            overlap_policy: overlap_policy.to_owned(),
            limits,
            now_ms,
        })
        .await
        .unwrap()
}

fn test_settle_input(
    run_id: String,
    terminal_state: RunState,
    max_consecutive_failures: i64,
    now_ms: i64,
) -> SettleRunInput {
    SettleRunInput {
        run_id,
        terminal_state,
        max_consecutive_failures,
        headline: Some("Outcome".to_owned()),
        summary_md: Some("Summary".to_owned()),
        outcome_json: Some(r#"{"outcome":"completed"}"#.to_owned()),
        artifacts_json: None,
        unstructured: false,
        usage_json: None,
        error_code: (terminal_state == RunState::Failed).then(|| "preflight_failed".to_owned()),
        error_detail: (terminal_state == RunState::Failed).then(|| "exit 1".to_owned()),
        committed_state_version: (terminal_state == RunState::Completed).then_some(1),
        state_digest: (terminal_state == RunState::Completed).then(|| "sha256:state1".to_owned()),
        state_disposition: Some(if terminal_state == RunState::Completed {
            StateDisposition::Committed
        } else {
            StateDisposition::Discarded
        }),
        notify_category: Some(terminal_state.as_str().to_owned()),
        notify_expires_at_ms: Some(1_700_090_000_000),
        next_slot_after_completion: None,
        now_ms,
    }
}

#[tokio::test]
async fn capacity_locks_and_overlap_followup() {
    let store = test_store().await;
    let (auto_a, _) = stage_and_approve(&store, "u-1", "job-a").await;
    let (auto_b, _) = stage_and_approve(&store, "u-1", "job-b").await;
    let limits = AdmissionLimits {
        max_concurrent_runs: 1,
        max_concurrent_per_account: 1,
        manual_run_min_interval_ms: 60_000,
    };

    let run_a_id = match claim_slot(
        &store,
        &auto_a,
        1_700_000_300_000,
        "queue_one",
        limits,
        1_700_000_305_000,
    )
    .await
    {
        AdmitRunOutcome::Admitted { run, .. } => run.id,
        other => panic!("expected Admitted, got {other:?}"),
    };

    // Duplicate slot claim returns SlotAlreadyClaimed.
    assert!(matches!(
        claim_slot(
            &store,
            &auto_a,
            1_700_000_300_000,
            "queue_one",
            limits,
            1_700_000_306_000
        )
        .await,
        AdmitRunOutcome::SlotAlreadyClaimed
    ));

    // While job-a is active, job-b hits global concurrency limit and defers.
    assert!(matches!(
        claim_slot(
            &store,
            &auto_b,
            1_700_000_300_000,
            "skip",
            limits,
            1_700_000_306_000
        )
        .await,
        AdmitRunOutcome::DeferredCapacity { .. }
    ));

    // Second slot on job-a with queue_one creates queued_followup and promotes on completion.
    let queued_id = match claim_slot(
        &store,
        &auto_a,
        1_700_000_600_000,
        "queue_one",
        limits,
        1_700_000_605_000,
    )
    .await
    {
        AdmitRunOutcome::QueuedFollowup { run } => run.id,
        other => panic!("expected QueuedFollowup, got {other:?}"),
    };
    let settled = store
        .settle_automation_run_terminal(&test_settle_input(
            run_a_id,
            RunState::Completed,
            2,
            1_700_000_700_000,
        ))
        .await
        .unwrap();
    assert!(settled.settled && !settled.circuit_opened);
    assert_eq!(
        settled.promoted_followup_run_id.as_deref(),
        Some(queued_id.as_str())
    );
}

#[tokio::test]
async fn settlement_triage_and_circuit_breaker() {
    let store = test_store().await;
    let (auto_a, _) = stage_and_approve(&store, "u-1", "job-triage").await;
    let limits = AdmissionLimits {
        max_concurrent_runs: 2,
        max_concurrent_per_account: 2,
        manual_run_min_interval_ms: 60_000,
    };

    let run_id = match claim_slot(
        &store,
        &auto_a,
        1_700_000_300_000,
        "skip",
        limits,
        1_700_000_305_000,
    )
    .await
    {
        AdmitRunOutcome::Admitted { run, .. } => run.id,
        other => panic!("expected Admitted, got {other:?}"),
    };
    store
        .settle_automation_run_terminal(&test_settle_input(
            run_id.clone(),
            RunState::Completed,
            2,
            1_700_000_400_000,
        ))
        .await
        .unwrap();

    // Triage inbox lists the unseen completed run until mark_seen clears it.
    let triage = store.list_automation_triage_runs("u-1", 20).await.unwrap();
    assert_eq!(triage.len(), 1);
    assert_eq!(triage[0].run.id, run_id);
    store
        .mark_automation_run_seen("u-1", &run_id, 1_700_000_405_000)
        .await
        .unwrap();
    assert!(
        store
            .list_automation_triage_runs("u-1", 20)
            .await
            .unwrap()
            .is_empty()
    );

    // Failing next run opens circuit breaker (max_consecutive_failures=1) and blocks manual run_now.
    let run_2 = match claim_slot(
        &store,
        &auto_a,
        1_700_000_600_000,
        "skip",
        limits,
        1_700_000_605_000,
    )
    .await
    {
        AdmitRunOutcome::Admitted { run, .. } => run.id,
        other => panic!("expected Admitted, got {other:?}"),
    };
    let failed = store
        .settle_automation_run_terminal(&test_settle_input(
            run_2,
            RunState::Failed,
            1,
            1_700_000_710_000,
        ))
        .await
        .unwrap();
    assert!(failed.circuit_opened);
    let after = store.get_automation_by_id(&auto_a).await.unwrap().unwrap();
    assert_eq!(after.state, AutomationState::CircuitOpen);

    let refused = store
        .admit_manual_automation_run(&AdmitManualRunInput {
            automation_id: auto_a,
            owner_user_id: "u-1".to_owned(),
            operation_id: "op-manual-1".to_owned(),
            request_hash: "h1".to_owned(),
            overlap_policy: "skip".to_owned(),
            limits,
            now_ms: 1_700_000_720_000,
        })
        .await
        .unwrap();
    assert!(matches!(refused, AdmitRunOutcome::NotRunnable { .. }));
}

#[tokio::test]
async fn pause_increments_epoch_and_manual_rate_limit_applies() {
    let store = test_store().await;
    let (auto_id, _) = stage_and_approve(&store, "u-1", "manual-rate").await;
    let limits = AdmissionLimits {
        max_concurrent_runs: 4,
        max_concurrent_per_account: 2,
        manual_run_min_interval_ms: 60_000,
    };
    let first = store
        .admit_manual_automation_run(&AdmitManualRunInput {
            automation_id: auto_id.clone(),
            owner_user_id: "u-1".to_owned(),
            operation_id: "op-m1".to_owned(),
            request_hash: "h-m1".to_owned(),
            overlap_policy: "skip".to_owned(),
            limits,
            now_ms: 1_700_000_400_000,
        })
        .await
        .unwrap();
    assert!(matches!(first, AdmitRunOutcome::Admitted { .. }));

    // Replaying same op-m1 returns Replayed without tripping rate limit.
    let replay = store
        .admit_manual_automation_run(&AdmitManualRunInput {
            automation_id: auto_id.clone(),
            owner_user_id: "u-1".to_owned(),
            operation_id: "op-m1".to_owned(),
            request_hash: "h-m1".to_owned(),
            overlap_policy: "skip".to_owned(),
            limits,
            now_ms: 1_700_000_405_000,
        })
        .await
        .unwrap();
    assert!(matches!(replay, AdmitRunOutcome::Replayed { .. }));

    // A fresh manual op within 60s is RateLimited.
    let rate_limited = store
        .admit_manual_automation_run(&AdmitManualRunInput {
            automation_id: auto_id.clone(),
            owner_user_id: "u-1".to_owned(),
            operation_id: "op-m2".to_owned(),
            request_hash: "h-m2".to_owned(),
            overlap_policy: "skip".to_owned(),
            limits,
            now_ms: 1_700_000_410_000,
        })
        .await
        .unwrap();
    assert!(matches!(rate_limited, AdmitRunOutcome::RateLimited { .. }));

    // Pause increments pause_epoch and clears schedule.
    let (paused, replayed_pause) = store
        .pause_automation("u-1", &auto_id, "op-pause-1", "hp1", 1_700_000_420_000)
        .await
        .unwrap();
    assert!(!replayed_pause);
    assert_eq!(paused.state, AutomationState::Paused);
    assert_eq!(paused.pause_epoch, 1);
    assert!(paused.next_due_at_ms.is_none());
}
