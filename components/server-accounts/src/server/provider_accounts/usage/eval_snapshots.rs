use serde_json::Value;

use crate::store::Store;

pub(super) fn spawn(
    store: Option<&Store>,
    account_id: &str,
    observation: &Result<Value, &'static str>,
) {
    if let Ok(value) = observation
        && let (Some(provider), Some(at_ms)) =
            (value["provider"].as_str(), value["observed_at_ms"].as_i64())
    {
        crate::usage::eval_snapshots::spawn(
            store,
            account_id,
            provider,
            at_ms,
            value.get("rate_limits"),
        );
    }
}
