//! Authenticated HTTP routes and shared service operations for Cowboy Automations
//! (`docs/automations.md` §4-6).
//!
//! All approval-sensitive operations (`approve`, `reject`, `resume`, `archive`)
//! require an interactive browser cookie session (`auth::require_interactive_browser`)
//! plus a single-use action-bound challenge token verified atomically in SQL.

use std::collections::BTreeMap;
use std::sync::Arc;

use axum::Json;
use axum::extract::{Extension, Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};

use super::super::{AppState, AuthenticatedProductRequest};
use super::{
    ServicePolicy, auth, broadcast_run_seen, check_trusted_unattended_placement, engine, now_ms,
};
use crate::automations::schedule::compute_next_slot;
use crate::automations::spec::{AutomationSpecV1, ExecutionProfile};
use crate::automations::{
    MAX_CONTEXT_BUNDLE_BYTES, MAX_CONTEXT_FILES, MAX_PROMPT_FILE_BYTES, sha256_prefixed,
    valid_relative_artifact_path,
};
use crate::store::automations::{
    AdmitManualRunInput, AdmitRunOutcome, AutomationRecord, AutomationRevisionRecord,
    AutomationRunRecord, ChallengeAction, ConsumeChallengeInput, CreateChallengeInput,
    StageRevisionInput, StageRevisionResult,
};
use crate::web_push::endpoint_sha256;

#[derive(Deserialize)]
pub struct ListQuery {
    #[serde(default)]
    pub include_archived: bool,
}

#[derive(Deserialize)]
pub struct LimitQuery {
    #[serde(default = "default_limit")]
    pub limit: i64,
}

fn default_limit() -> i64 {
    25
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StageRequest {
    pub operation_id: String,
    #[serde(default)]
    pub slug: Option<String>,
    pub spec: AutomationSpecV1,
    pub prompt_text: String,
    #[serde(default)]
    pub files: BTreeMap<String, String>,
    #[serde(default)]
    pub pinned_files: BTreeMap<String, String>,
    #[serde(default)]
    pub definition_digest: Option<String>,
    #[serde(default)]
    pub context_tree_digest: Option<String>,
    #[serde(default)]
    pub canonical_config_json: Option<String>,
    #[serde(default)]
    pub bundle_bytes: Option<usize>,
    #[serde(default)]
    pub runtime_machine_id: Option<String>,
    #[serde(default)]
    pub workspace_id: Option<String>,
    #[serde(default)]
    pub workspace_canonical_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChallengeRequest {
    pub action: String,
    #[serde(default)]
    pub revision_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConsumeChallengeRequest {
    pub challenge_id: String,
    pub token: String,
    #[serde(default)]
    pub revision_id: Option<String>,
    #[serde(default)]
    pub definition_digest: Option<String>,
    #[serde(default)]
    pub context_tree_digest: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationRequest {
    pub operation_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PushPrefsRequest {
    pub endpoint: String,
    #[serde(default = "default_true")]
    pub completed: bool,
    #[serde(default = "default_true")]
    pub needs_attention: bool,
    #[serde(default = "default_true")]
    pub failed: bool,
    #[serde(default = "default_v2")]
    pub max_payload_version: i64,
}

fn default_true() -> bool {
    true
}

fn default_v2() -> i64 {
    2
}

fn json_error(status: StatusCode, code: &str, message: impl Into<String>) -> Response {
    (
        status,
        Json(json!({ "error": { "code": code, "message": message.into() } })),
    )
        .into_response()
}

pub async fn list(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Query(query): Query<ListQuery>,
) -> Response {
    let Some(store) = state.store.as_ref() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable",
        );
    };
    let policy = ServicePolicy::from_state(&state);
    match store
        .list_automations(&auth.principal.user_id, query.include_archived)
        .await
    {
        Ok(automations) => Json(json!({
            "enabled": policy.enabled,
            "colocated_trusted_unattended_enabled": state.allow_colocated_trusted_unattended,
            "automations": automations,
        }))
        .into_response(),
        Err(err) => json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "store_error",
            err.to_string(),
        ),
    }
}

pub async fn triage(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Query(query): Query<LimitQuery>,
) -> Response {
    let Some(store) = state.store.as_ref() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable",
        );
    };
    match store
        .list_automation_triage_runs(&auth.principal.user_id, query.limit)
        .await
    {
        Ok(items) => Json(json!({ "items": items, "unread_count": items.len() })).into_response(),
        Err(err) => json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "store_error",
            err.to_string(),
        ),
    }
}

pub async fn get(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Path(id_or_slug): Path<String>,
) -> Response {
    let Some(store) = state.store.as_ref() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable",
        );
    };
    let Ok(Some(auto)) = store
        .get_automation(&auth.principal.user_id, &id_or_slug)
        .await
    else {
        return json_error(StatusCode::NOT_FOUND, "not_found", "Automation not found");
    };
    let active_revision = match auto.active_revision_id.as_deref() {
        Some(id) => store.get_automation_revision(id).await.ok().flatten(),
        None => None,
    };
    let pending_revision = match auto.pending_revision_id.as_deref() {
        Some(id) => store.get_automation_revision(id).await.ok().flatten(),
        None => None,
    };
    let runs = store
        .list_automation_runs(&auto.id, 20)
        .await
        .unwrap_or_default();
    Json(json!({
        "automation": auto,
        "active_revision": active_revision,
        "pending_revision": pending_revision,
        "recent_runs": runs,
        "colocated_trusted_unattended_enabled": state.allow_colocated_trusted_unattended,
    }))
    .into_response()
}

pub async fn stage(
    State(state): State<Arc<AppState>>,
    Extension(auth_req): Extension<AuthenticatedProductRequest>,
    Path(id_or_slug): Path<String>,
    Json(req): Json<StageRequest>,
) -> Response {
    if let Err(code) = auth::require_mutable_principal(&auth_req) {
        return json_error(
            StatusCode::FORBIDDEN,
            code,
            "Viewer role cannot stage automations",
        );
    }
    match stage_inner(&state, &auth_req.principal.user_id, &id_or_slug, req, None).await {
        Ok(result) => Json(json!({
            "automation_id": result.automation.id,
            "slug": result.automation.slug,
            "revision_id": result.revision.id,
            "revision_seq": result.revision.revision_seq,
            "approval_status": result.revision.approval_status,
            "definition_digest": result.revision.definition_digest,
            "context_tree_digest": result.revision.context_tree_digest,
            "replayed": result.replayed,
            "automation": result.automation,
            "revision": result.revision,
        }))
        .into_response(),
        Err((status, code, msg)) => json_error(status, code, msg),
    }
}

struct PreparedStageBundle {
    canonical_config_json: String,
    def_digest: String,
    tree_digest: String,
    bundle_bytes: usize,
    context_files_json: String,
    pinned_files_json: String,
}

fn validate_and_hash_stage_bundle(
    req: &StageRequest,
    policy: &ServicePolicy,
) -> Result<PreparedStageBundle, (StatusCode, &'static str, String)> {
    let diags = req.spec.validate(policy.validation_policy());
    if !diags.is_empty() {
        let msg = diags
            .iter()
            .map(|d| format!("{}: {} ({})", d.key, d.message, d.code))
            .collect::<Vec<_>>()
            .join("; ");
        return Err((StatusCode::BAD_REQUEST, "invalid_automation_spec", msg));
    }
    if req.prompt_text.len() > MAX_PROMPT_FILE_BYTES || req.prompt_text.contains('\0') {
        return Err((
            StatusCode::BAD_REQUEST,
            "invalid_prompt",
            "Prompt exceeds limit or contains NUL".into(),
        ));
    }
    if req.files.len() > MAX_CONTEXT_FILES {
        return Err((
            StatusCode::BAD_REQUEST,
            "bundle_too_many_files",
            "Context bundle exceeds file cap".into(),
        ));
    }
    let mut bundle_bytes: usize = 0;
    let mut computed_pins = BTreeMap::new();
    for (rel, content) in &req.files {
        if !valid_relative_artifact_path(rel) || content.contains('\0') {
            return Err((
                StatusCode::BAD_REQUEST,
                "invalid_context_file",
                format!("Invalid context file `{rel}`"),
            ));
        }
        bundle_bytes = bundle_bytes.saturating_add(content.len());
        if bundle_bytes > MAX_CONTEXT_BUNDLE_BYTES {
            return Err((
                StatusCode::BAD_REQUEST,
                "bundle_too_large",
                "Context bundle exceeds 512 KiB".into(),
            ));
        }
        computed_pins.insert(rel.clone(), sha256_prefixed(content.as_bytes()));
    }
    let canonical_config_json = serde_json::to_string(&req.spec)
        .map_err(|e| (StatusCode::BAD_REQUEST, "invalid_spec", e.to_string()))?;
    let def_digest = sha256_prefixed(canonical_config_json.as_bytes());
    let tree_manifest = serde_json::to_string(&computed_pins).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "digest_error",
            e.to_string(),
        )
    })?;
    let tree_digest = sha256_prefixed(tree_manifest.as_bytes());
    let context_files_json = serde_json::to_string(&req.files)
        .map_err(|e| (StatusCode::BAD_REQUEST, "invalid_files", e.to_string()))?;
    let pinned_files_json = serde_json::to_string(&computed_pins)
        .map_err(|e| (StatusCode::BAD_REQUEST, "invalid_pins", e.to_string()))?;
    Ok(PreparedStageBundle {
        canonical_config_json,
        def_digest,
        tree_digest,
        bundle_bytes,
        context_files_json,
        pinned_files_json,
    })
}

/// Shared staging logic invoked by both HTTP `POST /api/automations/{id}/stage`
/// and Cowboy MCP `automations.stage` (never auto-approves).
pub async fn stage_inner(
    state: &AppState,
    owner_user_id: &str,
    id_or_slug: &str,
    req: StageRequest,
    staged_by_session_id: Option<String>,
) -> Result<StageRevisionResult, (StatusCode, &'static str, String)> {
    let Some(store) = state.store.as_ref() else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable".into(),
        ));
    };
    if req.operation_id.is_empty() || req.operation_id.len() > 128 {
        return Err((
            StatusCode::BAD_REQUEST,
            "invalid_operation_id",
            "operation_id is required".into(),
        ));
    }
    let policy = ServicePolicy::from_state(state);
    let prepared = validate_and_hash_stage_bundle(&req, &policy)?;

    let exec_machine = req.spec.target.machine.clone();
    let runtime_machine = req
        .runtime_machine_id
        .unwrap_or_else(|| exec_machine.clone());
    if req.spec.agent.execution_profile == ExecutionProfile::TrustedUnattended
        && let Err(code) =
            check_trusted_unattended_placement(state, &exec_machine, &runtime_machine)
    {
        return Err((
            StatusCode::FORBIDDEN,
            code,
            "Colocated trusted_unattended requires host flag --allow-colocated-trusted-unattended"
                .into(),
        ));
    }
    let exec_fp = auth::machine_fingerprint(state, &exec_machine)
        .await
        .unwrap_or_default();
    let runtime_fp = auth::machine_fingerprint(state, &runtime_machine)
        .await
        .unwrap_or_default();

    let existing_id = store
        .get_automation(owner_user_id, id_or_slug)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "store_error",
                e.to_string(),
            )
        })?
        .map(|a| a.id);

    let request_hash = sha256_prefixed(
        format!(
            "{id_or_slug}:{}:{}:{exec_machine}:{runtime_machine}",
            prepared.def_digest, prepared.tree_digest
        )
        .as_bytes(),
    );

    store
        .stage_automation_revision(&StageRevisionInput {
            owner_user_id: owner_user_id.to_owned(),
            operation_id: req.operation_id,
            request_hash,
            existing_automation_id: existing_id,
            slug: req.spec.slug.clone(),
            title: req.spec.title.clone(),
            description: req.spec.description.clone(),
            definition_digest: prepared.def_digest,
            context_tree_digest: prepared.tree_digest,
            bundle_bytes: i64::try_from(
                prepared
                    .bundle_bytes
                    .max(prepared.canonical_config_json.len()),
            )
            .unwrap_or(i64::MAX),
            canonical_config_json: prepared.canonical_config_json,
            prompt_text: req.prompt_text,
            context_files_json: prepared.context_files_json,
            pinned_files_json: prepared.pinned_files_json,
            execution_machine_id: exec_machine,
            execution_machine_fingerprint: exec_fp,
            runtime_machine_id: runtime_machine,
            runtime_machine_fingerprint: runtime_fp,
            workspace_id: req.workspace_id.unwrap_or_default(),
            workspace_canonical_path: req.workspace_canonical_path.unwrap_or_default(),
            pinned_runtime_id: req.spec.preflight.as_ref().map(|p| p.runtime.clone()),
            pinned_exec_sha256: None,
            execution_profile: req.spec.agent.execution_profile.as_str().to_owned(),
            provider_id: req.spec.agent.provider.clone(),
            provider_account_id: req.spec.agent.account.clone(),
            staged_by_session_id,
            max_automations_per_owner: policy.max_automations_per_owner,
            max_pending_revisions_per_automation: policy.max_pending_revisions_per_automation,
            max_revision_storage_bytes_per_owner: policy.max_revision_storage_bytes_per_owner,
            now_ms: now_ms(),
        })
        .await
        .map_err(map_store_err)
}

pub async fn create_challenge(
    State(state): State<Arc<AppState>>,
    Extension(auth_req): Extension<AuthenticatedProductRequest>,
    Path(id_or_slug): Path<String>,
    Json(req): Json<ChallengeRequest>,
) -> Response {
    if let Err(code) = auth::require_mutable_principal(&auth_req) {
        return json_error(StatusCode::FORBIDDEN, code, "Permission denied");
    }
    let Some(store) = state.store.as_ref() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable",
        );
    };
    let Ok(action) = ChallengeAction::parse(&req.action) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_action",
            "Unknown challenge action",
        );
    };
    let Ok(Some(auto)) = store
        .get_automation(&auth_req.principal.user_id, &id_or_slug)
        .await
    else {
        return json_error(StatusCode::NOT_FOUND, "not_found", "Automation not found");
    };
    let (revision_id, expected_def, expected_tree) = match action {
        ChallengeAction::Approve | ChallengeAction::Reject => {
            let Some(rev_id) = req.revision_id.or(auto.pending_revision_id.clone()) else {
                return json_error(
                    StatusCode::CONFLICT,
                    "no_pending_revision",
                    "No pending revision to review",
                );
            };
            let Ok(Some(rev)) = store.get_automation_revision(&rev_id).await else {
                return json_error(
                    StatusCode::NOT_FOUND,
                    "revision_not_found",
                    "Revision not found",
                );
            };
            if rev.automation_id != auto.id {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "revision_mismatch",
                    "Revision does not belong to automation",
                );
            }
            (
                Some(rev.id),
                Some(rev.definition_digest),
                Some(rev.context_tree_digest),
            )
        }
        ChallengeAction::ResumeCircuit | ChallengeAction::Archive => (None, None, None),
    };
    let Ok((token, token_sha256)) = auth::mint_challenge_token() else {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "rng_error",
            "Failed to mint challenge token",
        );
    };
    let now = now_ms();
    let expires_at_ms = now.saturating_add(auth::CHALLENGE_TTL_MS);
    match store
        .create_automation_approval_challenge(&CreateChallengeInput {
            automation_id: auto.id.clone(),
            owner_user_id: auth_req.principal.user_id.clone(),
            action,
            revision_id,
            expected_definition_digest: expected_def,
            expected_context_tree_digest: expected_tree,
            token_sha256,
            expires_at_ms,
            now_ms: now,
        })
        .await
    {
        Ok(challenge) => {
            let approval_url = auth::build_approval_url(
                state.public_origins.as_ref(),
                &auto.id,
                &challenge.challenge_id,
                &token,
                action.as_str(),
            );
            Json(json!({
                "challenge_id": challenge.challenge_id,
                "automation_id": auto.id,
                "action": action,
                "revision_id": challenge.revision_id,
                "expected_definition_digest": challenge.expected_definition_digest,
                "expected_context_tree_digest": challenge.expected_context_tree_digest,
                "token": token,
                "approval_url": approval_url,
                "expires_at_ms": expires_at_ms,
            }))
            .into_response()
        }
        Err(err) => json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "store_error",
            err.to_string(),
        ),
    }
}

pub async fn approve(
    state: State<Arc<AppState>>,
    auth_req: Extension<AuthenticatedProductRequest>,
    path: Path<String>,
    body: Json<ConsumeChallengeRequest>,
) -> Response {
    consume_browser_action(state, auth_req, path, body, ChallengeAction::Approve).await
}

pub async fn reject(
    state: State<Arc<AppState>>,
    auth_req: Extension<AuthenticatedProductRequest>,
    path: Path<String>,
    body: Json<ConsumeChallengeRequest>,
) -> Response {
    consume_browser_action(state, auth_req, path, body, ChallengeAction::Reject).await
}

pub async fn resume(
    state: State<Arc<AppState>>,
    auth_req: Extension<AuthenticatedProductRequest>,
    path: Path<String>,
    body: Json<ConsumeChallengeRequest>,
) -> Response {
    consume_browser_action(state, auth_req, path, body, ChallengeAction::ResumeCircuit).await
}

pub async fn archive(
    state: State<Arc<AppState>>,
    auth_req: Extension<AuthenticatedProductRequest>,
    path: Path<String>,
    body: Json<ConsumeChallengeRequest>,
) -> Response {
    consume_browser_action(state, auth_req, path, body, ChallengeAction::Archive).await
}

async fn consume_browser_action(
    State(state): State<Arc<AppState>>,
    Extension(auth_req): Extension<AuthenticatedProductRequest>,
    Path(id_or_slug): Path<String>,
    Json(req): Json<ConsumeChallengeRequest>,
    action: ChallengeAction,
) -> Response {
    if let Err(code) = auth::require_interactive_browser(&auth_req) {
        return json_error(
            StatusCode::FORBIDDEN,
            code,
            "Human interactive browser session is required to approve, reject, resume, or archive an Automation",
        );
    }
    let Some(store) = state.store.as_ref() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable",
        );
    };
    let Ok(Some(auto)) = store
        .get_automation(&auth_req.principal.user_id, &id_or_slug)
        .await
    else {
        return json_error(StatusCode::NOT_FOUND, "not_found", "Automation not found");
    };
    let now = now_ms();
    let (next_slot, next_due) = match action {
        ChallengeAction::Approve | ChallengeAction::ResumeCircuit => {
            let target_rev_id =
                req.revision_id
                    .as_deref()
                    .or(if action == ChallengeAction::Approve {
                        auto.pending_revision_id.as_deref()
                    } else {
                        auto.active_revision_id.as_deref()
                    });
            compute_initial_schedule(store, &auto, target_rev_id, now).await
        }
        ChallengeAction::Reject | ChallengeAction::Archive => (None, None),
    };
    match store
        .consume_automation_approval_challenge(&ConsumeChallengeInput {
            challenge_id: req.challenge_id,
            token_sha256: auth::hash_token(&req.token),
            owner_user_id: auth_req.principal.user_id.clone(),
            action,
            expected_revision_id: req.revision_id,
            expected_definition_digest: req.definition_digest,
            expected_context_tree_digest: req.context_tree_digest,
            next_slot_at_ms: next_slot,
            next_due_at_ms: next_due,
            now_ms: now,
        })
        .await
    {
        Ok(updated) => {
            state.automations.wake();
            Json(json!({ "automation": updated })).into_response()
        }
        Err(err) => {
            let (status, code, msg) = map_store_err(err);
            json_error(status, code, msg)
        }
    }
}

async fn compute_initial_schedule(
    store: &crate::store::Store,
    auto: &AutomationRecord,
    rev_id: Option<&str>,
    now: i64,
) -> (Option<i64>, Option<i64>) {
    let Some(rev_id) = rev_id else {
        return (None, None);
    };
    let Ok(Some(rev)) = store.get_automation_revision(rev_id).await else {
        return (None, None);
    };
    let Ok(spec) = serde_json::from_str::<AutomationSpecV1>(&rev.canonical_config_json) else {
        return (None, None);
    };
    let anchor = auto.schedule_anchor_ms.unwrap_or(now);
    match compute_next_slot(
        &auto.id,
        &spec.trigger,
        anchor,
        auto.last_scheduled_slot_ms,
        now,
    ) {
        Ok(Some(slot)) => (Some(slot.nominal_slot_ms), Some(slot.due_at_ms)),
        _ => (None, None),
    }
}

pub async fn pause(
    State(state): State<Arc<AppState>>,
    Extension(auth_req): Extension<AuthenticatedProductRequest>,
    Path(id_or_slug): Path<String>,
    Json(req): Json<OperationRequest>,
) -> Response {
    if let Err(code) = auth::require_mutable_principal(&auth_req) {
        return json_error(StatusCode::FORBIDDEN, code, "Permission denied");
    }
    match pause_inner(&state, &auth_req.principal.user_id, &id_or_slug, &req.operation_id).await {
        Ok((automation, replayed)) => {
            Json(json!({ "automation_id": automation.id, "replayed": replayed, "automation": automation })).into_response()
        }
        Err((status, code, msg)) => json_error(status, code, msg),
    }
}

pub async fn pause_inner(
    state: &AppState,
    owner_user_id: &str,
    id_or_slug: &str,
    operation_id: &str,
) -> Result<(AutomationRecord, bool), (StatusCode, &'static str, String)> {
    let Some(store) = state.store.as_ref() else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable".into(),
        ));
    };
    let auto = store
        .get_automation(owner_user_id, id_or_slug)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "store_error",
                e.to_string(),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                "not_found",
                "Automation not found".into(),
            )
        })?;
    let request_hash = sha256_prefixed(format!("pause:{}", auto.id).as_bytes());
    store
        .pause_automation(
            owner_user_id,
            &auto.id,
            operation_id,
            &request_hash,
            now_ms(),
        )
        .await
        .map_err(map_store_err)
}

pub async fn run_now(
    State(state): State<Arc<AppState>>,
    Extension(auth_req): Extension<AuthenticatedProductRequest>,
    Path(id_or_slug): Path<String>,
    Json(req): Json<OperationRequest>,
) -> Response {
    if let Err(code) = auth::require_mutable_principal(&auth_req) {
        return json_error(StatusCode::FORBIDDEN, code, "Permission denied");
    }
    match run_now_inner(
        &state,
        &auth_req.principal.user_id,
        &id_or_slug,
        &req.operation_id,
        None,
    )
    .await
    {
        Ok(value) => Json(value).into_response(),
        Err((status, code, msg)) => json_error(status, code, msg),
    }
}

/// Shared manual `run_now` admission. When `require_machine` is `Some(machine_id)`
/// (used by Cowboy MCP), enforces same-Machine execution boundary.
pub async fn run_now_inner(
    state: &Arc<AppState>,
    owner_user_id: &str,
    id_or_slug: &str,
    operation_id: &str,
    require_machine: Option<&str>,
) -> Result<Value, (StatusCode, &'static str, String)> {
    let Some(store) = state.store.as_ref() else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable".into(),
        ));
    };
    let policy = ServicePolicy::from_state(state);
    if !policy.enabled {
        return Err((
            StatusCode::CONFLICT,
            "automations_disabled",
            "Automations are disabled in Service config".into(),
        ));
    }
    let auto = store
        .get_automation(owner_user_id, id_or_slug)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "store_error",
                e.to_string(),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                "not_found",
                "Automation not found".into(),
            )
        })?;
    let rev_id = auto.active_revision_id.as_deref().ok_or_else(|| {
        (
            StatusCode::CONFLICT,
            "no_active_revision",
            "Automation has no approved revision".into(),
        )
    })?;
    let revision: AutomationRevisionRecord = store
        .get_automation_revision(rev_id)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "store_error",
                e.to_string(),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                "revision_not_found",
                "Active revision not found".into(),
            )
        })?;
    if let Some(caller_machine) = require_machine
        && revision.execution_machine_id != caller_machine
    {
        return Err((
            StatusCode::FORBIDDEN,
            "cross_machine_run_now_forbidden",
            "MCP run_now is restricted to Automations targeting the same Machine".into(),
        ));
    }
    let spec: AutomationSpecV1 =
        serde_json::from_str(&revision.canonical_config_json).map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "invalid_spec",
                e.to_string(),
            )
        })?;
    let request_hash = sha256_prefixed(format!("run_now:{}", auto.id).as_bytes());
    let outcome = store
        .admit_manual_automation_run(&AdmitManualRunInput {
            automation_id: auto.id.clone(),
            owner_user_id: owner_user_id.to_owned(),
            operation_id: operation_id.to_owned(),
            request_hash,
            overlap_policy: engine::overlap_policy_str(&spec).to_owned(),
            limits: policy.admission_limits(),
            now_ms: now_ms(),
        })
        .await
        .map_err(map_store_err)?;

    finalize_manual_admit_outcome(state, outcome)
}

fn finalize_manual_admit_outcome(
    state: &Arc<AppState>,
    outcome: AdmitRunOutcome,
) -> Result<Value, (StatusCode, &'static str, String)> {
    match outcome {
        AdmitRunOutcome::Admitted {
            run,
            cancelled_previous_run_id,
        } => {
            let run_id = run.id.clone();
            let run_state = run.state;
            engine::trigger_admitted_run(Arc::clone(state), run.clone());
            Ok(json!({
                "status": "admitted",
                "run_id": run_id,
                "state": run_state,
                "cancelled_previous_run_id": cancelled_previous_run_id,
                "run": run,
            }))
        }
        AdmitRunOutcome::QueuedFollowup { run } => Ok(json!({
            "status": "queued_followup",
            "run_id": run.id,
            "state": run.state,
            "run": run,
        })),
        AdmitRunOutcome::DeferredCapacity { run, reason } => {
            state.automations.wake();
            Ok(json!({
                "status": "deferred_capacity",
                "run_id": run.id,
                "state": run.state,
                "reason": reason,
                "run": run,
            }))
        }
        AdmitRunOutcome::SkippedOverlap { run } => Ok(json!({
            "status": "skipped_overlap",
            "run_id": run.id,
            "state": run.state,
            "run": run,
        })),
        AdmitRunOutcome::RateLimited { retry_after_ms } => Err((
            StatusCode::TOO_MANY_REQUESTS,
            "manual_run_rate_limited",
            format!("Manual run rate-limited; retry after {retry_after_ms} ms"),
        )),
        AdmitRunOutcome::NotRunnable { reason } => {
            Err((StatusCode::CONFLICT, "not_runnable", reason))
        }
        AdmitRunOutcome::SlotAlreadyClaimed => Err((
            StatusCode::CONFLICT,
            "slot_already_claimed",
            "Slot already claimed".into(),
        )),
        AdmitRunOutcome::Replayed { response_json } => {
            let val: Value = serde_json::from_str(&response_json).unwrap_or_else(|_| json!({}));
            Ok(json!({ "replayed": true, "result": val }))
        }
    }
}

pub async fn list_runs(
    State(state): State<Arc<AppState>>,
    Extension(auth_req): Extension<AuthenticatedProductRequest>,
    Path(id_or_slug): Path<String>,
    Query(query): Query<LimitQuery>,
) -> Response {
    let Some(store) = state.store.as_ref() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable",
        );
    };
    let Ok(Some(auto)) = store
        .get_automation(&auth_req.principal.user_id, &id_or_slug)
        .await
    else {
        return json_error(StatusCode::NOT_FOUND, "not_found", "Automation not found");
    };
    match store.list_automation_runs(&auto.id, query.limit).await {
        Ok(runs) => Json(json!({ "automation_id": auto.id, "runs": runs })).into_response(),
        Err(err) => json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "store_error",
            err.to_string(),
        ),
    }
}

pub async fn get_run(
    State(state): State<Arc<AppState>>,
    Extension(auth_req): Extension<AuthenticatedProductRequest>,
    Path((id_or_slug, run_id)): Path<(String, String)>,
) -> Response {
    let Some(store) = state.store.as_ref() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable",
        );
    };
    let Ok(Some(auto)) = store
        .get_automation(&auth_req.principal.user_id, &id_or_slug)
        .await
    else {
        return json_error(StatusCode::NOT_FOUND, "not_found", "Automation not found");
    };
    match store.get_automation_run(&run_id).await {
        Ok(Some(run)) if run.automation_id == auto.id => {
            Json(json!({ "run": run })).into_response()
        }
        Ok(_) => json_error(StatusCode::NOT_FOUND, "run_not_found", "Run not found"),
        Err(err) => json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "store_error",
            err.to_string(),
        ),
    }
}

pub async fn mark_seen(
    State(state): State<Arc<AppState>>,
    Extension(auth_req): Extension<AuthenticatedProductRequest>,
    Path((id_or_slug, run_id)): Path<(String, String)>,
) -> Response {
    match mark_seen_inner(&state, &auth_req.principal.user_id, &id_or_slug, &run_id).await {
        Ok(run) => Json(json!({ "run": run })).into_response(),
        Err((status, code, msg)) => json_error(status, code, msg),
    }
}

pub async fn mark_seen_inner(
    state: &AppState,
    owner_user_id: &str,
    id_or_slug: &str,
    run_id: &str,
) -> Result<AutomationRunRecord, (StatusCode, &'static str, String)> {
    let Some(store) = state.store.as_ref() else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable".into(),
        ));
    };
    let auto = store
        .get_automation(owner_user_id, id_or_slug)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "store_error",
                e.to_string(),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                "not_found",
                "Automation not found".into(),
            )
        })?;
    let now = now_ms();
    let run = store
        .mark_automation_run_seen(owner_user_id, run_id, now)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "store_error",
                e.to_string(),
            )
        })?
        .filter(|r| r.automation_id == auto.id)
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                "run_not_found",
                "Run not found".into(),
            )
        })?;
    broadcast_run_seen(
        state,
        owner_user_id,
        &auto.id,
        &run.id,
        run.seen_at_ms.unwrap_or(now),
    );
    Ok(run)
}

pub async fn update_push_prefs(
    State(state): State<Arc<AppState>>,
    Extension(auth_req): Extension<AuthenticatedProductRequest>,
    Json(req): Json<PushPrefsRequest>,
) -> Response {
    let Some(store) = state.store.as_ref() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "store_unavailable",
            "Store unavailable",
        );
    };
    let key = endpoint_sha256(&req.endpoint);
    let owned = store
        .web_push_subscription(&key)
        .await
        .ok()
        .flatten()
        .is_some_and(|sub| sub.owner_user_id == auth_req.principal.user_id);
    if !owned {
        return json_error(
            StatusCode::NOT_FOUND,
            "subscription_not_found",
            "Web Push subscription not found for user",
        );
    }
    let now = now_ms();
    let version = req.max_payload_version.clamp(1, 2);
    let Ok(generation) = store
        .upsert_web_push_subscription_capability(&key, &auth_req.principal.user_id, version, now)
        .await
    else {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "store_error",
            "Failed updating capability",
        );
    };
    if let Err(err) = store
        .upsert_automation_notification_prefs(
            &key,
            &auth_req.principal.user_id,
            req.completed,
            req.needs_attention,
            req.failed,
            now,
        )
        .await
    {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "store_error",
            err.to_string(),
        );
    }
    Json(json!({
        "updated": true,
        "subscription_generation": generation,
        "max_payload_version": version,
    }))
    .into_response()
}

fn map_store_err(err: anyhow::Error) -> (StatusCode, &'static str, String) {
    let text = err.to_string();
    if text.contains("operation_id_conflict") {
        (StatusCode::CONFLICT, "operation_id_conflict", text)
    } else if text.contains("quota_exceeded") {
        (StatusCode::CONFLICT, "quota_exceeded", text)
    } else if text.contains("challenge_") || text.contains("revision_digest_changed") {
        (StatusCode::CONFLICT, "approval_challenge_rejected", text)
    } else if text.contains("not_found") {
        (StatusCode::NOT_FOUND, "not_found", text)
    } else if text.contains("archived")
        || text.contains("not_pending")
        || text.contains("not_resumable")
    {
        (StatusCode::CONFLICT, "invalid_state", text)
    } else {
        (StatusCode::INTERNAL_SERVER_ERROR, "store_error", text)
    }
}
