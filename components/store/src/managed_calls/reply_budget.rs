//! Reply budgets of the managed-call layers on one Machine.
//!
//! The Machine host waits for the Controller's admission, the local gateway
//! waits for the host, and gateway clients wait for the gateway. Each outer
//! layer must outlast the inner one; otherwise it reports `outcome_unknown`
//! for an effect (such as `review.start`, whose own wait is 0 ms) that the
//! Controller already admitted. Kept in the store crate so the shared wire
//! crate stays identical to the retained worker generation.

use super::protocol::Action;

/// Admission margin the Machine host grants beyond an action's own wait.
pub const HOST_MARGIN_MS: u64 = 10_000;
/// The gateway outlasts the host so the host's answer always arrives first.
pub const GATEWAY_MARGIN_MS: u64 = HOST_MARGIN_MS + 2_000;
/// Gateway clients outlast the gateway so they read its answer, not a timeout.
pub const CLIENT_MARGIN_MS: u64 = GATEWAY_MARGIN_MS + 3_000;

pub fn host_ms(action: &Action) -> u64 {
    action.wait_ms() + HOST_MARGIN_MS
}

pub fn gateway_ms(action: &Action) -> u64 {
    action.wait_ms() + GATEWAY_MARGIN_MS
}

pub fn client_ms(action: &Action) -> u64 {
    action.wait_ms() + CLIENT_MARGIN_MS
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reply_budgets_nest_host_inside_gateway_inside_client() {
        let review: Action = serde_json::from_value(json!({
            "kind": "agent_invoke", "action": "review.start",
            "arguments": {"design": true}, "operation": "op-1"
        }))
        .unwrap();
        let wait: Action = serde_json::from_value(
            json!({"kind": "wait", "call_id": "call-1", "timeout_ms": 60000}),
        )
        .unwrap();
        for action in [review, wait] {
            assert!(host_ms(&action) >= action.wait_ms() + 10_000);
            assert!(gateway_ms(&action) > host_ms(&action));
            assert!(client_ms(&action) > gateway_ms(&action));
        }
    }
}
