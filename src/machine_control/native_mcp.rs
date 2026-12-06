//! Verified startup metadata with connection-bound cleanup. Owning a preparation
//! does not authorize execution; the Controller still needs live session policy.
use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};

use anyhow::{Context as _, Result, ensure};
use serde::Deserialize;

use super::{ConnectionToken, MachineCommand, MachineControl};
use crate::mcp_binding::{NativeDescriptor, ProcessProfile, TransportRequest};

mod plan;
mod session;
pub use plan::{NativeMcpLaunchPlan, NativeMcpLaunchPreparation};
pub use session::NativeMcpSessionPreparation;

pub struct NativeMcpPreparation {
    pub descriptor: NativeDescriptor,
    path: PathBuf,
    command: Option<String>,
    _receipt: Receipt,
}

impl NativeMcpPreparation {
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The local CLI reported by a colocated preparation. Split execution
    /// continues to use the keeper's observed, pinned CLI instead.
    pub fn command(&self) -> Option<&str> {
        self.command.as_deref()
    }
}

struct Receipt {
    control: Weak<MachineControl>,
    connection: ConnectionToken,
    handle: String,
}

impl Drop for Receipt {
    fn drop(&mut self) {
        if let Some(control) = self.control.upgrade() {
            let _ = control.send_on_connection(
                &self.connection,
                MachineCommand::McpTransport {
                    request_id: format!("native-release-{:032x}", rand::random::<u128>()),
                    request: TransportRequest::ReleaseNative {
                        handle: self.handle.clone(),
                    },
                },
            );
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Prepared {
    handle: String,
    path: String,
    descriptor: NativeDescriptor,
    #[serde(default)]
    command: Option<String>,
}

fn valid_local_cli(command: &str) -> bool {
    let path = Path::new(command);
    path.is_absolute()
        && command.ends_with("/cowboy")
        && command.len() <= 4096
        && !command.contains(':')
        && !command.chars().any(char::is_control)
        && !path
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
}

impl MachineControl {
    pub async fn prepare_native_mcp(
        self: &Arc<Self>,
        connection: &ConnectionToken,
        profile: ProcessProfile,
    ) -> Result<NativeMcpPreparation> {
        ensure!(
            profile.execution_machine == connection.machine_id(),
            "MCP target changed"
        );
        let response = self
            .mcp_request_on_connection(
                connection,
                TransportRequest::PrepareNative {
                    profile: Box::new(profile.clone()),
                },
            )
            .await
            .map_err(anyhow::Error::msg)?;
        if let Some(code) = response.get("error").and_then(serde_json::Value::as_str) {
            anyhow::bail!("execution Machine refused MCP preparation: {code}");
        }
        let handle = response
            .get("handle")
            .and_then(serde_json::Value::as_str)
            .context("MCP preparation receipt missing")?
            .to_owned();
        TransportRequest::ReleaseNative {
            handle: handle.clone(),
        }
        .validate()?;
        // Own cleanup before validating metadata, so malformed replies cannot
        // leak a known valid receipt on the original connection.
        let receipt = Receipt {
            control: Arc::downgrade(self),
            connection: connection.clone(),
            handle,
        };
        // The split-execution reply remains closed: even an unexpected null
        // command is incompatible with the keeper-owned CLI contract.
        let command_present = response.get("command").is_some();
        let prepared: Prepared = serde_json::from_value(response)?;
        prepared.descriptor.validate()?;
        let command_matches = if profile.runtime_machine == profile.execution_machine {
            prepared.command.as_deref().is_some_and(valid_local_cli)
        } else {
            !command_present
        };
        ensure!(
            prepared.handle == receipt.handle
                && prepared.descriptor.binding == profile.binding
                && prepared.descriptor.epoch == profile.epoch
                && prepared.path.len() <= 4096
                && !prepared.path.contains('\0')
                && Path::new(&prepared.path).is_absolute()
                && command_matches
                && self.is_current(connection),
            "MCP preparation does not match its admission"
        );
        let confirmed = self
            .mcp_request_on_connection(
                connection,
                TransportRequest::ConfirmNative {
                    handle: receipt.handle.clone(),
                },
            )
            .await
            .map_err(anyhow::Error::msg)?;
        ensure!(
            confirmed == serde_json::json!({"confirmed":true}) && self.is_current(connection),
            "MCP preparation confirmation failed"
        );
        Ok(NativeMcpPreparation {
            descriptor: prepared.descriptor,
            path: prepared.path.into(),
            command: prepared.command,
            _receipt: receipt,
        })
    }
}

#[cfg(test)]
mod tests;
