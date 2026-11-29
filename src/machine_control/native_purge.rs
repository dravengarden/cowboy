//! Controller RPC for `MachineCommand::PurgeNativeConversation`.

use super::{MachineControl, Reply, ReplyKind};
use crate::machine_protocol::MachineCommand;
use crate::provider_account::{NativeConversationPurgeObservation, NativeConversationPurgeRequest};

const PURGE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// Typed error distinguishing a pre-dispatch refusal (provably never enqueued
/// to the Machine, e.g. offline Machine or protocol < 56) from an uncertain
/// post-dispatch failure (timeout, disconnect, or Machine uncertain outcome).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NativePurgeRpcError {
    NotDispatched(String),
    Uncertain(String),
}

impl MachineControl {
    /// Ask `machine` to purge one deleted session's native conversation
    /// artifacts after confirming writer quiescence. Only an exact typed
    /// observation matching `purge` confirms the outcome.
    pub async fn purge_native_conversation(
        &self,
        machine: &str,
        purge: &NativeConversationPurgeRequest,
    ) -> Result<NativeConversationPurgeObservation, NativePurgeRpcError> {
        if purge.account_id.is_default() {
            return Err(NativePurgeRpcError::NotDispatched(
                "named_account_required".into(),
            ));
        }
        if purge.attempt == 0 {
            return Err(NativePurgeRpcError::NotDispatched(
                "purge_attempt_required".into(),
            ));
        }
        let request_id = format!("native-purge-rpc-{}", uuid::Uuid::new_v4());
        let (rx, _pending) = self
            .begin_request(
                machine,
                &request_id,
                MachineCommand::PurgeNativeConversation {
                    request_id: request_id.clone(),
                    purge: purge.clone(),
                },
                ReplyKind::NativeConversationPurge,
                None,
            )
            .map_err(NativePurgeRpcError::NotDispatched)?;
        match tokio::time::timeout(PURGE_TIMEOUT, rx).await {
            Ok(Ok(Reply::NativeConversationPurge(Ok(observation))))
                if observation.request == *purge =>
            {
                Ok(observation)
            }
            Ok(Ok(Reply::NativeConversationPurge(Err(detail)))) if !detail.is_empty() => Err(
                NativePurgeRpcError::Uncertain(format!("native_purge_uncertain: {detail}")),
            ),
            _ => Err(NativePurgeRpcError::Uncertain(
                "native_purge_unconfirmed".into(),
            )),
        }
    }
}
