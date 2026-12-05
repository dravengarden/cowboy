//! Cached quota lookup, capabilities review fields, and review admission routing.

use serde_json::{Value, json};

use super::super::super::{AppState, agent_tools, background_tasks::CallOrigin, provider_accounts};
use super::super::selection;
use super::error;
use crate::managed_calls::service::Ledger;
use crate::managed_calls::{Conversation, Request};
use crate::provider_account::ProviderAccountId;

/// Caller context carried into route/preset admission gates.
pub(super) struct CallAdmissionCtx<'a> {
    pub origin: &'a CallOrigin,
    pub requested: &'a str,
    pub ask: bool,
}

/// Cached quota evidence for review selection: each named default account's
/// own usage read. The retired legacy cards have no Service collector, so a
/// child on a `default` account has no quota evidence.
pub(super) async fn quota_evidence(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    named: &[ProviderAccountId],
) -> Value {
    if !state.product_auth_enabled || meta.owner_user_id.is_some() {
        let now = chrono::Utc::now().timestamp_millis();
        let interval = state
            .usage
            .cached_view(|snapshot, _, _| snapshot.refresh_interval_ms)
            .await;
        let mut accounts = Vec::new();
        if let Some(owner) = meta.owner_user_id.as_deref() {
            for id in named {
                let read = provider_accounts::usage::read_one(&state.accounts, owner, id)
                    .await
                    .unwrap_or_else(|code| json!({"account_id":id,"reason":code}));
                accounts.push(selection::named_quota(&read, now, interval));
            }
        }
        json!({"observed_now_ms":now,"accounts":accounts,"unavailable_accounts":[]})
    } else {
        json!({"status":"permission_denied"})
    }
}

pub(super) async fn account_quota(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    account: &ProviderAccountId,
) -> Option<(Value, i64)> {
    if account.is_default() || (state.product_auth_enabled && meta.owner_user_id.is_none()) {
        return None;
    }
    let owner = meta.owner_user_id.as_deref()?;
    let now = chrono::Utc::now().timestamp_millis();
    let interval = state
        .usage
        .cached_view(|snapshot, _, _| snapshot.refresh_interval_ms)
        .await;
    let read = provider_accounts::usage::read_one(&state.accounts, owner, account)
        .await
        .ok()?;
    Some((selection::named_quota(&read, now, interval), now))
}

/// Whether `agent` is the caller's own vendor, and the reviewer family of the
/// model the caller currently runs.
fn caller_model(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    agent: &str,
) -> (bool, Option<Option<&'static str>>) {
    (
        agent_tools::same_family(agent, &meta.provider),
        selection::caller_family(state.supervisor.observed_configuration(&meta.id).as_ref()),
    )
}

/// A Provider's review view for capabilities: routine order, routing and
/// whether any reviewer is eligible once the caller's own model is excluded.
pub(super) fn review_fields(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    provider: &str,
    runnable: &Value,
    policy: &agent_tools::CallsPolicy,
    available: bool,
    quota: Option<(&Value, i64)>,
) -> Value {
    let caller = caller_model(state, meta, provider);
    let routine =
        selection::candidates_for(runnable, provider, &policy.review, false, caller, quota);
    let high = selection::candidates_for(runnable, provider, &policy.review, true, caller, quota);
    json!({
        "review_candidates": routine.list.iter().filter_map(|p| p["id"].as_str()).collect::<Vec<_>>(),
        "review_routing": selection::routing_view(runnable, provider, &policy.review, caller, quota),
        "analysis_routing": selection::analysis_routing_view(runnable, provider),
        "same_vendor": caller.0,
        // Analysis may run where no reviewer is eligible; a high-risk review
        // may still name an explicit-only reviewer.
        "review_available": available && !(routine.list.is_empty() && high.list.is_empty()),
    })
}

#[allow(clippy::too_many_arguments)] // The admission inputs of one managed call.
pub(super) async fn route_call(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    ledger: &Ledger,
    request: &Request,
    runnable: &Value,
    target: &mut agent_tools::CallTarget,
    (preference, account, owner_turn): (&agent_tools::ReviewPreferences, &ProviderAccountId, i64),
    preset: Option<&str>,
    ctx: &CallAdmissionCtx<'_>,
) -> Result<(), Value> {
    if request.purpose.is_review() {
        return route_review(
            state,
            meta,
            ledger,
            request,
            runnable,
            target,
            (preference, account, owner_turn),
            preset,
            ctx,
        )
        .await;
    }
    if let Some(explicit) = preset {
        super::fable_gate::admit_analysis_fable(
            state,
            meta,
            preference,
            owner_turn,
            request,
            runnable,
            &target.agent,
            explicit,
        )
        .await?;
        super::astra_gate::admit_analysis_astra_max(
            state,
            meta,
            preference,
            owner_turn,
            request,
            runnable,
            &target.agent,
            explicit,
            ctx,
        )
        .await?;
    }
    selection::admit_analysis(request, runnable, target, preset);
    Ok(())
}

#[allow(clippy::too_many_arguments)] // The admission inputs of one continued review.
async fn route_review_continuation(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    ledger: &Ledger,
    request: &Request,
    runnable: &Value,
    target: &agent_tools::CallTarget,
    preference: &agent_tools::ReviewPreferences,
    owner_turn: i64,
    same_vendor: bool,
    child_session_id: &str,
    ctx: &CallAdmissionCtx<'_>,
) -> Result<(), Value> {
    let previous = match ledger.child(child_session_id).await {
        Ok(Some(previous)) => previous,
        Ok(None) => return Err(error("conversation_unavailable", "not_submitted")),
        Err(_) => return Err(error("capacity", "not_submitted")),
    };
    let origin_task = match ledger.child_origin(child_session_id).await {
        Ok(origin) => origin.and_then(|first| {
            first
                .labels
                .get(crate::managed_calls::review::TASK)
                .cloned()
        }),
        Err(_) => return Err(error("capacity", "not_submitted")),
    };
    let req_task = request
        .labels
        .get(crate::managed_calls::review::TASK)
        .map(String::as_str);
    if let (Some(req_t), Some(orig_t)) = (req_task, origin_task.as_deref())
        && req_t != orig_t
    {
        return Err(error("invalid_contract", "not_submitted"));
    }
    let task = req_task.or(origin_task.as_deref());
    let Ok(counts) = ledger
        .review_round_counts(owner_turn, request.purpose, task, Some(child_session_id))
        .await
    else {
        return Err(error("capacity", "not_submitted"));
    };
    let ui_approval_path = ctx.ask || matches!(ctx.origin, CallOrigin::Gateway);
    if let Some(child_preset) = previous.preset.as_deref() {
        super::fable_gate::admit_review_fable(
            state,
            meta,
            preference,
            owner_turn,
            request,
            runnable,
            &target.agent,
            same_vendor,
            child_preset,
            true,
        )
        .await?;
        if !ui_approval_path {
            super::astra_gate::admit_review_astra_max(
                state,
                meta,
                preference,
                owner_turn,
                request,
                runnable,
                &target.agent,
                same_vendor,
                child_preset,
                true,
                ctx,
            )
            .await?;
        }
    }
    selection::admit_continuation(
        request,
        runnable,
        &target.agent,
        preference,
        (previous.preset.as_deref(), task.is_some(), counts),
        same_vendor,
    )?;
    if ui_approval_path && let Some(child_preset) = previous.preset.as_deref() {
        super::astra_gate::admit_review_astra_max(
            state,
            meta,
            preference,
            owner_turn,
            request,
            runnable,
            &target.agent,
            same_vendor,
            child_preset,
            true,
            ctx,
        )
        .await?;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)] // The admission inputs of one review.
async fn route_review(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    ledger: &Ledger,
    request: &Request,
    runnable: &Value,
    target: &mut agent_tools::CallTarget,
    (preference, account, owner_turn): (&agent_tools::ReviewPreferences, &ProviderAccountId, i64),
    preset: Option<&str>,
    ctx: &CallAdmissionCtx<'_>,
) -> Result<(), Value> {
    let caller = caller_model(state, meta, &target.agent);
    if let Conversation::Continue { child_session_id } = &request.conversation {
        return route_review_continuation(
            state,
            meta,
            ledger,
            request,
            runnable,
            target,
            preference,
            owner_turn,
            caller.0,
            child_session_id,
            ctx,
        )
        .await;
    }
    let task = request
        .labels
        .get(crate::managed_calls::review::TASK)
        .map(String::as_str);
    let Ok(counts) = ledger
        .review_round_counts(owner_turn, request.purpose, task, None)
        .await
    else {
        return Err(error("capacity", "not_submitted"));
    };
    selection::check_fresh_rounds(request, &target.agent, caller.0, preset, counts)?;
    let ui_approval_path = ctx.ask || matches!(ctx.origin, CallOrigin::Gateway);
    if let Some(explicit) = preset {
        super::fable_gate::admit_review_fable(
            state,
            meta,
            preference,
            owner_turn,
            request,
            runnable,
            &target.agent,
            caller.0,
            explicit,
            false,
        )
        .await?;
        if !ui_approval_path {
            super::astra_gate::admit_review_astra_max(
                state,
                meta,
                preference,
                owner_turn,
                request,
                runnable,
                &target.agent,
                caller.0,
                explicit,
                false,
                ctx,
            )
            .await?;
        }
    }
    let q_snap = account_quota(state, meta, account).await;
    let q_ref = q_snap.as_ref().map(|(q, now)| (q, *now));
    let chosen = selection::admit(
        request,
        runnable,
        &target.agent,
        preference,
        preset,
        caller,
        q_ref,
    )?;
    if preset.is_none() {
        super::fable_gate::admit_review_fable(
            state,
            meta,
            preference,
            owner_turn,
            request,
            runnable,
            &target.agent,
            caller.0,
            &chosen,
            false,
        )
        .await?;
    }
    if preset.is_none() || ui_approval_path {
        super::astra_gate::admit_review_astra_max(
            state,
            meta,
            preference,
            owner_turn,
            request,
            runnable,
            &target.agent,
            caller.0,
            &chosen,
            false,
            ctx,
        )
        .await?;
    }
    target.preset = Some(chosen);
    target.options = None;
    Ok(())
}

/// Soft response budget for `calls.capabilities()` so it stays safely below
/// the 16 KiB `cowboy_read` limit even as providers and presets grow.
const CAPABILITIES_SOFT_BUDGET_BYTES: usize = 15_000;

/// Compact one projected quota entry for `calls.capabilities()` only.
/// Admission reads `account_quota()` directly and never passes through this
/// projection, so quota-pace routing keeps full fidelity.
fn compact_quota_account(account: &mut Value) {
    let Some(limits) = account.get_mut("limits").and_then(Value::as_object_mut) else {
        return;
    };
    if let Some(by_id) = limits.get("rateLimitsByLimitId").and_then(Value::as_object)
        && !by_id.is_empty()
        && let Some(top) = limits.get("rateLimits")
        && by_id.values().any(|entry| {
            entry.get("primary") == top.get("primary")
                && entry.get("secondary") == top.get("secondary")
        })
    {
        limits.remove("rateLimits");
    }
    if let Some(credits) = limits
        .get_mut("rateLimitResetCredits")
        .and_then(Value::as_object_mut)
        && let Some(items) = credits.get_mut("credits").and_then(Value::as_array_mut)
    {
        for item in items {
            if let Some(obj) = item.as_object_mut() {
                obj.remove("description");
            }
        }
    }
}

/// Keep the `calls.capabilities()` JSON response safely under the 16 KiB
/// CodeAct limit without altering provider/preset/routing fields consumed by
/// callers or workspace routing scripts.
pub(super) fn compact_capabilities_payload(mut payload: Value) -> Value {
    if let Some(accounts) = payload
        .pointer_mut("/quota/accounts")
        .and_then(Value::as_array_mut)
    {
        for account in accounts {
            compact_quota_account(account);
        }
    }
    let bytes = serde_json::to_vec(&payload).map_or(usize::MAX, |b| b.len());
    if bytes > CAPABILITIES_SOFT_BUDGET_BYTES
        && let Some(accounts) = payload
            .pointer_mut("/quota/accounts")
            .and_then(Value::as_array_mut)
    {
        for account in accounts {
            if let Some(obj) = account.as_object_mut() {
                obj.insert("limits".into(), Value::Null);
                obj.insert("needs_read".into(), json!(true));
            }
        }
    }
    payload
}

#[cfg(test)]
mod compact_tests {
    use super::*;

    #[test]
    fn compact_quota_dedupes_rate_limits_and_strips_credit_prose() {
        let mut payload = json!({
            "providers": [{"id": "codex", "review_routing": {"high": {"preset": "astra-max"}}}],
            "quota": {
                "accounts": [{
                    "account": "acct-1",
                    "provider_id": "codex",
                    "status": "available",
                    "stale": false,
                    "needs_read": false,
                    "limits": {
                        "rateLimits": {"primary": {"usedPercent": 10}, "secondary": {"usedPercent": 20}},
                        "rateLimitsByLimitId": {
                            "codex": {"primary": {"usedPercent": 10}, "secondary": {"usedPercent": 20}}
                        },
                        "rateLimitResetCredits": {
                            "credits": [{"remaining": 2, "description": "Long verbose marketing copy"}]
                        }
                    }
                }]
            }
        });
        payload = compact_capabilities_payload(payload);
        let limits = &payload["quota"]["accounts"][0]["limits"];
        assert!(limits.get("rateLimits").is_none());
        assert_eq!(
            limits["rateLimitsByLimitId"]["codex"]["primary"]["usedPercent"],
            10
        );
        assert!(
            limits["rateLimitResetCredits"]["credits"][0]
                .get("description")
                .is_none()
        );
        assert_eq!(
            limits["rateLimitResetCredits"]["credits"][0]["remaining"],
            2
        );
        assert_eq!(
            payload["providers"][0]["review_routing"]["high"]["preset"],
            "astra-max"
        );
    }

    #[test]
    fn oversized_capabilities_falls_back_to_needs_read_on_quota_accounts() {
        let mut payload = json!({
            "providers": [{"id": "codex", "padding": "x".repeat(14_900)}],
            "quota": {
                "accounts": [{
                    "account": "acct-1",
                    "provider_id": "codex",
                    "status": "available",
                    "stale": false,
                    "needs_read": false,
                    "limits": {"rateLimitsByLimitId": {"codex": {"primary": {"usedPercent": 15}}}}
                }]
            }
        });
        payload = compact_capabilities_payload(payload);
        assert_eq!(payload["quota"]["accounts"][0]["limits"], Value::Null);
        assert_eq!(payload["quota"]["accounts"][0]["needs_read"], true);
        assert_eq!(payload["providers"][0]["id"], "codex");
    }
}
