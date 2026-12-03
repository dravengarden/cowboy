//! Wire types for immutable per-session experiment surface overrides.

use serde::{Deserialize, Serialize};

/// Optional immutable experiment surface overrides resolved by the Controller
/// at session creation and delivered through the session extension descriptor.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExperimentExtensionOverrides {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_surface_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_mcp_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cowboy_mcp_profile: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cowboy_mcp_catalog_digest: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cowboy_mcp_min_shim_version: Option<String>,
}
