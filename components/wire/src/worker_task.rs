use serde::{Deserialize, Serialize};

pub const WORKER_TASK_REPORT_UPDATE: &str = "cowboy_worker_task_report";

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    NativeAcp,
    RemoteClaudeKeeper,
    TierASubagent,
    DirectNativeObserved,
}

impl Source {
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::NativeAcp => "native_acp",
            Self::RemoteClaudeKeeper => "remote_claude_keeper",
            Self::TierASubagent => "tier_a_subagent",
            Self::DirectNativeObserved => "direct_native_observed",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EntityType {
    Tool,
    Terminal,
    Subagent,
}

impl EntityType {
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::Tool => "tool",
            Self::Terminal => "terminal",
            Self::Subagent => "subagent",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Queued,
    Starting,
    Running,
    WaitingInput,
    Stopping,
    Done,
    Failed,
    Stopped,
    Expired,
    Interrupted,
}

impl Status {
    #[must_use]
    pub const fn is_active(self) -> bool {
        matches!(
            self,
            Self::Queued | Self::Starting | Self::Running | Self::WaitingInput | Self::Stopping
        )
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    Timer,
    Cron,
    Command,
    Daemon,
    Subagent,
    Workflow,
    Swarm,
}

impl TaskKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Timer => "timer",
            Self::Cron => "cron",
            Self::Command => "command",
            Self::Daemon => "daemon",
            Self::Subagent => "subagent",
            Self::Workflow => "workflow",
            Self::Swarm => "swarm",
        }
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Task {
    pub entity_type: EntityType,
    pub task_id: String,
    pub assignment_generation: Option<u64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub can_cancel_terminal: bool,
    pub status: Status,
    pub title: String,
    pub outcome: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_kind: Option<TaskKind>,
    /// Direct-native command membership was confirmed after foreground
    /// execution. Absent on legacy observations and other task sources.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub background_confirmed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

/// Exact assignment observed in one worker's live ACP session.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TerminalTarget {
    pub worker_epoch: String,
    pub owner: String,
    pub terminal_id: String,
    pub assignment_generation: u64,
}

/// A complete membership report for one owner and source. An absent report
/// is not an empty membership report.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Report {
    pub source: Source,
    pub owner: String,
    pub tasks: Vec<Task>,
    pub observed_at_ms: i64,
    pub fresh: bool,
}

#[must_use]
pub fn background_tasks_update(count: u32) -> serde_json::Value {
    serde_json::json!({ "sessionUpdate": BACKGROUND_TASKS_UPDATE, "count": count })
}

/// The level carried by a [`BACKGROUND_TASKS_UPDATE`], if `update` is one.
#[must_use]
pub fn background_tasks_count(update: &serde_json::Value) -> Option<u32> {
    if update
        .get("sessionUpdate")
        .and_then(serde_json::Value::as_str)
        != Some(BACKGROUND_TASKS_UPDATE)
    {
        return None;
    }
    Some(
        update
            .get("count")
            .and_then(serde_json::Value::as_u64)
            .map_or(0, |count| u32::try_from(count).unwrap_or(u32::MAX)),
    )
}

/// The authoritative level from a capability-advertising worker. A present
/// field with a null value explicitly revokes a previous synchronized level.
#[must_use]
pub fn worker_pins_count(update: &serde_json::Value) -> Option<Option<u32>> {
    background_tasks_count(update)?;
    let count = update.get("workerPins")?;
    Some(count.as_u64().and_then(|value| u32::try_from(value).ok()))
}

/// Cowboy-owned `sessionUpdate` carrying the native background-task level.
///
/// A Provider can end its prompt turn while background work it will resume on
/// (a backgrounded shell, a Monitor) is still running. The level is carried as
/// an update rather than a new a runtime event variant so peers that predate
/// it still decode the frame. The Controller projects it onto session
/// metadata and never stores it in the transcript.
pub const BACKGROUND_TASKS_UPDATE: &str = "cowboy_background_tasks";

/// Cowboy-owned `sessionUpdate` naming the cycle the agent is running on its
/// own, or `null` when it runs none.
///
/// Claude resumes by itself after a background task ends, while Cowboy holds
/// no turn for it. The worker names each such cycle once so current-turn
/// delivery can address exactly that cycle and never a later one. Like
/// [`BACKGROUND_TASKS_UPDATE`] it is session metadata carried as an update so
/// older peers still decode the frame; it is never a transcript row and never
/// a turn edge.
pub const NATIVE_CYCLE_UPDATE: &str = "cowboy_native_cycle";

#[must_use]
pub fn native_cycle_update(cycle_id: Option<&str>) -> serde_json::Value {
    serde_json::json!({ "sessionUpdate": NATIVE_CYCLE_UPDATE, "cycleId": cycle_id })
}

/// The cycle carried by a [`NATIVE_CYCLE_UPDATE`]: `Some(None)` when it ended.
#[must_use]
pub fn native_cycle(update: &serde_json::Value) -> Option<Option<String>> {
    (update.get("sessionUpdate")?.as_str()? == NATIVE_CYCLE_UPDATE).then(|| {
        update
            .get("cycleId")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    })
}

#[cfg(test)]
mod tests {
    use super::TaskKind;

    #[test]
    fn daemon_task_kind_round_trips() {
        assert_eq!(TaskKind::Daemon.as_str(), "daemon");
        let serialized = serde_json::to_value(TaskKind::Daemon).unwrap();
        assert_eq!(serialized, "daemon");
        assert_eq!(
            serde_json::from_value::<TaskKind>(serialized).unwrap(),
            TaskKind::Daemon
        );
    }
}
