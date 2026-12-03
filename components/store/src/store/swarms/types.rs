//! Domain types and constants for Stage 3 Cowboy-Hosted Swarm
//! (`docs/antigravity-stage3-swarm-design.md` Revision 5).

use std::collections::BTreeMap;

use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::agent_model::SWARM_NOTICE_PREFIX;
use crate::store::NoticeDeliveryState;

pub const COORDINATOR_PARTICIPANT_ID: &str = "coordinator";
pub const OWNER_PARTICIPANT_ID: &str = "owner";
pub const SYSTEM_PARTICIPANT_ID: &str = "system";

pub const MAX_ACTIVE_WORKERS_PER_SWARM: i64 = 6;
pub const MAX_TOTAL_MEMBERS_PER_SWARM: i64 = 16;
pub const MAX_SWARM_DEPTH: i16 = 2;
pub const MAX_SHARDS_PER_ADD: usize = 6;
pub const MAX_CHANNELS_PER_SWARM: usize = 32;
pub const DEFAULT_MAX_TURNS_PER_MEMBER: i64 = 30;
pub const MAX_TURNS_PER_MEMBER_CEILING: i64 = 100;
pub const DEFAULT_MAX_TOTAL_WAKEUPS: i64 = 200;
pub const MAX_TOTAL_WAKEUPS_CEILING: i64 = 500;
pub const WAKE_COOLDOWN_MS: i64 = 2_000;
pub const ALL_MENTION_COOLDOWN_MS: i64 = 10_000;
pub const DIGEST_MAX_MESSAGES: usize = 12;
pub const DIGEST_MAX_BYTES: usize = 8 * 1024;
pub const BOARD_BODY_MAX_BYTES: usize = 16 * 1024;
pub const PLAN_JSON_MAX_BYTES: usize = 32 * 1024;
pub const SWARM_TITLE_MAX_BYTES: usize = 160;
pub const ERROR_MAX_BYTES: usize = 2 * 1024;
pub const TASK_TITLE_MAX_BYTES: usize = 240;
pub const TASK_BODY_MAX_BYTES: usize = 8 * 1024;
pub const TASK_SUMMARY_MAX_BYTES: usize = 4 * 1024;

#[must_use]
pub fn completion_id_for_swarm_wake(
    swarm_id: &str,
    participant_id: &str,
    wake_generation: i64,
) -> String {
    format!("{SWARM_NOTICE_PREFIX}{swarm_id}:{participant_id}:{wake_generation}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SwarmState {
    Active,
    Closing,
    Closed,
}

impl SwarmState {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Closing => "closing",
            Self::Closed => "closed",
        }
    }

    pub fn parse(raw: &str) -> Result<Self> {
        match raw {
            "active" => Ok(Self::Active),
            "closing" => Ok(Self::Closing),
            "closed" => Ok(Self::Closed),
            other => anyhow::bail!("unknown swarms state {other:?}"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SwarmWorkspaceMode {
    Inherit,
    Share,
    Branch,
}

impl SwarmWorkspaceMode {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Inherit => "inherit",
            Self::Share => "share",
            Self::Branch => "branch",
        }
    }

    pub fn parse(raw: &str) -> Result<Self> {
        match raw {
            "inherit" => Ok(Self::Inherit),
            "share" => Ok(Self::Share),
            "branch" => Ok(Self::Branch),
            other => anyhow::bail!("unknown swarm workspace_mode {other:?}"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SwarmMemberState {
    Starting,
    Working,
    Waiting,
    Stopping,
    Failed,
    Killed,
}

impl SwarmMemberState {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Starting => "starting",
            Self::Working => "working",
            Self::Waiting => "waiting",
            Self::Stopping => "stopping",
            Self::Failed => "failed",
            Self::Killed => "killed",
        }
    }

    #[must_use]
    pub const fn is_active(self) -> bool {
        matches!(self, Self::Starting | Self::Working)
    }

    #[must_use]
    pub const fn is_terminal(self) -> bool {
        matches!(self, Self::Failed | Self::Killed)
    }

    #[must_use]
    pub const fn is_terminal_or_stopping(self) -> bool {
        matches!(self, Self::Stopping | Self::Failed | Self::Killed)
    }

    pub fn parse(raw: &str) -> Result<Self> {
        match raw {
            "starting" => Ok(Self::Starting),
            "working" => Ok(Self::Working),
            "waiting" => Ok(Self::Waiting),
            "stopping" => Ok(Self::Stopping),
            "failed" => Ok(Self::Failed),
            "killed" => Ok(Self::Killed),
            other => anyhow::bail!("unknown swarm_members state {other:?}"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SwarmCleanupState {
    Unconfirmed,
    Confirmed,
}

impl SwarmCleanupState {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Unconfirmed => "unconfirmed",
            Self::Confirmed => "confirmed",
        }
    }

    pub fn parse(raw: &str) -> Result<Self> {
        match raw {
            "unconfirmed" => Ok(Self::Unconfirmed),
            "confirmed" => Ok(Self::Confirmed),
            other => anyhow::bail!("unknown swarm_members cleanup_state {other:?}"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SwarmSenderKind {
    Coordinator,
    Worker,
    Owner,
    System,
}

impl SwarmSenderKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Coordinator => "coordinator",
            Self::Worker => "worker",
            Self::Owner => "owner",
            Self::System => "system",
        }
    }

    pub fn parse(raw: &str) -> Result<Self> {
        match raw {
            "coordinator" => Ok(Self::Coordinator),
            "worker" => Ok(Self::Worker),
            "owner" => Ok(Self::Owner),
            "system" => Ok(Self::System),
            other => anyhow::bail!("unknown swarm_messages sender_kind {other:?}"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SwarmTaskStatus {
    Pending,
    InProgress,
    Completed,
    Cancelled,
}

impl SwarmTaskStatus {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::InProgress => "in_progress",
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
        }
    }

    pub fn parse(raw: &str) -> Result<Self> {
        match raw {
            "pending" => Ok(Self::Pending),
            "in_progress" => Ok(Self::InProgress),
            "completed" => Ok(Self::Completed),
            "cancelled" => Ok(Self::Cancelled),
            other => anyhow::bail!("unknown swarm_tasks status {other:?}"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwarmRecord {
    pub swarm_id: String,
    pub coordinator_session_id: String,
    pub owner_user_id: String,
    pub provider_account_id: String,
    pub runtime_machine_id: String,
    pub target_machine_id: String,
    pub title: String,
    pub state: SwarmState,
    pub write_fence: bool,
    pub plan_json: String,
    pub next_message_seq: i64,
    pub coordinator_last_post_seq: i64,
    pub coordinator_wake_generation: i64,
    pub coordinator_last_wake_dispatched_at_ms: Option<i64>,
    pub total_wakeups: i64,
    pub max_total_wakeups: i64,
    pub max_turns_per_member: i64,
    pub budget_notified_at_ms: Option<i64>,
    pub budget_alert_override_used_at_ms: Option<i64>,
    pub last_all_mention_at_ms: Option<i64>,
    pub last_activity_at_ms: i64,
    pub last_stall_notified_seq: i64,
    pub clear_generation: i64,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub closed_at_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwarmMemberRecord {
    pub member_id: String,
    pub swarm_id: String,
    pub name: String,
    pub session_id: String,
    pub owner_user_id: String,
    pub provider_account_id: String,
    pub runtime_machine_id: String,
    pub target_machine_id: String,
    pub operation_id: String,
    pub shard_index: i32,
    pub args_hash: String,
    pub spawned_by_id: String,
    pub spawned_by_name: String,
    pub depth: i16,
    pub workspace_mode: SwarmWorkspaceMode,
    pub workspace_path: String,
    pub branch_name: Option<String>,
    pub model: Option<String>,
    pub enable_write_tools: bool,
    pub enable_mcp_tools: bool,
    pub forked_from_participant_id: Option<String>,
    pub forked_from_session_id: Option<String>,
    pub forked_before_seq: Option<i64>,
    pub fork_mode: Option<String>,
    pub channels: Vec<String>,
    pub assignment_channel: String,
    #[serde(default, skip_serializing)]
    pub initial_prompt: Option<String>,
    pub state: SwarmMemberState,
    pub cleanup_state: SwarmCleanupState,
    pub held: bool,
    pub turn_count: i64,
    pub active_turn_seq: i64,
    pub turn_start_post_seq: i64,
    pub wake_generation: i64,
    pub last_post_seq: i64,
    pub last_post_at_ms: Option<i64>,
    pub last_wake_dispatched_at_ms: Option<i64>,
    pub budget_notified_at_ms: Option<i64>,
    pub clear_generation: i64,
    pub last_error: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub killed_at_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwarmReadCursorRecord {
    pub swarm_id: String,
    pub participant_id: String,
    pub channel: String,
    pub last_read_seq: i64,
    pub delivered_seq: i64,
    pub pending_wake_seq: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwarmMessageRecord {
    pub swarm_id: String,
    pub seq: i64,
    pub channel: String,
    pub sender_participant_id: String,
    pub sender_name: String,
    pub sender_kind: SwarmSenderKind,
    pub body: String,
    pub mentions: Vec<String>,
    pub screenshot_json: Option<String>,
    pub operation_id: Option<String>,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwarmTaskRecord {
    pub swarm_id: String,
    pub task_id: String,
    pub channel: String,
    pub title: String,
    pub body: String,
    pub status: SwarmTaskStatus,
    pub claimed_by_id: Option<String>,
    pub claimed_by_name: Option<String>,
    pub result_summary: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwarmNoticeRecord {
    pub completion_id: String,
    pub swarm_id: String,
    pub parent_session_id: String,
    pub target_participant_id: String,
    pub target_seq: i64,
    pub covered_cursors: BTreeMap<String, i64>,
    pub clear_generation: i64,
    pub state: NoticeDeliveryState,
    pub dispatch_started_at_ms: Option<i64>,
    pub dispatch_command_id: Option<String>,
    pub dispatch_worker_epoch: Option<String>,
    pub echo_seq: Option<i64>,
    pub reason: Option<String>,
    pub last_undelivered_key: Option<String>,
    pub notice_text: String,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone)]
pub struct EnsureSwarmRequest {
    pub swarm_id: String,
    pub coordinator_session_id: String,
    pub owner_user_id: String,
    pub provider_account_id: String,
    pub runtime_machine_id: String,
    pub target_machine_id: String,
    pub title: String,
    pub clear_generation: i64,
    pub now_ms: i64,
}

#[derive(Debug, Clone)]
pub struct SwarmShardSpec {
    pub member_id: String,
    pub name: String,
    pub session_id: String,
    pub shard_index: i32,
    pub channel: String,
    pub task_title: Option<String>,
    pub task_body: Option<String>,
    pub task_id: Option<String>,
    pub initial_prompt: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AdmitSwarmAdd {
    pub swarm_id: String,
    /// When `Some`, atomically creates the active Swarm inside `admit_swarm_add`
    /// if the Coordinator does not already have one, only after validating
    /// `sessions.widget_generation == clear_generation` under `sessions FOR UPDATE`.
    pub ensure_swarm_title: Option<String>,
    pub coordinator_session_id: String,
    pub owner_user_id: String,
    pub provider_account_id: String,
    pub runtime_machine_id: String,
    pub target_machine_id: String,
    pub operation_id: String,
    pub args_hash: String,
    pub spawned_by_id: String,
    pub spawned_by_name: String,
    pub depth: i16,
    pub workspace_mode: SwarmWorkspaceMode,
    pub model: Option<String>,
    pub enable_write_tools: bool,
    pub enable_mcp_tools: bool,
    pub forked_from_participant_id: Option<String>,
    pub forked_from_session_id: Option<String>,
    pub forked_before_seq: Option<i64>,
    pub fork_mode: Option<String>,
    pub clear_generation: i64,
    pub shards: Vec<SwarmShardSpec>,
    pub now_ms: i64,
}

#[derive(Debug, Clone)]
pub enum AdmitSwarmAddOutcome {
    Admitted(Vec<SwarmMemberRecord>),
    Replayed(Vec<SwarmMemberRecord>),
    OperationConflict,
    ClearGenerationMismatch,
    CallerIneligible,
    SwarmNotActive,
    WriteFenced,
    AccountUnavailable,
    NameConflict(String),
    SwarmActiveLimit,
    SwarmTotalLimit,
    MachineActiveLimit,
    MachineTotalLimit,
}

#[derive(Debug, Clone)]
pub enum StartSwarmMemberOutcome {
    Running {
        member: Box<SwarmMemberRecord>,
        notice: Box<SwarmNoticeRecord>,
    },
    ParkedWaiting {
        member: Box<SwarmMemberRecord>,
        brief_message: Box<SwarmMessageRecord>,
    },
    NotStarting,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SwarmOperationRecord {
    pub caller_session_id: String,
    pub operation_id: String,
    pub action: String,
    pub args_hash: String,
    pub resolved_target_id: Option<String>,
    pub result_json: String,
    pub created_at_ms: i64,
}

#[derive(Debug, Clone)]
pub enum SwarmOperationLookup {
    Missing,
    Found(SwarmOperationRecord),
    Conflict,
}

#[derive(Debug, Clone)]
pub enum ClaimSwarmTaskOutcome {
    Claimed(SwarmTaskRecord),
    Replayed(Option<SwarmTaskRecord>),
    Conflict,
    NoTask,
}

#[derive(Debug, Clone)]
pub enum CompleteSwarmTaskOutcome {
    Completed {
        task: SwarmTaskRecord,
        message: SwarmMessageRecord,
    },
    Replayed {
        task: SwarmTaskRecord,
        message: SwarmMessageRecord,
    },
    Conflict,
    NotCompletable,
}

#[derive(Debug, Clone)]
pub struct PostSwarmMessage {
    pub swarm_id: String,
    pub channel: String,
    pub sender_participant_id: String,
    pub sender_name: String,
    pub sender_kind: SwarmSenderKind,
    pub body: String,
    pub mentions: Vec<String>,
    /// Resolved immutable target participant IDs whose `pending_wake_seq`
    /// should be advanced.
    pub target_participant_ids: Vec<String>,
    pub screenshot_json: Option<String>,
    pub operation_id: Option<String>,
    pub is_non_coordinator_all_mention: bool,
    /// Explicit individual member IDs whose `held` flag should be cleared
    /// (Owner direct `@member` mentions ONLY; never `@all`).
    pub clear_held_target_ids: Vec<String>,
    pub now_ms: i64,
}

#[derive(Debug, Clone)]
pub struct PostSwarmMessageOutcome {
    pub message: SwarmMessageRecord,
    pub replayed: bool,
    pub all_mention_throttled: bool,
}

#[derive(Debug, Clone)]
pub struct ReadSwarmMessagesOutcome {
    pub messages: Vec<SwarmMessageRecord>,
    pub effective_since: i64,
    pub highest_returned_seq: i64,
    pub cursors_advanced: bool,
}

#[derive(Debug, Clone)]
pub enum AdmitSwarmWakeOutcome {
    Admitted {
        member: Box<SwarmMemberRecord>,
        notice: Box<SwarmNoticeRecord>,
    },
    NothingUndelivered,
    NotWaiting,
    ActiveNoticeInFlight,
    SwarmNotActive,
    AccountUnavailable,
    WriteFenced,
    Held,
    Cooldown,
    MemberBudgetExhausted {
        alert_posted: bool,
    },
    SwarmBudgetExhausted {
        alert_posted: bool,
    },
    SwarmActiveLimit,
    MachineActiveLimit,
}

#[derive(Debug, Clone)]
pub enum AdmitCoordinatorWakeOutcome {
    Admitted { notice: Box<SwarmNoticeRecord> },
    NothingUndelivered,
    ActiveNoticeInFlight,
    SwarmNotActive,
    AccountUnavailable,
    Cooldown,
    SwarmBudgetExhausted { alert_posted: bool },
}

#[derive(Debug, Clone)]
pub struct DeferredWakeCandidate {
    pub swarm_id: String,
    pub member_id: String,
    pub earliest_pending_seq: i64,
}
