//! Drives colocated workspace preparation from the durable session intent.

use std::{sync::Arc, time::Duration};

use crate::{
    core::Hub,
    execution_environment::{ColocatedPendingV1, ExecutionBinding},
    machine_control::colocated::PrepareError,
    machine_protocol::colocated::{FailureCode, Outcome},
    store::{Store, colocated_binding::ColocatedPreparation},
};
use anyhow::Result;

use super::AppState;

pub fn start_recovery(state: &Arc<AppState>) {
    recover(state, None);
}

pub(super) fn recover(state: &Arc<AppState>, machine_id: Option<String>) {
    let state = state.clone();
    tokio::spawn(async move {
        if let Err(error) = scan(&state, machine_id.as_deref()).await {
            tracing::warn!(%error, ?machine_id, "cannot scan for colocated preparations");
        }
    });
}

async fn scan(state: &Arc<AppState>, machine_id: Option<&str>) -> Result<()> {
    let Some(store) = &state.store else {
        return Ok(());
    };
    let mut after = None;
    loop {
        let page = store
            .pending_colocated_sessions(machine_id, after.as_deref(), 32)
            .await?;
        for id in &page {
            if let Some(pending) = pending(&state.hub, id)
                && state
                    .machine_control
                    .connection_age(&pending.machine_id)
                    .is_some()
            {
                schedule(state, pending);
            }
        }
        let Some(last) = page.into_iter().last() else {
            return Ok(());
        };
        after = Some(last);
    }
}

pub(super) fn pending(hub: &Hub, session_id: &str) -> Option<ColocatedPendingV1> {
    hub.session_info(session_id)?
        .meta
        .execution_binding?
        .colocated_pending()
}

fn schedule(state: &Arc<AppState>, pending: ColocatedPendingV1) {
    let state = state.clone();
    tokio::spawn(async move {
        if let Err(error) = drive(&state, pending).await {
            tracing::warn!(%error, "colocated preparation could not proceed");
        }
    });
}

pub(super) async fn resume_restored(state: &AppState, session_id: &str) -> Result<()> {
    if let Some(pending) = pending(&state.hub, session_id) {
        drive(state, pending).await?;
    }
    Ok(())
}

pub(super) async fn retry(state: &Arc<AppState>, session_id: &str) -> Result<(), String> {
    if let Some(pending) = pending(&state.hub, session_id)
        && let Some(store) = &state.store
    {
        store
            .clear_colocated_failure(&pending)
            .await
            .map_err(|error| error.to_string())?;
        schedule(state, pending);
    }
    Ok(())
}

async fn drive(state: &AppState, pending: ColocatedPendingV1) -> Result<()> {
    let Some(store) = &state.store else {
        return Ok(());
    };
    let mut shutdown = state.shutdown.clone();
    loop {
        match advance(state, store, &pending).await {
            Ok(true) => return Ok(()),
            Ok(false) => {}
            Err(error) => {
                tracing::warn!(session_id = %pending.session_id, %error, "colocated preparation result is unconfirmed");
            }
        }
        // Always re-read the durable row after an uncertain reply or commit,
        // before retrying the same Machine request.
        tokio::select! {
            () = tokio::time::sleep(Duration::from_secs(2)) => {}
            _ = shutdown.changed() => return Ok(()),
        }
    }
}

async fn advance(state: &AppState, store: &Store, pending: &ColocatedPendingV1) -> Result<bool> {
    use ColocatedPreparation::*;
    let (outcome, request_id) = store.inspect_colocated_preparation(pending).await?;
    let outcome = match outcome {
        Pending(generation) => {
            match state
                .machine_control
                .prepare_colocated_workspace(&request_id, pending)
                .await
            {
                Ok(Outcome::Prepared {
                    workspace,
                    worktree_incarnation,
                }) => {
                    let binding = pending
                        .finalize(workspace, worktree_incarnation)
                        .map_err(anyhow::Error::msg)?;
                    store
                        .prepare_colocated_binding(pending, Some((&binding, &generation)))
                        .await?
                }
                Ok(Outcome::Refused { code }) => {
                    store
                        .set_colocated_failure(pending, &request_id, code.into())
                        .await?;
                    store.prepare_colocated_binding(pending, None).await?
                }
                Err(PrepareError::CapabilityUnavailable) => {
                    store
                        .set_colocated_failure(
                            pending,
                            &request_id,
                            FailureCode::CapabilityUnavailable,
                        )
                        .await?;
                    store.prepare_colocated_binding(pending, None).await?
                }
                Err(PrepareError::Disconnected) => return Ok(true),
                Err(PrepareError::Uncertain) => return Ok(false),
            }
        }
        current => current,
    };
    match outcome {
        Finalized(binding) | Superseded(binding) => {
            let closures = state.execution_closures.lock();
            if !closures.contains_key(&pending.session_id)
                && !state.hub.session_is_trashed(&pending.session_id)
                && state.hub.session_info(&pending.session_id).is_some()
            {
                state
                    .hub
                    .publish_colocated_workspace(&binding)
                    .map_err(anyhow::Error::msg)?;
            }
        }
        GenerationChanged => {
            store
                .set_colocated_failure(pending, &request_id, FailureCode::GenerationChanged)
                .await?
        }
        Pending(_) => return Ok(false),
        Failed | Trashed | Gone | Conflict => {}
    }
    Ok(true)
}

pub(super) fn is_colocated(hub: &Hub, session_id: &str) -> bool {
    hub.session_info(session_id)
        .and_then(|info| info.meta.execution_binding)
        .is_some_and(|binding: ExecutionBinding| binding.is_colocated())
}
