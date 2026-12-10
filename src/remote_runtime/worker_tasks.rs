use crate::runtime_wire::worker_task::{
    EntityType, Report, Source, Status, Task, WORKER_TASK_REPORT_UPDATE,
};

use super::{RuntimeEvent, Shared, WorkerSnapshot, WorkerState};

pub(super) fn records_observation(event: &RuntimeEvent) -> bool {
    match event {
        RuntimeEvent::Status {
            state: WorkerState::Exited,
            ..
        } => true,
        RuntimeEvent::Update { update, .. } => match update["sessionUpdate"].as_str() {
            Some(WORKER_TASK_REPORT_UPDATE) => true,
            Some(crate::runtime_wire::SUBAGENT_UPDATE) => update["tier"] != "durable",
            _ => false,
        },
        _ => false,
    }
}

pub(super) async fn record_exit_snapshot(
    shared: &Shared,
    worker: &WorkerSnapshot,
) -> anyhow::Result<()> {
    if worker.state != WorkerState::Exited {
        return Ok(());
    }
    let store = shared
        .native_store
        .lock()
        .as_ref()
        .map(|(_, store)| store.clone());
    if let Some(store) = store {
        store
            .observe_worker_tasks_exit(
                &worker.session_id,
                &worker.worker_epoch,
                worker.last_runtime_seq,
            )
            .await?;
    }
    Ok(())
}

pub(super) async fn record_event(
    shared: &Shared,
    session: &str,
    epoch: &str,
    seq: u64,
    event: &RuntimeEvent,
) -> anyhow::Result<()> {
    let Some(snapshot) = current_worker(shared, session, epoch) else {
        return Ok(());
    };
    let store = shared
        .native_store
        .lock()
        .as_ref()
        .map(|(_, store)| store.clone());
    let Some(store) = store else { return Ok(()) };
    let report = match event {
        RuntimeEvent::Update { update, .. }
            if update["sessionUpdate"] == WORKER_TASK_REPORT_UPDATE =>
        {
            serde_json::from_value(update["report"].clone()).ok()
        }
        RuntimeEvent::Update { update, .. }
            if update["sessionUpdate"] == crate::runtime_wire::SUBAGENT_UPDATE
                && update["tier"] != "durable" =>
        {
            let Some(owner) = update["sessionId"]
                .as_str()
                .filter(|id| !id.is_empty() && id.len() <= 256)
            else {
                return Ok(());
            };
            let status = match update["state"].as_str() {
                Some("requires_action") => Status::WaitingInput,
                Some("running") => Status::Running,
                Some("failed") => Status::Failed,
                Some("killed" | "cancelled" | "stopped") => Status::Stopped,
                Some("idle" | "done") => Status::Done,
                _ => Status::Starting,
            };
            Some(Report {
                source: Source::TierASubagent,
                owner: owner.into(),
                tasks: vec![Task {
                    entity_type: EntityType::Subagent,
                    task_id: owner.into(),
                    assignment_generation: update["assignmentGeneration"].as_u64(),
                    can_cancel_terminal: false,
                    status,
                    title: update["title"]
                        .as_str()
                        .unwrap_or("Subagent")
                        .chars()
                        .take(240)
                        .collect(),
                    outcome: update["error"]
                        .as_str()
                        .map(|s| s.chars().take(240).collect()),
                    task_kind: None,
                    background_confirmed: false,
                    ended_at_ms: None,
                    started_at_ms: None,
                    due_at_ms: None,
                    detail: None,
                }],
                observed_at_ms: chrono::Utc::now().timestamp_millis(),
                fresh: update["reporting"].as_bool().unwrap_or(true),
            })
        }
        RuntimeEvent::Status {
            state: WorkerState::Exited,
            ..
        } => {
            store.observe_worker_tasks_exit(session, epoch, seq).await?;
            None
        }
        _ => None,
    };
    if let Some(report) = report
        && snapshot.state != WorkerState::Exited
    {
        store
            .observe_current_worker_tasks(session, epoch, seq, &report, || {
                current_worker(shared, session, epoch)
                    .is_some_and(|worker| worker.state != WorkerState::Exited)
            })
            .await?;
    }
    Ok(())
}

fn current_worker(shared: &Shared, session: &str, epoch: &str) -> Option<WorkerSnapshot> {
    if shared.shutdown.load(super::Ordering::Acquire) || shared.resetting.lock().contains(session) {
        return None;
    }
    let snapshot = shared
        .workers
        .lock()
        .get(session)
        .filter(|worker| worker.worker_epoch == epoch && worker.has_connected_owner())
        .cloned()?;
    (super::snapshot::current_context(shared, &snapshot)
        && shared.hub.matches_runtime_snapshot_binding(&snapshot))
    .then_some(snapshot)
}
