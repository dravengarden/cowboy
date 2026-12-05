//! Gate interface. Until admission and observations are wired up, no
//! delegation is refused, no session is paused, and availability is unknown.
use super::{AppState, SessionMeta};
use serde_json::{Value, json};

pub fn paused(_state: &AppState, _meta: &SessionMeta) -> bool {
    false
}

pub fn status(_state: &AppState, meta: &SessionMeta) -> Value {
    snapshot(meta.owner_user_id.as_deref().unwrap_or("local"))
        .unwrap_or_else(|| json!({"available":null,"reason":"unknown"}))
}

pub fn view(state: &AppState, meta: &SessionMeta) -> Value {
    let mut gate = status(state, meta);
    gate["active"] = json!(0);
    gate["max"] = json!(
        state
            .service_config
            .get(&crate::config::schema::DELEGATION_SOL_MAX_ACTIVE_PER_PARENT)
    );
    gate
}

// t3 supplies the per-owner observations. This accessor never reads usage
// from storage or the Provider in the synchronous status path.
pub type GateSnapshot = Value;

pub fn snapshot(_owner: &str) -> Option<GateSnapshot> {
    None
}
