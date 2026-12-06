//! A launch owns all confirmed descriptors or none. Policy and runtime readiness
//! remain separate checks at delivery; a prepared plan grants no authority.
use super::{ConnectionToken, MachineControl, NativeMcpPreparation, ProcessProfile};
use crate::mcp_binding::NativeLaunchBinding as NativeMcpLaunchBinding;
pub use crate::mcp_binding::NativeLaunchPlan as NativeMcpLaunchPlan;
use anyhow::{Context as _, Result, ensure};
use std::sync::Arc;

pub struct NativeMcpLaunchPreparation {
    plan: NativeMcpLaunchPlan,
    _receipts: Vec<NativeMcpPreparation>,
}

impl NativeMcpLaunchPreparation {
    pub fn plan(&self) -> &NativeMcpLaunchPlan {
        &self.plan
    }

    fn from_receipts(command: String, receipts: Vec<NativeMcpPreparation>) -> Result<Self> {
        let plan = NativeMcpLaunchPlan {
            schema: 1,
            command,
            bindings: receipts
                .iter()
                .map(|receipt| NativeMcpLaunchBinding {
                    name: receipt.descriptor.binding.name.clone(),
                    descriptor: receipt.path().to_string_lossy().into_owned(),
                })
                .collect(),
        };
        plan.validate()?;
        Ok(Self {
            plan,
            _receipts: receipts,
        })
    }
}

impl MachineControl {
    /// The caller supplies the target keeper's verified CLI identity and must
    /// retain this owner until the matching worker can no longer read its plan.
    pub async fn prepare_native_mcp_plan(
        self: &Arc<Self>,
        connection: &ConnectionToken,
        cli: &crate::execution_protocol::Executor,
        profiles: Vec<ProcessProfile>,
    ) -> Result<NativeMcpLaunchPreparation> {
        crate::execution_protocol::agent_cli_directory(cli).map_err(anyhow::Error::msg)?;
        let receipts = self
            .prepare_native_mcp_receipts(connection, profiles)
            .await?;
        NativeMcpLaunchPreparation::from_receipts(cli.command.clone(), receipts)
    }

    /// There is no execution keeper for a colocated worktree. Every receipt
    /// must name the same verified CLI from this exact Machine connection.
    pub(super) async fn prepare_colocated_native_mcp_plan(
        self: &Arc<Self>,
        connection: &ConnectionToken,
        profiles: Vec<ProcessProfile>,
    ) -> Result<NativeMcpLaunchPreparation> {
        let receipts = self
            .prepare_native_mcp_receipts(connection, profiles)
            .await?;
        let command = receipts
            .first()
            .and_then(NativeMcpPreparation::command)
            .context("colocated MCP preparation missing local CLI")?;
        ensure!(
            receipts
                .iter()
                .all(|receipt| receipt.command() == Some(command)),
            "colocated MCP preparations disagree on local CLI"
        );
        NativeMcpLaunchPreparation::from_receipts(command.to_owned(), receipts)
    }

    async fn prepare_native_mcp_receipts(
        self: &Arc<Self>,
        connection: &ConnectionToken,
        profiles: Vec<ProcessProfile>,
    ) -> Result<Vec<NativeMcpPreparation>> {
        validate_profiles(connection, &profiles)?;
        // At most MAX_BINDINGS operations; a failure drops completed owners and
        // cancels the rest, whose unknown pending receipts expire on the Machine.
        let receipts = futures::future::try_join_all(
            profiles
                .into_iter()
                .map(|profile| self.prepare_native_mcp(connection, profile)),
        )
        .await?;
        ensure!(self.is_current(connection), "MCP launch connection changed");
        Ok(receipts)
    }
}

pub(super) fn validate_profiles(
    connection: &ConnectionToken,
    profiles: &[ProcessProfile],
) -> Result<()> {
    ensure!(
        (1..=crate::mcp_binding::MAX_BINDINGS).contains(&profiles.len()),
        "MCP launch binding count is invalid"
    );
    crate::mcp_binding::validate_bindings(
        &profiles
            .iter()
            .map(|profile| profile.binding.clone())
            .collect::<Vec<_>>(),
    )?;
    let first = &profiles[0];
    for profile in profiles {
        profile.validate()?;
        ensure!(
            profile.service_id == first.service_id
                && profile.session_id == first.session_id
                && profile.runtime_machine == first.runtime_machine
                && profile.execution_machine == connection.machine_id()
                && profile.workspace_id == first.workspace_id
                && profile.epoch == first.epoch,
            "MCP launch mixes policy or placement"
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests;
