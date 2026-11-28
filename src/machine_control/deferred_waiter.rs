//! Atomic token-checked command dispatch and pending-budget-preserving
//! `Projects` inventory barrier waiters for `MachineControl`.

use std::sync::Arc;

use tokio::sync::oneshot;

use super::{AdapterFailure, ConnectionToken, MachineCommand, MachineControl, Reply, ReplyKind};

/// Reservation kept inside `LiveState::pending` while a `Projects` mutation
/// reply waits for preceding inventory persistence to commit. Dropping the
/// caller's `PendingRequestGuard` or retiring the connection removes the
/// entry from `LiveState::pending`, which immediately closes `cancel_rx` and
/// releases both the deferred task and its payload.
pub struct DeferredAdapterClaim {
    request_id: String,
    ticket: Arc<()>,
    cancel_rx: oneshot::Receiver<()>,
}

impl DeferredAdapterClaim {
    pub async fn cancelled(&mut self) {
        let _ = (&mut self.cancel_rx).await;
    }

    pub fn complete_adapter(
        self,
        control: &MachineControl,
        token: &ConnectionToken,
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
        control.finish_deferred_inventory_waiter(
            token,
            &self.request_id,
            &self.ticket,
            Some(Reply::Adapter(result)),
        );
    }

    pub fn abort(self, control: &MachineControl, token: &ConnectionToken) {
        control.finish_deferred_inventory_waiter(token, &self.request_id, &self.ticket, None);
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

    /// Mark an in-flight `Projects` mutation waiter as deferred for inventory
    /// commit while keeping its entry inside `LiveState::pending` so it
    /// continues counting against both `MAX_PENDING` caps and cancels
    /// automatically on caller drop or connection retirement.
    pub fn claim_deferred_inventory_waiter(
        &self,
        token: &ConnectionToken,
        request_id: &str,
    ) -> Option<DeferredAdapterClaim> {
        let mut live = self.live.write();
        if !live.is_current(token) {
            return None;
        }
        let entry = live.pending.get_mut(request_id)?;
        if !entry.connection.same(token)
            || entry.kind != ReplyKind::Adapter
            || !entry.requires_inventory_barrier
            || entry.deferred_cancel.is_some()
        {
            return None;
        }
        let (cancel_tx, cancel_rx) = oneshot::channel();
        entry.deferred_cancel = Some(cancel_tx);
        Some(DeferredAdapterClaim {
            request_id: request_id.to_owned(),
            ticket: Arc::clone(&entry.ticket),
            cancel_rx,
        })
    }

    fn finish_deferred_inventory_waiter(
        &self,
        token: &ConnectionToken,
        request_id: &str,
        ticket: &Arc<()>,
        reply: Option<Reply>,
    ) {
        let mut live = self.live.write();
        let matches = live.pending.get(request_id).is_some_and(|entry| {
            Arc::ptr_eq(&entry.ticket, ticket) && entry.connection.same(token)
        });
        if !matches {
            return;
        }
        let Some(entry) = live.pending.remove(request_id) else {
            return;
        };
        if live.is_current(token)
            && let Some(reply) = reply
        {
            let _ = entry.sender.send(reply);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    fn projects_upsert(request_id: &str) -> MachineCommand {
        MachineCommand::Projects {
            request_id: request_id.to_owned(),
            service_id: crate::service_identity::ServiceIdentity::fixture()
                .as_str()
                .to_owned(),
            machine_id: "hawk".to_owned(),
            request: crate::machine_protocol::projects::Request::Remove {
                expected_revision: "rev-1".to_owned(),
                id: "demo".to_owned(),
            },
        }
    }

    #[tokio::test]
    async fn deferred_projects_waiter_stays_in_pending_budget_and_cancels_on_retire() {
        let control = MachineControl::default();
        let (tx, _rx) = mpsc::unbounded_channel();
        let token = control.install(
            "hawk".into(),
            "ep-1".into(),
            false,
            crate::machine_protocol::MACHINE_PROTOCOL_VERSION,
            tx,
        );

        let (reply_rx, _guard) = control
            .begin_request(
                "hawk",
                "req-1",
                projects_upsert("req-1"),
                ReplyKind::Adapter,
                Some(super::super::RequestBinding::Connection(&token)),
            )
            .unwrap();
        let mut claim = control
            .claim_deferred_inventory_waiter(&token, "req-1")
            .expect("Projects mutation waiter claimed");
        assert_eq!(control.live.read().pending.len(), 1);
        assert!(
            control
                .claim_deferred_inventory_waiter(&token, "req-1")
                .is_none()
        );
        control.record_remote(
            &token,
            crate::machine_protocol::MachineEvent::AdapterResponse {
                request_id: "req-1".into(),
                accepted: true,
                payload: Some(serde_json::json!({"duplicate": true})),
                detail: None,
                refusal: None,
            },
        );
        assert_eq!(control.live.read().pending.len(), 1);

        control.disconnect("hawk");
        assert!(control.live.read().pending.is_empty());
        tokio::time::timeout(std::time::Duration::from_secs(1), claim.cancelled())
            .await
            .expect("connection retirement must cancel deferred waiter");
        assert!(reply_rx.await.is_err());
    }

    #[tokio::test]
    async fn deferred_projects_waiter_cancels_on_caller_drop_and_completes_on_commit() {
        let control = MachineControl::default();
        let (tx, _rx) = mpsc::unbounded_channel();
        let token = control.install(
            "hawk".into(),
            "ep-1".into(),
            false,
            crate::machine_protocol::MACHINE_PROTOCOL_VERSION,
            tx,
        );

        {
            let (_reply_rx, guard) = control
                .begin_request(
                    "hawk",
                    "req-drop",
                    projects_upsert("req-drop"),
                    ReplyKind::Adapter,
                    Some(super::super::RequestBinding::Connection(&token)),
                )
                .unwrap();
            let mut claim = control
                .claim_deferred_inventory_waiter(&token, "req-drop")
                .unwrap();
            drop(guard);
            assert!(control.live.read().pending.is_empty());
            tokio::time::timeout(std::time::Duration::from_secs(1), claim.cancelled())
                .await
                .expect("caller drop must cancel deferred waiter");
        }

        let (reply_rx, _guard) = control
            .begin_request(
                "hawk",
                "req-ok",
                projects_upsert("req-ok"),
                ReplyKind::Adapter,
                Some(super::super::RequestBinding::Connection(&token)),
            )
            .unwrap();
        let claim = control
            .claim_deferred_inventory_waiter(&token, "req-ok")
            .unwrap();
        claim.complete_adapter(
            &control,
            &token,
            true,
            Some(serde_json::json!({"ok": true})),
            None,
            None,
        );
        assert!(control.live.read().pending.is_empty());
        let reply = reply_rx.await.unwrap();
        assert!(matches!(reply, Reply::Adapter(Ok(val)) if val == serde_json::json!({"ok": true})));
    }
}
