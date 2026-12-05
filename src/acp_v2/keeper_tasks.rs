use agent_client_protocol::{Agent, ConnectionTo, JsonRpcRequest, JsonRpcResponse};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::acp::{ClientState, background_pins, observed_at_ms};
use crate::runtime_wire::worker_task::{EntityType, Report, Source, Task, TerminalTarget};

pub(super) const UPDATE: &str = "_cowboy/keeper_tasks";

#[derive(Default)]
pub(super) struct KeeperTasks {
    supported: std::sync::atomic::AtomicBool,
    snapshot: Mutex<Option<Report>>,
}

#[derive(Deserialize)]
struct Snapshot {
    fresh: bool,
    tasks: Vec<Task>,
}

#[derive(Clone, Debug, JsonRpcRequest, Serialize, Deserialize)]
#[request(method = "_cowboy/stopKeeperTask", response = StopResponse)]
struct StopRequest {
    id: String,
    owner: String,
    generation: u64,
}

#[derive(Clone, Debug, JsonRpcResponse, Serialize, Deserialize)]
struct StopResponse {}

impl KeeperTasks {
    pub(super) fn negotiate(
        &self,
        provider: &str,
        initialize: &agent_client_protocol::v2::schema::InitializeResponse,
    ) {
        let supported = provider == "claude-code"
            && initialize.meta.as_ref().is_some_and(|meta| {
                meta.get("cowboy.dev/keeperTasks")
                    .and_then(|config| config.get("v"))
                    .and_then(Value::as_u64)
                    == Some(1)
            });
        self.supported
            .store(supported, std::sync::atomic::Ordering::Release);
    }

    pub(super) fn supported(&self) -> bool {
        self.supported.load(std::sync::atomic::Ordering::Acquire)
    }

    pub(super) fn invalidate(&self) -> Option<Report> {
        let mut snapshot = self.snapshot.lock();
        let report = snapshot.as_mut().filter(|report| report.fresh)?;
        report.fresh = false;
        Some(report.clone())
    }

    pub(super) fn observe(&self, state: &ClientState, owner: &str, raw: &Value) {
        if !self.supported() {
            return;
        }
        let report = match serde_json::from_value::<Snapshot>(raw.clone()) {
            Ok(snapshot) if snapshot.tasks.len() <= 24 => {
                let report = Report {
                    source: Source::RemoteClaudeKeeper,
                    owner: owner.into(),
                    tasks: snapshot
                        .tasks
                        .into_iter()
                        .filter(|task| {
                            task.entity_type == EntityType::Terminal
                                && task
                                    .assignment_generation
                                    .is_some_and(|generation| generation != 0)
                                && !task.task_id.is_empty()
                                && task.task_id.len() <= 256
                        })
                        .collect(),
                    observed_at_ms: observed_at_ms(),
                    fresh: snapshot.fresh,
                };
                *self.snapshot.lock() = Some(report.clone());
                Some(report)
            }
            _ => self.invalidate(),
        };
        let pins = report.as_ref().filter(|report| report.fresh).map(|report| {
            u32::try_from(
                report
                    .tasks
                    .iter()
                    .filter(|task| task.status.is_active())
                    .count(),
            )
            .unwrap_or(u32::MAX)
        });
        if let Some(report) = report {
            state.sink.report_worker_tasks(&state.session_id, report);
        }
        let mut activity = state.activity.lock();
        activity
            .pins
            .observe(owner, background_pins::Source::RemoteClaudeKeeper, pins);
        background_pins::report_background_tasks(state, &mut activity);
    }

    pub(super) async fn cancel(
        &self,
        cx: &ConnectionTo<Agent>,
        target: &TerminalTarget,
    ) -> &'static str {
        if !self.supported() || !self.take_stop(target) {
            return "not_delivered";
        }
        let request = StopRequest {
            id: target.terminal_id.clone(),
            owner: target.owner.clone(),
            generation: target.assignment_generation,
        };
        match cx.send_request(request).block_task().await {
            Ok(_) => "delivered",
            Err(error) => {
                tracing::debug!(%error, "Target or Claude stop receipt is unavailable");
                "unknown"
            }
        }
    }

    fn take_stop(&self, target: &TerminalTarget) -> bool {
        let mut snapshot = self.snapshot.lock();
        let Some(report) = snapshot
            .as_mut()
            .filter(|report| report.fresh && report.owner == target.owner)
        else {
            return false;
        };
        let Some(task) = report.tasks.iter_mut().find(|task| {
            task.task_id == target.terminal_id
                && task.assignment_generation == Some(target.assignment_generation)
                && task.status.is_active()
                && task.can_cancel_terminal
        }) else {
            return false;
        };
        task.can_cancel_terminal = false;
        true
    }
}
