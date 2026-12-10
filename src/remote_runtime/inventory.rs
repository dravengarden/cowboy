//! Welcome inventory admission and terminal placeholder reconciliation.
use super::{
    Arc, Duration, HashSet, Ordering, Shared, WorkerSnapshot, WorkerState, foreign_session,
    native_admission, notice_recovery, reject_foreign_frame, snapshot, worker_status,
};
use snapshot::project_snapshot_with_protocol;

pub(super) async fn update_worker_snapshots(
    shared: &Arc<Shared>,
    workers: Vec<WorkerSnapshot>,
    runtime_protocol: u16,
) {
    let ids: HashSet<_> = workers
        .iter()
        .map(|worker| worker.session_id.clone())
        .collect();
    snapshot::observe_reset_welcome_termination(shared, &workers);
    merge_worker_snapshots_with_protocol(shared, workers, runtime_protocol).await;
    shared.workers.lock().retain(|id, _| ids.contains(id));
    snapshot::retain_crashed_sightings_after_welcome(shared, &ids);
    snapshot::retain_departing_cleanup_after_welcome(shared, &ids);
    snapshot::reconcile_recoverable_live_workers(shared);
}

pub(super) async fn merge_worker_snapshots_with_protocol(
    shared: &Arc<Shared>,
    workers: Vec<WorkerSnapshot>,
    runtime_protocol: u16,
) {
    for worker in workers {
        if shared.shutdown.load(Ordering::Acquire) {
            return;
        }
        if foreign_session(shared, &worker.session_id) {
            reject_foreign_frame(shared, &worker.session_id, "worker inventory");
            continue;
        }
        if !worker.has_connected_owner()
            && matches!(worker.state, WorkerState::Exited | WorkerState::Crashed)
            && !worker.owns_in_flight_turn()
            && worker.uncertain_effect.is_none()
            && shared
                .hub
                .is_cold_at_status(&worker.session_id, worker_status(worker.state))
        {
            snapshot::observe_departing_cleanup_snapshot(shared, &worker);
            snapshot::observe_crashed_sighting(shared, &worker);
            // No active owner to reconcile. A later live snapshot must still
            // pass normal binding and native admission.
            shared.workers.lock().remove(&worker.session_id);
            continue;
        }
        loop {
            match shared.hub.ensure_resident(&worker.session_id).await {
                Ok(_) => break,
                Err(error) => {
                    tracing::warn!(%error, session = %worker.session_id, "worker inventory hydration failed; retrying before admission");
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    if shared.shutdown.load(Ordering::Acquire) {
                        return;
                    }
                }
            }
        }
        if shared.resetting.lock().contains(&worker.session_id) {
            snapshot::record_welcome_draining_crashed_epoch(shared, &worker);
            continue;
        }
        snapshot::observe_departing_cleanup_snapshot(shared, &worker);
        snapshot::observe_crashed_sighting(shared, &worker);
        let mut projected = false;
        native_admission::snapshot(shared, &worker, || {
            projected = project_snapshot_with_protocol(shared, &worker, runtime_protocol);
        })
        .await;
        if projected {
            let installed = shared.workers.lock().get(&worker.session_id).cloned();
            if let Some(installed) = installed {
                notice_recovery::retire_superseded_prompts_for_snapshot(shared, &installed);
            }
        }
    }
}
