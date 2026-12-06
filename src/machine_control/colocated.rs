use super::{MachineControl, Reply, ReplyKind, RequestBinding};
use crate::execution_environment::ColocatedPendingV1;
use crate::machine_protocol::{
    COLOCATED_FORK_WORKSPACE_PROTOCOL_VERSION, COLOCATED_WORKSPACE_PROTOCOL_VERSION,
    MachineCommand, colocated::Outcome,
};

#[derive(Debug)]
pub enum PrepareError {
    CapabilityUnavailable,
    Disconnected,
    Uncertain,
}

impl MachineControl {
    pub async fn prepare_colocated_workspace(
        &self,
        request_id: &str,
        pending: &ColocatedPendingV1,
    ) -> Result<Outcome, PrepareError> {
        let machine = &pending.machine_id;
        let required_protocol = if pending.base_session_id.is_some() {
            COLOCATED_FORK_WORKSPACE_PROTOCOL_VERSION
        } else {
            COLOCATED_WORKSPACE_PROTOCOL_VERSION
        };
        let token = {
            let live = self.live.read();
            let connection = live
                .connections
                .get(machine)
                .ok_or(PrepareError::Disconnected)?;
            if connection.protocol < required_protocol {
                return Err(PrepareError::CapabilityUnavailable);
            }
            connection.token.clone()
        };
        let (rx, _guard) = self
            .begin_request(
                machine,
                request_id,
                MachineCommand::PrepareColocatedWorkspace {
                    request_id: request_id.to_owned(),
                    pending: pending.clone(),
                },
                ReplyKind::ColocatedWorkspace,
                Some(RequestBinding::Connection(&token)),
            )
            .map_err(|_| PrepareError::Uncertain)?;
        match tokio::time::timeout(std::time::Duration::from_secs(60), rx).await {
            Ok(Ok(Reply::ColocatedWorkspace {
                preparation_id,
                session_id,
                outcome,
            })) if preparation_id == pending.preparation_id && session_id == pending.session_id => {
                Ok(outcome)
            }
            _ => Err(PrepareError::Uncertain),
        }
    }
}

#[cfg(test)]
#[tokio::test]
async fn colocated_rpc_gates_protocol_and_correlates_the_receipt() {
    use crate::machine_protocol::{MachineEvent, colocated::Refusal};

    let control = MachineControl::default();
    let pending: ColocatedPendingV1 = serde_json::from_value(serde_json::json!({
        "schema": 1, "phase": "colocated_pending_v1", "preparation_id": "p",
        "session_id": "s", "machine_id": "m", "workspace_id": "w",
        "source_path": "/repo", "account_id": "86d71674-0063-4bb1-ada9-396e0c55bc7e"
    }))
    .unwrap();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    control.install(
        "m".into(),
        "old".into(),
        false,
        COLOCATED_WORKSPACE_PROTOCOL_VERSION - 1,
        tx,
    );
    assert!(matches!(
        control
            .prepare_colocated_workspace("request", &pending)
            .await,
        Err(PrepareError::CapabilityUnavailable)
    ));
    assert!(matches!(
        rx.try_recv(),
        Err(tokio::sync::mpsc::error::TryRecvError::Empty)
    ));

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let connection = control.install(
        "m".into(),
        "new".into(),
        false,
        COLOCATED_WORKSPACE_PROTOCOL_VERSION,
        tx,
    );
    let outcome = Outcome::Refused {
        code: Refusal::ForeignWorktree,
    };
    let respond = async {
        let command = rx.recv().await.unwrap();
        assert!(
            matches!(command, MachineCommand::PrepareColocatedWorkspace {
            request_id, pending: sent,
        } if request_id == "request" && sent == pending)
        );
        control.record_remote(
            &connection,
            MachineEvent::ColocatedWorkspacePrepared {
                request_id: "request".into(),
                preparation_id: pending.preparation_id.clone(),
                session_id: pending.session_id.clone(),
                outcome: outcome.clone(),
            },
        );
    };
    let (receipt, ()) = tokio::join!(
        control.prepare_colocated_workspace("request", &pending),
        respond
    );
    assert_eq!(receipt.unwrap(), outcome);

    let mut forked = pending;
    forked.base_session_id = Some("source".into());
    forked.include_uncommitted = Some(false);
    assert!(matches!(
        control
            .prepare_colocated_workspace("request-fork-old", &forked)
            .await,
        Err(PrepareError::CapabilityUnavailable)
    ));
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let connection = control.install(
        "m".into(),
        "fork-capable".into(),
        false,
        COLOCATED_FORK_WORKSPACE_PROTOCOL_VERSION,
        tx,
    );
    let respond_fork = async {
        let command = rx.recv().await.unwrap();
        assert!(
            matches!(command, MachineCommand::PrepareColocatedWorkspace {
                request_id, pending: sent,
            } if request_id == "request-fork" && sent == forked)
        );
        control.record_remote(
            &connection,
            MachineEvent::ColocatedWorkspacePrepared {
                request_id: "request-fork".into(),
                preparation_id: forked.preparation_id.clone(),
                session_id: forked.session_id.clone(),
                outcome: outcome.clone(),
            },
        );
    };
    let (receipt, ()) = tokio::join!(
        control.prepare_colocated_workspace("request-fork", &forked),
        respond_fork
    );
    assert_eq!(receipt.unwrap(), outcome);
}
