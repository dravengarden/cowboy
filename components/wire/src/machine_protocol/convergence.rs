use serde::{Deserialize, Serialize};

use super::ComponentId;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginLifecycleOwner {
    /// Installed and removed per Machine by whoever operates it.
    #[default]
    Manual,
    /// Declared Service-side and converged onto the Machine.
    Managed,
}

/// One automatic component's distance from the Controller's desired state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentConvergence {
    pub id: ComponentId,
    pub state: ComponentConvergenceState,
    #[serde(default)]
    pub attempts: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_attempt_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ComponentConvergenceState {
    /// Eligible now; the Controller dispatches it on this pass.
    Pending,
    /// A live session still leases the installed generation.
    Draining,
    /// A previous attempt failed; waiting out its backoff.
    Retrying,
    /// The Machine acknowledged the Reconcile; waiting for the inventory that
    /// proves the exact digest is active.
    Verifying,
    /// Repeated failure against this exact digest. Needs a person.
    Blocked,
    /// Automatic convergence is stopped Service-wide.
    Frozen,
}
