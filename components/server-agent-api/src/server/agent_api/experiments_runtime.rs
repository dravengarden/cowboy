//! Cowboy MCP runtime experiment helpers: active safety-fence check, session
//! historical assignment lookup, repeat-help tracking, exposure transition, and single-observer
//! closed-vocabulary `experiment_mcp_call_facts` + OTel emission.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use serde_json::Value;

use crate::core::SessionMeta;
use crate::server::AppState;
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

/// Emit one closed-vocabulary `ControllerAgentApi` fact and mark `assigned_pending -> exposed`.
#[allow(clippy::too_many_arguments)]
pub(super) async fn record_cowboy_read_telemetry(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    ops: Vec<String>,
    help_topic: Option<String>,
    is_paginated: bool,
    assignment: Option<&SessionExperimentAssignmentRecord>,
    value: &Value,
    elapsed: Duration,
) {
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
    let session_created_at_ms = assignment.map_or(0, |a| a.session_created_at_ms);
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
        is_paginated,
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
    crate::logs::wait_cache::record_mcp_call(&fact);
    if let Some(store) = state.store.as_ref()
        && let Some(assign) = assignment
    {
        if is_ok && assign.exposure_state == ExposureState::AssignedPending {
            let _ = store
                .mark_session_assignment_exposed(
                    &assign.session_id,
                    assign.session_created_at_ms,
                    &assign.experiment_id,
                )
                .await;
        }
        let _ = store
            .insert_experiment_mcp_call_facts_batch(std::slice::from_ref(&fact))
            .await;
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
