//! Typed replies correlated to Machine requests.

use super::AdapterFailure;
use crate::machine_protocol::MachineEvent;
use crate::machine_protocol::machine_browser;
use crate::machine_protocol::plugin_recovery::RecoveryObservation;
use crate::machine_protocol::plugin_step::StepObservation;
use crate::machine_protocol::telemetry_binding::{BindingCommitResult, BindingObservation};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ReplyKind {
    Mcp,
    NativeBinding,
    NativeLogout,
    AccountAdmission,
    LoginStop,
    WorkerExit,
    AccountFence,
    AccountRemove,
    NativeConversationPurge,
    ColocatedWorkspace,
    BackgroundCommand,
    Workflow,
    NativeProfile,
    NativeLoginExport,
    Execution,
    Adapter,
    Command,
    PluginHost,
    PluginStep,
    InstallationTarget,
    InstallationStep,
    PluginRecovery,
    TelemetryBinding,
    TelemetryBindingCommit,
    TelemetryExport,
    TelemetryRecovery,
    TelemetryRecoveryCommit,
    TelemetryRecoveryAudit,
    Browser,
}

pub enum Reply {
    Mcp(serde_json::Value),
    NativeBinding(Option<Box<crate::provider_account::PreparedBinding>>),
    NativeLogout(
        Option<crate::provider_account::NativeLogoutObservation>,
        Option<crate::machine_protocol::account_admission::AccountBusy>,
    ),
    AccountAdmission {
        holder: Option<crate::machine_protocol::account_admission::Holder>,
        stopped: bool,
        detail: Option<String>,
    },
    LoginStop(Option<crate::provider_account::LoginStopObservation>),
    WorkerExit(Option<crate::provider_account::WorkerExitObservation>),
    /// The daemon's confirmation, or the Machine's refusal detail.
    AccountFence(Result<crate::provider_account::AccountFenceObservation, String>),
    /// The daemon's removal receipt, or the Machine's refusal detail.
    AccountRemove(Result<crate::provider_account::AccountRemoveObservation, String>),
    ColocatedWorkspace {
        preparation_id: String,
        session_id: String,
        outcome: crate::machine_protocol::colocated::Outcome,
    },
    NativeConversationPurge(
        Result<crate::provider_account::NativeConversationPurgeObservation, String>,
    ),
    BackgroundCommand(Box<crate::machine_protocol::background_command::Response>),
    Workflow(Box<crate::machine_protocol::workflow::Response>),
    NativeProfile(Option<Box<crate::provider_account::NativeProfileReceipt>>),
    NativeLoginExport(Option<Box<crate::machine_protocol::native_promotion::Bundle>>),
    Execution(Box<crate::machine_protocol::execution::Response>),
    InstallationTarget(Box<crate::machine_protocol::plugin_install::InstallTargetObservation>),
    InstallationStep(Box<crate::machine_protocol::plugin_install::InstallObservation>),
    PluginStep(Box<StepObservation>),
    PluginRecovery(Box<RecoveryObservation>),
    TelemetryBinding(Box<BindingObservation>),
    TelemetryBindingCommit(Box<BindingCommitResult>),
    TelemetryExport(Option<Box<crate::machine_protocol::telemetry_export::ExportReceipt>>),
    TelemetryRecovery(Box<crate::machine_protocol::telemetry_recovery::RecoveryObservation>),
    TelemetryRecoveryCommit(Box<crate::machine_protocol::telemetry_recovery::RecoveryResult>),
    TelemetryRecoveryAudit(
        Box<crate::machine_protocol::telemetry_recovery_audit::RecoveryAuditObservation>,
    ),
    Adapter(Result<serde_json::Value, AdapterFailure>),
    Command(Result<(), String>),
    /// The Machine's browser state answering a browser command, or the
    /// generic rejection it sent instead.
    Browser(Result<Box<machine_browser::StateEvent>, String>),
    PluginHost {
        busy: Option<crate::machine_protocol::account_admission::AccountBusy>,
        accepted: bool,
        started: bool,
        payload: Option<serde_json::Value>,
        detail: Option<String>,
    },
}

impl Reply {
    pub(super) const fn kind(&self) -> ReplyKind {
        match self {
            Self::Mcp(_) => ReplyKind::Mcp,
            Self::NativeProfile(_) => ReplyKind::NativeProfile,
            Self::NativeLoginExport(_) => ReplyKind::NativeLoginExport,
            Self::NativeLogout(..) => ReplyKind::NativeLogout,
            Self::AccountAdmission { .. } => ReplyKind::AccountAdmission,
            Self::LoginStop(_) => ReplyKind::LoginStop,
            Self::WorkerExit(_) => ReplyKind::WorkerExit,
            Self::AccountFence(_) => ReplyKind::AccountFence,
            Self::AccountRemove(_) => ReplyKind::AccountRemove,
            Self::ColocatedWorkspace { .. } => ReplyKind::ColocatedWorkspace,
            Self::NativeConversationPurge(_) => ReplyKind::NativeConversationPurge,
            Self::BackgroundCommand(_) => ReplyKind::BackgroundCommand,
            Self::Workflow(_) => ReplyKind::Workflow,
            Self::NativeBinding(_) => ReplyKind::NativeBinding,
            Self::Execution(_) => ReplyKind::Execution,
            Self::InstallationTarget(_) => ReplyKind::InstallationTarget,
            Self::InstallationStep(_) => ReplyKind::InstallationStep,
            Self::PluginStep(_) => ReplyKind::PluginStep,
            Self::PluginRecovery(_) => ReplyKind::PluginRecovery,
            Self::TelemetryBinding(_) => ReplyKind::TelemetryBinding,
            Self::TelemetryBindingCommit(_) => ReplyKind::TelemetryBindingCommit,
            Self::TelemetryExport(_) => ReplyKind::TelemetryExport,
            Self::TelemetryRecovery(_) => ReplyKind::TelemetryRecovery,
            Self::TelemetryRecoveryCommit(_) => ReplyKind::TelemetryRecoveryCommit,
            Self::TelemetryRecoveryAudit(_) => ReplyKind::TelemetryRecoveryAudit,
            Self::Adapter(_) => ReplyKind::Adapter,
            Self::Command(_) => ReplyKind::Command,
            Self::Browser(_) => ReplyKind::Browser,
            Self::PluginHost { .. } => ReplyKind::PluginHost,
        }
    }
}

impl Reply {
    /// The typed reply a Machine observation event carries for its request,
    /// or the event itself when it is not one.
    #[allow(clippy::result_large_err, clippy::too_many_lines)] // Closed correlation table; unmatched events return unchanged.
    pub(super) fn from_observation(event: MachineEvent) -> Result<(String, Self), MachineEvent> {
        Ok(match event {
            MachineEvent::NativeBindingPrepared {
                request_id,
                binding,
            } => (request_id, Self::NativeBinding(binding)),
            MachineEvent::WorkerExitObserved {
                request_id,
                observation,
            } => (request_id, Self::WorkerExit(observation)),
            MachineEvent::AccountSandboxFenceObserved {
                request_id,
                observation,
                detail,
            } => (
                request_id,
                Self::AccountFence(observation.ok_or_else(|| detail.unwrap_or_default())),
            ),
            MachineEvent::AccountSandboxRemoveObserved {
                request_id,
                observation,
                detail,
            } => (
                request_id,
                Self::AccountRemove(observation.ok_or_else(|| detail.unwrap_or_default())),
            ),
            MachineEvent::ColocatedWorkspacePrepared {
                request_id,
                preparation_id,
                session_id,
                outcome,
            } => (
                request_id,
                Self::ColocatedWorkspace {
                    preparation_id,
                    session_id,
                    outcome,
                },
            ),
            MachineEvent::NativeConversationPurged {
                request_id,
                observation,
                detail,
            } => (
                request_id,
                Self::NativeConversationPurge(
                    observation.ok_or_else(|| detail.unwrap_or_default()),
                ),
            ),
            MachineEvent::BackgroundCommandResponse {
                request_id,
                response,
            } => (request_id, Self::BackgroundCommand(response)),
            MachineEvent::WorkflowResponse {
                request_id,
                response,
            } => (request_id, Self::Workflow(response)),
            MachineEvent::LoginStopObserved {
                request_id,
                observation,
            } => (request_id, Self::LoginStop(observation)),
            MachineEvent::NativeLogoutObserved {
                request_id,
                observation,
                busy,
            } => (request_id, Self::NativeLogout(observation, busy)),
            MachineEvent::AccountAdmissionObserved {
                request_id,
                holder,
                stopped,
                detail,
            } => (
                request_id,
                Self::AccountAdmission {
                    holder,
                    stopped,
                    detail,
                },
            ),
            MachineEvent::NativeLoginExported { request_id, bundle } => {
                (request_id, Self::NativeLoginExport(bundle))
            }
            MachineEvent::NativeProfileObserved {
                request_id,
                profile,
            } => (request_id, Self::NativeProfile(profile)),
            MachineEvent::PluginUninstallRecovery {
                request_id,
                observation,
            } => (request_id, Self::PluginRecovery(observation)),
            MachineEvent::PluginInstallationTarget {
                request_id,
                observation,
            } => (request_id, Self::InstallationTarget(observation)),
            MachineEvent::PluginInstallationStep {
                request_id,
                observation,
            } => (request_id, Self::InstallationStep(observation)),
            MachineEvent::PluginUninstallStep {
                request_id,
                observation,
            } => (request_id, Self::PluginStep(observation)),
            event => return Self::from_telemetry_observation(event),
        })
    }
    #[allow(clippy::result_large_err)] // The unmatched event returns to its caller unchanged.
    fn from_telemetry_observation(event: MachineEvent) -> Result<(String, Self), MachineEvent> {
        Ok(match event {
            MachineEvent::TelemetryRecoveryAuditObservation {
                request_id,
                observation,
            } => (request_id, Self::TelemetryRecoveryAudit(observation)),
            MachineEvent::TelemetryBindingRecovered { request_id, result } => {
                (request_id, Self::TelemetryRecoveryCommit(result))
            }
            MachineEvent::TelemetryRecoveryObservation {
                request_id,
                observation,
            } => (request_id, Self::TelemetryRecovery(observation)),
            MachineEvent::TelemetryExported {
                request_id,
                receipt,
            } => (request_id, Self::TelemetryExport(receipt)),
            MachineEvent::TelemetryBindingCommitted { request_id, result } => {
                (request_id, Self::TelemetryBindingCommit(result))
            }
            MachineEvent::TelemetryBindingObservation {
                request_id,
                observation,
            } => (request_id, Self::TelemetryBinding(observation)),
            event => return Err(event),
        })
    }
}

impl super::MachineControl {
    pub async fn query_account_admission(
        &self,
        machine: &str,
        provider: &str,
        account: &crate::provider_account::ProviderAccountId,
    ) -> Result<Option<crate::machine_protocol::account_admission::Holder>, String> {
        self.account_admission_request(machine, provider, account, None)
            .await
    }

    pub async fn stop_account_admission(
        &self,
        machine: &str,
        provider: &str,
        account: &crate::provider_account::ProviderAccountId,
        operation: &str,
    ) -> Result<Option<crate::machine_protocol::account_admission::Holder>, String> {
        self.account_admission_request(machine, provider, account, Some(operation))
            .await
    }

    async fn account_admission_request(
        &self,
        machine: &str,
        provider: &str,
        account: &crate::provider_account::ProviderAccountId,
        operation: Option<&str>,
    ) -> Result<Option<crate::machine_protocol::account_admission::Holder>, String> {
        use super::{MachineCommand, RequestBinding};
        let connection = self.operation_connection(machine)?;
        let request_id = self.request_id("account-admission")?;
        let command = match operation {
            Some(operation) => MachineCommand::StopAccountAdmission {
                request_id: request_id.clone(),
                provider: provider.to_owned(),
                account_id: account.clone(),
                operation_id: operation.to_owned(),
            },
            None => MachineCommand::QueryAccountAdmission {
                request_id: request_id.clone(),
                provider: provider.to_owned(),
                account_id: account.clone(),
            },
        };
        let (rx, _pending) = self.begin_request(
            machine,
            &request_id,
            command,
            ReplyKind::AccountAdmission,
            Some(RequestBinding::Connection(&connection)),
        )?;
        let reply = tokio::time::timeout(std::time::Duration::from_secs(75), rx).await;
        if !self.is_current(&connection) {
            return Err("machine_connection_changed".into());
        }
        match reply {
            Ok(Ok(Reply::AccountAdmission {
                holder,
                stopped,
                detail: None,
            })) if operation.is_none() || stopped => {
                if holder.as_ref().is_some_and(|holder| {
                    holder.busy.provider != provider || holder.busy.account_id != *account
                }) {
                    return Err("account admission reply scope mismatch".into());
                }
                Ok(holder)
            }
            Ok(Ok(Reply::AccountAdmission {
                detail: Some(error),
                ..
            })) => Err(error),
            _ => Err("account admission observation unconfirmed".into()),
        }
    }
}
