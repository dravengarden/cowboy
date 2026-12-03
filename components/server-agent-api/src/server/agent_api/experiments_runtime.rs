//! Cowboy MCP runtime experiment helpers: active safety-fence check, session
//! profile lookup, repeat-help tracking, exposure transition, and single-observer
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
    sha256_hex,
};

static SEEN_HELP_TOPICS: LazyLock<parking_lot::Mutex<HashMap<String, HashSet<String>>>> =
    LazyLock::new(|| parking_lot::Mutex::new(HashMap::new()));

/// Check for an active safety fence on `cowboy_mcp` and return the frozen
/// Cowboy MCP profile plus assignment row for `meta`.
pub(super) async fn resolve_cowboy_mcp_context(
    state: &AppState,
    meta: &SessionMeta,
) -> Result<(String, Option<SessionExperimentAssignmentRecord>), &'static str> {
    let mut profile = "v1_current".to_owned();
    let mut assignment = None;
    let Some(store) = state.store.as_ref() else {
        return Ok((profile, assignment));
    };
    if let Ok(fences) = store
        .active_safety_fences_for_session(&meta.id, ExperimentLayer::CowboyMcp)
        .await
        && !fences.is_empty()
    {
        return Err("capability_fenced_safety");
    }
    if let Ok(assignments) = store.list_session_experiment_assignments(&meta.id).await
        && let Some(assign) = assignments
            .into_iter()
            .find(|a| a.layer == ExperimentLayer::CowboyMcp && a.arm_id.is_some())
    {
        if let Ok(target) = serde_json::from_str::<Value>(&assign.resolved_target_json)
            && let Some(p) = target.get("cowboy_mcp_profile").and_then(Value::as_str)
        {
            profile = p.to_owned();
        }
        assignment = Some(assign);
    }
    Ok((profile, assignment))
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
        session_id: meta.id.clone(),
        session_created_at_ms,
        producer_kind: McpProducerKind::ControllerAgentApi,
        event_id,
        subagent_id: meta.subagent_parent_id.as_ref().map(|_| meta.id.clone()),
        occurred_at_ms: now_ms,
        ingested_at_ms: now_ms,
        provider: meta.provider.clone(),
        model_bucket: "other".to_owned(),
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
