//! Cowboy MCP runtime experiment helpers: active safety-fence check, session
//! historical assignment lookup, repeat-help tracking, exposure transition, and single-observer
//! closed-vocabulary `experiment_mcp_call_facts` + OTel emission.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use serde_json::Value;

use crate::core::SessionMeta;
use crate::server::AppState;
use crate::store::eval_facts::Family;
use crate::store::eval_facts::capture::{
    self, ExperimentExposure,
    observations::{self, Observation, SessionContext},
};
use crate::store::experiments::{
    ExperimentLayer, ExperimentMcpCallFact, ExposureState, McpCallMode, McpCallStatus,
    McpProducerKind, McpServerKind, SessionExperimentAssignmentRecord, inner_call_bucket,
    normalize_model_bucket, sha256_hex,
};

/// Resolve the session's active model bucket from live or persisted config options.
pub(super) fn session_model_bucket(hub: &crate::core::Hub, session_id: &str) -> String {
    let options = hub
        .config_options(session_id)
        .or_else(|| hub.persisted_config_options(session_id));
    let raw = options.as_ref().and_then(|value| {
        if let Some(items) = value.as_array() {
            items
                .iter()
                .find(|opt| {
                    opt.get("id").and_then(Value::as_str) == Some("model")
                        || opt.get("category").and_then(Value::as_str) == Some("model")
                })
                .and_then(|opt| opt.get("currentValue").and_then(Value::as_str))
        } else {
            value.get("model").and_then(Value::as_str)
        }
    });
    normalize_model_bucket(raw)
}

static SEEN_HELP_TOPICS: LazyLock<parking_lot::Mutex<HashMap<String, HashSet<String>>>> =
    LazyLock::new(|| parking_lot::Mutex::new(HashMap::new()));

/// Check for an active Cowboy MCP safety fence and retain any assigned
/// `cowboy_mcp` experiment row so exposure and telemetry remain symmetric
/// across all arms.
pub(super) async fn resolve_cowboy_mcp_context(
    state: &AppState,
    meta: &SessionMeta,
) -> Result<Option<SessionExperimentAssignmentRecord>, &'static str> {
    let Some(store) = state.store.as_ref() else {
        return Ok(None);
    };
    if let Ok(fences) = store
        .active_safety_fences_for_session(&meta.id, ExperimentLayer::CowboyMcp)
        .await
        && !fences.is_empty()
    {
        return Err("capability_fenced_safety");
    }
    Ok(store
        .list_session_experiment_assignments(&meta.id)
        .await
        .ok()
        .and_then(|assignments| assignments.into_iter().find(eligible_cowboy_mcp_assignment)))
}

fn eligible_cowboy_mcp_assignment(assign: &SessionExperimentAssignmentRecord) -> bool {
    assign.layer == ExperimentLayer::CowboyMcp && assign.arm_id.is_some()
}

#[derive(Default)]
pub(super) struct ReadTelemetry {
    pub ops: Vec<String>,
    pub help_topic: Option<String>,
    pub paginated: bool,
    pub skills: Vec<super::skills_reads::SkillRead>,
}

/// Emit one closed-vocabulary `ControllerAgentApi` fact and mark `assigned_pending -> exposed`.
pub(super) async fn record_cowboy_read_telemetry(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    telemetry: ReadTelemetry,
    assignment: Option<&SessionExperimentAssignmentRecord>,
    value: &Value,
    elapsed: Duration,
) {
    record_read(
        state,
        meta,
        telemetry,
        assignment,
        value,
        elapsed,
        |fact, skills| {
            if capture::enabled() {
                capture_read(state, meta, fact, skills, Observation::emit);
            }
        },
    )
    .await;
}

#[allow(clippy::too_many_arguments)] // The request's timing, result, and telemetry sink.
async fn record_read(
    state: &AppState,
    meta: &SessionMeta,
    telemetry: ReadTelemetry,
    assignment: Option<&SessionExperimentAssignmentRecord>,
    value: &Value,
    elapsed: Duration,
    capture: impl FnOnce(&ExperimentMcpCallFact, Vec<super::skills_reads::SkillRead>),
) {
    let ReadTelemetry {
        ops,
        help_topic,
        paginated,
        skills,
    } = telemetry;
    let is_ok = value.get("state").and_then(Value::as_str) == Some("ok");
    let err_code = (!is_ok)
        .then(|| {
            value
                .pointer("/error/code")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .flatten();
    let is_help = help_topic.is_some();
    let is_repeat_help = if let Some(topic) = help_topic.as_deref() {
        let mut guard = SEEN_HELP_TOPICS.lock();
        if guard.len() > 2048 {
            guard.clear();
        }
        !guard
            .entry(meta.id.clone())
            .or_default()
            .insert(topic.to_owned())
    } else {
        false
    };
    let primary_op = ops.first().cloned().unwrap_or_else(|| "none".to_owned());
    let now_ms = chrono::Utc::now().timestamp_millis();
    let session_created_at_ms = session_creation(meta, assignment);
    let event_id = sha256_hex(&format!(
        "agent-read:{}:{}:{}:{}",
        meta.id,
        primary_op,
        now_ms,
        uuid::Uuid::new_v4()
    ))[..32]
        .to_owned();
    let bytes = serde_json::to_vec(value).map_or(0, |b| b.len());
    let fact = ExperimentMcpCallFact {
        agent_no: i32::try_from(meta.active_agent_no).unwrap_or(1),
        session_id: meta.id.clone(),
        session_created_at_ms,
        producer_kind: McpProducerKind::ControllerAgentApi,
        event_id,
        subagent_id: meta.subagent_parent_id.as_ref().map(|_| meta.id.clone()),
        occurred_at_ms: now_ms,
        ingested_at_ms: now_ms,
        provider: meta.provider.clone(),
        model_bucket: session_model_bucket(&state.hub, &meta.id),
        server: McpServerKind::Cowboy,
        tool_name: "cowboy_read".to_owned(),
        mode: if is_help {
            McpCallMode::Help
        } else {
            McpCallMode::Code
        },
        inner_op: primary_op,
        inner_call_bucket: inner_call_bucket(ops.len()).to_owned(),
        help_topic,
        is_repeat_help,
        is_paginated: paginated,
        discovery_source: None,
        status: if is_ok {
            McpCallStatus::Ok
        } else if err_code.as_deref() == Some("timeout") {
            McpCallStatus::Timeout
        } else {
            McpCallStatus::Error
        },
        error_code: err_code,
        truncated: false,
        response_bytes: i64::try_from(bytes).unwrap_or(i64::MAX),
        duration_ms: i64::try_from(elapsed.as_millis()).unwrap_or(0),
        safety_flag: None,
    };
    capture(&fact, skills);
    submit(state, fact, assignment, is_ok).await;
}

pub(super) fn session_creation(
    meta: &SessionMeta,
    assignment: Option<&SessionExperimentAssignmentRecord>,
) -> i64 {
    // The legacy experiment fact requires an integer. An unassigned row
    // never goes to that table, and the eval envelope uses NULL if unknown.
    assignment
        .map(|a| a.session_created_at_ms)
        .or(meta.created_at_ms)
        .unwrap_or_default()
}

fn mcp_context(
    state: &AppState,
    meta: &SessionMeta,
    fact: &ExperimentMcpCallFact,
) -> SessionContext {
    let overrides = state.hub.session_experiment_overrides(&meta.id);
    let capability_digest =
        serde_json::to_string(&crate::server::capability_exposure::policy(state, meta))
            .ok()
            .map(|policy| sha256_hex(&policy));
    let mut context =
        SessionContext::from_meta(meta).with_mcp_config(overrides.as_ref(), capability_digest);
    context.envelope.model = (fact.model_bucket != "other").then(|| fact.model_bucket.clone());
    context
}

pub(super) fn capture_mcp(state: &AppState, meta: &SessionMeta, fact: &ExperimentMcpCallFact) {
    if capture::enabled()
        && let Some(observation) = observations::mcp_call(fact, mcp_context(state, meta, fact))
    {
        observation.emit();
    }
}

fn capture_read(
    state: &AppState,
    meta: &SessionMeta,
    fact: &ExperimentMcpCallFact,
    skills: Vec<super::skills_reads::SkillRead>,
    mut emit: impl FnMut(Observation),
) {
    let context = mcp_context(state, meta, fact);
    if let Some(observation) = observations::mcp_call(fact, context.clone()) {
        emit(observation);
    }
    for (index, skill) in skills.into_iter().enumerate() {
        let event_id = (&fact.event_id, index);
        if let Some(mut observation) = Observation::new(
            Family::SkillLoad,
            fact.occurred_at_ms,
            &(&meta.id, event_id),
            context.clone(),
        ) {
            observation.dim("skill_id", skill.id);
            observation.dim("op", skill.op);
            observation.measure("bytes", Some(skill.bytes));
            emit(observation);
        }
    }
}

pub(super) async fn submit(
    state: &AppState,
    fact: ExperimentMcpCallFact,
    assignment: Option<&SessionExperimentAssignmentRecord>,
    expose: bool,
) {
    crate::logs::wait_cache::record_mcp_call(&fact);
    if let Some(store) = &state.store
        && let Some(assignment) = assignment
    {
        let exposure = (expose && assignment.exposure_state == ExposureState::AssignedPending)
            .then(|| ExperimentExposure::from(assignment));
        let _ = capture::submit_experiment(store, fact, exposure).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::experiments::AssignmentSource;

    fn sample_assignment(
        layer: ExperimentLayer,
        arm_id: Option<&str>,
        target_json: &str,
    ) -> SessionExperimentAssignmentRecord {
        SessionExperimentAssignmentRecord {
            agent_no: 1,
            session_id: "sess-1".to_owned(),
            session_created_at_ms: 1,
            experiment_id: "exp-cowboy".to_owned(),
            experiment_revision: 1,
            layer,
            arm_id: arm_id.map(str::to_owned),
            assignment_prob_bps: arm_id.map(|_| 5000),
            assignment_source: AssignmentSource::Randomized,
            exposure_state: ExposureState::AssignedPending,
            ineligible_reason: None,
            resolved_target_json: target_json.to_owned(),
            assigned_at_ms: 1,
        }
    }

    #[tokio::test]
    async fn mcp_call_facts_persist_for_unassigned_sessions_without_blocking() {
        use crate::server::capability_exposure::test_support::Fixture;
        use crate::store::eval_facts::{EvalsMode, capture::EvalCapture};

        let fixture = Fixture::new(Arc::new(super::super::Bridge)).await;
        let state = &fixture.state;
        let meta = fixture.add("unassigned", "codex", false).await;
        let store = state.store.as_ref().unwrap();
        store.set_evals_mode(EvalsMode::Monitor);
        let capture = EvalCapture::new(store.clone(), EvalsMode::Monitor);
        let assignment = resolve_cowboy_mcp_context(state, &meta).await.unwrap();
        assert!(assignment.is_none());
        assert!(meta.created_at_ms.is_some_and(|ms| ms > 0));

        // There is no running collector. A response that waited for the
        // ledger write could not complete until the explicit flush below.
        tokio::time::timeout(
            Duration::from_secs(2),
            record_read(
                state,
                &meta,
                ReadTelemetry {
                    ops: vec!["skills.load".into()],
                    skills: vec![
                        super::super::skills_reads::SkillRead {
                            id: "review",
                            op: "load",
                            bytes: 24,
                        },
                        super::super::skills_reads::SkillRead {
                            id: "review",
                            op: "load",
                            bytes: 24,
                        },
                    ],
                    ..ReadTelemetry::default()
                },
                assignment.as_ref(),
                &serde_json::json!({"state":"ok","value":[]}),
                Duration::from_millis(7),
                |fact, skills| {
                    capture_read(state, &meta, fact, skills, |observation| {
                        let fact = observation.as_fact();
                        assert_eq!(fact.envelope.session_created_at_ms, meta.created_at_ms);
                        if fact.family == Family::McpCall {
                            assert_eq!(fact.dims["inner_op"], "skills.load");
                            assert_eq!(fact.measures["duration_ms"], 7);
                        } else {
                            assert_eq!(fact.dims["skill_id"], "review");
                            assert_eq!(fact.measures["bytes"], 24);
                        }
                        capture.emit_observation(observation);
                    })
                },
            ),
        )
        .await
        .expect("enqueue completes before flush");

        assert_eq!(capture.counts().emitted, 3);
        assert_eq!(store.eval_health_counts(0).await.unwrap().rows, 0);
        capture.flush().await;
        let ledger = store.eval_health_counts(0).await.unwrap();
        assert_eq!(ledger.facts[&Family::McpCall], 1);
        assert_eq!(ledger.facts[&Family::SkillLoad], 2);
        assert_eq!(store.eval_ledger_session_ids().await.unwrap(), [meta.id]);
    }

    #[test]
    fn cowboy_mcp_telemetry_retains_all_assigned_arms_symmetrically() {
        for (arm, target) in [
            ("control", r#"{"cowboy_mcp_profile":"v1_current"}"#),
            ("default", r#"{"cowboy_mcp_profile":"default"}"#),
            ("treatment", r#"{"cowboy_mcp_profile":"v2_compact"}"#),
        ] {
            let assign = sample_assignment(ExperimentLayer::CowboyMcp, Some(arm), target);
            assert!(eligible_cowboy_mcp_assignment(&assign), "{arm}");
        }
        assert!(!eligible_cowboy_mcp_assignment(&sample_assignment(
            ExperimentLayer::CowboyMcp,
            None,
            "{}",
        )));
        assert!(!eligible_cowboy_mcp_assignment(&sample_assignment(
            ExperimentLayer::MatrixMcp,
            Some("treatment"),
            r#"{"surface_id":"direct_v2"}"#,
        )));
    }

    #[test]
    fn session_model_bucket_resolves_normalized_model_from_config_options() {
        use crate::core::{Hub, SessionOrigin, SessionRegistration};
        let hub = Hub::new();
        for (sid, opts) in [
            (
                "s-codex",
                serde_json::json!([{"id": "model", "currentValue": "gpt-6.2-sol"}]),
            ),
            (
                "s-ag",
                serde_json::json!([{"id": "Model Selection", "category": "model", "currentValue": "gemini-4-neon"}]),
            ),
            (
                "s-secret",
                serde_json::json!([{"id": "model", "currentValue": "sk-secret-token"}]),
            ),
        ] {
            hub.create_session(SessionRegistration {
                id: sid.into(),
                provider: "codex".into(),
                provider_account_id: Default::default(),
                provider_version: String::new(),
                provider_generation_digest: String::new(),
                provider_auth_generation: None,
                provider_behavior: None,
                machine_id: "hawk".into(),
                workspace_id: None,
                workspace_name: None,
                workspace_source_path: None,
                execution_binding: None,
                cwd: "/fixture".into(),
                title: String::new(),
                origin: SessionOrigin::Web,
                system: false,
                owner_user_id: Some("owner".into()),
                owner_username: None,
            });
            hub.set_config_options(sid, opts);
        }
        assert_eq!(session_model_bucket(&hub, "s-codex"), "gpt-6.2-sol");
        assert_eq!(session_model_bucket(&hub, "s-ag"), "gemini-4-neon");
        assert_eq!(session_model_bucket(&hub, "s-secret"), "other");
        assert_eq!(session_model_bucket(&hub, "s-missing"), "other");
    }
}
