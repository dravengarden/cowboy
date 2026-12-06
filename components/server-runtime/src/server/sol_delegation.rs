//! Transition compatibility for sessions which carried the retired Sol
//! delegation guidance. Nothing opts a new session in.
use super::AppState;
use crate::core::{Hub, SessionMeta};
use cowboy::sol_delegation_delivery::{self, DeliveryState, LegacySetting};
use serde_json::{Value, json};

pub mod delivery;
pub mod gate;
mod http;

pub use http::{Update, configure_session, session};

pub fn setting(hub: &Hub, id: &str) -> Option<LegacySetting> {
    LegacySetting::decode(hub.setting(&sol_delegation_delivery::setting_key(id))?)
}

fn has_legacy_marker(hub: &Hub, id: &str) -> bool {
    hub.setting(&sol_delegation_delivery::setting_key(id))
        .is_some_and(|raw| LegacySetting::decode(raw).is_none_or(|setting| setting.enabled))
}

/// Unlike the former effective toggle (which depended on the selected
/// model), a surviving legacy context remains gated until Clear or rollover.
/// A model switch, an unconfirmed off delta or a rollback-era toggle edit
/// does not prove the old guidance is gone.
pub fn has_legacy_context(hub: &Hub, id: &str) -> bool {
    has_legacy_marker(hub, id)
        || hub
            .setting(&sol_delegation_delivery::key(id))
            .is_some_and(|raw| {
                serde_json::from_value::<DeliveryState>(raw)
                    .map_or(true, |delivery| delivery.has_legacy_state())
            })
}

/// Keep the fields expected by old Web/Agent clients, but never offer an
/// enabled or editable toggle. The legacy transition gate is independent of
/// the retired preference view.
fn view(state: &AppState, meta: &SessionMeta) -> Value {
    json!({
        "enabled": false,
        "revision": setting(&state.hub, &meta.id).map_or(0, |setting| setting.revision),
        "eligible": false,
        "effective": false,
        "retired": true,
        "gate": gate::view(state, meta),
    })
}

/// Cache-only compatibility status for agents still in legacy contexts.
pub fn status(state: &AppState, meta: &SessionMeta) -> Option<Value> {
    has_legacy_context(&state.hub, &meta.id).then(|| gate::status(state, meta))
}

/// Tests seed documents as written by a predecessor Controller, without a
/// production path that could enable a new session.
#[cfg(test)]
pub(super) async fn seed_legacy_setting(state: &AppState, id: &str, enabled: bool) {
    let key = sol_delegation_delivery::setting_key(id);
    let value = json!(LegacySetting {
        revision: 1,
        enabled,
        ..LegacySetting::default()
    });
    state
        .store
        .as_ref()
        .unwrap()
        .put_setting(&key, &value)
        .await
        .unwrap();
    state.hub.load_settings(vec![(key, value)]);
}

#[cfg(test)]
mod tests;
