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
    /// Optional source session whose worktree state seeds this isolated worktree.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_session_id: Option<String>,
    /// When `base_session_id` is set, whether to also copy uncommitted changes
    /// (`None`/`Some(true)`) or branch from committed HEAD only (`Some(false)`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub include_uncommitted: Option<bool>,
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

fn valid_session_segment(value: &str) -> bool {
    valid_id(value)
        && value.len() <= 128
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

impl ColocatedPendingV1 {
    pub fn validate(&self) -> Result<(), &'static str> {
        let base_valid = match &self.base_session_id {
            Some(base) => valid_session_segment(base) && base != &self.session_id,
            None => self.include_uncommitted.is_none(),
        };
        if self.schema != EXECUTION_BINDING_SCHEMA
            || self.phase != COLOCATED_PENDING_PHASE
            || self.machine_id == "local"
            || !valid_session_segment(&self.session_id)
            || ![&self.preparation_id, &self.machine_id, &self.workspace_id]
                .into_iter()
                .all(|value| valid_id(value))
            || !normalized_path(&self.source_path)
            || self.account_id.is_default()
            || !base_valid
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

#[cfg(test)]
#[test]
fn colocated_pending_fork_fields_validate_and_omit_when_absent() {
    let base: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "prep-1",
        "session_id": "sess-child", "machine_id": "hawk", "workspace_id": "repo",
        "source_path": "/repo", "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e"
    }))
    .unwrap();
    base.validate().unwrap();
    let serialized = serde_json::to_value(&base).unwrap();
    assert!(serialized.get("base_session_id").is_none());
    assert!(serialized.get("include_uncommitted").is_none());

    let mut forked = base.clone();
    forked.base_session_id = Some("sess-parent".into());
    forked.include_uncommitted = Some(false);
    forked.validate().unwrap();
    let roundtrip: ColocatedPendingV1 =
        serde_json::from_value(serde_json::to_value(&forked).unwrap()).unwrap();
    assert_eq!(roundtrip, forked);

    let mut self_base = base.clone();
    self_base.base_session_id = Some("sess-child".into());
    assert!(self_base.validate().is_err());

    let mut bad_chars = base.clone();
    bad_chars.base_session_id = Some("../escape".into());
    assert!(bad_chars.validate().is_err());

    let mut orphan_mode = base;
    orphan_mode.include_uncommitted = Some(false);
    assert!(orphan_mode.validate().is_err());
}
