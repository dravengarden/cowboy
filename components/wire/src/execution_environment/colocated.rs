//! Durable workspace preparation records. Only a finalized binding can admit a direct-native launch.

use serde::{Deserialize, Serialize};

use super::{EXECUTION_BINDING_SCHEMA, ExecutionBinding, WorkspaceLocation, valid_id};
use crate::provider_account::ProviderAccountId;

pub const COLOCATED_PENDING_PHASE: &str = "colocated_pending_v1";
pub const COLOCATED_PHASE: &str = "colocated_v1";

/// Signed, non-secret alternate mode argument, resolved from the exact
/// Provider package's runtime environment. Older packages do not opt in.
pub const DIRECT_NATIVE_ARGUMENT_ENV: &str = "COWBOY_ANTIGRAVITY_COLOCATED_ARGUMENT";
pub const DIRECT_NATIVE_ARGUMENT: &str = "--cowboy-execution-mode=direct-native";
pub const SPLIT_EXECUTION_ARGUMENT: &str = "--cowboy-execution-mode=split-execution";

pub fn supports_direct_native(runtime: &cowboy_provider_sdk::RuntimeContract) -> bool {
    use cowboy_provider_sdk::RuntimeValue;
    let mut modes = runtime
        .arguments
        .iter()
        .filter_map(|argument| match argument {
            RuntimeValue::Literal(value) if value.starts_with("--cowboy-execution-mode") => {
                Some(value.as_str())
            }
            _ => None,
        });
    matches!(
        runtime.environment.get(DIRECT_NATIVE_ARGUMENT_ENV),
        Some(RuntimeValue::Literal(argument)) if argument == DIRECT_NATIVE_ARGUMENT
    ) && modes.next() == Some(SPLIT_EXECUTION_ARGUMENT)
        && modes.next().is_none()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ColocatedPendingV1 {
    pub schema: u16,
    pub phase: String,
    pub preparation_id: String,
    pub session_id: String,
    pub machine_id: String,
    pub workspace_id: String,
    pub source_path: String,
    pub account_id: ProviderAccountId,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ColocatedBindingV1 {
    pub schema: u16,
    pub phase: String,
    pub pending: ColocatedPendingV1,
    pub workspace: WorkspaceLocation,
    pub worktree_incarnation: String,
}

fn normalized_path(value: &str) -> bool {
    super::valid_path(value) && value != "/" && !value.ends_with('/') && !value.contains("//")
}

impl ColocatedPendingV1 {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.schema != EXECUTION_BINDING_SCHEMA
            || self.phase != COLOCATED_PENDING_PHASE
            || self.machine_id == "local"
            || self.session_id.len() > 128
            || !self
                .session_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            || ![
                &self.preparation_id,
                &self.session_id,
                &self.machine_id,
                &self.workspace_id,
            ]
            .into_iter()
            .all(|value| valid_id(value))
            || !normalized_path(&self.source_path)
            || self.account_id.is_default()
        {
            return Err("invalid colocated preparation");
        }
        Ok(())
    }

    /// The caller supplies the worktree identity observed from the trusted
    /// Machine. This structural check is neither attestation nor launch admission.
    pub fn finalize(
        &self,
        workspace: WorkspaceLocation,
        worktree_incarnation: String,
    ) -> Result<ColocatedBindingV1, &'static str> {
        let binding = ColocatedBindingV1 {
            schema: EXECUTION_BINDING_SCHEMA,
            phase: COLOCATED_PHASE.into(),
            pending: self.clone(),
            workspace,
            worktree_incarnation,
        };
        binding.validate()?;
        Ok(binding)
    }
}

impl ColocatedBindingV1 {
    /// Structural placement only; the broker also checks the signed profile,
    /// live Machine identity and worktree attestation before spawning.
    pub fn accepts_launch(
        &self,
        provider: &str,
        session_id: &str,
        account_id: &ProviderAccountId,
        cwd: &str,
    ) -> bool {
        self.validate().is_ok()
            && provider == "antigravity"
            && self.pending.session_id == session_id
            && &self.pending.account_id == account_id
            && self.workspace.cwd == cwd
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        self.pending.validate()?;
        let workspace = &self.workspace;
        if self.schema != EXECUTION_BINDING_SCHEMA
            || self.phase != COLOCATED_PHASE
            || workspace.id != self.pending.workspace_id
            || workspace.source_path != self.pending.source_path
            || !normalized_path(&workspace.cwd)
            || !workspace.is_isolated_for(&self.pending.session_id)
            || workspace
                .source_path
                .strip_prefix(&workspace.cwd)
                .is_some_and(|tail| tail.starts_with('/'))
            || !valid_id(&self.worktree_incarnation)
        {
            return Err("invalid colocated worktree binding");
        }
        Ok(())
    }
}

impl ExecutionBinding {
    pub fn colocated_pending(&self) -> Option<ColocatedPendingV1> {
        let pending = ColocatedPendingV1::deserialize(self.record()).ok()?;
        pending.validate().ok()?;
        Some(pending)
    }

    pub fn colocated(&self) -> Option<ColocatedBindingV1> {
        let binding = ColocatedBindingV1::deserialize(self.record()).ok()?;
        binding.validate().ok()?;
        Some(binding)
    }
}

impl ExecutionBinding {
    pub fn is_colocated(&self) -> bool {
        matches!(
            self.record()
                .get("phase")
                .and_then(serde_json::Value::as_str),
            Some(COLOCATED_PENDING_PHASE | COLOCATED_PHASE)
        )
    }
}
