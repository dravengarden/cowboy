//! Parentless `automation_run` execution binding discriminator (Step 0 reader floor).
//!
//! Deliberately uses a closed `phase == "automation_run"` record so ordinary
//! `BindingV1` (`ExecutionBinding::decode`) and `ManagedChildV1`
//! (`ExecutionBinding::managed_child`) launchers fail closed — preventing a
//! rolled-back Controller or Machine broker from ever treating a retained
//! Automation run session as an ordinary interactive session or granting it an
//! unrestricted Agent API token (`docs/automations.md` §4.4).

use cowboy_provider_sdk::AutomationRuntimeProfile;
use serde::{Deserialize, Serialize};

use super::{valid_digest, valid_id, valid_path};

pub const AUTOMATION_RUN_BINDING_PHASE: &str = "automation_run";

/// Parentless execution binding persisted on an Automation run session.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutomationRunV1 {
    pub schema: u16,
    pub phase: String,
    pub automation_id: String,
    pub run_id: String,
    pub revision_id: String,
    pub session_id: String,
    pub execution_machine_id: String,
    pub runtime_machine_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_id: Option<String>,
    pub workspace_incarnation_id: String,
    pub cwd: String,
    pub profile: AutomationRuntimeProfile,
    pub provider_generation_digest: String,
    pub target_executor_digest: String,
}

impl AutomationRunV1 {
    /// Validate closed discriminator, identifiers, paths, and digests.
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.schema != 1
            || self.phase != AUTOMATION_RUN_BINDING_PHASE
            || self.execution_machine_id == "local"
            || self.runtime_machine_id == "local"
            || ![
                &self.automation_id,
                &self.run_id,
                &self.revision_id,
                &self.session_id,
                &self.execution_machine_id,
                &self.runtime_machine_id,
                &self.workspace_incarnation_id,
            ]
            .into_iter()
            .all(|id| valid_id(id))
            || self.workspace_id.as_deref().is_some_and(|id| !valid_id(id))
            || !valid_path(&self.cwd)
            || !valid_digest(&self.provider_generation_digest)
            || !valid_digest(&self.target_executor_digest)
        {
            return Err("invalid automation run binding");
        }
        Ok(())
    }

    #[must_use]
    pub fn accepts(&self, session: &str, execution_machine: &str, cwd: &str) -> bool {
        self.validate().is_ok()
            && self.session_id == session
            && self.execution_machine_id == execution_machine
            && self.cwd == cwd
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution_environment::ExecutionBinding;

    fn sample_automation_binding() -> AutomationRunV1 {
        AutomationRunV1 {
            schema: 1,
            phase: AUTOMATION_RUN_BINDING_PHASE.to_owned(),
            automation_id: "auto-01j0000000000000000000000".to_owned(),
            run_id: "arun-01j0000000000000000000000".to_owned(),
            revision_id: "rev-01j0000000000000000000000".to_owned(),
            session_id: "sess-100".to_owned(),
            execution_machine_id: "hawk".to_owned(),
            runtime_machine_id: "ovh".to_owned(),
            workspace_id: Some("cowboy".to_owned()),
            workspace_incarnation_id: "ws-inc-1".to_owned(),
            cwd: "/var/lib/cowboy-machine/automations-staged/auto/rev".to_owned(),
            profile: AutomationRuntimeProfile::ReadOnlyV1,
            provider_generation_digest: format!("sha256:{}", "a".repeat(64)),
            target_executor_digest: format!("sha256:{}", "b".repeat(64)),
        }
    }

    #[test]
    fn automation_run_binding_fails_closed_for_ordinary_and_managed_child_decoders() {
        let run = sample_automation_binding();
        let binding = ExecutionBinding::from_record(serde_json::to_value(&run).unwrap());
        assert_eq!(binding.automation_run(), Some(run.clone()));
        assert!(
            binding.decode().is_err(),
            "ordinary BindingV1 decode must fail closed on automation_run bindings"
        );
        assert!(
            binding.managed_child().is_none(),
            "managed_child decoder must fail closed on automation_run bindings"
        );
        assert!(
            binding.managed().is_none(),
            "managed() must not misclassify an automation_run as a parented managed child"
        );
        assert!(run.accepts(
            "sess-100",
            "hawk",
            "/var/lib/cowboy-machine/automations-staged/auto/rev"
        ));
        assert!(!run.accepts(
            "sess-other",
            "hawk",
            "/var/lib/cowboy-machine/automations-staged/auto/rev"
        ));
    }

    #[test]
    fn automation_run_binding_rejects_local_machine_or_bad_phase() {
        let mut bad_phase = sample_automation_binding();
        bad_phase.phase = "ordinary".to_owned();
        let binding = ExecutionBinding::from_record(serde_json::to_value(&bad_phase).unwrap());
        assert!(binding.automation_run().is_none());

        let mut local_exec = sample_automation_binding();
        local_exec.execution_machine_id = "local".to_owned();
        let binding = ExecutionBinding::from_record(serde_json::to_value(&local_exec).unwrap());
        assert!(binding.automation_run().is_none());
    }
}
