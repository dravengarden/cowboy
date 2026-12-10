//! Addressed refusal receipts for service-scoped sync mutations.

use super::{AppState, CommandOutcome, ProductPrincipal, apply_inbound_sync};

/// Renames use the existing state-sync mutation/patch API. An addressed
/// refusal retires only that mutation (not a peer's optimistic edit).
pub(super) fn apply_inbound_sync_with_refusal(
    state: &AppState,
    principal: &ProductPrincipal,
    sync_state: &str,
    id: String,
    name: &str,
    args: &serde_json::Value,
) -> Result<(), String> {
    let receipt =
        (name == "rename" && matches!(sync_state, "title" | "folders")).then(|| id.clone());
    let result = apply_inbound_sync(state, principal, sync_state, id, name, args);
    if let (Some(id), Err(refusal)) = (receipt, &result) {
        // Service-scoped, so no session id applies. Old clients still receive
        // Error through report_ws_result.
        state
            .hub
            .command_result("", &id, CommandOutcome::Rejected, refusal);
    }
    result
}
