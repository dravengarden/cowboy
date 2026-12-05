//! User Clear, ordered with widget writes (docs/widget-html.md §12.2).
use super::*;
use crate::server::managed_calls::ClearedWorkers;

/// Commit a user Clear durably, then apply it to the Hub. Nothing changes when
/// the store refuses or fails the combined write.
///
/// Held under the session's widget write order from before the durable
/// commit until the Hub has reset: a widget write commits and enqueues its
/// transcript notice under the same order, so a notice is either written
/// before this Clear deletes the transcript (and goes with it) or after the
/// reset, for a widget the cleared transcript no longer tombstones. Nothing
/// can commit before Clear and push its notice into the new transcript: a
/// write admitted before this Clear is refused in its transaction by the
/// transcript generation Clear's commit advances. The order is per session,
/// so waiting for the store's ack never holds another session's widget
/// writes. The HTML versions Clear drops are deleted, with their bytes, in
/// its own transaction.
pub(super) async fn clear_conversation(state: &AppState, session_id: &str) -> Result<(), String> {
    let will_replace_worker = || {
        state.hub.session_info(session_id).is_some_and(|info| {
            !(info.meta.status == Status::Exited
                && !state
                    .runtime_router
                    .runtime(&info.meta.machine_id)
                    .is_some_and(|runtime| runtime.has_worker(session_id)))
        })
    };
    let discarded = || crate::server::managed_calls::current_worker(state, session_id);
    clear_conversation_checked(
        &state.machine_control,
        &state.hub,
        state.store.as_ref(),
        session_id,
        &will_replace_worker,
        Some((&state.managed_calls.cleared_workers, &discarded)),
    )
    .await?;
    crate::server::background_commands::on_session_cleared(state, session_id);
    Ok(())
}

/// Check runtime experiment protocol compatibility under the session's Clear
/// ordering lock for any Clear that will launch a replacement worker, then
/// revalidate the admitted runtime connection immediately before fencing the
/// worker and enqueueing the durable Clear commit.
pub(in crate::server) async fn clear_conversation_checked(
    machine_control: &crate::machine_control::MachineControl,
    hub: &crate::core::Hub,
    store: Option<&crate::store::Store>,
    session_id: &str,
    will_replace_worker: &(dyn Fn() -> bool + Sync),
    fence: Option<(&ClearedWorkers, &(dyn Fn() -> Option<String> + Sync))>,
) -> Result<(), String> {
    let _order = crate::store::session_widgets::order::order_session_clear(session_id).await;
    let admitted_runtime = if will_replace_worker()
        && let Some(info) = hub.session_info(session_id)
    {
        crate::server::execution::recovery::ensure_experiment_launch_supported(
            machine_control,
            hub,
            store,
            session_id,
            &info.meta.machine_id,
        )
        .await?
    } else {
        None
    };
    if let Some(ref conn) = admitted_runtime
        && !machine_control.is_current(conn)
    {
        return Err(
            "Runtime Machine connection changed before Clear; conversation was kept; retry"
                .to_owned(),
        );
    }
    clear_fenced_ordered(
        hub,
        session_id,
        fence,
        admitted_runtime
            .as_ref()
            .map(|conn| (machine_control, conn)),
    )
    .await
}

/// [`clear_conversation`] without a worker to fence (tests).
#[cfg(test)]
pub(in crate::server) async fn clear_conversation_with(
    hub: &crate::core::Hub,
    session_id: &str,
) -> Result<(), String> {
    clear_fenced(hub, session_id, None).await
}

/// The Hub side of a user Clear, with the fence of the worker it discards.
///
/// Everything happens under the session's widget write order, so Clears of
/// one session never overlap: the worker this Clear discards is fenced
/// before the commit (it never acts for the session again, even when its
/// replacement is refused) and persisted in the Clear's transaction (so the
/// fence survives a Controller restart), and a Clear whose failure is
/// definite lifts the fence it added before the next Clear can install one.
/// The store writer settles the outcome of the durable write itself
/// (`background_jobs::clear_settlement`): a failure before COMMIT is
/// definite and leaves everything as it was; a commit whose outcome stays
/// unknown is reported as such and keeps the fence.
#[cfg(test)]
pub(in crate::server) async fn clear_fenced(
    hub: &crate::core::Hub,
    session_id: &str,
    fence: Option<(&ClearedWorkers, &(dyn Fn() -> Option<String> + Sync))>,
) -> Result<(), String> {
    let _order = crate::store::session_widgets::order::order_session_clear(session_id).await;
    clear_fenced_ordered(hub, session_id, fence, None).await
}

async fn clear_fenced_ordered(
    hub: &crate::core::Hub,
    session_id: &str,
    fence: Option<(&ClearedWorkers, &(dyn Fn() -> Option<String> + Sync))>,
    runtime_guard: Option<(
        &crate::machine_control::MachineControl,
        &crate::machine_control::ConnectionToken,
    )>,
) -> Result<(), String> {
    if let Some((control, conn)) = runtime_guard
        && !control.is_current(conn)
    {
        return Err(
            "Runtime Machine connection changed before Clear; conversation was kept; retry"
                .to_owned(),
        );
    }
    let (workers, discarded) = match fence {
        Some((workers, current)) => (Some(workers), current()),
        None => (None, None),
    };
    let added = match (workers, &discarded) {
        (Some(workers), Some(epoch)) => workers.fence(session_id, epoch),
        _ => false,
    };
    let lift = || {
        if let (true, Some(workers), Some(epoch)) = (added, workers, &discarded) {
            workers.lift(session_id, epoch);
        }
    };
    if let Some((control, conn)) = runtime_guard
        && !control.is_current(conn)
    {
        lift();
        return Err(
            "Runtime Machine connection changed before Clear; conversation was kept; retry"
                .to_owned(),
        );
    }
    let begun = match hub.begin_clear_discarding(session_id, discarded.as_deref()) {
        Ok(begun) => begun,
        Err(error) => {
            lift();
            return Err(error);
        }
    };
    let commit = match begun {
        None => None,
        Some((ack, commit)) => match ack.await {
            Ok(Ok(_)) => Some(commit),
            failed => {
                hub.end_clear_conversation(session_id);
                return Err(match failed {
                    // Possibly committed: the worker stays fenced.
                    Ok(Err(error))
                        if error == crate::server::background_jobs::CLEAR_OUTCOME_UNKNOWN =>
                    {
                        error
                    }
                    Ok(Err(error)) => {
                        lift();
                        format!("Clear was not saved: {error}")
                    }
                    _ => {
                        lift();
                        "Clear was not saved: the store writer stopped".to_owned()
                    }
                });
            }
        },
    };
    crate::subagent_transcripts::fence(session_id);
    hub.finish_clear_conversation(session_id, commit);
    Ok(())
}
