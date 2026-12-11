//! Normalize successful quota observations before writing to the eval ledger.

use serde_json::Value;

use crate::store::{
    Store,
    eval_facts::{DimSpec, EvalAccountWindow},
};

pub fn spawn(
    store: Option<&Store>,
    account_id: &str,
    provider: &str,
    observed_at_ms: i64,
    rate_limits: Option<&Value>,
) {
    drop(spawn_write(
        store,
        account_id,
        provider,
        observed_at_ms,
        rate_limits,
    ));
}

fn spawn_write(
    store: Option<&Store>,
    account_id: &str,
    provider: &str,
    observed_at_ms: i64,
    rate_limits: Option<&Value>,
) -> Option<tokio::task::JoinHandle<()>> {
    let store = store.filter(|store| store.evals_mode().enabled())?;
    let rate_limits = rate_limits.and_then(Value::as_object)?;
    let mut windows = Vec::new();
    if let Some(buckets) = rate_limits
        .get("rateLimitsByLimitId")
        .and_then(Value::as_object)
    {
        for (id, bucket) in buckets {
            add_bucket(
                &mut windows,
                account_id,
                provider,
                observed_at_ms,
                id,
                bucket,
            );
        }
    } else if let Some(bucket) = rate_limits
        .get("rateLimits")
        .filter(|value| value.is_object())
    {
        let id = bucket["limitId"].as_str().unwrap_or("default");
        add_bucket(
            &mut windows,
            account_id,
            provider,
            observed_at_ms,
            id,
            bucket,
        );
    } else {
        for (id, bucket) in rate_limits {
            add_bucket(
                &mut windows,
                account_id,
                provider,
                observed_at_ms,
                id,
                bucket,
            );
        }
    }
    if windows.is_empty() {
        return None;
    }
    let store = store.clone();
    Some(tokio::spawn(async move {
        for window in windows {
            if let Err(error) = store.insert_eval_account_window(&window).await {
                tracing::warn!(%error, provider = window.provider, "eval account window write failed");
            }
        }
    }))
}

fn add_bucket(
    windows: &mut Vec<EvalAccountWindow>,
    account_id: &str,
    provider: &str,
    observed_at_ms: i64,
    id: &str,
    bucket: &Value,
) {
    for slot in ["primary", "secondary"] {
        let window = &bucket[slot];
        if !window.is_object() {
            continue;
        }
        let Some(used) = window["usedPercent"].as_f64() else {
            tracing::debug!(
                provider,
                slot,
                "eval account window skipped without numeric usedPercent"
            );
            continue;
        };
        let mut limit_id = format!("{id}.{slot}");
        if !DimSpec::Token48.accepts(&Value::String(limit_id.clone())) {
            let digest = crate::digest::hex_sha256(id.as_bytes());
            limit_id = format!("bucket-{}.{slot}", &digest[..32]);
        }
        #[allow(clippy::cast_possible_truncation)]
        let used_ppm = (used.clamp(0.0, 100.0) * 10_000.0).round() as i64;
        windows.push(EvalAccountWindow {
            account_id: account_id.to_owned(),
            provider: provider.to_owned(),
            limit_id,
            observed_at_ms,
            used_ppm,
            resets_at_ms: window["resetsAt"]
                .as_i64()
                .and_then(|s| s.checked_mul(1_000)),
        });
    }
}

pub(super) fn legacy(
    store: Option<&Store>,
    snapshot: &super::UsageSnapshot,
    provider: &str,
    outcome: super::limiter::Outcome,
) {
    if outcome == super::limiter::Outcome::Success
        && let Some(usage) = super::find_provider(snapshot, provider)
    {
        spawn(
            store,
            provider,
            provider,
            usage.observed_at_ms,
            usage.rate_limits.as_ref(),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn eval_account_snapshot_skips_off_mode() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", tmp.path().join("artifacts"))
            .await
            .unwrap();
        store.migrate().await.unwrap();
        let limits = json!({"rateLimitsByLimitId": {"codex": {"primary": {"usedPercent": 60}}}});
        assert!(spawn_write(Some(&store), "account", "codex", 100, Some(&limits)).is_none());
        store.set_evals_mode(crate::store::eval_facts::EvalsMode::Monitor);
        spawn_write(Some(&store), "account", "codex", 100, Some(&limits))
            .expect("enabled collection")
            .await
            .unwrap();
        let rows = store.eval_account_windows(0, None, 10).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].used_ppm, 600_000);
    }

    #[test]
    fn eval_account_window_normalizes_only_numeric_usage() {
        let mut windows = Vec::new();
        add_bucket(
            &mut windows,
            "account",
            "codex",
            100,
            "codex",
            &json!({
                "primary": {"usedPercent": 12.3456, "resetsAt": 123},
                "secondary": {"resetsAt": 456}
            }),
        );
        assert_eq!(
            windows,
            [EvalAccountWindow {
                account_id: "account".into(),
                provider: "codex".into(),
                limit_id: "codex.primary".into(),
                observed_at_ms: 100,
                used_ppm: 123_456,
                resets_at_ms: Some(123_000),
            }]
        );
    }
}
