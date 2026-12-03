//! Automation Web Push v2 delivery drain (`docs/automations.md` §6).
//!
//! Sends rollback-safe v2 payloads (`destinationKind: "automation_run"`) using a
//! single joined eligibility + key-fetch query bound to the exact
//! `web_push_subscriptions.subscription_generation`, owner, `seen_at_ms IS NULL`,
//! capability (`max_payload_version >= 2`), preferences, and expiry.

use std::time::Duration;

use serde_json::json;

use super::super::AppState;
use crate::store::Store;
use crate::store::automations::AutomationNotificationDeliveryRecord;
use crate::web_push::{PushRequest, SubscriptionKeys, push_topic};

const BATCH: i64 = 100;
const MAX_ATTEMPTS: i64 = 5;
const FIRST_RETRY_MS: i64 = 5_000;

pub async fn tick(state: &AppState, store: &Store, now_ms: i64) -> anyhow::Result<()> {
    let due_intents = store
        .due_automation_notification_intents(now_ms, BATCH)
        .await?;
    for intent in due_intents {
        let _ = store
            .expand_automation_notification_intent(&intent.dedupe_key, now_ms)
            .await?;
    }
    let deliveries = store
        .due_automation_notification_deliveries(now_ms, BATCH)
        .await?;
    for delivery in deliveries {
        deliver_one(state, store, &delivery, now_ms).await?;
    }
    Ok(())
}

async fn deliver_one(
    state: &AppState,
    store: &Store,
    delivery: &AutomationNotificationDeliveryRecord,
    now_ms: i64,
) -> anyhow::Result<()> {
    if delivery.expires_at_ms <= now_ms {
        return store
            .finish_automation_notification_delivery(
                &delivery.dedupe_key,
                &delivery.endpoint_sha256,
                "dropped",
            )
            .await;
    }
    // Single atomic joined eligibility check + subscription key fetch using `now_ms`
    // so re-enrollment between check and fetch can never encrypt to replacement keys.
    let Some(target) = store
        .fetch_eligible_automation_delivery_target(
            &delivery.dedupe_key,
            &delivery.run_id,
            &delivery.endpoint_sha256,
            delivery.subscription_generation,
            &delivery.category,
            now_ms,
        )
        .await?
    else {
        return store
            .finish_automation_notification_delivery(
                &delivery.dedupe_key,
                &delivery.endpoint_sha256,
                "dropped",
            )
            .await;
    };
    let title = match delivery.category.as_str() {
        "failed" => "Automation failed",
        "needs_attention" => "Automation needs attention",
        _ => "Automation completed",
    };
    let tag = format!("cowboy-auto-{}", delivery.automation_id);
    let payload = json!({
        "version": 2,
        "category": "automation_attention",
        "destinationKind": "automation_run",
        "automationId": delivery.automation_id,
        "runId": delivery.run_id,
        "title": title,
        "body": delivery.headline.chars().take(140).collect::<String>(),
        "tag": tag,
    })
    .to_string();
    let ttl = u64::try_from(delivery.expires_at_ms.saturating_sub(now_ms))
        .map_or(Duration::ZERO, Duration::from_millis);
    let keys = SubscriptionKeys {
        p256dh: target.p256dh,
        auth: target.auth,
    };
    let req = PushRequest {
        payload: payload.as_bytes(),
        urgent: delivery.category != "completed",
        ttl,
        topic: &push_topic(&tag),
    };
    match state.web_push.send(&target.endpoint, &keys, &req).await {
        Ok(resp) if resp.status.is_success() => {
            store
                .finish_automation_notification_delivery(
                    &delivery.dedupe_key,
                    &delivery.endpoint_sha256,
                    "sent",
                )
                .await
        }
        Ok(resp) if matches!(resp.status.as_u16(), 404 | 410) => {
            // Generation-guarded deletion so a late 410 never deletes a replacement enrollment.
            let _ = store
                .remove_web_push_subscription_if_generation(
                    &delivery.endpoint_sha256,
                    target.subscription_generation,
                )
                .await;
            store
                .finish_automation_notification_delivery(
                    &delivery.dedupe_key,
                    &delivery.endpoint_sha256,
                    "dropped",
                )
                .await
        }
        Ok(resp)
            if resp.status.is_server_error() || matches!(resp.status.as_u16(), 408 | 425 | 429) =>
        {
            retry_or_fail(store, delivery, now_ms).await
        }
        Ok(_) => {
            store
                .finish_automation_notification_delivery(
                    &delivery.dedupe_key,
                    &delivery.endpoint_sha256,
                    "failed",
                )
                .await
        }
        Err(_) => retry_or_fail(store, delivery, now_ms).await,
    }
}

async fn retry_or_fail(
    store: &Store,
    delivery: &AutomationNotificationDeliveryRecord,
    now_ms: i64,
) -> anyhow::Result<()> {
    let attempts = delivery.attempts.saturating_add(1);
    if attempts >= MAX_ATTEMPTS {
        store
            .finish_automation_notification_delivery(
                &delivery.dedupe_key,
                &delivery.endpoint_sha256,
                "failed",
            )
            .await
    } else {
        let backoff = FIRST_RETRY_MS.saturating_mul(1_i64 << (attempts - 1).min(6));
        store
            .retry_automation_notification_delivery(
                &delivery.dedupe_key,
                &delivery.endpoint_sha256,
                attempts,
                now_ms.saturating_add(backoff),
            )
            .await
    }
}
