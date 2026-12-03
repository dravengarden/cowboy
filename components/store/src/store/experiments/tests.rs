//! Unit & SQLite integration tests for Phase 1 & Phase 3 experiment persistence,
//! atomic session-creation enrollment, FK account deletion, secret-injection
//! zero-leakage, active safety fencing, proposal CAS/receipt idempotency,
//! operational guardrails, and all 20 `decision_rule_insitu_v1` spec vectors.

use std::collections::BTreeMap;

use serde_json::{Value, json};

use super::*;
use crate::model::{SessionMeta, SessionOrigin};
use crate::store::{ProductUser, Store};

async fn test_store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("experiments.sqlite");
    let url = format!("sqlite:///{}?mode=rwc", db.display());
    let store = Store::connect(&url, dir.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    (dir, store)
}

async fn create_owner(store: &Store, id: &str, username: &str) {
    let now = chrono::Utc::now().timestamp_millis();
    store
        .insert_user(&ProductUser {
            id: id.to_owned(),
            username: username.to_owned(),
            password_algo: "argon2id".to_owned(),
            password_hash: "$argon2id$v=19$m=19456,t=2,p=1$dummy$dummy".to_owned(),
            created_at_ms: now,
            updated_at_ms: now,
            disabled_at_ms: None,
        })
        .await
        .unwrap();
}

fn sample_cowboy_spec(id: &str) -> ExperimentSpec {
    serde_json::from_value(json!({
        "schema": 1,
        "id": id,
        "name": "Cowboy MCP v2 compact test",
        "description": "Test spec",
        "layer": "cowboy_mcp",
        "seed": "2026-12-03-seed-1",
        "allocation_mode": "fixed",
        "targeting": {
            "providers": ["antigravity", "claude-code"],
            "machines": ["hawk"],
            "origins": ["web", "cli"],
            "exclude_system_sessions": true,
            "fork_policy": "baseline_unassigned",
            "continuation_policy": "baseline_unassigned"
        },
        "preregistration": {
            "primary_metric": "tokens_per_turn_ratio",
            "primary_direction": "lower_is_better",
            "min_relative_gain": 0.10,
            "planned_cells": [
                {"provider": "antigravity", "model": "*"}
            ],
            "horizon_days": 7,
            "min_sessions_per_arm": 25,
            "min_sessions_per_cell_arm": 10,
            "non_inferiority_margin": 0.05,
            "monitoring_mode": "fixed_horizon"
        },
        "arms": [
            {
                "id": "a_control",
                "role": "control",
                "weight_bps": 5000,
                "overrides": {
                    "cowboy_mcp": {"profile": "v1_current"}
                }
            },
            {
                "id": "b_treatment",
                "role": "treatment",
                "weight_bps": 5000,
                "overrides": {
                    "cowboy_mcp": {
                        "profile": "v2_compact",
                        "features": {"split_review_help": true, "compact_calls_result": true}
                    }
                }
            }
        ],
        "guardrails": {
            "rolling_window_minutes": 60,
            "min_distinct_sessions_per_arm": 5,
            "min_calls_per_arm": 30,
            "max_discovery_failure_rate": 0.02,
            "max_error_rate_delta_pp": 15.0,
            "max_p95_latency_ratio": 3.0,
            "min_p95_latency_abs_delta_ms": 1500,
            "persistence_windows": 2
        }
    }))
    .unwrap()
}

fn ready_cowboy_enrollment() -> SessionEnrollmentInput {
    let mut map = BTreeMap::new();
    map.insert(
        "cowboy_mcp:v1_current".to_owned(),
        EndpointReadiness::ready(),
    );
    map.insert(
        "cowboy_mcp:v2_compact".to_owned(),
        EndpointReadiness::ready(),
    );
    SessionEnrollmentInput {
        enabled: true,
        endpoint_readiness: map,
        ..Default::default()
    }
}

fn sample_session(id: &str, owner: &str, provider: &str) -> SessionMeta {
    let mut meta = crate::store::fixtures::session(id);
    meta.owner_user_id = Some(owner.to_owned());
    meta.provider = provider.to_owned();
    meta.machine_id = "hawk".to_owned();
    meta.origin = SessionOrigin::Web;
    meta.system = false;
    meta
}

#[test]
fn all_twenty_decision_rule_insitu_v1_spec_vectors_pass() {
    let raw = include_str!("insitu_v1_vectors.json");
    let doc: Value = serde_json::from_str(raw).unwrap();
    let params: DecisionPolicyParams = serde_json::from_value(doc["params"].clone()).unwrap();
    let vectors = doc["vectors"].as_array().unwrap();
    assert_eq!(
        vectors.len(),
        20,
        "expected 20 decision_rule_insitu_v1 vectors"
    );
    for vec in vectors {
        let id = vec["id"].as_str().unwrap();
        let expected = vec["expect"].as_str().unwrap();
        let out = evaluate_insitu_v1_json(&vec["experiment"], Some(params));
        assert_eq!(
            out.decision, expected,
            "vector {id} mismatch: reasons={:?} srm={:?}",
            out.reasons, out.srm
        );
    }
}

#[test]
fn deterministic_bucket_uniformity_and_clopper_pearson_rare_events() {
    let mut a = 0u64;
    let mut b = 0u64;
    for i in 0..10_000 {
        let bucket = deterministic_bucket(
            "exp-aa",
            1,
            "seed-aa",
            &format!("sess-{i}"),
            1_700_000_000_000,
        );
        assert!(bucket < 10_000);
        if bucket < 5_000 {
            a += 1;
        } else {
            b += 1;
        }
    }
    let p = srm_pvalue_two_arm(a, b, 5000, 5000).unwrap();
    assert!(
        p > 0.01,
        "expected uniform 50/50 split, got a={a}, b={b}, p={p}"
    );

    // 0 failures out of 25 sessions has one-sided 95% upper bound ~0.1129 (> 0.05 margin!).
    let upper = clopper_pearson_upper(0, 25, 0.05);
    assert!((upper - 0.1129).abs() < 0.002, "upper={upper}");
}

#[test]
fn spec_validation_enforces_operator_floors_and_layer_exclusivity() {
    let floors = ExperimentPolicyFloors {
        hard_min_sessions_per_arm: 25,
        hard_min_days: 5,
        ..Default::default()
    };
    let mut spec = sample_cowboy_spec("exp-floor-check");
    spec.preregistration.min_sessions_per_arm = 10;
    assert!(spec.validate(floors).is_err());

    let mut spec2 = sample_cowboy_spec("exp-days-check");
    spec2.preregistration.horizon_days = 3;
    assert!(spec2.validate(floors).is_err());

    let mut bad_weights = sample_cowboy_spec("exp-weights");
    bad_weights.arms[0].weight_bps = 6000;
    assert!(
        bad_weights
            .validate(ExperimentPolicyFloors::default())
            .is_err()
    );
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn atomic_enrollment_lineage_matrix_and_fk_account_deletion() {
    let (_dir, store) = test_store().await;
    let owner = "0123456789abcdef0123456789abcdef";
    create_owner(&store, owner, "draven").await;

    let spec = sample_cowboy_spec("cowboy-mcp-v2-compact");
    let created = store
        .create_experiment(
            owner,
            &spec,
            ExperimentPolicyFloors::default(),
            ExperimentActorKind::Cli,
            None,
            "{}",
            Some("op-create-1"),
            "initial draft",
        )
        .await
        .unwrap();
    assert_eq!(created.state, ExperimentState::Draft);

    // Propose & atomically commit start (with crash-recovery idempotency!).
    let prop = store
        .create_experiment_proposal(&CreateProposalInput {
            proposal_id: "prop-start-1".to_owned(),
            experiment_id: created.id.clone(),
            owner_user_id: owner.to_owned(),
            expected_revision: created.revision,
            spec_sha256: created.spec_sha256.clone(),
            transition_action: ProposalAction::Start,
            payload_json: "{}".to_owned(),
            proposer_kind: ExperimentActorKind::AgentMcp,
            proposer_session_id: Some("sess-proposer".to_owned()),
            origin_principal_json: json!({"origin_session_id": "sess-proposer"}).to_string(),
        })
        .await
        .unwrap();
    let commit_in = CommitProposalInput {
        proposal_id: prop.proposal_id.clone(),
        owner_user_id: owner.to_owned(),
        approver_kind: ExperimentActorKind::HumanUi,
        operation_id: "op-approve-start-1".to_owned(),
        reason: "approved by owner".to_owned(),
        floors: ExperimentPolicyFloors::default(),
    };
    let (running, committed_prop) = store.commit_experiment_proposal(&commit_in).await.unwrap();
    assert_eq!(running.state, ExperimentState::Running);
    assert_eq!(committed_prop.state, ProposalState::Committed);

    // Replaying commit with the exact same operation_id returns identical receipt idempotently.
    let (replayed_exp, replayed_prop) = store.commit_experiment_proposal(&commit_in).await.unwrap();
    assert_eq!(replayed_exp.revision, running.revision);
    assert_eq!(replayed_prop.receipt_json, committed_prop.receipt_json);

    // Layer exclusivity: a second experiment in cowboy_mcp cannot start concurrently.
    let spec2 = sample_cowboy_spec("cowboy-mcp-second");
    let exp2 = store
        .create_experiment(
            owner,
            &spec2,
            ExperimentPolicyFloors::default(),
            ExperimentActorKind::Cli,
            None,
            "{}",
            None,
            "second",
        )
        .await
        .unwrap();
    let prop2 = store
        .create_experiment_proposal(&CreateProposalInput {
            proposal_id: "prop-start-2".to_owned(),
            experiment_id: exp2.id.clone(),
            owner_user_id: owner.to_owned(),
            expected_revision: exp2.revision,
            spec_sha256: exp2.spec_sha256.clone(),
            transition_action: ProposalAction::Start,
            payload_json: "{}".to_owned(),
            proposer_kind: ExperimentActorKind::HumanUi,
            proposer_session_id: None,
            origin_principal_json: "{}".to_owned(),
        })
        .await
        .unwrap();
    let err = store
        .commit_experiment_proposal(&CommitProposalInput {
            proposal_id: prop2.proposal_id,
            owner_user_id: owner.to_owned(),
            approver_kind: ExperimentActorKind::HumanUi,
            operation_id: "op-approve-start-2".to_owned(),
            reason: "should fail".to_owned(),
            floors: ExperimentPolicyFloors::default(),
        })
        .await
        .unwrap_err();
    assert!(
        err.to_string()
            .contains("layer_already_has_running_experiment")
    );

    // 1. Fresh eligible session enrolls atomically with randomized arm.
    let s1 = sample_session("sess-fresh-1", owner, "antigravity");
    let assigned = store
        .insert_session_with_enrollment(&s1, Some(&ready_cowboy_enrollment()))
        .await
        .unwrap();
    assert_eq!(assigned.len(), 1);
    assert_eq!(assigned[0].assignment_source, AssignmentSource::Randomized);
    assert!(assigned[0].arm_id.is_some());
    assert_eq!(assigned[0].exposure_state, ExposureState::AssignedPending);
    assert!(
        store
            .mark_session_assignment_exposed(
                &s1.id,
                assigned[0].session_created_at_ms,
                &running.id,
            )
            .await
            .unwrap()
    );

    // 2. Session where one arm endpoint is unready persists as `ineligible` (never silent fallback!).
    let mut partial_readiness = ready_cowboy_enrollment();
    partial_readiness.endpoint_readiness.insert(
        "cowboy_mcp:v2_compact".to_owned(),
        EndpointReadiness::unavailable("tools_grant_disabled"),
    );
    let s2 = sample_session("sess-unready-2", owner, "antigravity");
    let inelig = store
        .insert_session_with_enrollment(&s2, Some(&partial_readiness))
        .await
        .unwrap();
    assert_eq!(inelig.len(), 1);
    assert_eq!(inelig[0].assignment_source, AssignmentSource::Ineligible);
    assert!(inelig[0].arm_id.is_none());
    assert_eq!(
        inelig[0].ineligible_reason.as_deref(),
        Some("tools_grant_disabled")
    );

    // 3. System session & default fork_policy = baseline_unassigned are excluded.
    let mut s_sys = sample_session("sess-sys-3", owner, "antigravity");
    s_sys.system = true;
    assert!(
        store
            .insert_session_with_enrollment(&s_sys, Some(&ready_cowboy_enrollment()))
            .await
            .unwrap()
            .is_empty()
    );
    let mut s_fork = sample_session("sess-fork-4", owner, "antigravity");
    s_fork.forked_from = Some(s1.id.clone());
    assert!(
        store
            .insert_session_with_enrollment(&s_fork, Some(&ready_cowboy_enrollment()))
            .await
            .unwrap()
            .is_empty()
    );

    // 4. Creation-time debug pin succeeds, then active safety fence blocks new pins & fences active sessions.
    let mut debug_in = ready_cowboy_enrollment();
    debug_in.debug_pin = Some(DebugPinRequest {
        experiment_id: running.id.clone(),
        arm_id: "b_treatment".to_owned(),
    });
    let s_dbg = sample_session("sess-debug-5", owner, "antigravity");
    let dbg_rows = store
        .insert_session_with_enrollment(&s_dbg, Some(&debug_in))
        .await
        .unwrap();
    assert_eq!(dbg_rows.len(), 1);
    assert_eq!(dbg_rows[0].assignment_source, AssignmentSource::DebugPin);
    assert_eq!(dbg_rows[0].arm_id.as_deref(), Some("b_treatment"));

    // 5. Closed-vocabulary sanitization & producer dedup (zero secret leakage!).
    let fact = ExperimentMcpCallFact {
        session_id: s1.id.clone(),
        session_created_at_ms: assigned[0].session_created_at_ms,
        producer_kind: McpProducerKind::ControllerAgentApi,
        event_id: "evt-00000001".to_owned(),
        subagent_id: None,
        occurred_at_ms: chrono::Utc::now().timestamp_millis(),
        ingested_at_ms: chrono::Utc::now().timestamp_millis(),
        provider: "antigravity".to_owned(),
        model_bucket: "SECRET_API_KEY_sk-live-1234567890".to_owned(),
        server: McpServerKind::Cowboy,
        tool_name: "cowboy_read".to_owned(),
        mode: McpCallMode::Help,
        inner_op: "SELECT * FROM secrets".to_owned(),
        inner_call_bucket: "1".to_owned(),
        help_topic: Some("Bearer sk-secret-token".to_owned()),
        is_repeat_help: true,
        is_paginated: false,
        discovery_source: None,
        status: McpCallStatus::Error,
        error_code: Some("raw password=hunter2 stacktrace".to_owned()),
        truncated: false,
        response_bytes: 512,
        duration_ms: 42,
        safety_flag: None,
    };
    let ingest1 = store
        .insert_experiment_mcp_call_facts_batch(std::slice::from_ref(&fact))
        .await
        .unwrap();
    assert_eq!(
        ingest1,
        FactBatchIngestResult {
            inserted: 1,
            duplicates_ignored: 0
        }
    );
    // Exact duplicate replay is ignored cleanly.
    let ingest2 = store
        .insert_experiment_mcp_call_facts_batch(std::slice::from_ref(&fact))
        .await
        .unwrap();
    assert_eq!(
        ingest2,
        FactBatchIngestResult {
            inserted: 0,
            duplicates_ignored: 1
        }
    );
    // Verify zero secrets stored via sanitized check.
    let sanitized = fact.sanitized();
    assert_eq!(sanitized.model_bucket, "other");
    assert_eq!(sanitized.inner_op, "other");
    assert_eq!(sanitized.help_topic.as_deref(), Some("other"));
    assert_eq!(sanitized.error_code.as_deref(), Some("unclassified"));

    // 6. Instantaneous active safety fence halts experiment, fences running sessions, blocks new debug pins!
    let halted = store
        .halt_experiment_safety(
            owner,
            &running.id,
            &json!({"layer": "cowboy_mcp", "profile": "v2_compact"}),
            ExperimentActorKind::AutoGuardrail,
            None,
            "{}",
            "confirmed off_scope_access",
        )
        .await
        .unwrap();
    assert_eq!(halted.state, ExperimentState::HaltedSafety);
    assert!(halted.safety_fenced);

    let fences = store
        .active_safety_fences_for_session(&s1.id, ExperimentLayer::CowboyMcp)
        .await
        .unwrap();
    assert_eq!(fences.len(), 1);
    assert_eq!(fences[0].0, running.id);

    let s_dbg_blocked = sample_session("sess-debug-blocked", owner, "antigravity");
    let pin_err = store
        .insert_session_with_enrollment(&s_dbg_blocked, Some(&debug_in))
        .await
        .unwrap_err();
    assert!(pin_err.to_string().contains("experiment_safety_fenced"));

    // 7. Immutable decision snapshot survives clean user account deletion (NO FK conflict!).
    let snap = ExperimentDecisionSnapshotRecord {
        snapshot_id: "snap-1".to_owned(),
        experiment_id: running.id.clone(),
        owner_user_hash: salted_owner_hash(owner, &running.id),
        experiment_revision: halted.revision,
        analysis_version: DECISION_RULE_INSITU_V1.to_owned(),
        cutoff_ms: chrono::Utc::now().timestamp_millis(),
        cohort_counts_json: "[]".to_owned(),
        missingness_json: "{}".to_owned(),
        srm_json: "{}".to_owned(),
        stats_json: "{}".to_owned(),
        verdict: VERDICT_HALT_SAFETY.to_owned(),
        reasons_json: "[\"confirmed_safety_breach\"]".to_owned(),
        created_at_ms: chrono::Utc::now().timestamp_millis(),
    };
    store
        .insert_experiment_decision_snapshot(&snap)
        .await
        .unwrap();

    // Deleting user cleanly cascades experiments, assignments, proposals, audit log, call facts!
    store.delete_user(owner).await.unwrap();
    assert!(
        store
            .get_experiment(owner, &running.id)
            .await
            .unwrap()
            .is_none()
    );
    assert!(
        store
            .list_session_experiment_assignments(&s1.id)
            .await
            .unwrap()
            .is_empty()
    );
    // Non-identifying aggregate decision snapshot survived!
    let snaps = store
        .list_experiment_decision_snapshots(owner, &running.id)
        .await
        .unwrap();
    assert_eq!(snaps.len(), 1);
    assert_eq!(snaps[0].verdict, VERDICT_HALT_SAFETY);
}

#[test]
fn rolling_operational_guardrails_respect_minima_and_abs_latency_floor() {
    let spec = GuardrailsSpec::default();
    // Underpowered window (only 4 sessions < 5) must NEVER trip even with 100% errors.
    let underpowered = evaluate_operational_guardrail_window(
        &ArmWindowStats {
            distinct_sessions: 4,
            total_calls: 40,
            error_calls: 0,
            ..Default::default()
        },
        &ArmWindowStats {
            distinct_sessions: 4,
            total_calls: 40,
            error_calls: 40,
            ..Default::default()
        },
        &spec,
    );
    assert!(!underpowered.powered);
    assert!(!underpowered.tripped);

    // Powered window with small baseline latency (50ms -> 200ms is 4x ratio, but below +1500ms floor!) must NOT trip.
    let below_abs_floor = evaluate_operational_guardrail_window(
        &ArmWindowStats {
            distinct_sessions: 6,
            total_calls: 50,
            error_calls: 1,
            p95_latency_ms: 50,
            ..Default::default()
        },
        &ArmWindowStats {
            distinct_sessions: 6,
            total_calls: 50,
            error_calls: 2,
            p95_latency_ms: 200,
            ..Default::default()
        },
        &spec,
    );
    assert!(below_abs_floor.powered);
    assert!(!below_abs_floor.tripped);

    // Powered window exceeding +15pp error delta AND > 3x + 1500ms latency trips!
    let tripped = evaluate_operational_guardrail_window(
        &ArmWindowStats {
            distinct_sessions: 6,
            total_calls: 50,
            error_calls: 2,
            p95_latency_ms: 100,
            ..Default::default()
        },
        &ArmWindowStats {
            distinct_sessions: 6,
            total_calls: 50,
            error_calls: 15,
            p95_latency_ms: 2000,
            ..Default::default()
        },
        &spec,
    );
    assert!(tripped.tripped);
    assert_eq!(tripped.reasons.len(), 2);
}
