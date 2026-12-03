//! Native current-turn delivery. Admission survives disconnects and crashes;
//! an unresolved admission is observation-only, never a replay instruction.
use super::*;
use crate::store::agent_api_operations::Admission;
use std::time::Duration;

static IN_FLIGHT: std::sync::LazyLock<Arc<tokio::sync::Semaphore>> =
    std::sync::LazyLock::new(|| Arc::new(tokio::sync::Semaphore::new(16)));

static POLICY_WRITES: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn policy_key(session: &str) -> String {
    format!(
        "{}{session}",
        crate::core::settings_keys::SESSION_DELIVERY_POLICY_PREFIX
    )
}

pub fn policy(hub: &Hub, session: &str) -> crate::send_delivery::DeliveryPolicy {
    hub.setting(&policy_key(session))
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

pub async fn set_policy(
    State(state): State<Arc<AppState>>,
    Path(session): Path<String>,
    Json(request): Json<crate::send_delivery::DeliveryPolicy>,
) -> Response {
    // A detached transaction finishes even when the initiating client closes
    // the picker. CAS makes a lost reply observable without overwriting a newer
    // preference. Settings never acquire or wake a worker.
    match tokio::spawn(async move {
        let _guard = POLICY_WRITES.lock().await;
        if state.hub.session_info(&session).is_none() {
            return StatusCode::NOT_FOUND.into_response();
        }
        let Some(store) = state.store.as_ref() else {
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        };
        let key = policy_key(&session);
        let expected = state.hub.setting(&key);
        let current = policy(&state.hub, &session);
        if current.revision != request.revision {
            return (StatusCode::CONFLICT, Json(current)).into_response();
        }
        let Some(revision) = current.revision.checked_add(1) else {
            return StatusCode::CONFLICT.into_response();
        };
        let saved = crate::send_delivery::DeliveryPolicy {
            mode: request.mode,
            revision,
        };
        let value = serde_json::to_value(&saved).expect("delivery policy serializes");
        match store
            .compare_and_put_setting(&key, expected.as_ref(), &value)
            .await
        {
            Ok(true) => {
                // Already durable: do not enqueue a second write behind other
                // mutations. The persisted snapshot is loaded on restart.
                state.hub.load_settings(vec![(key, value)]);
                Json(saved).into_response()
            }
            Ok(false) => StatusCode::CONFLICT.into_response(),
            Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        }
    })
    .await
    {
        Ok(response) => response,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

/// Persist a Controller dispatch origin record (durable store + Hub cache)
/// before handing a direct prompt or steer to a worker. Fails closed when a
/// store is configured and refuses the write.
pub async fn record_steer_dispatch(
    state: &AppState,
    session: &str,
    cmid: &str,
    caller: &crate::prompt_origin::RequestCaller,
) -> Result<(), String> {
    record_steer_dispatch_in(&state.hub, state.store.as_ref(), session, cmid, caller).await
}

pub(crate) async fn record_steer_dispatch_in(
    hub: &Hub,
    store: Option<&Store>,
    session: &str,
    cmid: &str,
    caller: &crate::prompt_origin::RequestCaller,
) -> Result<(), String> {
    let Some(_op_guard) = hub.reserve_in_flight_dispatch_cmid(session, cmid) else {
        return Err("operation id is reserved by an active recovery draft activation".to_owned());
    };
    let origin = crate::prompt_origin::DeliveryOrigin::from_caller(caller);
    let dispatched_at_ms = chrono::Utc::now().timestamp_millis();
    if hub
        .prompt_dispatch_record(session, cmid)
        .is_some_and(|existing| existing.origin != origin)
    {
        return Err("conflicting dispatch provenance for message id".to_owned());
    }
    if let Some(store) = store {
        let record = crate::prompt_origin::PromptDispatchRecord {
            session_id: session.to_owned(),
            cmid: cmid.to_owned(),
            origin: origin.clone(),
            trigger: origin.clone(),
            dispatched_at_ms,
            undelivered_retired: false,
            dispatch_seq: 0,
        };
        let compatible = store
            .record_prompt_dispatch_if_compatible(&record)
            .await
            .map_err(|_| "dispatch provenance store unavailable".to_owned())?;
        if !compatible {
            return Err("conflicting dispatch provenance for message id".to_owned());
        }
    }
    hub.record_prompt_dispatch(
        session,
        cmid.to_owned(),
        origin.clone(),
        origin,
        dispatched_at_ms,
    );
    Ok(())
}

/// Durably record dispatch origin and begin a current-turn / next-checkpoint
/// steer. Used by async HTTP and Agent API entry points.
#[allow(clippy::too_many_arguments)]
pub async fn begin_recorded(
    state: &AppState,
    session: &str,
    caller: &crate::prompt_origin::RequestCaller,
    text: &str,
    content: &[serde_json::Value],
    cmid: String,
    target: Option<&crate::send_delivery::DeliveryTarget>,
    next_checkpoint: bool,
) -> Result<crate::remote_runtime::SteeringDelivery, String> {
    record_steer_dispatch(state, session, &cmid, caller).await?;
    let outcome = begin(
        state,
        session,
        caller,
        text,
        content,
        cmid.clone(),
        target,
        next_checkpoint,
    );
    if outcome.is_err() {
        state.hub.disarm_pending_echo(session, &cmid);
    }
    outcome
}

#[allow(clippy::too_many_arguments)]
pub fn begin(
    state: &AppState,
    session: &str,
    caller: &crate::prompt_origin::RequestCaller,
    text: &str,
    content: &[serde_json::Value],
    cmid: String,
    target: Option<&crate::send_delivery::DeliveryTarget>,
    next_checkpoint: bool,
) -> Result<crate::remote_runtime::SteeringDelivery, String> {
    if state.hub.is_cmid_reserved_for_recovery(session, &cmid) {
        return Err("operation id is reserved by an active recovery draft activation".into());
    }
    let origin = crate::prompt_origin::DeliveryOrigin::from_caller(caller);
    if state
        .hub
        .prompt_dispatch_record(session, &cmid)
        .is_some_and(|existing| existing.origin != origin)
    {
        return Err("conflicting dispatch provenance for message id".into());
    }
    if crate::session_context::pending(&state.hub, session) {
        return Err("Context changes are pending. Wait for this turn to finish, then send normally, or cancel those changes.".into());
    }
    if let Some(refusal) =
        super::provider_accounts::retirement::session_refusal(&state.accounts, session)
    {
        return Err(refusal.into());
    }
    let blocks = build_prompt_blocks(text, content).ok_or("empty prompt")?;
    let fences = state.plugin_lifecycle_fences.read();
    if let Some(refusal) = provider_fence_key_for_session(&state.hub, session)
        .as_ref()
        .and_then(|key| fences.get(key))
        .and_then(|fence| provider_fence_refusal(*fence))
    {
        return Err(refusal.into());
    }
    let info = state.hub.session_info(session).ok_or("unknown session")?;
    if !info.meta.supports_current_turn {
        return Err("current-turn delivery is not supported by this running worker".into());
    }
    if info.meta.status != Status::Busy {
        return Err("there is no current turn; choose next_turn".into());
    }
    state.hub.record_prompt_dispatch(
        session,
        cmid.clone(),
        origin.clone(),
        origin.clone(),
        chrono::Utc::now().timestamp_millis(),
    );
    let delivery = match state.supervisor.start_steer(
        session,
        blocks
            .into_iter()
            .map(|block| serde_json::to_value(block).expect("ACP content serializes"))
            .collect(),
        cmid.clone(),
        target,
        next_checkpoint,
    ) {
        Ok(delivery) => delivery,
        Err(error) => {
            state.hub.disarm_pending_echo(session, &cmid);
            return Err(error);
        }
    };
    if origin.is_owner() {
        state.hub.notify_human_turn(session);
    }
    // A steered message is sent too: it ends the Back window.
    super::config_revert::clear(&state.hub, session);
    Ok(delivery)
}

pub fn result(outcome: &str) -> serde_json::Value {
    let status = match outcome {
        "injected" => "injected",
        "not_delivered" | "unsupported" => "not_delivered",
        _ => "unknown",
    };
    serde_json::json!({"status":status,"delivery":"current_turn"})
}

fn pending_result() -> serde_json::Value {
    serde_json::json!({"status":"pending","outcome":"unknown"})
}

async fn release_hold(state: &AppState, session: &str, operation: &str) -> bool {
    let Some(store) = state.store.as_ref() else {
        return false;
    };
    let key = format!(
        "{}{session}",
        crate::core::settings_keys::SESSION_DELIVERY_HOLD_PREFIX
    );
    if !matches!(
        store
            .compare_and_put_setting(
                &key,
                Some(&serde_json::json!(operation)),
                &serde_json::Value::Null
            )
            .await,
        Ok(true)
    ) {
        return false;
    }
    state.hub.publish_delivery_hold(session, None);
    true
}

#[derive(Deserialize)]
pub struct ReleaseHold {
    operation: String,
}

pub async fn release(
    State(state): State<Arc<AppState>>,
    Path(session): Path<String>,
    Json(request): Json<ReleaseHold>,
) -> Response {
    let _guard = POLICY_WRITES.lock().await;
    if state.hub.delivery_hold(&session).as_deref() != Some(&request.operation)
        || state.hub.status(&session) != Some(Status::Running)
        || state.supervisor.delivery_controls(&session).version == 0
        || state.supervisor.delivery_target(&session).is_some()
    {
        return (
            StatusCode::CONFLICT,
            "Hold release requires the matching operation and an idle worker",
        )
            .into_response();
    }
    if release_hold(&state, &session, &request.operation).await {
        StatusCode::NO_CONTENT.into_response()
    } else {
        StatusCode::SERVICE_UNAVAILABLE.into_response()
    }
}

async fn interrupt_once(
    state: &AppState,
    session: &str,
    caller: &crate::prompt_origin::RequestCaller,
    request: &SessionPromptRequest,
) -> serde_json::Value {
    let refuse = |error: &str| serde_json::json!({"status":"not_delivered","error":error});
    let Some(target) = request.target.as_ref() else {
        return refuse("interrupt requires an exact turn target");
    };
    let operation = request.operation.as_deref().expect("validated operation");
    if build_prompt_blocks(&request.text, &request.content).is_none() {
        return refuse("empty prompt");
    }
    // Before any hold or cancellation: the replacement could only park.
    if let Some(refusal) =
        super::provider_accounts::retirement::session_refusal(&state.accounts, session)
    {
        return refuse(refusal);
    }
    if state.supervisor.delivery_target(session).as_ref() != Some(target) {
        return refuse("the captured turn has changed");
    }
    let store = state.store.as_ref().expect("validated store");
    let key = format!(
        "{}{session}",
        crate::core::settings_keys::SESSION_DELIVERY_HOLD_PREFIX
    );
    // Serialize hold publication with settings writes. The durable hold blocks
    // drain after restart too; an unresolved cancellation never becomes replay.
    {
        let _guard = POLICY_WRITES.lock().await;
        if state.hub.delivery_hold(session).is_some() {
            return refuse("another interrupt is unresolved; inspect its receipt");
        }
        let expected = state.hub.setting(&key);
        if !matches!(
            store
                .compare_and_put_setting(&key, expected.as_ref(), &serde_json::json!(operation))
                .await,
            Ok(true)
        ) {
            return refuse("could not reserve interrupt delivery");
        }
        state
            .hub
            .publish_delivery_hold(session, Some(operation.to_owned()));
    }
    let effect = {
        let fences = state.plugin_lifecycle_fences.read();
        if let Some(refusal) = provider_fence_key_for_session(&state.hub, session)
            .as_ref()
            .and_then(|key| fences.get(key))
            .and_then(|fence| provider_fence_refusal(*fence))
        {
            Err(refusal.to_owned())
        } else {
            state
                .supervisor
                .start_cancel_turn(session, target, operation.to_owned())
        }
    };
    let effect = match effect {
        Ok(effect) => effect,
        Err(error) => {
            release_hold(state, session, operation).await;
            return refuse(&error);
        }
    };
    match effect.outcome().await.as_str() {
        "not_delivered" | "unsupported" => {
            release_hold(state, session, operation).await;
            return refuse("the captured turn could not be cancelled");
        }
        "cancel_requested" => {
            super::workflows::cancel_workflows_for_parent_ref(
                state,
                session,
                false,
                "parent_cancelled",
            )
            .await;
        }
        _ => {
            return serde_json::json!({"status":"unknown","error":"Cancellation acknowledgement is unknown; queue held."});
        }
    }
    let deadline = tokio::time::Instant::now() + interrupt_turn_settle_grace(state, session);
    loop {
        match state.supervisor.delivery_turn_finished(session, target) {
            Ok(true) => break,
            Ok(false) if tokio::time::Instant::now() < deadline => {
                tokio::time::sleep(Duration::from_millis(50)).await
            }
            _ => {
                return serde_json::json!({"status":"unknown","error":"Turn settlement is unknown; queue held."});
            }
        }
    }
    let _guard = POLICY_WRITES.lock().await;
    let fences = state.plugin_lifecycle_fences.read();
    if provider_fence_key_for_session(&state.hub, session)
        .as_ref()
        .and_then(|key| fences.get(key))
        .and_then(|fence| provider_fence_refusal(*fence))
        .is_some()
    {
        return serde_json::json!({"status":"unknown","error":"Provider maintenance began after cancellation; queue held."});
    }
    if !state.hub.dispatch_interrupt_once(
        session,
        operation,
        request.text.clone(),
        request.content.clone(),
        caller,
    ) {
        return serde_json::json!({"status":"unknown","error":"Replacement admission is unresolved; queue held."});
    }
    serde_json::json!({"status":"submitted"})
}

pub(crate) fn interrupt_turn_settle_grace(state: &AppState, session: &str) -> Duration {
    Duration::from_secs(30).max(force_cancel_grace(state, session))
}

fn operation_key(operation: &str) -> Option<String> {
    (!operation.is_empty()
        && operation.len() <= 128
        && !crate::agent_model::is_reserved_call_notice_cmid(operation)
        && operation
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._:-".contains(&byte)))
    .then(|| format!("send:{operation}"))
}

pub async fn submit(
    state: Arc<AppState>,
    session: String,
    caller: crate::prompt_origin::RequestCaller,
    request: SessionPromptRequest,
) -> Response {
    let Some(operation) = request.operation.as_deref().and_then(operation_key) else {
        return (
            StatusCode::BAD_REQUEST,
            "current_turn requires a stable operation id",
        )
            .into_response();
    };
    let Some(info) = state.hub.session_info(&session) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if info.meta.is_orchestrated_child() {
        return (
            StatusCode::CONFLICT,
            "orchestrated child sessions do not accept external prompts",
        )
            .into_response();
    }
    let owner = info.meta.owner_user_id.unwrap_or_else(|| "system".into());
    let Some(store) = state.store.clone() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let Ok(permit) = Arc::clone(&IN_FLIGHT).try_acquire_owned() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    let hash = crate::managed_calls::canonical_digest(&serde_json::json!({
        "caller":&caller, "delivery":request.delivery, "text":request.text,
        "content":request.content, "target":request.target,
        "consume_source":request.consume_source,
    }));
    match store
        .admit_agent_operation(&owner, &session, &operation, &hash)
        .await
    {
        Ok(Admission::Existing(saved)) => {
            if let Some(ref receipt) = saved
                && (receipt["status"] == "submitted" || receipt["status"] == "injected")
                && request.consume_source.is_some()
            {
                state.hub.commit_steer_reservation(&session, &operation);
            }
            return Json(saved.unwrap_or_else(pending_result)).into_response();
        }
        Ok(Admission::Conflict) => {
            return (StatusCode::CONFLICT, "operation id has different content").into_response();
        }
        Ok(Admission::New) => {}
        Err(_) => return StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
    if let Some(source) = request.consume_source.as_ref()
        && let Err(reason) = state.hub.reserve_steer_source(
            &session,
            &operation,
            source,
            &request.text,
            &request.content,
        )
    {
        let receipt = serde_json::json!({
            "status": "not_delivered",
            "delivery": request.delivery,
            "operation": request.operation,
            "error": reason,
        });
        let _ = store
            .finish_agent_operation(&owner, &session, &operation, &receipt)
            .await;
        return Json(receipt).into_response();
    }
    let pending = serde_json::json!({"status":"pending","delivery":request.delivery,"operation":request.operation});
    let task = tokio::spawn(async move {
        let _permit = permit;
        let mut receipt = if request.delivery == Some(crate::send_delivery::SendDelivery::Interrupt)
        {
            interrupt_once(&state, &session, &caller, &request).await
        } else {
            let effect = begin_recorded(
                &state,
                &session,
                &caller,
                &request.text,
                &request.content,
                request.operation.clone().expect("validated operation"),
                request.target.as_ref(),
                request.delivery == Some(crate::send_delivery::SendDelivery::NextCheckpoint),
            )
            .await;
            match effect {
                Ok(effect) => result(&effect.outcome().await),
                Err(error) => {
                    serde_json::json!({"status":"not_delivered","delivery":"current_turn","error":error})
                }
            }
        };
        receipt["operation"] = serde_json::json!(request.operation);
        receipt["delivery"] = serde_json::json!(request.delivery);
        receipt["caller"] = serde_json::json!(&caller);
        receipt["origin"] =
            serde_json::json!(crate::prompt_origin::DeliveryOrigin::from_caller(&caller));
        if request.consume_source.is_some() {
            if receipt["status"] == "submitted" || receipt["status"] == "injected" {
                state.hub.commit_steer_reservation(&session, &operation);
            } else if receipt["status"] == "not_delivered" {
                state.hub.release_steer_reservation(&session, &operation);
            }
            // Keep the reservation held on "unknown" so neither timers nor
            // drains can duplicate a steer that may have reached the worker.
        }
        if store
            .finish_agent_operation(&owner, &session, &operation, &receipt)
            .await
            .is_err()
        {
            return result("unknown");
        }
        if receipt["status"] == "submitted" {
            release_hold(
                &state,
                &session,
                request.operation.as_deref().expect("validated operation"),
            )
            .await;
        }
        receipt
    });
    match tokio::time::timeout(Duration::from_millis(500), task).await {
        Ok(Ok(receipt)) => Json(receipt).into_response(),
        Ok(Err(_)) => Json(result("unknown")).into_response(),
        Err(_) => (StatusCode::ACCEPTED, Json(pending)).into_response(),
    }
}

pub async fn receipt(
    State(state): State<Arc<AppState>>,
    Path((session, operation)): Path<(String, String)>,
) -> Response {
    let Some(operation) = operation_key(&operation) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let Some(info) = state.hub.session_info(&session) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if info.meta.is_orchestrated_child() {
        return (
            StatusCode::CONFLICT,
            "orchestrated child sessions do not accept external prompts",
        )
            .into_response();
    }
    let owner = info.meta.owner_user_id.unwrap_or_else(|| "system".into());
    let Some(store) = state.store.as_ref() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    match store
        .agent_operation_receipt(&owner, &session, &operation)
        .await
    {
        Ok(Some(Some(receipt))) => Json(receipt).into_response(),
        Ok(Some(None)) => Json(pending_result()).into_response(),
        Ok(None) => StatusCode::NOT_FOUND.into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

pub fn try_wrap_up_hint(
    state: &AppState,
    session_id: &str,
    target: Option<&crate::send_delivery::DeliveryTarget>,
) -> bool {
    try_wrap_up_hint_for_follow_up(state, session_id, target, None)
}

pub fn try_wrap_up_hint_for_follow_up(
    state: &AppState,
    session_id: &str,
    target: Option<&crate::send_delivery::DeliveryTarget>,
    follow_up: Option<crate::core::WrapUpFollowUp<'_>>,
) -> bool {
    let Some(target) = target else {
        return false;
    };
    if !state
        .service_config
        .get(&crate::config::schema::PROVIDER_ANTIGRAVITY_WRAP_UP_STEERING)
    {
        return false;
    }
    let provider_key = provider_fence_key_for_session(&state.hub, session_id);
    let plugin_fence = state.plugin_lifecycle_fences.read();
    if provider_key
        .as_ref()
        .and_then(|key| plugin_fence.get(key))
        .and_then(|fence| provider_fence_refusal(*fence))
        .is_some()
    {
        return false;
    }
    state
        .supervisor
        .send_wrap_up_hint_for_follow_up(session_id, target, follow_up)
}

#[derive(Debug, Default, Deserialize)]
pub struct WrapUpQueuedRequest {
    #[serde(default)]
    pub target: Option<crate::send_delivery::DeliveryTarget>,
    #[serde(default)]
    pub editing_token: Option<String>,
}

/// Promote an already-queued Owner-authored row to the front and emit a
/// target-fenced Antigravity wrap-up hint without creating a duplicate prompt
/// or elevating Peer/Automation content.
pub async fn wrap_up_queued(
    State(state): State<Arc<AppState>>,
    Extension(authenticated): Extension<AuthenticatedProductRequest>,
    Path((session_id, row_id)): Path<(String, String)>,
    Json(req): Json<WrapUpQueuedRequest>,
) -> Response {
    let caller = authenticated.caller;
    if !caller.is_person() {
        return (
            StatusCode::FORBIDDEN,
            "wrap_up delivery is restricted to the session owner",
        )
            .into_response();
    }
    if crate::session_context::pending(&state.hub, &session_id) {
        return (
            StatusCode::CONFLICT,
            "Context changes are pending; send from the Composer or cancel the switch.",
        )
            .into_response();
    }
    let provider_key = provider_fence_key_for_session(&state.hub, &session_id);
    let plugin_fence = state.plugin_lifecycle_fences.read();
    if let Some(refusal) = provider_key
        .as_ref()
        .and_then(|key| plugin_fence.get(key))
        .and_then(|fence| provider_fence_refusal(*fence))
    {
        return (StatusCode::CONFLICT, refusal).into_response();
    }
    let Some(info) = state.hub.session_info(&session_id) else {
        return (StatusCode::NOT_FOUND, "unknown session").into_response();
    };
    if info.meta.trashed_at_ms.is_some() {
        return (StatusCode::CONFLICT, session_trash::TRASHED_REFUSAL).into_response();
    }
    if info
        .meta
        .execution_binding
        .as_ref()
        .is_some_and(|binding| binding.managed().is_some())
    {
        return (
            StatusCode::CONFLICT,
            "this child conversation is controlled by its parent's managed call",
        )
            .into_response();
    }
    if let Some(reason) = provider_accounts::controls::parked_reason(&state.accounts, &info.meta) {
        return (StatusCode::CONFLICT, reason).into_response();
    }
    if !session_maintenance::execution_target_connected(&state, &info.meta) {
        return (
            StatusCode::CONFLICT,
            session_maintenance::TARGET_WAIT_REASON,
        )
            .into_response();
    }
    match state
        .hub
        .wrap_up_queued_row(&session_id, &row_id, &caller, req.editing_token.as_deref())
    {
        crate::core::QueuedWrapUpOutcome::SessionNotFound => {
            (StatusCode::NOT_FOUND, "unknown session").into_response()
        }
        crate::core::QueuedWrapUpOutcome::RowNotFound => {
            (StatusCode::NOT_FOUND, "queued message no longer exists").into_response()
        }
        crate::core::QueuedWrapUpOutcome::ForbiddenOrigin => (
            StatusCode::FORBIDDEN,
            "Only your own messages can request wrap-up",
        )
            .into_response(),
        crate::core::QueuedWrapUpOutcome::Reserved => (
            StatusCode::CONFLICT,
            "This message is already being delivered",
        )
            .into_response(),
        crate::core::QueuedWrapUpOutcome::EmptyContent => (
            StatusCode::BAD_REQUEST,
            "empty prompt: no substantive text or content",
        )
            .into_response(),
        crate::core::QueuedWrapUpOutcome::Blocked(reason) => {
            (StatusCode::CONFLICT, reason).into_response()
        }
        crate::core::QueuedWrapUpOutcome::DispatchedImmediately => (
            StatusCode::ACCEPTED,
            Json(serde_json::json!({
                "status": "dispatched",
                "delivery": "wrap_up",
                "hinted": false,
            })),
        )
            .into_response(),
        crate::core::QueuedWrapUpOutcome::QueuedFallback => (
            StatusCode::ACCEPTED,
            Json(serde_json::json!({
                "status": "queued",
                "delivery": "wrap_up",
                "hinted": false,
            })),
        )
            .into_response(),
        crate::core::QueuedWrapUpOutcome::QueuedFront => {
            let hinted = req.target.as_ref().is_some_and(|target| {
                state
                    .service_config
                    .get(&crate::config::schema::PROVIDER_ANTIGRAVITY_WRAP_UP_STEERING)
                    && state.supervisor.send_wrap_up_hint_for_follow_up(
                        &session_id,
                        target,
                        Some(crate::core::WrapUpFollowUp::RowId(&row_id)),
                    )
            });
            drop(plugin_fence);
            (
                StatusCode::ACCEPTED,
                Json(serde_json::json!({
                    "status": "queued",
                    "delivery": "wrap_up",
                    "hinted": hinted,
                })),
            )
                .into_response()
        }
    }
}

pub async fn options(State(state): State<Arc<AppState>>, Path(session): Path<String>) -> Response {
    state.supervisor.refresh_wrap_up_steering(&session);
    let Some(info) = state.hub.session_info(&session) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    Json(serde_json::json!({
        "target": state.supervisor.delivery_target(&session),
        "controls": state.supervisor.delivery_controls(&session),
        "steer": info.meta.supports_current_turn,
        "wrap_up_steering": info.meta.wrap_up_steering,
        "wrap_up_queued_supported": true,
        "wrap_up_draft_supported": true,
        "editing": state.hub.is_editing(&session),
        "editing_id": state.hub.editing_id(&session),
        "editing_token": state.hub.editing_token(&session),
        "status": info.meta.status,
        "paused": info.meta.paused,
        "hold": state.hub.delivery_hold(&session),
        "policy": policy(&state.hub, &session),
    }))
    .into_response()
}
