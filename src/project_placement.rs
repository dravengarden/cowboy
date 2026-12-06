//! Service-owned runtime policy. Project roots remain owned by their Machines.
use anyhow::ensure;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
};

/// Host-owned admission intersected with the editable project preference.
/// CLI arguments keep this out of durable reader formats: an older Controller
/// rejects the unknown flag instead of silently ignoring a new restriction.
#[derive(Debug, Default)]
pub struct RuntimeRestrictions(BTreeMap<String, BTreeSet<String>>);

/// Host-owned preference order, independent of the hard admission policy.
/// No persistent schema or Machine wire field is needed for this hint.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct RuntimePreferences(BTreeMap<String, Vec<String>>);

/// Providers whose usage reads and resets contact the vendor only from a
/// Machine host policy names explicitly (fail closed without a pin).
pub const PINNED_VENDOR_PROVIDERS: &[&str] = &["claude-code", "antigravity"];

fn runtime_binding<'a>(binding: &'a str, kind: &str) -> anyhow::Result<(&'a str, &'a str)> {
    let (provider, machine) = binding
        .split_once('=')
        .ok_or_else(|| anyhow::anyhow!("Provider runtime {kind} must be provider=machine"))?;
    let valid = |value: &str| {
        !value.is_empty()
            && value.len() <= 128
            && value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    };
    ensure!(
        valid(provider) && valid(machine),
        "invalid Provider runtime {kind}"
    );
    Ok((provider, machine))
}

impl RuntimeRestrictions {
    pub fn parse(bindings: &[String]) -> anyhow::Result<Self> {
        let mut providers: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for binding in bindings {
            let (provider, machine) = runtime_binding(binding, "restriction")?;
            providers
                .entry(provider.into())
                .or_default()
                .insert(machine.into());
        }
        Ok(Self(providers))
    }

    pub fn allows(&self, provider: &str, machine: &str) -> bool {
        self.0
            .get(provider)
            .is_none_or(|machines| machines.contains(machine))
    }

    pub fn single_allowed(&self, provider: &str) -> Option<&str> {
        self.0
            .get(provider)
            .filter(|machines| machines.len() == 1)
            .and_then(BTreeSet::first)
            .map(String::as_str)
    }

    /// Whether host policy names this exact Machine for the Provider. Unlike
    /// [`Self::allows`], an unrestricted Provider is refused: native-only
    /// Providers (Claude and Antigravity) send vendor requests only from a
    /// pinned Machine, so a missing restriction fails closed instead of
    /// allowing every Machine.
    pub fn pinned(&self, provider: &str, machine: &str) -> bool {
        self.0
            .get(provider)
            .is_some_and(|machines| machines.contains(machine))
    }

    /// [`Self::allows`], and [`Self::pinned`] for a Provider whose vendor
    /// requests must come from an explicitly pinned Machine (Claude and
    /// Antigravity).
    pub fn allows_vendor_request(&self, provider: &str, machine: &str) -> bool {
        if PINNED_VENDOR_PROVIDERS.contains(&provider) {
            self.pinned(provider, machine)
        } else {
            self.allows(provider, machine)
        }
    }

    pub fn check(&self, provider: &str, machine: &str) -> Result<(), String> {
        if self.allows(provider, machine) {
            Ok(())
        } else {
            Err(format!(
                "Provider {provider} is not permitted to run on Machine {machine}"
            ))
        }
    }
}

impl RuntimePreferences {
    pub fn parse(bindings: &[String]) -> anyhow::Result<Self> {
        let mut providers: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for binding in bindings {
            let (provider, machine) = runtime_binding(binding, "preference")?;
            let machines = providers.entry(provider.into()).or_default();
            if !machines.iter().any(|id| id == machine) {
                machines.push(machine.into());
            }
        }
        Ok(Self(providers))
    }

    pub fn preferred(&self, provider: &str) -> &[String] {
        self.0.get(provider).map_or(&[], Vec::as_slice)
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Disabled,
    Local,
    Remote,
    #[default]
    Either,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Policy {
    pub agent_mode: Mode,
    pub hosts_projects: bool,
    /// None permits any enrolled target; an empty set permits none.
    pub remote_targets: Option<Vec<String>>,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            agent_mode: Mode::Either,
            hosts_projects: true,
            remote_targets: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Configuration {
    pub schema: u16,
    pub revision: String,
    pub default_runtime_machine_id: Option<String>,
    pub machines: BTreeMap<String, Policy>,
}

impl Configuration {
    pub fn policy(&self, machine: &str) -> Policy {
        self.machines.get(machine).cloned().unwrap_or_default()
    }

    pub fn allows(&self, runtime: &str, target: &str) -> bool {
        let policy = self.policy(runtime);
        if !self.policy(target).hosts_projects {
            return false;
        }
        if runtime == target {
            return matches!(policy.agent_mode, Mode::Local | Mode::Either);
        }
        matches!(policy.agent_mode, Mode::Remote | Mode::Either)
            && policy
                .remote_targets
                .as_ref()
                .is_none_or(|targets| targets.iter().any(|id| id == target))
    }
}

pub struct Store {
    path: PathBuf,
    value: parking_lot::Mutex<Configuration>,
}

impl Store {
    pub fn new(
        directory: &Path,
        default_runtime_machine_id: Option<String>,
    ) -> anyhow::Result<Self> {
        let path = directory.join("project-placement.json");
        let value: Configuration = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Configuration {
                schema: 1,
                revision: "bootstrap".into(),
                default_runtime_machine_id,
                machines: BTreeMap::new(),
            },
            Err(error) => return Err(error.into()),
        };
        ensure!(
            value.schema == 1 && !value.revision.is_empty(),
            "invalid project placement configuration"
        );
        Ok(Self {
            path,
            value: parking_lot::Mutex::new(value),
        })
    }

    pub fn snapshot(&self) -> Configuration {
        self.value.lock().clone()
    }

    pub fn update(
        &self,
        expected_revision: &str,
        machine: String,
        policy: Policy,
        preferred: bool,
    ) -> anyhow::Result<Configuration> {
        let mut current = self.value.lock();
        ensure!(
            current.revision == expected_revision,
            "Machine policies changed; reload before saving"
        );
        let mut next = current.clone();
        next.machines.insert(machine.clone(), policy);
        if preferred {
            next.default_runtime_machine_id = Some(machine);
        } else if next.default_runtime_machine_id.as_ref() == Some(&machine) {
            next.default_runtime_machine_id = None;
        }
        next.revision = format!("placement-{:032x}", rand::random::<u128>());
        crate::owned_json::write(&self.path, &next)?;
        *current = next.clone();
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_preferences_preserve_provider_order_and_deduplicate() {
        let preferences = RuntimePreferences::parse(&[
            "codex=ovh".into(),
            "antigravity=hawk".into(),
            "codex=hawk".into(),
            "codex=ovh".into(),
            "codex=backup_1.example".into(),
            "antigravity=ovh".into(),
            "antigravity=hawk".into(),
        ])
        .unwrap();
        assert_eq!(
            preferences.preferred("codex"),
            ["ovh", "hawk", "backup_1.example"]
        );
        assert_eq!(preferences.preferred("antigravity"), ["hawk", "ovh"]);
        assert!(preferences.preferred("codex-deepseek").is_empty());
        let empty = RuntimePreferences::parse(&[]).unwrap();
        assert_eq!(empty, RuntimePreferences::default());
        assert!(empty.preferred("codex").is_empty());
    }

    #[test]
    fn runtime_preferences_use_the_same_identifier_rules_as_restrictions() {
        for malformed in [
            "".into(),
            "codex".into(),
            "=ovh".into(),
            "codex=".into(),
            "codex=ovh=hawk".into(),
            "codex= ovh".into(),
            "code/x=ovh".into(),
            "codex=机器".into(),
            format!("{}=ovh", "c".repeat(129)),
            format!("codex={}", "m".repeat(129)),
        ] {
            assert!(RuntimePreferences::parse(std::slice::from_ref(&malformed)).is_err());
            assert!(RuntimeRestrictions::parse(&[malformed]).is_err());
        }
    }

    #[test]
    fn single_allowed_runtime_requires_exactly_one_distinct_machine() {
        let policy = RuntimeRestrictions::parse(&[
            "claude-code=ovh".into(),
            "claude-code=ovh".into(),
            "antigravity=ovh".into(),
            "antigravity=hawk".into(),
        ])
        .unwrap();
        assert_eq!(policy.single_allowed("claude-code"), Some("ovh"));
        assert_eq!(policy.single_allowed("antigravity"), None);
        assert_eq!(policy.single_allowed("codex"), None);
        assert_eq!(policy.single_allowed("claude-deepseek"), None);
        assert_eq!(
            RuntimeRestrictions::default().single_allowed("claude-code"),
            None
        );
    }

    #[test]
    fn runtime_restrictions_fail_closed_for_new_machines_and_keep_variants_independent() {
        let policy = RuntimeRestrictions::parse(&[
            "codex=ovh".into(),
            "claude-code=ovh".into(),
            "claude-code=backup".into(),
        ])
        .unwrap();
        assert!(policy.allows("codex", "ovh"));
        assert!(policy.allows("claude-code", "backup"));
        for machine in ["hawk", "falcon", "macbook-air", "local", "new-machine"] {
            assert!(!policy.allows("codex", machine));
            assert!(!policy.allows("claude-code", machine));
            assert!(policy.allows("codex-deepseek", machine));
            assert!(policy.allows("claude-deepseek", machine));
        }
        for malformed in [
            "",
            "codex",
            "=ovh",
            "codex=",
            "codex=ovh=hawk",
            "codex= ovh",
        ] {
            assert!(RuntimeRestrictions::parse(&[malformed.into()]).is_err());
        }
    }

    #[test]
    fn pinned_vendor_providers_need_an_explicit_pinned_machine() {
        let none = RuntimeRestrictions::parse(&[]).unwrap();
        // Sessions of an unrestricted Provider may run anywhere, but pinned
        // native-only Providers never send vendor requests without a pin.
        assert!(none.allows("claude-code", "hawk"));
        assert!(none.allows("antigravity", "hawk"));
        assert!(none.allows_vendor_request("codex", "hawk"));
        for provider in ["claude-code", "antigravity"] {
            assert!(!none.allows_vendor_request(provider, "ovh"));
            assert!(!none.allows_vendor_request(provider, "hawk"));
            assert!(!none.allows_vendor_request(provider, "local"));
            let ovh = RuntimeRestrictions::parse(&[format!("{provider}=ovh")]).unwrap();
            assert!(ovh.allows_vendor_request(provider, "ovh"));
            assert!(!ovh.allows_vendor_request(provider, "hawk"));
            assert!(!ovh.allows_vendor_request(provider, "falcon"));
            // Controller-local bootstrap is never pinned unless named.
            assert!(!ovh.allows_vendor_request(provider, "local"));
        }
    }

    #[test]
    fn remote_only_policy_is_durable_and_enforces_both_ends() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path(), Some("ovh".into())).unwrap();
        let policy = Policy {
            agent_mode: Mode::Remote,
            hosts_projects: false,
            remote_targets: Some(vec!["hawk".into()]),
        };
        let saved = store
            .update("bootstrap", "ovh".into(), policy.clone(), true)
            .unwrap();
        assert!(saved.allows("ovh", "hawk"));
        assert!(!saved.allows("ovh", "ovh"));
        assert!(!saved.allows("ovh", "falcon"));
        assert!(!saved.allows("hawk", "ovh"));
        assert!(
            store
                .update("bootstrap", "ovh".into(), policy, false)
                .is_err()
        );
        let restart = Store::new(dir.path(), None).unwrap();
        assert_eq!(restart.snapshot().revision, saved.revision);
        assert!(!restart.snapshot().allows("ovh", "ovh"));
    }
}
