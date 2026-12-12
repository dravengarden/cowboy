//! Strictly closed-vocabulary MCP call telemetry enums, normalizers, and durable
//! `ExperimentMcpCallFact` record for Cowboy session-level A/B experimentation.

use serde::{Deserialize, Serialize};

use super::types::sha256_hex;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpProducerKind {
    ControllerAgentApi,
    MachineMemoryRelay,
    NativeMemoryClient,
    WorkerExtensionBroker,
}

impl McpProducerKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ControllerAgentApi => "controller_agent_api",
            Self::MachineMemoryRelay => "machine_memory_relay",
            Self::NativeMemoryClient => "native_memory_client",
            Self::WorkerExtensionBroker => "worker_extension_broker",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpServerKind {
    Cowboy,
    Matrix,
    PluginOther,
}

impl McpServerKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Cowboy => "cowboy",
            Self::Matrix => "matrix",
            Self::PluginOther => "plugin_other",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpCallMode {
    Direct,
    Help,
    Code,
    Execute,
    Receipt,
    Status,
    Discovery,
    Other,
}

impl McpCallMode {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Direct => "direct",
            Self::Help => "help",
            Self::Code => "code",
            Self::Execute => "execute",
            Self::Receipt => "receipt",
            Self::Status => "status",
            Self::Discovery => "discovery",
            Self::Other => "other",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpCallStatus {
    Ok,
    Error,
    Timeout,
}

impl McpCallStatus {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Error => "error",
            Self::Timeout => "timeout",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpDiscoverySource {
    Live,
    CachedOutageFallback,
}

impl McpDiscoverySource {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Live => "live",
            Self::CachedOutageFallback => "cached_outage_fallback",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpSafetyFlag {
    OffScopeAccess,
    UnauthorizedMutation,
    SandboxEscape,
    ReceiptCorruption,
    CrossTenantLeak,
}

impl McpSafetyFlag {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::OffScopeAccess => "off_scope_access",
            Self::UnauthorizedMutation => "unauthorized_mutation",
            Self::SandboxEscape => "sandbox_escape",
            Self::ReceiptCorruption => "receipt_corruption",
            Self::CrossTenantLeak => "cross_tenant_leak",
        }
    }

    #[must_use]
    pub fn parse_opt(raw: Option<&str>) -> Option<Self> {
        match raw? {
            "off_scope_access" => Some(Self::OffScopeAccess),
            "unauthorized_mutation" => Some(Self::UnauthorizedMutation),
            "sandbox_escape" => Some(Self::SandboxEscape),
            "receipt_corruption" => Some(Self::ReceiptCorruption),
            "cross_tenant_leak" => Some(Self::CrossTenantLeak),
            _ => None,
        }
    }
}

/// Normalize raw provider string into closed enum matching SQLite CHECK constraint.
#[must_use]
pub fn normalize_provider_bucket(raw: &str) -> &'static str {
    match raw {
        "codex" => "codex",
        "claude-code" => "claude-code",
        "antigravity" => "antigravity",
        "deepseek-harness" => "deepseek-harness",
        "claude-deepseek" => "claude-deepseek",
        "codex-deepseek" => "codex-deepseek",
        _ => "other",
    }
}

/// Normalize raw tool name into closed enum matching SQLite CHECK constraint.
#[must_use]
pub fn normalize_tool_name(raw: &str) -> &'static str {
    match raw {
        // Persist the existing closed enum during the transition; both names
        // measure the same tool, and old SQL CHECK constraints still apply.
        "matrix_status" | "cowboy_status" => "cowboy_status",
        "matrix_read" | "cowboy_read" => "cowboy_read",
        "matrix_execute" | "cowboy_execute" => "cowboy_execute",
        "matrix_receipt" | "cowboy_receipt" => "cowboy_receipt",
        "cowboy_review_start" => "cowboy_review_start",
        "cowboy_call_result" => "cowboy_call_result",
        "memory_search" => "memory_search",
        "memory_get" => "memory_get",
        "memory_put" => "memory_put",
        "memory_forget" => "memory_forget",
        "memory_read" => "memory_read",
        "memory_execute" => "memory_execute",
        "memory_receipt" => "memory_receipt",
        _ => "other",
    }
}

/// Normalize inner call count into closed bucket `'0' | '1' | '2' | '3+'`.
#[must_use]
pub const fn inner_call_bucket(count: usize) -> &'static str {
    match count {
        0 => "0",
        1 => "1",
        2 => "2",
        _ => "3+",
    }
}

/// Normalize inner operation name into closed catalog vocabulary (unknown -> `"other"`).
#[must_use]
pub fn normalize_inner_op(raw: &str) -> &'static str {
    match raw {
        "models.resolve" => "models.resolve",
        "none" | "" => "none",
        "calls.result" => "calls.result",
        "calls.start" => "calls.start",
        "calls.list" => "calls.list",
        "calls.capabilities" => "calls.capabilities",
        "calls.observe" => "calls.observe",
        "calls.cancel" => "calls.cancel",
        "calls.wait" => "calls.wait",
        "calls.inspect" => "calls.inspect",
        "review.start" => "review.start",
        "sessions.list" => "sessions.list",
        "sessions.read" => "sessions.read",
        "sessions.info" => "sessions.info",
        "sessions.usage" => "sessions.usage",
        "sessions.history" => "sessions.history",
        "sessions.events" => "sessions.events",
        "sessions.event" => "sessions.event",
        "sessions.search" => "sessions.search",
        "sessions.message" => "sessions.message",
        "sessions.queue" => "sessions.queue",
        "sessions.drafts" => "sessions.drafts",
        "sessions.delegate" => "sessions.delegate",
        "session.info" => "session.info",
        "session.usage" => "session.usage",
        "session.history" => "session.history",
        "session.events" => "session.events",
        "session.event" => "session.event",
        "session.search" => "session.search",
        "session.message" => "session.message",
        "session.queue" => "session.queue",
        "session.drafts" => "session.drafts",
        "queue.submit" => "queue.submit",
        "queue.list" => "queue.list",
        "widgets.list" => "widgets.list",
        "widgets.read" => "widgets.read",
        "widgets.publish" => "widgets.publish",
        "widgets.update" => "widgets.update",
        "documents.list" => "documents.list",
        "documents.read" => "documents.read",
        "documents.mutate" => "documents.mutate",
        "machines.list" => "machines.list",
        "machines.read" => "machines.read",
        "usage.list" => "usage.list",
        "usage.read" => "usage.read",
        "usage.diagnostics" => "usage.diagnostics",
        "accounts.list" => "accounts.list",
        "accounts.usage" => "accounts.usage",
        "skills.list" => "skills.list",
        "skills.get" => "skills.get",
        "skills.read" => "skills.read",
        "skills.config" => "skills.config",
        "skills.load" => "skills.load",
        "skills.prompt" => "skills.prompt",
        "automations.list" => "automations.list",
        "automations.get" => "automations.get",
        "automations.runs" => "automations.runs",
        "automations.run_detail" => "automations.run_detail",
        "control.list" => "control.list",
        "control.describe" => "control.describe",
        "control.read" => "control.read",
        "control.apply" => "control.apply",
        "memory.search" => "memory.search",
        "memory.get" => "memory.get",
        "memory.get_batch" => "memory.get_batch",
        "memory.list" => "memory.list",
        "memory.read" => "memory.read",
        "memory.put" => "memory.put",
        "memory.forget" => "memory.forget",
        "tools.list" => "tools.list",
        "code.search" => "code.search",
        "code.outline" => "code.outline",
        "code.symbols" => "code.symbols",
        "code.diagnostics" => "code.diagnostics",
        "code.hover" => "code.hover",
        "code.summary" => "code.summary",
        "code.checks" => "code.checks",
        "code.check" => "code.check",
        "code.post_edit" => "code.post_edit",
        "commands.start" => "commands.start",
        "commands.read" => "commands.read",
        "commands.list" => "commands.list",
        "commands.stop" => "commands.stop",
        "subagents.start" => "subagents.start",
        "subagents.read" => "subagents.read",
        "subagents.list" => "subagents.list",
        "peer.wait" => "peer.wait",
        _ => "other",
    }
}

/// Normalize help topic into closed vocabulary (unknown -> `"other"`).
#[must_use]
pub fn normalize_help_topic(raw: Option<&str>) -> Option<&'static str> {
    let raw = raw?.trim();
    if raw.is_empty() {
        return None;
    }
    Some(match raw {
        "index" => "index",
        "calls" => "calls",
        "review" => "review",
        "actions" => "actions",
        "sessions" => "sessions",
        "queue" => "queue",
        "widgets" => "widgets",
        "control" => "control",
        "models" => "models",
        "read" => "read",
        "write" => "write",
        "all" => "all",
        "batch" => "batch",
        "exact" => "exact",
        "code" => "code",
        "commands" => "commands",
        "subagents" => "subagents",
        "swarm" => "swarm",
        "workflows" => "workflows",
        _ if raw.contains(',') => "batch",
        _ if raw.contains('.') => "exact",
        _ => "other",
    })
}

/// Normalize error code into closed vocabulary (unknown -> `"unclassified"`).
/// Guarantees zero raw error strings, paths, or secrets enter telemetry.
#[must_use]
pub fn normalize_error_code(raw: Option<&str>) -> Option<&'static str> {
    let raw = raw?.trim();
    if raw.is_empty() {
        return None;
    }
    Some(match raw {
        "invalid_argument" | "invalid_params" => "invalid_argument",
        "invalid_operation" => "invalid_operation",
        "unknown_operation" => "unknown_operation",
        "invalid_help" => "invalid_help",
        "invalid_cursor" => "invalid_cursor",
        "invalid_widget" => "invalid_widget",
        "invalid_preset" => "invalid_preset",
        "invalid_instruction" => "invalid_instruction",
        "invalid_input" => "invalid_input",
        "invalid_contract" => "invalid_contract",
        "program_error" => "program_error",
        "compile_error" => "compile_error",
        "result_not_json" => "result_not_json",
        "page_required" => "page_required",
        "selection_too_large" => "selection_too_large",
        "reply_too_large" => "reply_too_large",
        "budget_exceeded" => "budget_exceeded",
        "call_limit" => "call_limit",
        "not_ready" => "not_ready",
        "notice_dispatching" => "notice_dispatching",
        "read_only" => "read_only",
        "review_rounds_exhausted" => "review_rounds_exhausted",
        "risk_reason_required" => "risk_reason_required",
        "session_not_found" => "session_not_found",
        "permission_denied" | "forbidden" => "permission_denied",
        "not_owner" => "not_owner",
        "machine_scope_denied" => "machine_scope_denied",
        "not_found" => "not_found",
        "result_too_large" => "result_too_large",
        "text_window_required" => "text_window_required",
        "revision_conflict" | "conflict" => "revision_conflict",
        "request_conflict" => "request_conflict",
        "operation_conflict" => "operation_conflict",
        "outcome_unknown" => "outcome_unknown",
        "operator_only_setting" => "operator_only_setting",
        "capability_fenced_safety" => "capability_fenced_safety",
        "rate_limited" => "rate_limited",
        "concurrency_limit" => "concurrency_limit",
        "account_busy" => "account_busy",
        "calls_declined" => "calls_declined",
        "preset_outside_tier" => "preset_outside_tier",
        "astra_max_approval_required" => "astra_max_approval_required",
        "fable_explicit_user_request_required" => "fable_explicit_user_request_required",
        "same_model" => "same_model",
        "context_unreadable" => "context_unreadable",
        "snapshot_unavailable" => "snapshot_unavailable",
        "structured_output_invalid" => "structured_output_invalid",
        "timeout" => "timeout",
        "unavailable" | "transport_error" => "unavailable",
        "gateway_unavailable" => "gateway_unavailable",
        "runtime_unavailable" => "runtime_unavailable",
        "runtime_failed" => "runtime_failed",
        "sandbox_failed" => "sandbox_failed",
        "method_not_found" => "method_not_found",
        "evidence_invalid" => "evidence_invalid",
        "sandbox_error" => "sandbox_error",
        "refusal" => "refusal",
        "native_background_preferred" => "native_background_preferred",
        "native_subagents_preferred" => "native_subagents_preferred",
        "native_search_preferred" => "native_search_preferred",
        "capability_disabled"
        | "capability_disabled: Cowboy code checks are disabled for this session." => {
            "capability_disabled"
        }
        _ => "unclassified",
    })
}

/// Normalize model string into closed safe model bucket (max 64 chars, no PII/secrets).
#[must_use]
pub fn normalize_model_bucket(raw: Option<&str>) -> String {
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return "other".to_owned();
    };
    let lower = raw.to_ascii_lowercase();
    if lower.len() <= 48
        && lower.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.')
        })
        && (lower.starts_with("gpt-")
            || lower.starts_with("o1")
            || lower.starts_with("o3")
            || lower.starts_with("o4")
            || lower.starts_with("claude-")
            || lower.starts_with("gemini-")
            || lower.starts_with("deepseek-")
            || lower.starts_with("codex"))
    {
        lower
    } else {
        "other".to_owned()
    }
}

/// Strictly closed-vocabulary MCP call fact ready for durable ingestion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExperimentMcpCallFact {
    #[serde(default = "legacy_agent")]
    pub agent_no: i32,
    pub session_id: String,
    pub session_created_at_ms: i64,
    pub producer_kind: McpProducerKind,
    pub event_id: String,
    pub subagent_id: Option<String>,
    pub occurred_at_ms: i64,
    pub ingested_at_ms: i64,
    pub provider: String,
    pub model_bucket: String,
    pub server: McpServerKind,
    pub tool_name: String,
    pub mode: McpCallMode,
    pub inner_op: String,
    pub inner_call_bucket: String,
    pub help_topic: Option<String>,
    pub is_repeat_help: bool,
    pub is_paginated: bool,
    pub discovery_source: Option<McpDiscoverySource>,
    pub status: McpCallStatus,
    pub error_code: Option<String>,
    pub truncated: bool,
    pub response_bytes: i64,
    pub duration_ms: i64,
    pub safety_flag: Option<McpSafetyFlag>,
}

impl ExperimentMcpCallFact {
    /// Enforce closed-vocabulary normalization on every categorical field so
    /// untrusted strings, prompts, or secrets can never reach SQLite or `OTel`.
    #[must_use]
    pub fn sanitized(mut self) -> Self {
        self.provider = normalize_provider_bucket(&self.provider).to_owned();
        self.model_bucket = normalize_model_bucket(Some(&self.model_bucket));
        self.tool_name = normalize_tool_name(&self.tool_name).to_owned();
        self.inner_op = normalize_inner_op(&self.inner_op).to_owned();
        self.inner_call_bucket = match self.inner_call_bucket.as_str() {
            "0" | "1" | "2" | "3+" => self.inner_call_bucket,
            _ => "0".to_owned(),
        };
        self.help_topic = normalize_help_topic(self.help_topic.as_deref()).map(str::to_owned);
        self.error_code = normalize_error_code(self.error_code.as_deref()).map(str::to_owned);
        self.response_bytes = self.response_bytes.max(0);
        self.duration_ms = self.duration_ms.max(0);
        if self.event_id.len() < 8 {
            sha256_hex(&format!(
                "{}:{}:{}",
                self.session_id, self.occurred_at_ms, self.event_id
            ))[..32]
                .clone_into(&mut self.event_id);
        } else if self.event_id.len() > 128 {
            self.event_id = sha256_hex(&self.event_id);
        }
        self
    }
}

fn legacy_agent() -> i32 {
    1
}
