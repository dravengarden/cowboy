//! Dispatch-time guidance delivery (D4). The claim is durable before the
//! Supervisor sends the prompt; only a carrying echo followed by agent
//! output changes the delivered value.
#[path = "guidance.rs"]
mod guidance;

use super::{AppState, effective, source_value};
use crate::core::Hub;
use crate::store::{Store, session_widgets::order::ClearOrder};
use cowboy::sol_delegation_delivery::{self, Claim, DeliveryState};
use serde_json::{Value, json};

const UNAVAILABLE: &str = "Sol delegation delivery could not be recorded; the message stays queued";

fn read(raw: Option<&Value>) -> Result<DeliveryState, &'static str> {
    raw.map_or(Ok(DeliveryState::default()), |value| {
        serde_json::from_value(value.clone()).map_err(|_| UNAVAILABLE)
    })
}

fn skipped(content: &[Value]) -> bool {
    crate::session_context::is_command_blocks(content)
        || crate::wrap_up::is_compaction_prompt_blocks(content)
}

fn reminder(target: bool) -> String {
    let text = if target {
        guidance::GUIDANCE
    } else {
        guidance::OFF_NOTICE
    };
    format!("<system-reminder>\n{text}\n</system-reminder>")
}

/// Called only after dispatch provenance has fixed the cmid, never from
/// Steer. Keep the session's Clear order until the synchronous handoff so
/// Clear cannot retire the claim between the CAS and the appended block.
pub(in crate::server) async fn claim(
    state: &AppState,
    id: &str,
    cmid: &str,
    content: &[Value],
) -> Result<Option<ClearOrder>, &'static str> {
    if skipped(content) {
        return Ok(None);
    }
    let hub = &state.hub;
    // No store access or additional ordering for a session off from birth.
    if !source_value(hub, id) && hub.setting(&sol_delegation_delivery::key(id)).is_none() {
        return Ok(None);
    }
    let order = crate::store::session_widgets::order::order_session_clear(id).await;
    let info = hub.session_info(id).ok_or(UNAVAILABLE)?;
    claim_in(
        hub,
        state.store.as_ref(),
        id,
        cmid,
        effective(state, &info.meta),
    )
    .await?;
    Ok(Some(order))
}

async fn claim_in(
    hub: &Hub,
    store: Option<&Store>,
    id: &str,
    cmid: &str,
    effective: bool,
) -> Result<(), &'static str> {
    let key = sol_delegation_delivery::key(id);
    let expected = hub.setting(&key);
    let mut state = read(expected.as_ref())?;
    if state.claimed.is_some()
        && let Some((_, _, history, _)) = hub.hot_events_before(id, u64::MAX)
    {
        sol_delegation_delivery::confirm_from_history(&mut state, &history);
    }
    // A retry of the same prompt gets the exact persisted text even if the
    // preference or the running Controller's guidance changed meanwhile.
    if state.claim_for(Some(cmid)).is_none() {
        state.claimed = state.target(effective).map(|target| Claim {
            cmid: cmid.to_owned(),
            target,
            text: reminder(target),
        });
    }
    if state == read(expected.as_ref())? {
        return Ok(());
    }
    persist(hub, store, &key, expected, json!(state)).await
}

fn project(hub: &Hub, key: &str, expected: Option<&Value>, value: Value) -> bool {
    hub.with_settings_mut(|settings| {
        if settings.get(key).filter(|value| !value.is_null()) != expected {
            return false;
        }
        settings.insert(key.to_owned(), value);
        true
    })
}

/// The Hub's confirmation and reset writes use the FIFO store writer. Flush
/// them before a new direct CAS, or an older write could replace a new claim.
async fn persist(
    hub: &Hub,
    store: Option<&Store>,
    key: &str,
    expected: Option<Value>,
    value: Value,
) -> Result<(), &'static str> {
    let store = store.ok_or(UNAVAILABLE)?;
    if hub.has_store_writer() {
        let receipt = hub.store_barrier().ok_or(UNAVAILABLE)?;
        if !matches!(
            tokio::time::timeout(std::time::Duration::from_secs(10), receipt).await,
            Ok(Ok(Ok(true)))
        ) {
            return Err(UNAVAILABLE);
        }
    }
    if hub.setting(key) != expected {
        return Err(UNAVAILABLE);
    }
    let durable = store.get_setting(key).await.map_err(|_| UNAVAILABLE)?;
    if durable.as_ref().filter(|value| !value.is_null()) == expected.as_ref()
        && matches!(
            store
                .compare_and_put_setting(key, durable.as_ref(), &value)
                .await,
            Ok(true)
        )
    {
        return project(hub, key, expected.as_ref(), value)
            .then_some(())
            .ok_or(UNAVAILABLE);
    }
    // A lost reply may already have committed this exact claim. Otherwise
    // observe the durable document and let the retained prompt retry.
    let durable = store.get_setting(key).await.map_err(|_| UNAVAILABLE)?;
    let committed = durable.as_ref() == Some(&value);
    let projected = project(hub, key, expected.as_ref(), durable.unwrap_or(Value::Null));
    (committed && projected).then_some(()).ok_or(UNAVAILABLE)
}

/// Native forks alone retain the source's agent history and thus its
/// delivered value. An in-flight claim belongs to the source's cmid, never
/// the fork. The destination is still staging, before any dispatch.
pub(in crate::server) async fn copy_for_native_fork(
    state: &AppState,
    source: &str,
    destination: &str,
) -> Result<(), String> {
    let hub = &state.hub;
    let key = sol_delegation_delivery::key(destination);
    if hub.setting(&key).is_some() {
        return Ok(());
    }
    let Some(raw) = hub.setting(&sol_delegation_delivery::key(source)) else {
        return Ok(());
    };
    let mut delivery = read(Some(&raw))?;
    delivery.claimed = None;
    persist(hub, state.store.as_ref(), &key, None, json!(delivery)).await?;
    Ok(())
}

#[cfg(test)]
mod tests;
