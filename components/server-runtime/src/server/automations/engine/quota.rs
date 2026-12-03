//! Quota admission gate for Cowboy Automations (`docs/automations.md` §5.2).
//!
//! Reads only cached usage observations (never triggers an external collector).
//! Resolves billing-provider IDs from signed Provider manifests (`codex` ->
//! `openai`, `claude-code` -> `anthropic`) and guarantees that any fresh or
//! still-current (`resets_at_ms > now`) blocking rate-limit window ALWAYS beats
//! `on_stale: "allow"` and transient refresh errors.

use serde_json::Value;

use super::super::super::AppState;
use crate::automations::spec::{AutomationSpecV1, StaleQuotaPolicy};
use crate::store::automations::AutomationRevisionRecord;
use crate::usage::native::Scope as NativeUsageScope;

const QUOTA_FRESHNESS_MS: i64 = 15 * 60 * 1_000;
const MIN_BACKOFF_MS: i64 = 60_000;
const MAX_BACKOFF_MS: i64 = 15 * 60 * 1_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuotaGate {
    Allow,
    Defer { reason: &'static str },
    Fail { code: &'static str },
}

/// Resolve the billing/usage provider ID for a Cowboy runtime Provider ID.
/// Prefers the signed Provider manifest's `host.account_usage.provider` when
/// available, with canonical fallbacks for Phase 1A Providers.
#[must_use]
pub fn billing_provider_for(
    state: &AppState,
    provider_id: &str,
    resolved_generation: Option<(&str, &str)>,
) -> String {
    if let Some((version, digest)) = resolved_generation
        && let Some(usage_provider) =
            state
                .provider_catalog
                .account_usage_provider(provider_id, version, digest)
    {
        return usage_provider;
    }
    canonical_billing_provider(provider_id).to_owned()
}

/// Canonical runtime Provider -> billing usage card provider mapping.
#[must_use]
pub fn canonical_billing_provider(provider_id: &str) -> &str {
    match provider_id {
        "codex" => "openai",
        "claude-code" => "anthropic",
        other => other,
    }
}

/// Evaluate quota admission from cached usage observations without invoking any
/// external collector.
pub async fn evaluate_quota_gate(
    state: &AppState,
    spec: &AutomationSpecV1,
    revision: &AutomationRevisionRecord,
    resolved_generation: Option<(&str, &str)>,
    now: i64,
) -> QuotaGate {
    if spec.agent.quota_policy.defer_above_used_percent.is_none() {
        return QuotaGate::Allow;
    }
    let billing_provider = billing_provider_for(state, &revision.provider_id, resolved_generation);
    let (usage_val, observed_at_ms, marked_stale) =
        cached_usage_for_revision(state, revision, &billing_provider).await;
    evaluate_quota_from_observation(
        spec.agent.quota_policy.defer_above_used_percent,
        spec.agent.quota_policy.on_stale,
        usage_val.as_ref(),
        observed_at_ms,
        marked_stale,
        now,
    )
}

/// Pure quota evaluation over a cached usage JSON payload.
///
/// Precedence:
/// 1. Any currently active blocking window (`used_percent >= threshold` AND
///    either `resets_at_ms > now` or `(resets_at_ms is None && fresh)`) ALWAYS
///    returns `Defer("quota_threshold_exceeded")`, beating `on_stale: Allow` and
///    transient refresh errors (`marked_stale = true`).
/// 2. A fresh, non-stale observation with at least one parsed window and no
///    blocking window returns `Allow`.
/// 3. Otherwise apply `on_stale`.
#[must_use]
pub fn evaluate_quota_from_observation(
    defer_above_used_percent: Option<u8>,
    on_stale: StaleQuotaPolicy,
    usage_val: Option<&Value>,
    observed_at_ms: Option<i64>,
    marked_stale: bool,
    now: i64,
) -> QuotaGate {
    let Some(threshold) = defer_above_used_percent else {
        return QuotaGate::Allow;
    };
    let threshold_f64 = f64::from(threshold);
    let age_fresh = observed_at_ms.is_some_and(|obs| {
        obs <= now.saturating_add(60_000) && now.saturating_sub(obs) <= QUOTA_FRESHNESS_MS
    });

    if let Some(val) = usage_val {
        let windows = extract_rate_limit_windows(val);
        let has_active_blocker = windows.iter().any(|w| {
            if w.used_percent < threshold_f64 {
                return false;
            }
            match w.resets_at_ms {
                // Known future reset time: the window is STILL active right now,
                // even if a subsequent refresh attempt failed or freshness elapsed.
                Some(reset_ms) => reset_ms > now,
                // No reset timestamp: treat as active while observation is fresh.
                None => age_fresh,
            }
        });
        if has_active_blocker {
            return QuotaGate::Defer {
                reason: "quota_threshold_exceeded",
            };
        }
        if age_fresh && !marked_stale && !windows.is_empty() {
            return QuotaGate::Allow;
        }
    }

    match on_stale {
        StaleQuotaPolicy::Allow => QuotaGate::Allow,
        StaleQuotaPolicy::Defer => QuotaGate::Defer {
            reason: "quota_observation_stale",
        },
        StaleQuotaPolicy::Fail => QuotaGate::Fail {
            code: "quota_observation_stale",
        },
    }
}

async fn cached_usage_for_revision(
    state: &AppState,
    revision: &AutomationRevisionRecord,
    billing_provider: &str,
) -> (Option<Value>, Option<i64>, bool) {
    if let Some(account_id) = revision.provider_account_id.as_deref()
        && !account_id.is_empty()
    {
        let slot = state
            .usage
            .native
            .entry(&revision.owner_user_id, account_id);
        let data = slot.data.lock();
        let scope_matches = match data.scope.as_ref() {
            Some(NativeUsageScope::Portable(portable)) => {
                portable.portable_provider == revision.provider_id
                    || portable.usage_provider == billing_provider
            }
            Some(NativeUsageScope::Native(native)) => {
                native.machine_id == revision.runtime_machine_id
            }
            None => false,
        };
        if !scope_matches {
            return (None, None, true);
        }
        let observed = data
            .usage
            .as_ref()
            .and_then(|v| v.get("observed_at_ms").and_then(Value::as_i64))
            .or_else(|| (data.last_attempt_at_ms > 0).then_some(data.last_attempt_at_ms));
        let rate_limits = data
            .usage
            .as_ref()
            .map(|v| v.get("rate_limits").cloned().unwrap_or_else(|| v.clone()));
        let stale = data.error.is_some();
        return (rate_limits, observed, stale);
    }

    let snapshot = state.usage.snapshot().await;
    if let Some(card) = snapshot
        .providers
        .iter()
        .find(|p| p.provider == billing_provider || p.provider == revision.provider_id)
    {
        let stale = card.refresh.as_ref().is_some_and(|r| r.stale) || card.error.is_some();
        return (card.rate_limits.clone(), Some(card.observed_at_ms), stale);
    }
    (None, None, true)
}

#[derive(Debug, Clone, Copy)]
struct RateLimitWindow {
    used_percent: f64,
    resets_at_ms: Option<i64>,
}

fn extract_rate_limit_windows(value: &Value) -> Vec<RateLimitWindow> {
    let mut windows = Vec::new();
    collect_windows(value, &mut windows);
    windows
}

fn collect_windows(value: &Value, out: &mut Vec<RateLimitWindow>) {
    match value {
        Value::Object(map) => {
            let used = map
                .get("used_percent")
                .or_else(|| map.get("usedPercent"))
                .or_else(|| map.get("utilization"))
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite() && *v >= 0.0);
            if let Some(used_percent) = used {
                let resets_at_ms = map
                    .get("resets_at_ms")
                    .or_else(|| map.get("resetsAtMs"))
                    .or_else(|| map.get("resets_at"))
                    .or_else(|| map.get("resetsAt"))
                    .or_else(|| map.get("reset_at_ms"))
                    .or_else(|| map.get("resetAt"))
                    .and_then(parse_reset_timestamp_ms);
                out.push(RateLimitWindow {
                    used_percent,
                    resets_at_ms,
                });
            }
            for (k, v) in map {
                if !matches!(
                    k.as_str(),
                    "used_percent"
                        | "usedPercent"
                        | "utilization"
                        | "resets_at_ms"
                        | "resetsAtMs"
                        | "resets_at"
                        | "resetsAt"
                        | "reset_at_ms"
                        | "resetAt"
                ) {
                    collect_windows(v, out);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_windows(item, out);
            }
        }
        _ => {}
    }
}

fn parse_reset_timestamp_ms(val: &Value) -> Option<i64> {
    if let Some(num) = val.as_i64() {
        if num <= 0 {
            return None;
        }
        // Values below 10^11 are Unix seconds (valid up to year 5138); convert to ms.
        return if num < 100_000_000_000 {
            num.checked_mul(1_000)
        } else {
            Some(num)
        };
    }
    if let Some(num) = val.as_f64() {
        if !num.is_finite() || num <= 0.0 {
            return None;
        }
        #[allow(clippy::cast_possible_truncation)]
        let rounded = if num < 100_000_000_000.0 {
            (num * 1_000.0).round() as i64
        } else {
            num.round() as i64
        };
        return (rounded > 0).then_some(rounded);
    }
    if let Some(s) = val.as_str() {
        if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
            return Some(dt.timestamp_millis());
        }
        if let Ok(num) = s.parse::<f64>() {
            return parse_reset_timestamp_ms(&Value::from(num));
        }
    }
    None
}

#[must_use]
pub fn bounded_defer_backoff_ms(attempts: i64) -> i64 {
    let shift = u32::try_from(attempts.clamp(0, 4)).unwrap_or(0);
    MIN_BACKOFF_MS
        .saturating_mul(1_i64 << shift)
        .clamp(MIN_BACKOFF_MS, MAX_BACKOFF_MS)
}
