//! The pause is durable per parent. A watch's exact target/prompt key prevents
//! a live, inline or restart-recovered completion from counting twice.
use super::*;
use crate::core::settings_keys::SESSION_SOL_DELEGATION_REFUSALS_PREFIX;
use serde::Deserialize;

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Default, Deserialize, Serialize)]
struct Record {
    #[serde(default)]
    refusals: Vec<Refusal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    paused_until_ms: Option<i64>,
}

#[derive(Deserialize, Serialize)]
struct Refusal {
    target: String,
    prompt: String,
    at_ms: i64,
}

impl Record {
    fn active_pause(&self, now: i64) -> Option<i64> {
        self.paused_until_ms.filter(|until| *until > now)
    }

    fn record(&mut self, target: &str, prompt: &str, now: i64) -> bool {
        if self
            .refusals
            .iter()
            .any(|entry| entry.target == target && entry.prompt == prompt)
        {
            return false;
        }
        // A watch can complete/recover for at most one day. Retain its key
        // for a second day as well to deduplicate a retried completion.
        self.refusals
            .retain(|entry| now.saturating_sub(entry.at_ms) < 2 * DAY_MS);
        if self
            .refusals
            .iter()
            .any(|entry| now.saturating_sub(entry.at_ms) < DAY_MS)
        {
            self.paused_until_ms = Some(now.saturating_add(DAY_MS));
        } else {
            self.paused_until_ms = self.active_pause(now);
        }
        self.refusals.push(Refusal {
            target: target.to_owned(),
            prompt: prompt.to_owned(),
            at_ms: now,
        });
        true
    }
}

fn key(id: &str) -> String {
    format!("{SESSION_SOL_DELEGATION_REFUSALS_PREFIX}{id}")
}

pub(super) fn paused_until(state: &AppState, parent: &SessionMeta) -> Option<i64> {
    if !super::super::has_legacy_context(&state.hub, &parent.id) {
        return None;
    }
    state
        .hub
        .setting(&key(&parent.id))
        .and_then(|value| serde_json::from_value::<Record>(value).ok())
        .and_then(|record| record.active_pause(crate::usage::now_ms()))
}

pub(in crate::server) fn paused(state: &AppState, parent: &SessionMeta) -> bool {
    paused_until(state, parent).is_some()
}

/// Commit before the completion notice/inline receipt can escape. A failure
/// leaves the watch retryable. The retry reads durable state and does not
/// double-count a commit whose reply was lost.
pub(in crate::server) async fn record_refusal(
    state: &AppState,
    sender: &str,
    owner: Option<&str>,
    target: &str,
    prompt: &str,
) -> anyhow::Result<Option<i64>> {
    record_at(state, sender, owner, target, prompt, crate::usage::now_ms()).await
}

async fn record_at(
    state: &AppState,
    sender: &str,
    owner: Option<&str>,
    target: &str,
    prompt: &str,
    now: i64,
) -> anyhow::Result<Option<i64>> {
    // Ordinary completions must not wait on the retired policy's durable
    // pause writer. Their refusal classification still reaches the watch.
    if !super::super::has_legacy_context(&state.hub, sender) {
        return Ok(None);
    }
    let _write = state.sol_delegation_gate.refusals.lock().await;
    let owned =
        || {
            state.hub.session_info(sender).is_some_and(|info| {
                !info.meta.closing && info.meta.owner_user_id.as_deref() == owner
            }) && super::super::has_legacy_context(&state.hub, sender)
        };
    if !owned() {
        return Ok(None);
    }
    let key = key(sender);
    let expected = if let Some(store) = &state.store {
        store.get_setting(&key).await?
    } else {
        state.hub.setting(&key)
    };
    let mut record: Record = expected
        .as_ref()
        .filter(|value| !value.is_null())
        .map(|value| serde_json::from_value(value.clone()))
        .transpose()?
        .unwrap_or_default();
    let added = record.record(target, prompt, now);
    let value = json!(record);
    if !owned() {
        return Ok(None);
    }
    if added
        && let Some(store) = &state.store
        && !store
            .compare_and_put_setting(&key, expected.as_ref(), &value)
            .await?
    {
        anyhow::bail!("delegation refusal record changed during settlement");
    }
    state.hub.load_settings(vec![(key.clone(), value.clone())]);
    // A concurrent deletion may have completed before the first projection
    // existed to tombstone. Never let that race strand a session-owned key.
    if state.hub.session_info(sender).is_none() {
        state.hub.load_settings(vec![(key.clone(), Value::Null)]);
        if let Some(store) = &state.store {
            store
                .compare_and_put_setting(&key, Some(&value), &Value::Null)
                .await?;
        }
        return Ok(None);
    }
    if added {
        if capture::enabled()
            && let Some(info) = state.hub.session_info(sender)
        {
            capture_refusal(&info.meta, None, "refusal", Some((target, prompt)), now);
        }
        tracing::info!(
            event_name = signal_codes::SignalCode::CowboyDelegationRefused.as_str(),
            code = "cyber_flag",
            "executor refusal"
        );
    }
    Ok(record.active_pause(now))
}

#[cfg(test)]
mod tests;
