//! Controller RPC for `MachineCommand::PurgeNativeConversation`.

use super::{MachineControl, Reply, ReplyKind};
use crate::machine_protocol::MachineCommand;
use crate::provider_account::{
    NativeConversationPurgeObservation, NativeConversationPurgeRequest,
};

const PURGE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

impl MachineControl {
    /// Ask `machine` to purge one deleted session's native conversation
    /// artifacts after confirming writer quiescence. Only an exact typed
    /// observation matching `purge` confirms the outcome.
    pub async fn purge_native_conversation(
        &self,
        machine: &str,
        purge: &NativeConversationPurgeRequest,
    ) -> Result<NativeConversationPurgeObservation, String> {
        if purge.account_id.is_default() {
            return Err("named_account_required".into());
        }
        let request_id = format!("native-purge-rpc-{}", uuid::Uuid::new_v4());
        let (rx, _pending) = self.begin_request(
            machine,
            &request_id,
            MachineCommand::PurgeNativeConversation {
                request_id: request_id.clone(),
                purge: purge.clone(),
            },
            ReplyKind::NativeConversationPurge,
            None,
        )?;
        match tokio::time::timeout(PURGE_TIMEOUT, rx).await {
            Ok(Ok(Reply::NativeConversationPurge(Ok(observation))))
                if observation.request == *purge =>
            {
                Ok(observation)
            }
            Ok(Ok(Reply::NativeConversationPurge(Err(detail)))) if !detail.is_empty() => {
                Err(format!("native_purge_refused: {detail}"))
            }
            _ => Err("native_purge_unconfirmed".into()),
        }
    }
}
