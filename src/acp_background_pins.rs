//! Worker-local liveness, scoped to each ACP owner and source.

use std::collections::HashMap;
use std::sync::Once;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum Source {
    NativeAcp,
    TierASubagent,
    RemoteClaudeKeeper,
    DirectNativeObserved,
}

#[derive(Debug, Default)]
pub(super) struct WorkerPins {
    // None marks an owner whose last complete report is unknown. A terminal
    // owner can be removed only after its own source confirms zero work.
    owners: HashMap<(String, Source), Option<u32>>,
}

impl WorkerPins {
    pub(super) fn observe(&mut self, owner: &str, source: Source, pins: Option<u32>) {
        let key = (owner.to_owned(), source);
        if pins == Some(0) {
            self.owners.remove(&key);
        } else {
            self.owners.insert(key, pins);
        }
    }

    pub(super) fn total(&self) -> Option<u32> {
        self.owners
            .values()
            .try_fold(0_u32, |sum, pins| Some(sum.saturating_add((*pins)?)))
    }
}

pub(super) fn claude_tasks(
    owner: &str,
    entries: &[serde_json::Value],
    at: i64,
) -> crate::runtime_wire::worker_task::Report {
    use crate::runtime_wire::worker_task::{EntityType, Report, Source, Status, Task};

    let tasks = entries
        .iter()
        .filter_map(|entry| {
            if entry["ambient"] == true {
                return None;
            }
            let id = entry["task_id"]
                .as_str()
                .filter(|id| !id.is_empty() && id.len() <= 256)?;
            Some(Task {
                entity_type: if entry["task_type"] == "local_bash" {
                    EntityType::Terminal
                } else {
                    EntityType::Tool
                },
                task_id: id.to_owned(),
                assignment_generation: None,
                can_cancel_terminal: false,
                status: Status::Running,
                title: entry["description"]
                    .as_str()
                    .unwrap_or("Background task")
                    .chars()
                    .take(240)
                    .collect(),
                outcome: None,
                task_kind: None,
                background_confirmed: false,
                ended_at_ms: None,
                started_at_ms: None,
                due_at_ms: None,
                detail: None,
            })
        })
        .take(256)
        .collect();
    Report {
        source: Source::NativeAcp,
        owner: owner.to_owned(),
        tasks,
        observed_at_ms: at,
        fresh: true,
    }
}

use super::{ClaudeSdkMessageNotification, ClientState, observed_at_ms};
use crate::agent_model::Status;

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum PublishedPins {
    #[default]
    Unpublished,
    Reported(Option<u32>),
}

/// One bounded clear RPC can run at a time; a terminal goal turn can request
/// it from the notification lane without blocking that lane on its own reply.
#[derive(Default)]
pub(super) struct GoalControl {
    pub(super) notify: tokio::sync::Notify,
    pub(super) changed: tokio::sync::Notify,
    pub(super) rpc: tokio::sync::Mutex<()>,
}

/// A prompt response and native execution are independent lifetimes. Claude
/// can finish the former, then resume the latter on a background shell result.
/// Keep terminal/startup states authoritative and never end a pending prompt
/// merely because an earlier SDK turn's trailing idle arrived late.
#[allow(clippy::struct_excessive_bools)] // Independent prompt, native work and goal lifetimes.
pub(super) struct SessionActivity {
    pub(super) direct_native: bool,
    pub(super) logged_unexpected_direct_native: Once,
    pub(super) native_session_id: Option<String>,
    pub(super) prompt_status: Status,
    pub(super) prompt_failed: bool,
    pub(super) native_busy: bool,
    /// Live background tasks the SDK counts as activity. Presentation only:
    /// a long-lived background server must never hold the prompt queue.
    pub(super) background_tasks: u32,
    /// The SDK's own level, before subagents are folded in.
    pub(super) native_background_tasks: u32,
    /// Exact direct-native level, or zero when the proxy cannot count its
    /// work. Unknown liveness is tracked independently in `WorkerPins`.
    pub(super) direct_native_background_tasks: u32,
    /// A native goal can be active in the idle gap between autonomous turns.
    pub(super) native_goal_active: bool,
    pub(super) native_goal_turn: Option<String>,
    pub(super) goal_reply: crate::runtime_wire::delegation_goal::GoalReply,
    pub(super) goal_clear_requested: bool,
    /// A terminal report remains terminal even if the goal/cleared frame
    /// overtakes the next native turn's start.
    pub(super) goal_terminal_reported: bool,
    pub(super) goal_cancelled_turn: Option<String>,
    pub(super) goal_control: std::sync::Arc<GoalControl>,
    /// Subagents whose work is in progress. A subagent can outlive the
    /// prompt that launched it; while it works, the session is not settled.
    pub(super) working_subagents: u32,
    pub(super) pins: WorkerPins,
    published_worker_pins: PublishedPins,
}

impl Default for SessionActivity {
    fn default() -> Self {
        Self {
            direct_native: false,
            logged_unexpected_direct_native: Once::new(),
            native_session_id: None,
            prompt_status: Status::Starting,
            prompt_failed: false,
            native_busy: false,
            background_tasks: 0,
            native_background_tasks: 0,
            direct_native_background_tasks: 0,
            native_goal_active: false,
            native_goal_turn: None,
            goal_reply: crate::runtime_wire::delegation_goal::GoalReply::default(),
            goal_clear_requested: false,
            goal_terminal_reported: false,
            goal_cancelled_turn: None,
            goal_control: std::sync::Arc::default(),
            working_subagents: 0,
            pins: WorkerPins::default(),
            published_worker_pins: PublishedPins::Unpublished,
        }
    }
}

impl SessionActivity {
    pub(super) fn new(direct_native: bool) -> Self {
        Self {
            direct_native,
            ..Self::default()
        }
    }

    /// The reported background level. The SDK may already count a
    /// subagent's task, so overlapping observed levels are not added.
    fn reported_background_tasks(&self) -> u32 {
        self.native_background_tasks
            .max(self.working_subagents)
            .max(self.direct_native_background_tasks)
            .saturating_add(u32::from(self.native_goal_active))
    }

    pub(super) fn status(&self) -> Status {
        if self.prompt_status == Status::Running && !self.prompt_failed && self.native_busy {
            Status::Busy
        } else {
            self.prompt_status
        }
    }
}

/// The SDK replaces its whole live background-task set on every membership
/// change. Ambient tasks (housekeeping, live-update watchers) are excluded by
/// the SDK's own contract; a Monitor or backgrounded shell the agent waits on
/// is activity.
pub(super) fn handle_native_background_tasks(
    state: &ClientState,
    notif: &ClaudeSdkMessageNotification,
) {
    let mut activity = state.activity.lock();
    let root = activity.native_session_id.as_deref() == Some(&notif.session_id);
    if !root && !state.subagents.lock().owns(&notif.session_id) {
        return;
    }
    let count = notif.message["tasks"].as_array().map(|tasks| {
        u32::try_from(tasks.iter().filter(|task| task["ambient"] != true).count())
            .unwrap_or(u32::MAX)
    });
    if let Some(tasks) = notif.message["tasks"].as_array() {
        state.sink.report_worker_tasks(
            &state.session_id,
            claude_tasks(&notif.session_id, tasks, observed_at_ms()),
        );
    }
    activity
        .pins
        .observe(&notif.session_id, Source::NativeAcp, count);
    if root && let Some(count) = count {
        activity.native_background_tasks = count;
    }
    report_background_tasks(state, &mut activity);
}

/// Publish the combined background level when it changed.
pub(super) fn report_background_tasks(state: &ClientState, activity: &mut SessionActivity) {
    publish_background_tasks(state.sink.as_ref(), &state.session_id, activity);
}

pub(super) fn publish_background_tasks(
    sink: &dyn crate::agent_sink::AgentSink,
    session_id: &str,
    activity: &mut SessionActivity,
) {
    let count = activity.reported_background_tasks();
    let worker_pins = activity
        .pins
        .total()
        .map(|pins| pins.saturating_add(u32::from(activity.native_goal_active)));
    if activity.background_tasks != count
        || activity.published_worker_pins != PublishedPins::Reported(worker_pins)
    {
        activity.background_tasks = count;
        activity.published_worker_pins = PublishedPins::Reported(worker_pins);
        sink.set_worker_background_pins(session_id, count, worker_pins);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_goal_adds_one_worker_pin_without_releasing_other_sources() {
        let (worker, _) = crate::worker::shared();
        let sink = crate::worker::RemoteSink {
            shared: worker.clone(),
        };
        let mut activity = SessionActivity::default();
        activity
            .pins
            .observe("terminals", Source::NativeAcp, Some(2));
        activity.native_background_tasks = 2;
        activity.native_goal_active = true;
        publish_background_tasks(&sink, "fixture", &mut activity);
        assert_eq!(worker.snapshot().worker_pinned_background_tasks, Some(3));
        activity.pins.observe("child", Source::TierASubagent, None);
        publish_background_tasks(&sink, "fixture", &mut activity);
        assert_eq!(worker.snapshot().worker_pinned_background_tasks, None);
        activity.native_goal_active = false;
        activity
            .pins
            .observe("child", Source::TierASubagent, Some(0));
        publish_background_tasks(&sink, "fixture", &mut activity);
        assert_eq!(worker.snapshot().worker_pinned_background_tasks, Some(2));
    }

    #[test]
    fn an_empty_child_report_cannot_release_its_siblings_or_other_sources() {
        let mut pins = WorkerPins::default();
        pins.observe("a", Source::NativeAcp, Some(1));
        pins.observe("b", Source::NativeAcp, Some(1));
        pins.observe("a", Source::TierASubagent, Some(1));
        pins.observe("b", Source::NativeAcp, None);
        assert_eq!(pins.total(), None);
        pins.observe("a", Source::NativeAcp, Some(0));
        assert_eq!(pins.total(), None);
        pins.observe("b", Source::NativeAcp, Some(1));
        assert_eq!(pins.total(), Some(2));
        pins.observe("a", Source::TierASubagent, Some(0));
        assert_eq!(pins.total(), Some(1));
    }
}
