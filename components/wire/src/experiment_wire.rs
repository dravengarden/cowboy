//! Wire types for immutable per-session experiment surface overrides.

use serde::{Deserialize, Serialize};

/// Machines speaking Machine 62+ accept `SessionExtensions::experiment` on
/// `StartSession`, `memory_relay::Identity::surface_id`, and the
/// `memory_relay::Request` `/mcp/direct` surface path
/// (`docs/session-ab-experimentation.md`).
pub const EXPERIMENT_EXTENSIONS_PROTOCOL_VERSION: u16 = 62;

/// Canonical catalog digest for the baseline `v1_current` Cowboy MCP profile
/// with empty feature flags (`{"schema":1,"profile":"v1_current","features":{}}`).
pub const CANONICAL_V1_CURRENT_CATALOG_DIGEST: &str =
    "sha256:a74298213c86c7f8d7f36272b69662e47d24d7d63227406afbfa7d73d93bcee6";

/// Canonical catalog digest for the unified `default` Cowboy MCP profile
/// with empty feature flags (`{"schema":1,"profile":"default","features":{}}`).
pub const CANONICAL_DEFAULT_CATALOG_DIGEST: &str =
    "sha256:b0760d9c4c4475833da2e8181cf90342253a85091468cfd57449f6b4ecb44ce2";

/// Whether `min_shim_version` is strictly newer than the baseline `0.1.0` shim
/// floor (or unparseable, which fails closed). Weaker floors like `0.0.9` and
/// equal `0.1.0` are satisfied by baseline runtimes.
#[must_use]
pub fn is_stricter_than_baseline_shim_version(version: &str) -> bool {
    let baseline = semver::Version::new(0, 1, 0);
    semver::Version::parse(version).map_or(true, |parsed| parsed > baseline)
}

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

impl ExperimentExtensionOverrides {
    /// Whether the Cowboy MCP override fields require non-baseline runtime
    /// delivery (profile, catalog digest, or a shim floor strictly above `0.1.0`).
    #[must_use]
    pub fn requires_cowboy_mcp_delivery(&self) -> bool {
        let non_baseline_cowboy_profile = self
            .cowboy_mcp_profile
            .as_deref()
            .is_some_and(|profile| !matches!(profile, "default" | "v1_current"));
        let non_canonical_catalog = match (
            self.cowboy_mcp_profile.as_deref(),
            self.cowboy_mcp_catalog_digest.as_deref(),
        ) {
            (_, None) => false,
            (Some("default"), Some(digest)) => digest != CANONICAL_DEFAULT_CATALOG_DIGEST,
            (Some("v1_current"), Some(digest)) => digest != CANONICAL_V1_CURRENT_CATALOG_DIGEST,
            (None, Some(digest)) => {
                digest != CANONICAL_DEFAULT_CATALOG_DIGEST
                    && digest != CANONICAL_V1_CURRENT_CATALOG_DIGEST
            }
            (Some(_), Some(_)) => true,
        };
        let stricter_min_shim = self
            .cowboy_mcp_min_shim_version
            .as_deref()
            .is_some_and(is_stricter_than_baseline_shim_version);
        non_baseline_cowboy_profile || non_canonical_catalog || stricter_min_shim
    }

    /// Whether these overrides change runtime-Machine behavior relative to an
    /// unassigned baseline launch.
    ///
    /// Baseline-equivalent assignments (for example `cowboy_mcp` `v1_current`
    /// with the canonical default catalog digest and `<= 0.1.0` shim floor, or
    /// `matrix_mcp` `legacy_hybrid` on `/mcp`) behave identically on Machines
    /// below [`EXPERIMENT_EXTENSIONS_PROTOCOL_VERSION`] once
    /// `SessionExtensions::experiment` is omitted from the wire frame. Any
    /// non-baseline profile, catalog digest, surface, path, or stricter shim
    /// floor must be delivered to a protocol-62+ runtime Machine and fails
    /// closed otherwise.
    #[must_use]
    pub fn requires_machine_delivery(&self) -> bool {
        let non_baseline_memory_surface = self
            .memory_surface_id
            .as_deref()
            .is_some_and(|surface| surface != "legacy_hybrid");
        let non_baseline_memory_path = self
            .memory_mcp_path
            .as_deref()
            .is_some_and(|path| path != "/mcp");
        non_baseline_memory_surface
            || non_baseline_memory_path
            || self.requires_cowboy_mcp_delivery()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime_wire::{SESSION_EXTENSIONS_SCHEMA, SessionExtensions};

    #[derive(Debug, Deserialize, PartialEq, Eq)]
    #[serde(deny_unknown_fields)]
    struct LegacySessionExtensions {
        schema: u16,
        memory_tools: bool,
        memory_recall: bool,
    }

    #[test]
    fn baseline_equivalent_overrides_do_not_require_machine_delivery() {
        assert!(!ExperimentExtensionOverrides::default().requires_machine_delivery());
        assert!(
            !ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("v1_current".to_owned()),
                cowboy_mcp_catalog_digest: Some(CANONICAL_V1_CURRENT_CATALOG_DIGEST.to_owned()),
                cowboy_mcp_min_shim_version: Some("0.1.0".to_owned()),
                ..Default::default()
            }
            .requires_machine_delivery()
        );
        assert!(
            !ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("v1_current".to_owned()),
                cowboy_mcp_catalog_digest: Some(CANONICAL_V1_CURRENT_CATALOG_DIGEST.to_owned()),
                cowboy_mcp_min_shim_version: Some("0.0.9".to_owned()),
                ..Default::default()
            }
            .requires_machine_delivery()
        );
        assert!(!is_stricter_than_baseline_shim_version("0.0.9"));
        assert!(!is_stricter_than_baseline_shim_version("0.1.0"));
        assert!(is_stricter_than_baseline_shim_version("0.1.1"));
        assert!(is_stricter_than_baseline_shim_version("0.2.0"));
        assert!(is_stricter_than_baseline_shim_version("not-a-semver"));
        assert!(
            !ExperimentExtensionOverrides {
                memory_surface_id: Some("legacy_hybrid".to_owned()),
                memory_mcp_path: Some("/mcp".to_owned()),
                ..Default::default()
            }
            .requires_machine_delivery()
        );
        assert!(
            !ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("default".to_owned()),
                cowboy_mcp_catalog_digest: Some(CANONICAL_DEFAULT_CATALOG_DIGEST.to_owned()),
                cowboy_mcp_min_shim_version: Some("0.1.0".to_owned()),
                ..Default::default()
            }
            .requires_machine_delivery()
        );
        assert!(
            !ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("default".to_owned()),
                cowboy_mcp_catalog_digest: Some(CANONICAL_DEFAULT_CATALOG_DIGEST.to_owned()),
                cowboy_mcp_min_shim_version: Some("0.0.9".to_owned()),
                ..Default::default()
            }
            .requires_machine_delivery()
        );
    }

    #[test]
    fn non_baseline_overrides_require_machine_delivery() {
        for overrides in [
            ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("v2_compact".to_owned()),
                ..Default::default()
            },
            ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("default".to_owned()),
                cowboy_mcp_catalog_digest: Some(CANONICAL_V1_CURRENT_CATALOG_DIGEST.to_owned()),
                cowboy_mcp_min_shim_version: Some("0.1.0".to_owned()),
                ..Default::default()
            },
            ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("default".to_owned()),
                cowboy_mcp_catalog_digest: Some("sha256:custom-feature-catalog".to_owned()),
                cowboy_mcp_min_shim_version: Some("0.1.0".to_owned()),
                ..Default::default()
            },
            ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("v1_current".to_owned()),
                cowboy_mcp_catalog_digest: Some("sha256:custom-feature-catalog".to_owned()),
                cowboy_mcp_min_shim_version: Some("0.1.0".to_owned()),
                ..Default::default()
            },
            ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("v1_current".to_owned()),
                cowboy_mcp_min_shim_version: Some("0.2.0".to_owned()),
                ..Default::default()
            },
            ExperimentExtensionOverrides {
                memory_surface_id: Some("direct_v1".to_owned()),
                memory_mcp_path: Some("/mcp/direct".to_owned()),
                ..Default::default()
            },
            ExperimentExtensionOverrides {
                memory_surface_id: Some("blitz_lean".to_owned()),
                memory_mcp_path: Some("/mcp/blitz".to_owned()),
                ..Default::default()
            },
            ExperimentExtensionOverrides {
                memory_mcp_path: Some("/mcp/direct".to_owned()),
                ..Default::default()
            },
            ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("future_profile".to_owned()),
                ..Default::default()
            },
        ] {
            assert!(overrides.requires_machine_delivery(), "{overrides:?}");
        }
    }

    #[test]
    fn stripped_session_extensions_parses_on_pre_experiment_machine() {
        let stripped = SessionExtensions {
            schema: SESSION_EXTENSIONS_SCHEMA,
            memory_tools: true,
            memory_recall: true,
            experiment: None,
        };
        let wire = serde_json::to_value(&stripped).unwrap();
        assert!(wire.get("experiment").is_none());
        let decoded: LegacySessionExtensions = serde_json::from_value(wire).unwrap();
        assert_eq!(
            decoded,
            LegacySessionExtensions {
                schema: SESSION_EXTENSIONS_SCHEMA,
                memory_tools: true,
                memory_recall: true,
            }
        );

        let with_experiment = SessionExtensions {
            experiment: Some(Box::new(ExperimentExtensionOverrides {
                cowboy_mcp_profile: Some("v1_current".to_owned()),
                ..Default::default()
            })),
            ..stripped
        };
        let wire_with_exp = serde_json::to_value(&with_experiment).unwrap();
        assert!(wire_with_exp.get("experiment").is_some());
        assert!(serde_json::from_value::<LegacySessionExtensions>(wire_with_exp).is_err());
    }
}
