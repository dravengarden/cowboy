use std::sync::Arc;

use crate::send_delivery::DeliveryTarget;
use crate::store::subagents::{SubagentSessionRecord, SubagentStopTarget, cancel_command_id};

use super::{
    AppState, SubagentError, SubagentView, emit_parent_subagent_update, now_ms, subagent_view,
};
use crate::store::Store;

/// The plan-mode watcher binds each Stop to the turn it observed, even if a
/// child settles and starts a later turn before the Stop can be admitted.
pub struct PlanModeStop {
    parent_session_id: String,
    subagent_id: String,
    target: SubagentStopTarget,
}

impl PlanModeStop {
    pub async fn request(self, state: &Arc<AppState>) -> Result<SubagentView, SubagentError> {
        let operation = format!("plan-mode-{}", self.target.turn_seq);
        stop_subagent_turn(
            state,
            &self.parent_session_id,
            &self.subagent_id,
            &self.target,
            &operation,
        )
        .await
    }
}

pub async fn plan_mode_stop_requests(store: &Store, parent: &str) -> Vec<PlanModeStop> {
    let Ok(rows) = store.list_subagent_sessions(parent).await else {
        return Vec::new();
    };
    let mut requests = Vec::new();
    for rec in rows {
        if !rec.state.is_active() || !rec.enable_write_tools {
            continue;
        }
        let Ok(Some(turn)) = store
            .subagent_turn(&rec.subagent_id, rec.active_turn_seq)
            .await
        else {
            continue;
        };
        if let Some(target) = turn.stop_target() {
            requests.push(PlanModeStop {
                parent_session_id: rec.parent_session_id,
                subagent_id: rec.subagent_id,
                target,
            });
        }
    }
    requests
}

/// Stop any running write-enabled Tier B subagents when parent enters `plan` mode.
pub async fn stop_write_subagents_on_plan_mode(state: &Arc<AppState>, parent_session_id: &str) {
    if let Some(store) = &state.store {
        for request in plan_mode_stop_requests(store, parent_session_id).await {
            let _ = request.request(state).await;
        }
    }
}

fn storage_error(error: anyhow::Error) -> SubagentError {
    SubagentError::new("storage_error", error.to_string())
}

fn stale() -> SubagentError {
    SubagentError::new(
        "stale",
        "The observed subagent turn is no longer cancellable.",
    )
}

pub async fn stop_subagent_turn(
    state: &Arc<AppState>,
    parent: &str,
    id: &str,
    expected: &SubagentStopTarget,
    operation: &str,
) -> Result<SubagentView, SubagentError> {
    if !crate::managed_calls::valid_id(operation) {
        return Err(SubagentError::new(
            "invalid_operation",
            "A valid operation ID is required.",
        ));
    }
    let store = state
        .store
        .as_ref()
        .ok_or_else(|| SubagentError::new("storage_unavailable", "durable storage unavailable"))?;
    let rec = store
        .subagent_session(parent, id)
        .await
        .map_err(storage_error)?
        .ok_or_else(stale)?;
    let stage = store
        .request_subagent_cancel(parent, id, expected, operation, now_ms())
        .await
        .map_err(storage_error)?
        .ok_or_else(stale)?;
    match stage.as_str() {
        "accepted" => return subagent_view(store, &rec).await.map_err(storage_error),
        "requested" | "queued" => {}
        "not_delivered" => {
            return Err(SubagentError::new(
                "not_delivered",
                "ACP Cancel delivery is unconfirmed.",
            ));
        }
        "failed" => {
            return Err(SubagentError::new(
                "cancel_failed",
                "The worker refused Cancel.",
            ));
        }
        _ => return Err(stale()),
    }
    emit_parent_subagent_update(state, &rec, None).await;
    let delivery = dispatch(state, &rec, expected, operation).await;
    if delivery.is_err() {
        emit_parent_subagent_update(state, &rec, None).await;
    }
    delivery?;
    subagent_view(store, &rec).await.map_err(storage_error)
}

pub(super) async fn dispatch(
    state: &Arc<AppState>,
    rec: &SubagentSessionRecord,
    expected: &SubagentStopTarget,
    operation: &str,
) -> Result<(), SubagentError> {
    let target = DeliveryTarget {
        worker_epoch: expected.delivery_worker_epoch.clone(),
        turn_id: expected.delivery_turn_id.clone(),
    };
    let child = &rec.child_session_id;
    let id = cancel_command_id(
        &rec.parent_session_id,
        &rec.subagent_id,
        expected.turn_seq,
        operation,
    );
    let store = state
        .store
        .as_ref()
        .expect("Cancel was admitted in storage");
    let outcome = if let Ok(delivery) =
        state
            .supervisor
            .start_subagent_cancel_turn(child, &target, id.clone())
    {
        delivery.outcome().await
    } else if state
        .supervisor
        .delivery_turn_finished(child, &target)
        .is_ok_and(|finished| finished)
    {
        "stale".into()
    } else {
        return Err(SubagentError::new(
            "not_delivered",
            "The worker could not confirm Cancel.",
        ));
    };
    let (status, error) = match outcome.as_str() {
        "delivered" => ("accepted", None),
        "stale" => ("stale", Some("The observed subagent turn has ended.")),
        _ => ("not_delivered", Some("ACP Cancel delivery is unconfirmed.")),
    };
    store
        .record_subagent_cancel_outcome(child, &id, status, error)
        .await
        .map_err(storage_error)?;
    match status {
        "accepted" => Ok(()),
        "stale" => Err(stale()),
        _ => Err(SubagentError::new(
            "not_delivered",
            "ACP Cancel delivery is unconfirmed.",
        )),
    }
}
