//! Signed delegation launch profiles and closed Codex configuration overrides.

use anyhow::{Context as _, Result, ensure};
use serde::{Deserialize, Serialize};

use crate::{RuntimeContract, RuntimeValue};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DelegationRuntimeProfile {
    ExecutorV1,
}

impl DelegationRuntimeProfile {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ExecutorV1 => "executor_v1",
        }
    }
}

impl RuntimeContract {
    /// Resolve a signed delegation profile without an interactive fallback.
    ///
    /// # Errors
    /// Returns an error if the profile is undeclared.
    pub fn delegation_launch_arguments(
        &self,
        profile: DelegationRuntimeProfile,
    ) -> Result<&[RuntimeValue]> {
        Ok(&self
            .delegation_profiles
            .get(&profile)
            .with_context(|| {
                format!(
                    "Provider does not declare signed delegation profile `{}`",
                    profile.as_str()
                )
            })?
            .arguments)
    }

    pub(crate) fn validate_runtime_profiles(&self) -> Result<()> {
        crate::automation_profiles::validate_runtime_profiles(
            &self.managed_profiles,
            &self.automation_profiles,
            &self.required_capabilities,
        )?;
        for profile in self.delegation_profiles.values() {
            ensure!(
                !profile.arguments.is_empty() && profile.arguments.len() <= 64,
                "invalid delegation profile arguments"
            );
        }
        Ok(())
    }
    pub(crate) fn argument_values(&self) -> impl Iterator<Item = &RuntimeValue> {
        self.arguments
            .iter()
            .chain(
                self.managed_profiles
                    .values()
                    .flat_map(|profile| &profile.arguments),
            )
            .chain(
                self.automation_profiles
                    .values()
                    .flat_map(|profile| &profile.arguments),
            )
            .chain(
                self.delegation_profiles
                    .values()
                    .flat_map(|profile| &profile.arguments),
            )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DelegationWebSearch {
    Disabled,
    Cached,
    Live,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DelegationServiceTier {
    Default,
    Fast,
    Flex,
}

/// Allowlisted configuration overrides for Codex delegation.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CodexDelegationConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_recall: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub web_search: Option<DelegationWebSearch>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fast_mode: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service_tier: Option<DelegationServiceTier>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal_token_budget: Option<u64>,
}

impl CodexDelegationConfig {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self == &Self::default()
    }

    /// # Errors
    /// Rejects out-of-range budgets and conflicting service settings.
    pub fn validate(&self, max_goal_token_budget: u64) -> Result<()> {
        if let Some(budget) = self.goal_token_budget {
            ensure!(
                (1..=max_goal_token_budget).contains(&budget),
                "invalid delegation goal token budget"
            );
        }
        ensure!(
            !(self.fast_mode == Some(true)
                && self.service_tier == Some(DelegationServiceTier::Flex)),
            "fast mode conflicts with flex service tier"
        );
        Ok(())
    }

    #[must_use]
    pub fn merge_over(&self, override_cfg: &Self) -> Self {
        Self {
            memory_recall: override_cfg.memory_recall.or(self.memory_recall),
            web_search: override_cfg.web_search.or(self.web_search),
            fast_mode: override_cfg.fast_mode.or(self.fast_mode),
            service_tier: override_cfg.service_tier.or(self.service_tier),
            goal_token_budget: override_cfg.goal_token_budget.or(self.goal_token_budget),
        }
    }

    /// Emit only closed launch-time settings. Validate the merged configuration
    /// against the caller's goal budget limit before launching.
    #[must_use]
    pub fn to_codex_config_args(&self) -> Vec<String> {
        let mut args = Vec::new();
        if let Some(search) = self.web_search {
            let value = match search {
                DelegationWebSearch::Disabled => "disabled",
                DelegationWebSearch::Cached => "cached",
                DelegationWebSearch::Live => "live",
            };
            args.extend(["-c".to_owned(), format!("web_search=\"{value}\"")]);
        }
        if let Some(tier) = self.service_tier {
            let value = match tier {
                DelegationServiceTier::Default => return args,
                DelegationServiceTier::Fast => "fast",
                DelegationServiceTier::Flex => "flex",
            };
            args.extend(["-c".to_owned(), format!("service_tier=\"{value}\"")]);
        }
        args
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn runtime_json() -> serde_json::Value {
        json!({
            "driver_schema": 1,
            "protocol": "acp",
            "entrypoint": "agent",
            "behavior": {
                "schema_version": 1,
                "permission": "portable_v1",
                "session": "portable_v1",
                "turn_end": "portable_v1",
                "configuration": "portable_v1"
            },
            "arguments": ["--stdio"],
            "dependencies": [],
            "platforms": []
        })
    }

    #[test]
    fn delegation_profile_empty_omitted_and_no_fallback() {
        let runtime: RuntimeContract = serde_json::from_value(runtime_json()).unwrap();
        assert!(runtime.delegation_profiles.is_empty());
        assert!(
            runtime
                .delegation_launch_arguments(DelegationRuntimeProfile::ExecutorV1)
                .is_err()
        );
        assert!(
            serde_json::to_value(runtime)
                .unwrap()
                .get("delegation_profiles")
                .is_none()
        );
    }

    #[test]
    fn delegation_profile_round_trip_and_bounds() {
        for count in [0, 1, 64, 65] {
            let mut raw = runtime_json();
            raw["delegation_profiles"] =
                json!({"executor_v1": {"arguments": vec!["--executor"; count]}});
            let runtime: RuntimeContract = serde_json::from_value(raw.clone()).unwrap();
            assert_eq!(
                runtime.validate_runtime_profiles().is_ok(),
                (1..=64).contains(&count)
            );
            assert_eq!(
                runtime
                    .delegation_launch_arguments(DelegationRuntimeProfile::ExecutorV1)
                    .unwrap(),
                vec![RuntimeValue::Literal("--executor".into()); count]
            );
            assert_eq!(
                serde_json::to_value(runtime).unwrap()["delegation_profiles"],
                raw["delegation_profiles"]
            );
        }
        let mut raw = runtime_json();
        raw["delegation_profiles"] = json!({"unknown_v1": {"arguments": ["x"]}});
        assert!(serde_json::from_value::<RuntimeContract>(raw).is_err());
    }

    #[test]
    fn delegation_profile_config_validation() {
        let empty = CodexDelegationConfig::default();
        assert!(empty.is_empty());
        assert_eq!(serde_json::to_value(&empty).unwrap(), json!({}));
        for budget in [0, 1, 100, 101] {
            let cfg = CodexDelegationConfig {
                goal_token_budget: Some(budget),
                ..empty.clone()
            };
            assert_eq!(cfg.validate(100).is_ok(), (1..=100).contains(&budget));
        }
        for invalid in [
            json!({"raw_args": ["-c"]}),
            json!({"web_search": "unknown"}),
            json!({"service_tier": "unknown"}),
        ] {
            assert!(serde_json::from_value::<CodexDelegationConfig>(invalid).is_err());
        }
        let cfg: CodexDelegationConfig =
            serde_json::from_value(json!({"fast_mode": true, "service_tier": "flex"})).unwrap();
        assert!(cfg.validate(100).is_err());
    }

    #[test]
    fn delegation_profile_config_merge_and_args() {
        let base: CodexDelegationConfig = serde_json::from_value(json!({
            "memory_recall": true, "fast_mode": true, "web_search": "cached", "goal_token_budget": 100, "service_tier": "fast"
        })).unwrap();
        let override_cfg: CodexDelegationConfig = serde_json::from_value(json!({
            "memory_recall": false, "fast_mode": false, "service_tier": "flex"
        }))
        .unwrap();
        let merged = base.merge_over(&override_cfg);
        assert_eq!(merged.memory_recall, Some(false));
        assert_eq!(merged.fast_mode, Some(false));
        assert_eq!(merged.goal_token_budget, Some(100));
        merged.validate(100).unwrap();
        assert_eq!(
            merged.to_codex_config_args(),
            ["-c", "web_search=\"cached\"", "-c", "service_tier=\"flex\""]
        );
        assert_eq!(
            base.to_codex_config_args(),
            ["-c", "web_search=\"cached\"", "-c", "service_tier=\"fast\""]
        );
        for (search, value) in [
            (DelegationWebSearch::Disabled, "disabled"),
            (DelegationWebSearch::Live, "live"),
        ] {
            let cfg = CodexDelegationConfig {
                web_search: Some(search),
                service_tier: Some(DelegationServiceTier::Default),
                ..Default::default()
            };
            assert_eq!(
                cfg.to_codex_config_args(),
                vec!["-c".to_owned(), format!("web_search=\"{value}\"")]
            );
        }
        assert!(
            CodexDelegationConfig::default()
                .to_codex_config_args()
                .is_empty()
        );
    }
}
