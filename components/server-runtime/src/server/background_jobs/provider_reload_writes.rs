//! Retry loops for durable Provider reload and rollback store transactions.

use crate::store::Store;

pub(super) async fn retry_reload_provider_with_rollback_write(
    store: &Store,
    meta: &crate::core::SessionMeta,
    rollback_key: &str,
    rollback_value: &serde_json::Value,
) -> Result<bool, String> {
    let mut last_error = None;
    for attempt in 0..4 {
        match store
            .reload_provider_with_rollback(meta, Some((rollback_key, rollback_value)))
            .await
        {
            Ok(applied) => return Ok(applied),
            Err(error) => {
                last_error = Some(error);
                tokio::time::sleep(std::time::Duration::from_millis(50 * (1 << attempt))).await;
            }
        }
    }
    let error = last_error
        .map(|error| error.to_string())
        .unwrap_or_else(|| "durable Provider reload write failed".to_owned());
    tracing::error!(%error, session_id = %meta.id, "Provider reload write exhausted retries");
    Err(error)
}

pub(super) async fn retry_mark_reload_stop_attempted_write(
    store: &Store,
    session_id: &str,
    rollback_key: &str,
    expected_operation_id: &str,
    expected_target_version: &str,
    expected_target_digest: &str,
    rollback_value: &serde_json::Value,
) -> Result<bool, String> {
    let mut last_error = None;
    for attempt in 0..4 {
        match store
            .mark_reload_stop_attempted(
                session_id,
                rollback_key,
                expected_operation_id,
                expected_target_version,
                expected_target_digest,
                rollback_value,
            )
            .await
        {
            Ok(applied) => return Ok(applied),
            Err(error) => {
                last_error = Some(error);
                tokio::time::sleep(std::time::Duration::from_millis(50 * (1 << attempt))).await;
            }
        }
    }
    let error = last_error
        .map(|error| error.to_string())
        .unwrap_or_else(|| "durable Provider reload stop-phase write failed".to_owned());
    tracing::error!(%error, %session_id, "Provider reload stop-phase write exhausted retries");
    Err(error)
}

pub(super) async fn retry_rollback_provider_write(
    store: &Store,
    meta: &crate::core::SessionMeta,
    expected_target_version: &str,
    expected_target_digest: &str,
) -> Result<bool, String> {
    let mut last_error = None;
    for attempt in 0..4 {
        match store
            .rollback_provider_reload(meta, expected_target_version, expected_target_digest)
            .await
        {
            Ok(applied) => return Ok(applied),
            Err(error) => {
                last_error = Some(error);
                tokio::time::sleep(std::time::Duration::from_millis(50 * (1 << attempt))).await;
            }
        }
    }
    let error = last_error
        .map(|error| error.to_string())
        .unwrap_or_else(|| "durable Provider reload rollback write failed".to_owned());
    tracing::error!(%error, session_id = %meta.id, "Provider reload rollback write exhausted retries");
    Err(error)
}
