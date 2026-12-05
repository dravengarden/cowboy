use super::{RuntimeEvent, Shared};

pub(super) fn records_delivery(shared: &Shared, session: &str, event: &RuntimeEvent) -> bool {
    shared.hub.is_orchestrated_child(session)
        && match event {
            RuntimeEvent::TurnStarted { .. } => true,
            RuntimeEvent::Update { update, .. } => {
                update["sessionUpdate"] == crate::runtime_wire::STEERING_RESULT_UPDATE
                    && update["cmid"]
                        .as_str()
                        .is_some_and(|id| id.starts_with("subagent-cancel-"))
            }
            _ => false,
        }
}

pub(super) async fn record_event(
    shared: &Shared,
    session: &str,
    epoch: &str,
    event: &RuntimeEvent,
) -> anyhow::Result<()> {
    if !records_delivery(shared, session, event)
        || shared
            .workers
            .lock()
            .get(session)
            .is_none_or(|worker| worker.worker_epoch != epoch)
    {
        return Ok(());
    }
    let store = shared
        .native_store
        .lock()
        .as_ref()
        .map(|(_, store)| store.clone());
    let Some(store) = store else { return Ok(()) };
    match event {
        RuntimeEvent::TurnStarted {
            turn_id,
            command_id,
        } => {
            let cmid = shared
                .in_flight_prompts
                .lock()
                .turn_cmid(command_id, session, turn_id);
            if let Some(cmid) = cmid {
                store
                    .record_subagent_turn_delivery(session, &cmid, epoch, turn_id)
                    .await?;
            }
        }
        RuntimeEvent::Update { update, .. }
            if update["sessionUpdate"] == crate::runtime_wire::STEERING_RESULT_UPDATE =>
        {
            let Some(command) = update["cmid"].as_str() else {
                return Ok(());
            };
            if command.starts_with("subagent-cancel-") {
                let (status, error) = match update["outcome"].as_str() {
                    Some("delivered") => ("accepted", None),
                    Some("not_delivered") => ("not_delivered", Some("ACP did not deliver Cancel")),
                    _ => ("not_delivered", Some("ACP Cancel delivery is unknown")),
                };
                store
                    .record_subagent_cancel_outcome(session, command, status, error)
                    .await?;
            }
        }
        _ => {}
    }
    Ok(())
}

use super::{CoreCommand, RemoteRuntime, SteeringDelivery};
use std::sync::Arc;
use tokio::sync::oneshot;

impl RemoteRuntime {
    pub fn start_cancel_turn(
        &self,
        session_id: &str,
        target: &crate::send_delivery::DeliveryTarget,
        cmid: String,
    ) -> Result<SteeringDelivery, String> {
        let command_id = self.next_id("cancel-turn");
        self.start_cancel_turn_with_id(session_id, target, cmid, command_id)
    }

    pub fn start_cancel_turn_with_id(
        &self,
        session_id: &str,
        target: &crate::send_delivery::DeliveryTarget,
        cmid: String,
        command_id: String,
    ) -> Result<SteeringDelivery, String> {
        let controls = self.delivery_controls(session_id);
        // Only a Cowboy turn can be cancelled and replaced; a self-started
        // cycle is a steering target only.
        let cowboy_turn = self
            .shared
            .workers
            .lock()
            .get(session_id)
            .is_some_and(|worker| {
                worker.current_turn_id.as_deref() == Some(target.turn_id.as_str())
            });
        if controls.version == 0
            || !cowboy_turn
            || self.delivery_target(session_id).as_ref() != Some(target)
        {
            return Err("cancellation target is unavailable".into());
        }
        let key = (session_id.to_owned(), cmid.clone());
        let (tx, rx) = oneshot::channel();
        {
            let mut pending = self.shared.steering.lock();
            if pending.keys().any(|(session, _)| session == session_id) {
                return Err("a delivery is already pending".into());
            }
            pending.insert(key.clone(), tx);
        }
        self.queue(
            command_id.clone(),
            CoreCommand::CancelTurn {
                session_id: session_id.to_owned(),
                command_id: command_id.clone(),
                target: target.clone(),
                cmid,
            },
        );
        Ok(SteeringDelivery {
            shared: Arc::clone(&self.shared),
            key,
            command_id,
            receiver: Some(rx),
        })
    }
}

pub(super) async fn record_ack(
    shared: &Shared,
    session: &str,
    id: &str,
    command: Option<&CoreCommand>,
    accepted: bool,
    reason: Option<&str>,
) {
    if !id.starts_with("subagent-cancel-")
        || !matches!(command, Some(CoreCommand::CancelTurn { .. }))
    {
        return;
    }
    let store = shared
        .native_store
        .lock()
        .as_ref()
        .map(|(_, store)| store.clone());
    let Some(store) = store else { return };
    let outcome = if accepted {
        "queued"
    } else if reason.is_some_and(|reason| reason.contains("target expired")) {
        "stale"
    } else {
        "failed"
    };
    if let Err(error) = store
        .record_subagent_cancel_outcome(session, id, outcome, reason)
        .await
    {
        tracing::warn!(%error, session, "could not record worker cancel acknowledgement");
    }
}
