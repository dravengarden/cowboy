//! Atomic token-checked command dispatch and bounded `Projects` inventory
//! barrier waiters for `MachineControl`.

use tokio::sync::oneshot;

use super::{AdapterFailure, ConnectionToken, MachineCommand, MachineControl, Reply, ReplyKind};

pub struct DeferredAdapterWaiter {
    sender: oneshot::Sender<Reply>,
}

impl DeferredAdapterWaiter {
    pub async fn closed(&mut self) {
        self.sender.closed().await;
    }

    pub fn complete_adapter(
        self,
        accepted: bool,
        payload: Option<serde_json::Value>,
        detail: Option<String>,
        refusal: Option<crate::machine_protocol::AdapterRefusal>,
    ) {
        let result = if accepted {
            payload.ok_or_else(|| AdapterFailure::local("adapter response has no payload"))
        } else {
            Err(AdapterFailure {
                detail: detail.unwrap_or_else(|| "adapter request rejected".to_owned()),
                refusal,
            })
        };
        let _ = self.sender.send(Reply::Adapter(result));
    }
}

pub(super) fn requires_inventory_barrier(command: &MachineCommand) -> bool {
    matches!(
        command,
        MachineCommand::Projects {
            request: crate::machine_protocol::projects::Request::Upsert { .. }
                | crate::machine_protocol::projects::Request::Remove { .. }
                | crate::machine_protocol::projects::Request::Adopt { .. },
            ..
        }
    )
}

impl MachineControl {
    /// Atomically check that `token` is still current and enqueue `command`
    /// while holding the connection table lock so dispatch cannot race retirement.
    pub fn send_command_if_current(
        &self,
        token: &ConnectionToken,
        command: MachineCommand,
    ) -> bool {
        let live = self.live.read();
        live.connections
            .get(&token.0.machine_id)
            .filter(|conn| conn.token.same(token))
            .is_some_and(|conn| conn.tx.send(command).is_ok())
    }

    /// Take the waiter for an in-flight `Projects` mutation request bound to
    /// `token` so its reply can wait off-loop for preceding inventory commit
    /// without exceeding `MAX_PENDING` or holding unmatched payloads.
    pub fn take_deferred_inventory_waiter(
        &self,
        token: &ConnectionToken,
        request_id: &str,
    ) -> Option<DeferredAdapterWaiter> {
        let mut live = self.live.write();
        if !live.is_current(token) {
            return None;
        }
        let matches = live.pending.get(request_id).is_some_and(|entry| {
            entry.connection.same(token)
                && entry.kind == ReplyKind::Adapter
                && entry.requires_inventory_barrier
        });
        matches
            .then(|| live.pending.remove(request_id))
            .flatten()
            .map(|entry| DeferredAdapterWaiter {
                sender: entry.sender,
            })
    }
}
