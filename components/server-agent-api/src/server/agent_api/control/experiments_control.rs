//! Cowboy MCP `control.*` adapter for the `experiments` domain.
//!
//! Enforces `experiments.ai_control_policy`, transitive anti-self-promotion,
//! per-owner isolation, and HMAC-bound pagination cursors.

use super::*;
use crate::store::experiments::{
    CreateProposalInput, ExperimentActorKind, ExperimentSpec, ProposalAction,
};
use serde_json::{Value, json};

/// Check `experiments.ai_control_policy` before admitting any AI experiment write.
pub(super) fn check_ai_write_policy(
    state: &AppState,
    parent: &SessionMeta,
    name: &str,
    input: &Value,
) -> Result<(), &'static str> {
    if !name.starts_with("experiments.") {
        return Ok(());
    }
    let policy = state
        .service_config
        .get(&crate::config::schema::EXPERIMENTS_AI_CONTROL_POLICY);
    if policy != "draft_and_pause" {
        return Err("permission_denied");
    }
    if name == "experiments.create_debug_session" {
        let session = input
            .get("body")
            .and_then(|b| b.get("session"))
            .and_then(Value::as_object)
            .ok_or("invalid_argument")?;
        if session.contains_key("system")
            || session.contains_key("owner_user_id")
            || session.contains_key("origin")
        {
            return Err("invalid_argument");
        }
        let provider = session
            .get("provider")
            .and_then(Value::as_str)
            .unwrap_or(&parent.provider);
        if web::agent_tools::fresh_session_widens(&state.hub, parent, provider) {
            return Err("tools_widening_denied");
        }
    }
    Ok(())
}

fn principal_json(auth: &web::AuthenticatedProductRequest, parent: &SessionMeta) -> String {
    json!({
        "user_id": auth.principal.user_id,
        "username": auth.principal.username,
        "role": format!("{:?}", auth.principal.role).to_lowercase(),
        "agent_session_id": parent.id,
    })
    .to_string()
}

fn query_string(input: &Value, allowed: &[&str]) -> Result<String, ActionError> {
    let Some(query) = input.get("query") else {
        return Ok(String::new());
    };
    only_keys(query, allowed).map_err(ActionError::validation)?;
    let map = query.as_object().ok_or("invalid_argument")?;
    let mut encoded = url::form_urlencoded::Serializer::new(String::new());
    let mut any = false;
    for (k, v) in map {
        if v.is_null() {
            continue;
        }
        let raw = match v {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            Value::Bool(b) => b.to_string(),
            _ => {
                return Err(ActionError::argument(
                    "query values must be strings, numbers or booleans",
                ));
            }
        };
        encoded.append_pair(k, &raw);
        any = true;
    }
    Ok(if any {
        format!("?{}", encoded.finish())
    } else {
        String::new()
    })
}

fn clean_id(input: &Value, key: &str) -> Result<String, ActionError> {
    let raw = input
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or_else(|| {
            ActionError::argument(format!(
                "{key} must be a non-empty ID string of at most 128 bytes"
            ))
        })?;
    if raw.contains('/') || raw.contains("..") || raw.contains('?') || raw.contains('#') {
        return Err(ActionError::argument(format!(
            "{key} must not contain /, .., ? or #"
        )));
    }
    Ok(raw.to_owned())
}

async fn run_get(
    router: Router<()>,
    uri: String,
    auth: &web::AuthenticatedProductRequest,
) -> Result<Value, String> {
    let req = Request::builder()
        .method("GET")
        .uri(uri)
        .extension(auth.clone())
        .body(Body::empty())
        .map_err(|_| "invalid_argument")?;
    let resp = router.oneshot(req).await.map_err(|_| "unavailable")?;
    response_value(resp, false).await
}

async fn dispatch_read(
    state: &Arc<AppState>,
    name: &str,
    input: &Value,
    auth: &web::AuthenticatedProductRequest,
) -> Result<Value, String> {
    match name {
        "experiments.list" => {
            only_keys(input, &["query"])?;
            let qs = query_string(input, &["state", "layer", "limit", "cursor"])?;
            let router = Router::new()
                .route("/api/experiments", get(web::experiments_api::list))
                .with_state(Arc::clone(state));
            run_get(router, format!("/api/experiments{qs}"), auth).await
        }
        "experiments.read" => {
            only_keys(input, &["experiment_id", "query"])?;
            let id = clean_id(input, "experiment_id")?;
            let qs = query_string(input, &["revision"])?;
            let router = Router::new()
                .route("/api/experiments/{id}", get(web::experiments_api::show))
                .with_state(Arc::clone(state));
            run_get(router, format!("/api/experiments/{id}{qs}"), auth).await
        }
        "experiments.metrics" => {
            only_keys(input, &["experiment_id", "query"])?;
            let id = clean_id(input, "experiment_id")?;
            let qs = query_string(input, &["mode", "provider"])?;
            let router = Router::new()
                .route(
                    "/api/experiments/{id}/metrics",
                    get(web::experiments_api::metrics),
                )
                .with_state(Arc::clone(state));
            run_get(router, format!("/api/experiments/{id}/metrics{qs}"), auth).await
        }
        "experiments.assignments" => {
            only_keys(input, &["experiment_id", "query"])?;
            let id = clean_id(input, "experiment_id")?;
            let qs = query_string(input, &["arm", "source", "limit", "cursor"])?;
            let router = Router::new()
                .route(
                    "/api/experiments/{id}/assignments",
                    get(web::experiments_api::assignments),
                )
                .with_state(Arc::clone(state));
            run_get(
                router,
                format!("/api/experiments/{id}/assignments{qs}"),
                auth,
            )
            .await
        }
        "experiments.proposals" => {
            only_keys(input, &["query"])?;
            let qs = query_string(input, &["experiment_id", "state"])?;
            let router = Router::new()
                .route(
                    "/api/experiments/proposals",
                    get(web::experiments_api::proposals),
                )
                .with_state(Arc::clone(state));
            run_get(router, format!("/api/experiments/proposals{qs}"), auth).await
        }
        "experiments.session_assignments" => {
            only_keys(input, &["session_id"])?;
            let session_id = clean_id(input, "session_id")?;
            let router = Router::new()
                .route(
                    "/api/sessions/{id}/experiments",
                    get(web::experiments_api::session_assignments),
                )
                .with_state(Arc::clone(state));
            run_get(
                router,
                format!("/api/sessions/{session_id}/experiments"),
                auth,
            )
            .await
        }
        _ => Err("unknown_operation".into()),
    }
}

async fn handle_create(
    state: &AppState,
    parent: &SessionMeta,
    input: &Value,
    operation: Option<&str>,
    auth: &web::AuthenticatedProductRequest,
) -> Result<Value, String> {
    only_keys(input, &["body"])?;
    let body = input
        .get("body")
        .and_then(Value::as_object)
        .ok_or("invalid_argument")?;
    let exp_spec: ExperimentSpec = serde_json::from_value(
        body.get("spec").cloned().ok_or("invalid_argument")?,
    )
    .map_err(|e| {
        format!(
            "invalid_experiment_spec: {}",
            String::from(ActionError::from(e)).trim_start_matches("invalid_argument: ")
        )
    })?;
    let reason = body
        .get("reason")
        .and_then(Value::as_str)
        .filter(|r| !r.trim().is_empty())
        .unwrap_or("created draft via agent MCP");
    let store = state.store.as_ref().ok_or("unavailable")?;
    let floors = web::experiments_api::policy_floors_from_config(&state.service_config);
    let created = store
        .create_experiment(
            &auth.principal.user_id,
            &exp_spec,
            floors,
            ExperimentActorKind::AgentMcp,
            Some(&parent.id),
            &principal_json(auth, parent),
            operation,
            reason,
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "committed", "experiment": created }))
}

async fn handle_update_draft(
    state: &AppState,
    parent: &SessionMeta,
    input: &Value,
    operation: Option<&str>,
    auth: &web::AuthenticatedProductRequest,
) -> Result<Value, String> {
    only_keys(input, &["experiment_id", "body"])?;
    let experiment_id = clean_id(input, "experiment_id")?;
    let body = input
        .get("body")
        .and_then(Value::as_object)
        .ok_or("invalid_argument")?;
    let expected_revision = body
        .get("expected_revision")
        .and_then(Value::as_i64)
        .ok_or("invalid_argument")?;
    let exp_spec: ExperimentSpec = serde_json::from_value(
        body.get("spec").cloned().ok_or("invalid_argument")?,
    )
    .map_err(|e| {
        format!(
            "invalid_experiment_spec: {}",
            String::from(ActionError::from(e)).trim_start_matches("invalid_argument: ")
        )
    })?;
    if exp_spec.id != experiment_id {
        return Err("invalid_argument".into());
    }
    let reason = body
        .get("reason")
        .and_then(Value::as_str)
        .filter(|r| !r.trim().is_empty())
        .unwrap_or("updated draft via agent MCP");
    let store = state.store.as_ref().ok_or("unavailable")?;
    let floors = web::experiments_api::policy_floors_from_config(&state.service_config);
    let updated = store
        .update_experiment_draft(
            &auth.principal.user_id,
            expected_revision,
            &exp_spec,
            floors,
            ExperimentActorKind::AgentMcp,
            Some(&parent.id),
            &principal_json(auth, parent),
            operation,
            reason,
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "committed", "experiment": updated }))
}

async fn handle_propose_transition(
    state: &AppState,
    parent: &SessionMeta,
    input: &Value,
    auth: &web::AuthenticatedProductRequest,
) -> Result<Value, String> {
    only_keys(input, &["experiment_id", "body"])?;
    let experiment_id = clean_id(input, "experiment_id")?;
    let body = input
        .get("body")
        .and_then(Value::as_object)
        .ok_or("invalid_argument")?;
    let expected_revision = body
        .get("expected_revision")
        .and_then(Value::as_i64)
        .ok_or("invalid_argument")?;
    let action_raw = body
        .get("action")
        .and_then(Value::as_str)
        .ok_or("invalid_argument")?;
    let action = ProposalAction::parse(action_raw).map_err(|_| "invalid_argument: action must be start, resume, set_weights, conclude or clear_safety_fence")?;
    let reason = body
        .get("reason")
        .and_then(Value::as_str)
        .filter(|r| !r.trim().is_empty())
        .unwrap_or("transition proposed via agent MCP");
    let store = state.store.as_ref().ok_or("unavailable")?;
    let exp = store
        .get_experiment(&auth.principal.user_id, &experiment_id)
        .await
        .map_err(|_| "unavailable")?
        .ok_or("not_found")?;
    let lineage = web::experiments_api::resolve_lineage_session_ids(&state.hub, &parent.id)
        .map_err(|_| "self_promotion_denied")?;
    if store
        .any_session_enrolled_in_layer(&lineage, exp.layer)
        .await
        .map_err(|_| "unavailable")?
    {
        return Err("self_promotion_denied".into());
    }
    if exp.revision != expected_revision {
        return Err("revision_conflict".into());
    }
    let proposal = store
        .create_experiment_proposal(&CreateProposalInput {
            proposal_id: cowboy::model::short_id::mint_s("prop"),
            experiment_id: exp.id.clone(),
            owner_user_id: auth.principal.user_id.clone(),
            expected_revision,
            spec_sha256: exp.spec_sha256.clone(),
            transition_action: action,
            payload_json: json!({
                "reason": reason,
                "winner_arm": body.get("winner_arm").and_then(Value::as_str),
            })
            .to_string(),
            proposer_kind: ExperimentActorKind::AgentMcp,
            proposer_session_id: Some(parent.id.clone()),
            origin_principal_json: principal_json(auth, parent),
        })
        .await
        .map_err(|e| e.to_string())?;
    Ok(json!({
        "status": "pending_human_approval",
        "proposal": proposal,
        "note": "Live traffic transitions require explicit human operator approval via Settings -> Experiments or `cowboy experiments approve`.",
    }))
}

async fn handle_pause(
    state: &AppState,
    parent: &SessionMeta,
    input: &Value,
    operation: Option<&str>,
    auth: &web::AuthenticatedProductRequest,
) -> Result<Value, String> {
    only_keys(input, &["experiment_id", "body"])?;
    let experiment_id = clean_id(input, "experiment_id")?;
    let reason = input
        .get("body")
        .and_then(|b| b.get("reason"))
        .and_then(Value::as_str)
        .filter(|r| !r.trim().is_empty())
        .unwrap_or("paused via agent MCP");
    let expected_revision = input
        .get("body")
        .and_then(|b| b.get("expected_revision"))
        .and_then(Value::as_i64);
    let store = state.store.as_ref().ok_or("unavailable")?;
    let paused = store
        .pause_experiment(
            &auth.principal.user_id,
            &experiment_id,
            expected_revision,
            ExperimentActorKind::AgentMcp,
            Some(&parent.id),
            &principal_json(auth, parent),
            operation,
            reason,
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(json!({ "status": "committed", "experiment": paused }))
}

async fn handle_create_debug_session(
    state: &Arc<AppState>,
    input: &Value,
    auth: &web::AuthenticatedProductRequest,
) -> Result<Value, String> {
    only_keys(input, &["experiment_id", "body"])?;
    let experiment_id = clean_id(input, "experiment_id")?;
    let mut body = input
        .get("body")
        .and_then(Value::as_object)
        .ok_or("invalid_argument")?
        .clone();
    let arm = body
        .get("arm")
        .and_then(Value::as_str)
        .filter(|a| !a.trim().is_empty())
        .ok_or("invalid_argument")?
        .to_owned();
    let session_obj = body
        .get_mut("session")
        .and_then(Value::as_object_mut)
        .ok_or("invalid_argument")?;
    if session_obj.contains_key("system")
        || session_obj.contains_key("owner_user_id")
        || session_obj.contains_key("origin")
    {
        return Err("invalid_argument".into());
    }
    session_obj.insert("origin".into(), json!("web"));
    let payload = json!({ "arm": arm, "session": Value::Object(session_obj.clone()) });
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/experiments/{experiment_id}/debug-session"))
        .header("content-type", "application/json")
        .extension(auth.clone())
        .body(Body::from(payload.to_string()))
        .map_err(|_| "invalid_argument")?;
    let router = Router::new()
        .route(
            "/api/experiments/{id}/debug-session",
            post(web::experiments_api::create_debug_session),
        )
        .with_state(Arc::clone(state));
    let resp = router.oneshot(req).await.map_err(|_| "unavailable")?;
    response_value(resp, true).await
}

pub(super) async fn dispatch(
    state: &Arc<AppState>,
    parent: &SessionMeta,
    name: &str,
    input: Value,
    operation: Option<&str>,
    auth: &web::AuthenticatedProductRequest,
) -> Result<Value, String> {
    let spec = catalog::find(name).ok_or("unknown_operation")?;
    if !spec.write {
        return dispatch_read(state, name, &input, auth).await;
    }
    check_ai_write_policy(state, parent, name, &input)?;
    match name {
        "experiments.create" => handle_create(state, parent, &input, operation, auth).await,
        "experiments.update_draft" => {
            handle_update_draft(state, parent, &input, operation, auth).await
        }
        "experiments.propose_transition" => {
            handle_propose_transition(state, parent, &input, auth).await
        }
        "experiments.pause" => handle_pause(state, parent, &input, operation, auth).await,
        "experiments.create_debug_session" => {
            handle_create_debug_session(state, &input, auth).await
        }
        _ => Err("unknown_operation".into()),
    }
}
