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

pub(super) fn deserialize_provider_contracts<'de, D>(
    deserializer: D,
) -> Result<Option<cowboy_provider_sdk::ProviderContractInventory>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let Some(mut value) = Option::<serde_json::Value>::deserialize(deserializer)? else {
        return Ok(None);
    };
    if let Some(object) = value.as_object_mut() {
        for (legacy, current) in [
            ("min_release_schema", "min_runtime_binding_schema"),
            ("max_release_schema", "max_runtime_binding_schema"),
        ] {
            if let Some(legacy_value) = object.remove(legacy) {
                if object.contains_key(current) {
                    return Err(serde::de::Error::custom(format!(
                        "duplicate Provider contract field {current}"
                    )));
                }
                object.insert(current.to_owned(), legacy_value);
            }
        }
    }
    serde_json::from_value(value)
        .map(Some)
        .map_err(serde::de::Error::custom)
}
