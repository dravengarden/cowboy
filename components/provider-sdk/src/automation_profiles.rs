//! Additive signed Automation launch profiles on [`RuntimeContract`].
//!
//! Kept separate from [`ManagedRuntimeProfile`] (`managed_profiles`) so
//! existing closed-enum readers and historical package fingerprints remain
//! completely unchanged until the reader floor rolls out (`docs/automations.md`).

use std::collections::{BTreeMap, BTreeSet};

use anyhow::{Context as _, Result, ensure};
use serde::{Deserialize, Serialize};

use crate::{
    ManagedLaunchProfile, ManagedRuntimeProfile, RuntimeCapability, RuntimeContract, RuntimeValue,
};

/// Closed Automation execution profiles a signed Provider package may declare
/// under `runtime.automation_profiles`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutomationRuntimeProfile {
    /// Strict read-only, network-disabled, structured-output profile.
    ReadOnlyV1,
    /// Interactive approval profile (`approval_policy=on-request` / `permissionMode=default`).
    InteractiveV1,
    /// Explicitly approved host-user unattended execution profile.
    UnattendedV1,
    /// OS-sandboxed workspace-write unattended profile (Phase 2).
    WorkspaceWriteV1,
}

impl AutomationRuntimeProfile {
    /// Stable canonical identifier used in diagnostics and wire contracts.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ReadOnlyV1 => "read_only_v1",
            Self::InteractiveV1 => "interactive_v1",
            Self::UnattendedV1 => "unattended_v1",
            Self::WorkspaceWriteV1 => "workspace_write_v1",
        }
    }
}

pub(crate) fn validate_runtime_profiles(
    managed_profiles: &BTreeMap<ManagedRuntimeProfile, ManagedLaunchProfile>,
    automation_profiles: &BTreeMap<AutomationRuntimeProfile, ManagedLaunchProfile>,
    required_capabilities: &BTreeSet<RuntimeCapability>,
) -> Result<()> {
    ensure!(
        required_capabilities.contains(&RuntimeCapability::ProviderManagedProfilesV1)
            != managed_profiles.is_empty(),
        "managed profile capability and profiles must be declared together"
    );
    ensure!(
        required_capabilities.contains(&RuntimeCapability::ProviderManagedImageV1)
            == managed_profiles.contains_key(&ManagedRuntimeProfile::ImageV1),
        "native image capability and profile must be declared together"
    );
    for profile in managed_profiles.values() {
        ensure!(
            !profile.arguments.is_empty() && profile.arguments.len() <= 64,
            "invalid managed profile arguments"
        );
    }
    for profile in automation_profiles.values() {
        ensure!(
            !profile.arguments.is_empty() && profile.arguments.len() <= 64,
            "invalid automation profile arguments"
        );
    }
    Ok(())
}

impl RuntimeContract {
    /// Resolve an exact signed Automation launch profile without falling back
    /// to ordinary interactive launch arguments.
    ///
    /// # Errors
    /// Returns an error when the requested Automation profile is undeclared.
    pub fn automation_launch_arguments(
        &self,
        profile: AutomationRuntimeProfile,
    ) -> Result<&[RuntimeValue]> {
        Ok(&self
            .automation_profiles
            .get(&profile)
            .with_context(|| {
                format!(
                    "Provider does not declare signed automation profile `{}`",
                    profile.as_str()
                )
            })?
            .arguments)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::RuntimeContract;

    fn sample_runtime_json() -> serde_json::Value {
        serde_json::json!({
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
    fn empty_automation_profiles_omitted_on_serialization() {
        let runtime: RuntimeContract =
            serde_json::from_value(sample_runtime_json()).expect("deserialize runtime");
        assert!(runtime.automation_profiles.is_empty());
        assert!(
            runtime
                .automation_launch_arguments(AutomationRuntimeProfile::ReadOnlyV1)
                .is_err()
        );
        let serialized = serde_json::to_value(&runtime).expect("serialize runtime");
        assert!(
            serialized.get("automation_profiles").is_none(),
            "empty automation_profiles must be omitted to preserve package fingerprints"
        );
    }

    #[test]
    fn automation_profiles_round_trip_and_reject_unknown_keys() {
        let mut raw = sample_runtime_json();
        raw["automation_profiles"] = serde_json::json!({
            "read_only_v1": { "arguments": ["--sandbox=read-only"] },
            "interactive_v1": { "arguments": ["--approval=on-request"] },
            "unattended_v1": { "arguments": ["--approval=never"] },
            "workspace_write_v1": { "arguments": ["--sandbox=workspace-write"] }
        });
        let runtime: RuntimeContract =
            serde_json::from_value(raw).expect("deserialize automation_profiles");
        assert_eq!(runtime.automation_profiles.len(), 4);
        assert_eq!(
            runtime
                .automation_launch_arguments(AutomationRuntimeProfile::InteractiveV1)
                .expect("resolve interactive_v1"),
            &[RuntimeValue::Literal("--approval=on-request".to_owned())]
        );

        let mut invalid = sample_runtime_json();
        invalid["automation_profiles"] = serde_json::json!({
            "unknown_profile_v9": { "arguments": ["--x"] }
        });
        assert!(serde_json::from_value::<RuntimeContract>(invalid).is_err());
    }

    #[test]
    fn automation_profiles_validate_non_empty_bounded_arguments() {
        let empty = BTreeMap::from([(
            AutomationRuntimeProfile::UnattendedV1,
            ManagedLaunchProfile { arguments: vec![] },
        )]);
        assert!(validate_runtime_profiles(&BTreeMap::new(), &empty, &BTreeSet::new()).is_err());

        let too_many = BTreeMap::from([(
            AutomationRuntimeProfile::UnattendedV1,
            ManagedLaunchProfile {
                arguments: vec![RuntimeValue::Literal("x".to_owned()); 65],
            },
        )]);
        assert!(validate_runtime_profiles(&BTreeMap::new(), &too_many, &BTreeSet::new()).is_err());
    }
}
