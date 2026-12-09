//! Pure Plugin convergence decisions, shared by the host CLI and read-only
//! upgrade diagnostics. The catalog selects bytes; membership selects slots.

use super::{MachinePlugins, UnlistedPolicy};
use crate::plugin_catalog::PluginReleaseState;
use cowboy_provider_sdk::{Architecture, OperatingSystem};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Deserialize)]
pub struct CatalogRelease {
    pub plugin_id: String,
    pub plugin_version: String,
    #[serde(default, deserialize_with = "nullable_digest")]
    pub artifact_digest: String,
    #[serde(default)]
    pub release_state: String,
    #[serde(default)]
    pub supported_platforms: Vec<SupportedPlatform>,
}

impl From<&crate::plugin_catalog::PluginCatalogEntry> for CatalogRelease {
    fn from(entry: &crate::plugin_catalog::PluginCatalogEntry) -> Self {
        Self {
            plugin_id: entry.plugin_id.clone(),
            plugin_version: entry.plugin_version.clone(),
            artifact_digest: entry.artifact_digest.clone().unwrap_or_default(),
            release_state: match entry.release_state {
                PluginReleaseState::Ready => "ready",
                PluginReleaseState::Unbound => "unbound",
            }
            .into(),
            supported_platforms: entry
                .supported_platforms
                .iter()
                .map(|platform| SupportedPlatform {
                    os: match platform.os {
                        OperatingSystem::Linux => "linux",
                        OperatingSystem::Macos => "macos",
                    }
                    .into(),
                    architecture: match platform.architecture {
                        Architecture::X86_64 => "x86_64",
                        Architecture::Aarch64 => "aarch64",
                    }
                    .into(),
                })
                .collect(),
        }
    }
}

// Unbound Catalog entries serialize their optional digest as null. Keep them
// in the inventory; latest_ready must exclude them without blocking other
// Plugins' signed, ready releases.
fn nullable_digest<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(deserializer)?.unwrap_or_default())
}

#[derive(Debug, Clone, Deserialize)]
pub struct SupportedPlatform {
    #[serde(default)]
    pub os: String,
    #[serde(default)]
    pub architecture: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct InstalledPlugin {
    pub plugin_id: String,
    #[serde(default)]
    pub plugin_version: String,
    #[serde(default)]
    pub active_session_leases: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct MachineTarget {
    pub id: String,
    #[serde(default)]
    pub platform: String,
    #[serde(default)]
    pub architecture: String,
    #[serde(default)]
    pub connected: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StepKind {
    /// The Machine should run this Plugin and does not.
    Install,
    /// The Machine runs an older release than the Catalog's newest ready one.
    Upgrade,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ConvergeStep {
    pub kind: StepKind,
    pub plugin: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    pub to: String,
    pub digest: String,
    pub operation_id: String,
}

/// An installed Plugin the Service-side document does not declare, on a Machine
/// whose policy is to remove those.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RemovalStep {
    pub plugin: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SkippedPlugin {
    pub plugin: String,
    /// Machine-readable planner decision. Keep the CLI's JSON unchanged.
    #[serde(skip)]
    pub skip_reason: SkipReason,
    pub reason: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SkipReason {
    Leases { count: u64 },
    AheadOfCatalog,
    NoPlatformRelease { declared: bool },
    UnlistedKept,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct MachinePlan {
    pub machine: String,
    pub steps: Vec<ConvergeStep>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub removals: Vec<RemovalStep>,
    pub skipped: Vec<SkippedPlugin>,
}

/// Ordinal comparison over dot-separated numeric versions. A non-numeric part
/// compares as 0 rather than failing: an unexpected version string must not be
/// able to stop a fleet mid-convergence.
#[must_use]
pub fn compare_versions(left: &str, right: &str) -> Ordering {
    let mut left = left.split('.');
    let mut right = right.split('.');
    loop {
        let (a, b) = (left.next(), right.next());
        if a.is_none() && b.is_none() {
            return Ordering::Equal;
        }
        let a: u64 = a.unwrap_or("0").parse().unwrap_or(0);
        let b: u64 = b.unwrap_or("0").parse().unwrap_or(0);
        match a.cmp(&b) {
            Ordering::Equal => {}
            other => return other,
        }
    }
}

/// The newest `ready` release per Plugin that declares this Machine's exact
/// platform. A release in another state, or without a matching platform, is
/// not a target: the Catalog is the authority on what may be installed, and an
/// undeclared platform is not evidence of compatibility.
#[must_use]
pub fn latest_ready<'a>(
    releases: &'a [CatalogRelease],
    platform: &str,
    architecture: &str,
) -> BTreeMap<&'a str, &'a CatalogRelease> {
    let mut latest: BTreeMap<&str, &CatalogRelease> = BTreeMap::new();
    for release in releases {
        if release.release_state != "ready" || release.artifact_digest.is_empty() {
            continue;
        }
        if !release
            .supported_platforms
            .iter()
            .any(|supported| supported.os == platform && supported.architecture == architecture)
        {
            continue;
        }
        latest
            .entry(release.plugin_id.as_str())
            .and_modify(|current| {
                if compare_versions(&release.plugin_version, &current.plugin_version)
                    == Ordering::Greater
                {
                    *current = release;
                }
            })
            .or_insert(release);
    }
    latest
}

/// One stable identity per (Machine, Plugin, target version). Reusing it after
/// a lost response is observation, never a second installation.
#[must_use]
pub fn operation_id(machine: &str, plugin: &str, version: &str) -> String {
    let sanitize = |value: &str| -> String {
        value
            .chars()
            .map(|character| {
                if character.is_ascii_alphanumeric() {
                    character
                } else {
                    '-'
                }
            })
            .collect()
    };
    let id = format!(
        "{}-{}-{}-converge",
        sanitize(machine),
        sanitize(plugin),
        sanitize(version)
    );
    id.chars().take(128).collect()
}

/// Decide what one Machine needs. Pure: every input is an observation.
///
/// `declared` is the Service-side membership for this Machine. Without one the
/// Machine is unmanaged: its installed Plugins are kept current and nothing is
/// added or removed, because "which Plugins belong here" was never stated.
#[must_use]
pub fn plan_machine(
    machine: &MachineTarget,
    releases: &[CatalogRelease],
    installed: &[InstalledPlugin],
    only: &[String],
    declared: Option<&MachinePlugins>,
) -> MachinePlan {
    let latest = latest_ready(releases, &machine.platform, &machine.architecture);
    let mut plan = MachinePlan {
        machine: machine.id.clone(),
        ..MachinePlan::default()
    };
    let selected = |plugin: &str| only.is_empty() || only.iter().any(|id| id == plugin);
    for plugin in installed {
        if !selected(&plugin.plugin_id) {
            continue;
        }
        if let Some(declared) =
            declared.filter(|declared| !declared.plugins.contains(&plugin.plugin_id))
        {
            match declared.unlisted {
                UnlistedPolicy::Uninstall => {
                    plan.removals.push(RemovalStep {
                        plugin: plugin.plugin_id.clone(),
                        version: plugin.plugin_version.clone(),
                    });
                }
                UnlistedPolicy::Keep => {
                    plan.skipped.push(SkippedPlugin {
                        plugin: plugin.plugin_id.clone(),
                        skip_reason: SkipReason::UnlistedKept,
                        reason: "not declared for this Machine; unlisted Plugins are kept"
                            .to_owned(),
                    });
                }
            }
            continue;
        }
        let Some(target) = latest.get(plugin.plugin_id.as_str()) else {
            plan.skipped.push(SkippedPlugin {
                plugin: plugin.plugin_id.clone(),
                skip_reason: SkipReason::NoPlatformRelease {
                    declared: declared.is_some(),
                },
                reason: format!(
                    "no ready {}/{} release in the Catalog",
                    machine.platform, machine.architecture
                ),
            });
            continue;
        };
        match compare_versions(&plugin.plugin_version, &target.plugin_version) {
            Ordering::Equal => continue,
            // Installed ahead of the Catalog is a real condition: a release was
            // withdrawn, or this Machine was installed from elsewhere.
            // Downgrading is never implied by "converge".
            Ordering::Greater => {
                plan.skipped.push(SkippedPlugin {
                    plugin: plugin.plugin_id.clone(),
                    skip_reason: SkipReason::AheadOfCatalog,
                    reason: format!(
                        "installed {} is ahead of Catalog {}",
                        plugin.plugin_version, target.plugin_version
                    ),
                });
                continue;
            }
            Ordering::Less => {}
        }
        if plugin.active_session_leases > 0 {
            plan.skipped.push(SkippedPlugin {
                plugin: plugin.plugin_id.clone(),
                skip_reason: SkipReason::Leases {
                    count: plugin.active_session_leases,
                },
                reason: format!(
                    "holds {} active session lease(s)",
                    plugin.active_session_leases
                ),
            });
            continue;
        }
        plan.steps.push(ConvergeStep {
            kind: StepKind::Upgrade,
            plugin: plugin.plugin_id.clone(),
            from: Some(plugin.plugin_version.clone()),
            to: target.plugin_version.clone(),
            digest: target.artifact_digest.clone(),
            operation_id: operation_id(&machine.id, &plugin.plugin_id, &target.plugin_version),
        });
    }
    let Some(declared) = declared else {
        return plan;
    };
    for plugin in &declared.plugins {
        if !selected(plugin) || installed.iter().any(|current| current.plugin_id == *plugin) {
            continue;
        }
        let Some(target) = latest.get(plugin.as_str()) else {
            plan.skipped.push(SkippedPlugin {
                plugin: plugin.clone(),
                skip_reason: SkipReason::NoPlatformRelease { declared: true },
                reason: format!(
                    "declared but has no ready {}/{} release in the Catalog",
                    machine.platform, machine.architecture
                ),
            });
            continue;
        };
        plan.steps.push(ConvergeStep {
            kind: StepKind::Install,
            plugin: plugin.clone(),
            from: None,
            to: target.plugin_version.clone(),
            digest: target.artifact_digest.clone(),
            operation_id: operation_id(&machine.id, plugin, &target.plugin_version),
        });
    }
    plan
}
