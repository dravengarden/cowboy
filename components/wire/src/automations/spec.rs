//! Declarative `automation.jsonc` (`cowboy.automation/v1`) parser, JSONC
//! stripper, closed Profile × Workspace matrix validator, JSON Schema, and
//! starter templates (`docs/automations.md` §3).

use std::collections::BTreeSet;

use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};

use super::{
    AUTOMATION_SCHEMA_V1, MAX_AUTOMATION_JSONC_BYTES, QUIET_EXIT_CODE_MAX, QUIET_EXIT_CODE_MIN,
    parse_duration_ms, valid_relative_artifact_path, valid_slug,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Diagnostic {
    pub code: String,
    pub key: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
}

impl Diagnostic {
    #[must_use]
    pub fn new(
        code: impl Into<String>,
        key: impl Into<String>,
        message: impl Into<String>,
        fix: impl Into<String>,
    ) -> Self {
        Self {
            code: code.into(),
            key: key.into(),
            message: message.into(),
            fix: Some(fix.into()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutomationSpecV1 {
    pub schema: String,
    pub slug: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub trigger: TriggerSpec,
    pub target: TargetSpec,
    pub agent: AgentSpec,
    pub prompt: PromptSpec,
    #[serde(default)]
    pub preflight: Option<PreflightSpec>,
    #[serde(default)]
    pub outcome: OutcomeSpec,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TriggerKind {
    Cron,
    Interval,
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum IntervalAnchor {
    #[default]
    FixedRate,
    AfterCompletion,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum MisfirePolicy {
    #[default]
    Skip,
    RunOnceWithin,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct MisfireSpec {
    #[serde(default)]
    pub policy: MisfirePolicy,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OverlapPolicy {
    #[default]
    Skip,
    QueueOne,
    CancelPrevious,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TriggerSpec {
    pub kind: TriggerKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expr: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timezone: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub every: Option<String>,
    #[serde(default)]
    pub interval_anchor: IntervalAnchor,
    #[serde(default)]
    pub jitter_seconds: u32,
    #[serde(default)]
    pub misfire: MisfireSpec,
    #[serde(default)]
    pub overlap: OverlapPolicy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceMode {
    ContextOnly,
    ReadOnlySnapshot,
    IsolatedWorktree,
    ProjectCheckout,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceSpec {
    pub mode: WorkspaceMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TargetSpec {
    pub machine: String,
    pub workspace: WorkspaceSpec,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionProfile {
    ReadOnlyOffline,
    InteractiveApproval,
    TrustedUnattended,
    WorkspaceWriteUnattended,
}

impl ExecutionProfile {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ReadOnlyOffline => "read_only_offline",
            Self::InteractiveApproval => "interactive_approval",
            Self::TrustedUnattended => "trusted_unattended",
            Self::WorkspaceWriteUnattended => "workspace_write_unattended",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReadConfinement {
    StrictInputs,
    HostWideAcknowledged,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SessionMode {
    #[default]
    FreshIsolated,
    RollingWindow,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum StaleQuotaPolicy {
    #[default]
    Defer,
    Allow,
    Fail,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuotaPolicySpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub defer_above_used_percent: Option<u8>,
    #[serde(default = "default_max_defer")]
    pub max_defer: String,
    #[serde(default)]
    pub on_stale: StaleQuotaPolicy,
}

impl Default for QuotaPolicySpec {
    fn default() -> Self {
        Self {
            defer_above_used_percent: Some(80),
            max_defer: default_max_defer(),
            on_stale: StaleQuotaPolicy::Defer,
        }
    }
}

fn default_max_defer() -> String {
    "12h".to_owned()
}

fn default_timeout() -> String {
    "15m".to_owned()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentSpec {
    pub provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    #[serde(default)]
    pub skills: Vec<String>,
    pub execution_profile: ExecutionProfile,
    pub read_confinement: ReadConfinement,
    #[serde(default)]
    pub cowboy_read_scopes: Vec<String>,
    #[serde(default)]
    pub allow_calls: bool,
    #[serde(default)]
    pub session_mode: SessionMode,
    #[serde(default = "default_timeout")]
    pub timeout: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_timeout: Option<String>,
    #[serde(default)]
    pub quota_policy: QuotaPolicySpec,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PromptSpec {
    #[serde(default = "default_prompt_file")]
    pub file: String,
    #[serde(default = "default_true")]
    pub include_last_run_summary: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_topic: Option<String>,
}

fn default_prompt_file() -> String {
    "PROMPT.md".to_owned()
}

const fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PreflightCwd {
    #[default]
    ContextDir,
    Workspace,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PreflightNetwork {
    #[default]
    Disabled,
    Enabled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PreflightSpec {
    #[serde(default)]
    pub enabled: bool,
    pub runtime: String,
    pub script: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub cwd: PreflightCwd,
    #[serde(default)]
    pub network: PreflightNetwork,
    #[serde(default = "default_preflight_timeout")]
    pub timeout: String,
    #[serde(default = "default_quiet_exit_code")]
    pub quiet_exit_code: i32,
}

fn default_preflight_timeout() -> String {
    "2m".to_owned()
}

const fn default_quiet_exit_code() -> i32 {
    10
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum UnparsedOutcomeDefault {
    Completed,
    #[default]
    NeedsAttention,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RetentionSpec {
    #[serde(default = "default_quiet_ttl")]
    pub quiet_ttl: String,
    #[serde(default = "default_completed_ttl")]
    pub completed_ttl: String,
    #[serde(default = "default_attention_ttl")]
    pub attention_ttl: String,
    #[serde(default = "default_failed_ttl")]
    pub failed_ttl: String,
}

impl Default for RetentionSpec {
    fn default() -> Self {
        Self {
            quiet_ttl: default_quiet_ttl(),
            completed_ttl: default_completed_ttl(),
            attention_ttl: default_attention_ttl(),
            failed_ttl: default_failed_ttl(),
        }
    }
}

fn default_quiet_ttl() -> String {
    "3d".to_owned()
}
fn default_completed_ttl() -> String {
    "7d".to_owned()
}
fn default_attention_ttl() -> String {
    "14d".to_owned()
}
fn default_failed_ttl() -> String {
    "14d".to_owned()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OutcomeSpec {
    #[serde(default)]
    pub default_on_unparsed: UnparsedOutcomeDefault,
    #[serde(default = "default_notify_on")]
    pub notify_on: Vec<String>,
    #[serde(default)]
    pub retention: RetentionSpec,
}

impl Default for OutcomeSpec {
    fn default() -> Self {
        Self {
            default_on_unparsed: UnparsedOutcomeDefault::NeedsAttention,
            notify_on: default_notify_on(),
            retention: RetentionSpec::default(),
        }
    }
}

fn default_notify_on() -> Vec<String> {
    vec!["needs_attention".to_owned(), "failed".to_owned()]
}

/// Strip `//` and `/* ... */` JSONC comments and trailing commas while
/// preserving newlines so `serde_json` line/column errors stay accurate.
pub fn strip_jsonc(input: &str) -> Result<String> {
    if input.len() > MAX_AUTOMATION_JSONC_BYTES {
        bail!("automation.jsonc exceeds maximum {MAX_AUTOMATION_JSONC_BYTES} bytes");
    }
    if input.contains('\0') {
        bail!("automation.jsonc contains forbidden NUL byte");
    }
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut in_string = false;
    let mut escaped = false;
    while i < bytes.len() {
        let ch = bytes[i];
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == b'\\' {
                escaped = true;
            } else if ch == b'"' {
                in_string = false;
            }
            push_char_at(input, &mut i, &mut out);
            continue;
        }
        if ch == b'"' {
            in_string = true;
            out.push('"');
            i += 1;
            continue;
        }
        if ch == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if ch == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            let mut closed = false;
            while i + 1 < bytes.len() {
                if bytes[i] == b'*' && bytes[i + 1] == b'/' {
                    i += 2;
                    closed = true;
                    break;
                }
                if bytes[i] == b'\n' {
                    out.push('\n');
                }
                i += 1;
            }
            if !closed {
                bail!("unterminated /* block comment in automation.jsonc");
            }
            continue;
        }
        push_char_at(input, &mut i, &mut out);
    }
    Ok(strip_trailing_commas(&out))
}

fn push_char_at(input: &str, idx: &mut usize, out: &mut String) {
    let ch = input[*idx..].chars().next().expect("valid UTF-8 offset");
    out.push(ch);
    *idx += ch.len_utf8();
}

fn strip_trailing_commas(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut in_string = false;
    let mut escaped = false;
    while i < bytes.len() {
        let ch = bytes[i];
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == b'\\' {
                escaped = true;
            } else if ch == b'"' {
                in_string = false;
            }
            push_char_at(input, &mut i, &mut out);
            continue;
        }
        if ch == b'"' {
            in_string = true;
            out.push('"');
            i += 1;
            continue;
        }
        if ch == b',' {
            let mut j = i + 1;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < bytes.len() && matches!(bytes[j], b'}' | b']') {
                i += 1;
                continue;
            }
        }
        push_char_at(input, &mut i, &mut out);
    }
    out
}

/// Parse an `automation.jsonc` string with strict unknown-field denial.
pub fn parse_jsonc(raw: &str) -> Result<AutomationSpecV1> {
    let stripped = strip_jsonc(raw)?;
    let spec: AutomationSpecV1 = serde_json::from_str(&stripped)
        .map_err(|err| anyhow::anyhow!("automation.jsonc parse error: {err}"))?;
    Ok(spec)
}

#[derive(Debug, Clone, Copy)]
pub struct ValidationPolicy {
    pub min_interval_ms: i64,
    pub max_timeout_ms: i64,
    /// When false (Phase 1A default), reject deferred Phase 1B/2 profiles
    /// (`interactive_approval`, `workspace_write_unattended`, and `allow_calls`
    /// on `trusted_unattended`).
    pub allow_future_profiles: bool,
}

impl Default for ValidationPolicy {
    fn default() -> Self {
        Self {
            min_interval_ms: 5 * 60_000,
            max_timeout_ms: 60 * 60_000,
            allow_future_profiles: false,
        }
    }
}

impl AutomationSpecV1 {
    /// Validate every closed contract rule (`docs/automations.md` §3).
    #[must_use]
    pub fn validate(&self, policy: ValidationPolicy) -> Vec<Diagnostic> {
        let mut diags = Vec::new();
        self.validate_identity(&mut diags);
        self.validate_nul_fields(policy, &mut diags);
        self.validate_trigger(policy, &mut diags);
        self.validate_profile_matrix(policy, &mut diags);
        self.validate_agent_and_prompt(policy, &mut diags);
        self.validate_preflight(&mut diags);
        self.validate_outcome(&mut diags);
        diags
    }

    fn validate_nul_fields(&self, policy: ValidationPolicy, diags: &mut Vec<Diagnostic>) {
        if self.description.len() > 2048 {
            diags.push(Diagnostic::new(
                "invalid_description",
                "description",
                "description exceeds 2048 bytes",
                "Shorten `description` to at most 2048 bytes.",
            ));
        }
        let mut check = |key: &str, value: &str| {
            if value.contains('\0') {
                diags.push(Diagnostic::new(
                    "forbidden_nul_byte",
                    key,
                    format!("`{key}` must not contain NUL bytes"),
                    "Remove NUL bytes from persisted string fields.",
                ));
            }
        };
        check("schema", &self.schema);
        check("slug", &self.slug);
        check("title", &self.title);
        check("description", &self.description);
        check("target.machine", &self.target.machine);
        if let Some(v) = &self.target.workspace.project {
            check("target.workspace.project", v);
        }
        if let Some(v) = &self.target.workspace.branch {
            check("target.workspace.branch", v);
        }
        check("agent.provider", &self.agent.provider);
        if let Some(v) = &self.agent.preset {
            check("agent.preset", v);
        }
        if let Some(v) = &self.agent.account {
            check("agent.account", v);
        }
        for (i, skill) in self.agent.skills.iter().enumerate() {
            check(&format!("agent.skills[{i}]"), skill);
        }
        check("prompt.file", &self.prompt.file);
        if let Some(v) = &self.prompt.memory_topic {
            check("prompt.memory_topic", v);
        }
        if let Some(pf) = &self.preflight {
            check("preflight.runtime", &pf.runtime);
            check("preflight.script", &pf.script);
            for (i, arg) in pf.args.iter().enumerate() {
                check(&format!("preflight.args[{i}]"), arg);
            }
        }
        if !policy.allow_future_profiles && self.agent.session_mode == SessionMode::RollingWindow {
            diags.push(Diagnostic::new(
                "session_mode_unavailable_in_phase_1a",
                "agent.session_mode",
                "`rolling_window` session mode is deferred to Phase 2",
                "Use `fresh_isolated` in Phase 1A.",
            ));
        }
    }

    fn validate_identity(&self, diags: &mut Vec<Diagnostic>) {
        if self.schema != AUTOMATION_SCHEMA_V1 {
            diags.push(Diagnostic::new(
                "unsupported_schema",
                "schema",
                format!("unsupported schema `{}`", self.schema),
                format!("Set `schema` to \"{AUTOMATION_SCHEMA_V1}\"."),
            ));
        }
        if !valid_slug(&self.slug) {
            diags.push(Diagnostic::new(
                "invalid_slug",
                "slug",
                format!("invalid automation slug `{}`", self.slug),
                "Use 1..63 lowercase ASCII letters, digits, or `-`, starting with a letter or digit.",
            ));
        }
        if self.title.trim().is_empty() || self.title.chars().count() > 120 {
            diags.push(Diagnostic::new(
                "invalid_title",
                "title",
                "title must be non-empty and at most 120 characters",
                "Provide a concise non-empty `title`.",
            ));
        }
        if self.target.machine.trim().is_empty() || self.target.machine == "local" {
            diags.push(Diagnostic::new(
                "invalid_machine",
                "target.machine",
                "target.machine must name an explicit enrolled Machine ID (never `local`)",
                "Set `target.machine` to an enrolled Machine ID such as \"hawk\".",
            ));
        }
        let needs_project = self.target.workspace.mode != WorkspaceMode::ContextOnly;
        if needs_project
            && self
                .target
                .workspace
                .project
                .as_deref()
                .unwrap_or("")
                .trim()
                .is_empty()
        {
            diags.push(Diagnostic::new(
                "missing_project",
                "target.workspace.project",
                "workspace modes other than `context_only` require `target.workspace.project`",
                "Set `target.workspace.project` to a registered workspace ID on the target Machine.",
            ));
        }
        if !needs_project && self.target.workspace.project.is_some() {
            diags.push(Diagnostic::new(
                "unexpected_project",
                "target.workspace.project",
                "`context_only` mode cannot bind an external workspace project",
                "Remove `target.workspace.project` or pick `read_only_snapshot` / `isolated_worktree`.",
            ));
        }
    }

    fn validate_trigger(&self, policy: ValidationPolicy, diags: &mut Vec<Diagnostic>) {
        let mut cadence_ms: Option<i64> = None;
        match self.trigger.kind {
            TriggerKind::Cron => {
                let expr = self.trigger.expr.as_deref().unwrap_or("");
                let tz = self.trigger.timezone.as_deref().unwrap_or("");
                if expr.trim().is_empty() {
                    diags.push(Diagnostic::new(
                        "missing_cron_expr",
                        "trigger.expr",
                        "cron triggers require a 5-field `trigger.expr`",
                        "Provide a standard 5-field cron expression like \"0 9 * * 1\".",
                    ));
                }
                if tz.trim().is_empty() {
                    diags.push(Diagnostic::new(
                        "missing_timezone",
                        "trigger.timezone",
                        "cron triggers require an explicit IANA `trigger.timezone`",
                        "Set `trigger.timezone` to an IANA zone such as \"Asia/Shanghai\" or \"UTC\".",
                    ));
                }
                if !expr.trim().is_empty() && !tz.trim().is_empty() {
                    match super::schedule::CronSchedule::parse(expr, tz) {
                        Ok(cron) => match cron.min_interval_ms() {
                            Some(min_gap) => {
                                cadence_ms = Some(min_gap);
                                if min_gap < policy.min_interval_ms {
                                    diags.push(Diagnostic::new(
                                        "below_min_interval",
                                        "trigger.expr",
                                        format!("cron fires faster than min_interval ({}ms < {}ms)", min_gap, policy.min_interval_ms),
                                        "Reduce trigger frequency to meet the Service `automations.min_interval` floor.",
                                    ));
                                }
                            }
                            None => {
                                diags.push(Diagnostic::new(
                                    "unreachable_cron_schedule",
                                    "trigger.expr",
                                    format!("cron expression `{expr}` has no reachable firing slot"),
                                    "Fix the calendar fields (e.g., avoid impossible dates like February 30).",
                                ));
                            }
                        },
                        Err(err) => diags.push(Diagnostic::new(
                            "invalid_cron",
                            "trigger.expr",
                            err.to_string(),
                            "Fix the 5-field cron expression or IANA timezone.",
                        )),
                    }
                }
            }
            TriggerKind::Interval => match self.trigger.every.as_deref().map(parse_duration_ms) {
                Some(Ok(ms)) => {
                    cadence_ms = Some(ms);
                    if ms < policy.min_interval_ms {
                        diags.push(Diagnostic::new(
                            "below_min_interval",
                            "trigger.every",
                            format!("interval {ms}ms is below Service min_interval {}ms", policy.min_interval_ms),
                            "Increase `trigger.every` to at least Service `automations.min_interval`.",
                        ));
                    }
                }
                Some(Err(err)) => diags.push(Diagnostic::new(
                    "invalid_duration",
                    "trigger.every",
                    err.to_string(),
                    "Use a duration string such as \"15m\", \"6h\", or \"1d\".",
                )),
                None => diags.push(Diagnostic::new(
                    "missing_interval",
                    "trigger.every",
                    "interval triggers require `trigger.every`",
                    "Set `trigger.every` to a duration such as \"6h\".",
                )),
            },
            TriggerKind::Manual => {}
        }
        let max_jitter = max_allowed_jitter_seconds(policy.min_interval_ms, cadence_ms);
        if self.trigger.jitter_seconds > max_jitter {
            diags.push(Diagnostic::new(
                "jitter_out_of_range",
                "trigger.jitter_seconds",
                format!("jitter_seconds {} exceeds allowed bound {max_jitter}s", self.trigger.jitter_seconds),
                format!("Set `trigger.jitter_seconds` to at most {max_jitter} so later slots never overtake earlier ones."),
            ));
        }
        if self.trigger.misfire.policy == MisfirePolicy::RunOnceWithin {
            match self
                .trigger
                .misfire
                .window
                .as_deref()
                .map(parse_duration_ms)
            {
                Some(Ok(_)) => {}
                Some(Err(err)) => diags.push(Diagnostic::new(
                    "invalid_duration",
                    "trigger.misfire.window",
                    err.to_string(),
                    "Provide a valid positive duration such as \"2h\".",
                )),
                None => diags.push(Diagnostic::new(
                    "missing_misfire_window",
                    "trigger.misfire.window",
                    "`run_once_within` requires `trigger.misfire.window`",
                    "Set `trigger.misfire.window` (e.g. \"2h\") or use policy \"skip\".",
                )),
            }
        }
    }

    fn validate_read_only_offline_profile(
        &self,
        policy: ValidationPolicy,
        mode: WorkspaceMode,
        diags: &mut Vec<Diagnostic>,
    ) {
        if !matches!(
            mode,
            WorkspaceMode::ContextOnly | WorkspaceMode::ReadOnlySnapshot
        ) {
            diags.push(Diagnostic::new(
                "incompatible_workspace_mode",
                "target.workspace.mode",
                "`read_only_offline` allows only `context_only` or `read_only_snapshot`",
                "Switch `target.workspace.mode` to `context_only` (or `read_only_snapshot` once enabled).",
            ));
        } else if !policy.allow_future_profiles && mode == WorkspaceMode::ReadOnlySnapshot {
            diags.push(Diagnostic::new(
                "workspace_mode_unavailable_in_phase_1a",
                "target.workspace.mode",
                "`read_only_snapshot` requires Machine raw-object snapshot materialization (deferred past Phase 1A)",
                "Use `context_only` in Phase 1A.",
            ));
        }
        if !self.agent.skills.is_empty() {
            diags.push(Diagnostic::new(
                "incompatible_skills",
                "agent.skills",
                "`read_only_offline` disables skills/plugins; non-empty `agent.skills` is rejected",
                "Set `agent.skills` to `[]` for `read_only_offline`.",
            ));
        }
        if !self.agent.cowboy_read_scopes.is_empty() {
            diags.push(Diagnostic::new(
                "incompatible_mcp_scopes",
                "agent.cowboy_read_scopes",
                "`read_only_offline` disables Cowboy MCP; `cowboy_read_scopes` must be empty",
                "Set `agent.cowboy_read_scopes` to `[]`.",
            ));
        }
        if self.agent.allow_calls {
            diags.push(Diagnostic::new(
                "incompatible_allow_calls",
                "agent.allow_calls",
                "`read_only_offline` cannot enable child calls",
                "Set `agent.allow_calls` to `false`.",
            ));
        }
        if self.agent.approval_timeout.is_some() {
            diags.push(Diagnostic::new(
                "unexpected_approval_timeout",
                "agent.approval_timeout",
                "`approval_timeout` is allowed only on `interactive_approval`",
                "Set `agent.approval_timeout` to `null`.",
            ));
        }
        if self.prompt.memory_topic.is_some() {
            diags.push(Diagnostic::new(
                "incompatible_memory_topic",
                "prompt.memory_topic",
                "`read_only_offline` disables Matrix memory recall/ingestion; `prompt.memory_topic` must be null",
                "Set `prompt.memory_topic` to `null`.",
            ));
        }
    }

    fn validate_profile_matrix(&self, policy: ValidationPolicy, diags: &mut Vec<Diagnostic>) {
        let mode = self.target.workspace.mode;
        match self.agent.execution_profile {
            ExecutionProfile::ReadOnlyOffline => {
                self.validate_read_only_offline_profile(policy, mode, diags);
            }
            ExecutionProfile::TrustedUnattended => {
                if !policy.allow_future_profiles
                    && matches!(
                        mode,
                        WorkspaceMode::ReadOnlySnapshot | WorkspaceMode::IsolatedWorktree
                    )
                {
                    diags.push(Diagnostic::new(
                        "workspace_mode_unavailable_in_phase_1a",
                        "target.workspace.mode",
                        "`read_only_snapshot` and `isolated_worktree` require Machine snapshot/worktree materialization (deferred past Phase 1A)",
                        "Use `context_only` or `project_checkout` in Phase 1A.",
                    ));
                }
                if self.agent.read_confinement != ReadConfinement::HostWideAcknowledged {
                    diags.push(Diagnostic::new(
                        "unenforceable_read_confinement",
                        "agent.read_confinement",
                        "`trusted_unattended` executes with host-user authority and cannot claim `strict_inputs`",
                        "Set `agent.read_confinement` to `\"host_wide_acknowledged\"`.",
                    ));
                }
                if self.agent.approval_timeout.is_some() {
                    diags.push(Diagnostic::new(
                        "unexpected_approval_timeout",
                        "agent.approval_timeout",
                        "`approval_timeout` is allowed only on `interactive_approval`",
                        "Set `agent.approval_timeout` to `null`.",
                    ));
                }
                if !policy.allow_future_profiles && self.agent.allow_calls {
                    diags.push(Diagnostic::new(
                        "allow_calls_unavailable_in_phase_1a",
                        "agent.allow_calls",
                        "`allow_calls` subtree delegation is deferred to Phase 1B",
                        "Set `agent.allow_calls` to `false` in Phase 1A.",
                    ));
                }
            }
            ExecutionProfile::InteractiveApproval => {
                if !policy.allow_future_profiles {
                    diags.push(Diagnostic::new(
                        "profile_unavailable_in_phase_1a",
                        "agent.execution_profile",
                        "`interactive_approval` is deferred to Phase 1B",
                        "Use `read_only_offline` or `trusted_unattended` in Phase 1A.",
                    ));
                }
                if !matches!(
                    mode,
                    WorkspaceMode::ContextOnly
                        | WorkspaceMode::ReadOnlySnapshot
                        | WorkspaceMode::IsolatedWorktree
                ) {
                    diags.push(Diagnostic::new(
                        "incompatible_workspace_mode",
                        "target.workspace.mode",
                        "`interactive_approval` rejects `project_checkout`",
                        "Use `context_only`, `read_only_snapshot`, or `isolated_worktree`.",
                    ));
                }
                match self
                    .agent
                    .approval_timeout
                    .as_deref()
                    .map(parse_duration_ms)
                {
                    Some(Ok(ms)) if (60_000..=3_600_000).contains(&ms) => {}
                    _ => diags.push(Diagnostic::new(
                        "invalid_approval_timeout",
                        "agent.approval_timeout",
                        "`interactive_approval` requires `approval_timeout` between 1m and 1h",
                        "Set `agent.approval_timeout` (e.g. \"20m\").",
                    )),
                }
            }
            ExecutionProfile::WorkspaceWriteUnattended => {
                if !policy.allow_future_profiles {
                    diags.push(Diagnostic::new(
                        "profile_unavailable_in_phase_1a",
                        "agent.execution_profile",
                        "`workspace_write_unattended` is deferred to Phase 2",
                        "Use `read_only_offline` or `trusted_unattended` in Phase 1A.",
                    ));
                }
                if !matches!(
                    mode,
                    WorkspaceMode::ContextOnly | WorkspaceMode::IsolatedWorktree
                ) {
                    diags.push(Diagnostic::new(
                        "incompatible_workspace_mode",
                        "target.workspace.mode",
                        "`workspace_write_unattended` allows only `context_only` or `isolated_worktree`",
                        "Switch `target.workspace.mode` to `isolated_worktree` or `context_only`.",
                    ));
                }
                if self.agent.approval_timeout.is_some() {
                    diags.push(Diagnostic::new(
                        "unexpected_approval_timeout",
                        "agent.approval_timeout",
                        "`approval_timeout` is allowed only on `interactive_approval`",
                        "Set `agent.approval_timeout` to `null`.",
                    ));
                }
            }
        }
        if self.agent.read_confinement == ReadConfinement::StrictInputs
            && self.prompt.memory_topic.is_some()
        {
            diags.push(Diagnostic::new(
                "incompatible_memory_topic",
                "prompt.memory_topic",
                "`strict_inputs` cannot request external Matrix `memory_topic` recall",
                "Set `prompt.memory_topic` to `null`.",
            ));
        }
    }

    fn validate_agent_and_prompt(&self, policy: ValidationPolicy, diags: &mut Vec<Diagnostic>) {
        match self.agent.provider.as_str() {
            "auto" | "codex" | "claude-code" => {}
            "antigravity" => diags.push(Diagnostic::new(
                "provider_not_eligible_for_automation",
                "agent.provider",
                "Antigravity is not offered to unattended Automations (docs/requirements.md)",
                "Choose \"codex\", \"claude-code\", or \"auto\".",
            )),
            other => diags.push(Diagnostic::new(
                "unsupported_provider",
                "agent.provider",
                format!("unsupported automation provider `{other}`"),
                "Use \"auto\", \"codex\", or \"claude-code\".",
            )),
        }
        let valid_scopes: BTreeSet<&str> = ["session", "models", "usage", "machines"]
            .into_iter()
            .collect();
        for scope in &self.agent.cowboy_read_scopes {
            if !valid_scopes.contains(scope.as_str()) {
                diags.push(Diagnostic::new(
                    "invalid_read_scope",
                    "agent.cowboy_read_scopes",
                    format!("unknown Cowboy read scope `{scope}`"),
                    "Allowed scopes: \"session\", \"models\", \"usage\", \"machines\".",
                ));
            }
        }
        match parse_duration_ms(&self.agent.timeout) {
            Ok(ms) if ms <= policy.max_timeout_ms => {}
            Ok(ms) => diags.push(Diagnostic::new(
                "timeout_exceeds_max",
                "agent.timeout",
                format!(
                    "timeout {ms}ms exceeds Service max_timeout {}ms",
                    policy.max_timeout_ms
                ),
                "Lower `agent.timeout` within Service `automations.max_timeout`.",
            )),
            Err(err) => diags.push(Diagnostic::new(
                "invalid_duration",
                "agent.timeout",
                err.to_string(),
                "Use a duration like \"15m\".",
            )),
        }
        if let Some(pct) = self.agent.quota_policy.defer_above_used_percent
            && !(1..=99).contains(&pct)
        {
            diags.push(Diagnostic::new(
                "out_of_range",
                "agent.quota_policy.defer_above_used_percent",
                format!("defer_above_used_percent {pct} must be in 1..=99"),
                "Pick an integer from 1 to 99 or set to null.",
            ));
        }
        if let Err(err) = parse_duration_ms(&self.agent.quota_policy.max_defer) {
            diags.push(Diagnostic::new(
                "invalid_duration",
                "agent.quota_policy.max_defer",
                err.to_string(),
                "Use a positive duration such as \"12h\".",
            ));
        }
        if !valid_relative_artifact_path(&self.prompt.file)
            || self.prompt.file.starts_with("state/")
        {
            diags.push(Diagnostic::new(
                "invalid_prompt_file",
                "prompt.file",
                format!("invalid prompt file `{}`", self.prompt.file),
                "Use a relative path inside the automation context directory outside `state/` (e.g. \"PROMPT.md\").",
            ));
        }
    }

    fn validate_preflight(&self, diags: &mut Vec<Diagnostic>) {
        let Some(pf) = &self.preflight else {
            return;
        };
        if !pf.enabled {
            return;
        }
        if !valid_slug(&pf.runtime) {
            diags.push(Diagnostic::new(
                "invalid_preflight_runtime",
                "preflight.runtime",
                format!("invalid preflight runtime identifier `{}`", pf.runtime),
                "Use an operator-pinned runtime identifier such as \"bun\" or \"python3\" (no paths or $PATH lookups).",
            ));
        }
        if !valid_relative_artifact_path(&pf.script) || pf.script.starts_with("state/") {
            diags.push(Diagnostic::new(
                "invalid_preflight_script",
                "preflight.script",
                format!("invalid preflight script path `{}`", pf.script),
                "Use a relative path strictly inside the automation context directory outside `state/` (e.g. \"scripts/preflight.ts\").",
            ));
        }
        if pf.cwd == PreflightCwd::Workspace
            && self.target.workspace.mode == WorkspaceMode::ContextOnly
        {
            diags.push(Diagnostic::new(
                "incompatible_preflight_cwd",
                "preflight.cwd",
                "`preflight.cwd = \"workspace\"` is invalid when `target.workspace.mode = \"context_only\"`",
                "Set `preflight.cwd` to `\"context_dir\"`.",
            ));
        }
        if !(QUIET_EXIT_CODE_MIN..=QUIET_EXIT_CODE_MAX).contains(&pf.quiet_exit_code) {
            diags.push(Diagnostic::new(
                "out_of_range",
                "preflight.quiet_exit_code",
                format!(
                    "quiet_exit_code {} must be in {QUIET_EXIT_CODE_MIN}..={QUIET_EXIT_CODE_MAX}",
                    pf.quiet_exit_code
                ),
                "Set `preflight.quiet_exit_code` to an integer between 10 and 63 (default 10).",
            ));
        }
        if let Err(err) = parse_duration_ms(&pf.timeout) {
            diags.push(Diagnostic::new(
                "invalid_duration",
                "preflight.timeout",
                err.to_string(),
                "Use a positive duration such as \"2m\".",
            ));
        }
    }

    fn validate_outcome(&self, diags: &mut Vec<Diagnostic>) {
        let allowed: BTreeSet<&str> = ["completed", "needs_attention", "failed"]
            .into_iter()
            .collect();
        for item in &self.outcome.notify_on {
            if !allowed.contains(item.as_str()) {
                diags.push(Diagnostic::new(
                    "invalid_notify_on",
                    "outcome.notify_on",
                    format!("`{item}` is not a valid notification outcome (`quiet` never pushes)"),
                    "Use a subset of [\"completed\", \"needs_attention\", \"failed\"].",
                ));
            }
        }
        for (field, raw) in [
            (
                "outcome.retention.quiet_ttl",
                &self.outcome.retention.quiet_ttl,
            ),
            (
                "outcome.retention.completed_ttl",
                &self.outcome.retention.completed_ttl,
            ),
            (
                "outcome.retention.attention_ttl",
                &self.outcome.retention.attention_ttl,
            ),
            (
                "outcome.retention.failed_ttl",
                &self.outcome.retention.failed_ttl,
            ),
        ] {
            if let Err(err) = parse_duration_ms(raw) {
                diags.push(Diagnostic::new(
                    "invalid_duration",
                    field,
                    err.to_string(),
                    "Use a positive duration such as \"7d\".",
                ));
            }
        }
    }
}

#[must_use]
pub fn max_allowed_jitter_seconds(min_interval_ms: i64, cadence_ms: Option<i64>) -> u32 {
    let min_interval_s = (min_interval_ms / 1_000).saturating_sub(1).max(0);
    let cadence_bound = cadence_ms
        .map(|ms| ((ms / 1_000) / 2).saturating_sub(1).max(0))
        .unwrap_or(3_600);
    let cap = 3_600_i64.min(min_interval_s).min(cadence_bound);
    u32::try_from(cap).unwrap_or(0)
}

/// Canonical JSON Schema for `cowboy.automation/v1` (`cowboy automation schema`).
#[must_use]
pub fn json_schema_v1() -> serde_json::Value {
    serde_json::json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": "https://cowboy.dev/schemas/automation-v1.json",
        "title": "Cowboy Automation v1",
        "type": "object",
        "additionalProperties": false,
        "required": ["schema", "slug", "title", "trigger", "target", "agent", "prompt"],
        "properties": {
            "schema": { "const": AUTOMATION_SCHEMA_V1 },
            "slug": { "type": "string", "pattern": "^[a-z0-9][a-z0-9-]{0,62}$" },
            "title": { "type": "string", "minLength": 1, "maxLength": 120 },
            "description": { "type": "string" },
            "trigger": {
                "type": "object",
                "additionalProperties": false,
                "required": ["kind"],
                "properties": {
                    "kind": { "enum": ["cron", "interval", "manual"] },
                    "expr": { "type": ["string", "null"] },
                    "timezone": { "type": ["string", "null"] },
                    "every": { "type": ["string", "null"] },
                    "interval_anchor": { "enum": ["fixed_rate", "after_completion"] },
                    "jitter_seconds": { "type": "integer", "minimum": 0, "maximum": 3600 },
                    "misfire": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                            "policy": { "enum": ["skip", "run_once_within"] },
                            "window": { "type": ["string", "null"] }
                        }
                    },
                    "overlap": { "enum": ["skip", "queue_one", "cancel_previous"] }
                }
            },
            "target": {
                "type": "object",
                "additionalProperties": false,
                "required": ["machine", "workspace"],
                "properties": {
                    "machine": { "type": "string", "minLength": 1 },
                    "workspace": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["mode"],
                        "properties": {
                            "mode": { "enum": ["context_only", "read_only_snapshot", "isolated_worktree", "project_checkout"] },
                            "project": { "type": ["string", "null"] },
                            "branch": { "type": ["string", "null"] }
                        }
                    }
                }
            },
            "agent": {
                "type": "object",
                "additionalProperties": false,
                "required": ["provider", "execution_profile", "read_confinement"],
                "properties": {
                    "provider": { "enum": ["auto", "codex", "claude-code"] },
                    "account": { "type": ["string", "null"] },
                    "preset": { "type": ["string", "null"] },
                    "skills": { "type": "array", "items": { "type": "string" } },
                    "execution_profile": { "enum": ["read_only_offline", "interactive_approval", "trusted_unattended", "workspace_write_unattended"] },
                    "read_confinement": { "enum": ["strict_inputs", "host_wide_acknowledged"] },
                    "cowboy_read_scopes": { "type": "array", "items": { "enum": ["session", "models", "usage", "machines"] } },
                    "allow_calls": { "type": "boolean" },
                    "session_mode": { "enum": ["fresh_isolated", "rolling_window"] },
                    "timeout": { "type": "string" },
                    "approval_timeout": { "type": ["string", "null"] },
                    "quota_policy": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                            "defer_above_used_percent": { "type": ["integer", "null"], "minimum": 1, "maximum": 99 },
                            "max_defer": { "type": "string" },
                            "on_stale": { "enum": ["defer", "allow", "fail"] }
                        }
                    }
                }
            },
            "prompt": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "file": { "type": "string" },
                    "include_last_run_summary": { "type": "boolean" },
                    "memory_topic": { "type": ["string", "null"] }
                }
            },
            "preflight": {
                "type": ["object", "null"],
                "additionalProperties": false,
                "required": ["runtime", "script"],
                "properties": {
                    "enabled": { "type": "boolean" },
                    "runtime": { "type": "string" },
                    "script": { "type": "string" },
                    "args": { "type": "array", "items": { "type": "string" } },
                    "cwd": { "enum": ["context_dir", "workspace"] },
                    "network": { "enum": ["disabled", "enabled"] },
                    "timeout": { "type": "string" },
                    "quiet_exit_code": { "type": "integer", "minimum": 10, "maximum": 63 }
                }
            },
            "outcome": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "default_on_unparsed": { "enum": ["completed", "needs_attention"] },
                    "notify_on": { "type": "array", "items": { "enum": ["completed", "needs_attention", "failed"] } },
                    "retention": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                            "quiet_ttl": { "type": "string" },
                            "completed_ttl": { "type": "string" },
                            "attention_ttl": { "type": "string" },
                            "failed_ttl": { "type": "string" }
                        }
                    }
                }
            }
        }
    })
}

/// Generate starter files (`(relative_path, content)`) for `cowboy automation init`.
pub fn starter_template(
    template: &str,
    slug: &str,
    machine: &str,
) -> Result<Vec<(String, String)>> {
    if !valid_slug(slug) {
        bail!("invalid slug `{slug}`");
    }
    match template {
        "blank" => Ok(vec![
            (
                "automation.jsonc".to_owned(),
                format!(
                    r#"{{
  // Cowboy Automation schema v1 (validated with `cowboy automation check`)
  "schema": "{AUTOMATION_SCHEMA_V1}",
  "slug": "{slug}",
  "title": "{slug}",
  "description": "Describe what this automation checks or produces.",
  "trigger": {{
    "kind": "manual",
    "overlap": "skip"
  }},
  "target": {{
    "machine": "{machine}",
    "workspace": {{ "mode": "context_only" }}
  }},
  "agent": {{
    "provider": "auto",
    "execution_profile": "read_only_offline",
    "read_confinement": "strict_inputs",
    "timeout": "15m"
  }},
  "prompt": {{
    "file": "PROMPT.md",
    "include_last_run_summary": true,
    "memory_topic": null
  }},
  "outcome": {{
    "default_on_unparsed": "needs_attention",
    "notify_on": ["needs_attention", "failed"]
  }}
}}
"#
                ),
            ),
            (
                "PROMPT.md".to_owned(),
                format!("# {slug}\n\nDescribe the task instructions and return a structured AutomationOutcomeV1 report.\n"),
            ),
        ]),
        "daily-briefing" => Ok(vec![
            (
                "automation.jsonc".to_owned(),
                format!(
                    r#"{{
  "schema": "{AUTOMATION_SCHEMA_V1}",
  "slug": "{slug}",
  "title": "Daily Briefing to LiveView",
  "description": "Collects daily updates, synthesizes a briefing, validates, and syncs to LiveView.",
  "trigger": {{
    "kind": "cron",
    "expr": "0 7 * * *",
    "timezone": "Asia/Shanghai",
    "jitter_seconds": 60,
    "misfire": {{ "policy": "run_once_within", "window": "2h" }},
    "overlap": "skip"
  }},
  "target": {{
    "machine": "{machine}",
    "workspace": {{ "mode": "project_checkout", "project": "books", "branch": "main" }}
  }},
  "agent": {{
    "provider": "auto",
    "execution_profile": "trusted_unattended",
    "read_confinement": "host_wide_acknowledged",
    "cowboy_read_scopes": ["session"],
    "timeout": "20m"
  }},
  "prompt": {{
    "file": "PROMPT.md",
    "include_last_run_summary": true,
    "memory_topic": null
  }},
  "outcome": {{
    "default_on_unparsed": "needs_attention",
    "notify_on": ["completed", "needs_attention", "failed"]
  }}
}}
"#
                ),
            ),
            (
                "PROMPT.md".to_owned(),
                "# Daily Briefing\n\n1. Gather today's tracked topics and deduplicate against prior runs.\n2. Write an idempotent daily chapter `YYYY-MM-DD.md`.\n3. Run `liveview check` and `liveview sync`.\n4. Call `automations.report_outcome` with `completed` and the LiveView `https://` link.\n".to_owned(),
            ),
        ]),
        "repo-audit" => Ok(vec![
            (
                "automation.jsonc".to_owned(),
                format!(
                    r#"{{
  "schema": "{AUTOMATION_SCHEMA_V1}",
  "slug": "{slug}",
  "title": "Weekly Provider Upgrade & Cache Audit",
  "description": "Read-only audit of upstream provider versions and cache behavior.",
  "trigger": {{
    "kind": "cron",
    "expr": "0 9 * * 1",
    "timezone": "Asia/Shanghai",
    "jitter_seconds": 60,
    "misfire": {{ "policy": "run_once_within", "window": "2h" }},
    "overlap": "skip"
  }},
  "target": {{
    "machine": "{machine}",
    "workspace": {{ "mode": "context_only" }}
  }},
  "agent": {{
    "provider": "codex",
    "preset": "sol-6-2-medium",
    "execution_profile": "read_only_offline",
    "read_confinement": "strict_inputs",
    "timeout": "15m"
  }},
  "prompt": {{
    "file": "PROMPT.md",
    "include_last_run_summary": true,
    "memory_topic": null
  }},
  "outcome": {{
    "default_on_unparsed": "needs_attention",
    "notify_on": ["needs_attention", "failed"]
  }}
}}
"#
                ),
            ),
            (
                "PROMPT.md".to_owned(),
                "# Weekly Audit\n\nInspect the read-only repository snapshot and report `quiet` when no action is required, or `needs_attention` with concrete evidence and recommended next steps.\n".to_owned(),
            ),
        ]),
        other => bail!("unknown template `{other}` (expected blank, daily-briefing, or repo-audit)"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jsonc_stripper_handles_comments_urls_and_trailing_commas() {
        let raw = r#"{
            // line comment with https://example.com
            "schema": "cowboy.automation/v1", /* inline block */
            "slug": "daily-news",
            "title": "Daily // not comment",
            "trigger": { "kind": "manual", },
            "target": { "machine": "hawk", "workspace": { "mode": "context_only", }, },
            "agent": {
                "provider": "codex",
                "execution_profile": "read_only_offline",
                "read_confinement": "strict_inputs",
            },
            "prompt": { "file": "PROMPT.md", },
        }"#;
        let spec = parse_jsonc(raw).expect("parse JSONC");
        assert_eq!(spec.title, "Daily // not comment");
        assert!(spec.validate(ValidationPolicy::default()).is_empty());
    }

    #[test]
    fn closed_matrix_rejects_antigravity_and_mismatched_combinations() {
        let raw = r#"{
            "schema": "cowboy.automation/v1",
            "slug": "bad-auto",
            "title": "Bad",
            "trigger": { "kind": "cron", "expr": "* * * * *", "timezone": "UTC", "jitter_seconds": 300 },
            "target": { "machine": "hawk", "workspace": { "mode": "isolated_worktree", "project": "cowboy" } },
            "agent": {
                "provider": "antigravity",
                "skills": ["model-intel"],
                "execution_profile": "read_only_offline",
                "read_confinement": "strict_inputs",
                "cowboy_read_scopes": ["session"],
                "allow_calls": true
            },
            "prompt": { "file": "PROMPT.md", "memory_topic": "abc" }
        }"#;
        let spec = parse_jsonc(raw).expect("parse");
        let codes: BTreeSet<String> = spec
            .validate(ValidationPolicy::default())
            .into_iter()
            .map(|d| d.code)
            .collect();
        for expected in [
            "provider_not_eligible_for_automation",
            "incompatible_workspace_mode",
            "incompatible_skills",
            "incompatible_mcp_scopes",
            "incompatible_allow_calls",
            "incompatible_memory_topic",
            "below_min_interval",
            "jitter_out_of_range",
        ] {
            assert!(
                codes.contains(expected),
                "missing expected diagnostic {expected}; got {codes:?}"
            );
        }
    }

    #[test]
    fn starter_templates_all_validate_cleanly() {
        for tmpl in ["blank", "daily-briefing", "repo-audit"] {
            let files = starter_template(tmpl, "sample-task", "hawk").expect("template");
            let spec = parse_jsonc(&files[0].1).expect("parse template");
            let diags = spec.validate(ValidationPolicy::default());
            assert!(
                diags.is_empty(),
                "template {tmpl} failed validation: {diags:?}"
            );
        }
    }

    #[test]
    fn phase_1a_rejects_future_profiles_nul_and_dst_floor_violation() {
        let raw = r#"{
            "schema": "cowboy.automation/v1",
            "slug": "future-task",
            "title": "Bad\u0000Title",
            "trigger": { "kind": "cron", "expr": "0 1,3 * * *", "timezone": "America/New_York" },
            "target": { "machine": "hawk", "workspace": { "mode": "isolated_worktree", "project": "cowboy" } },
            "agent": {
                "provider": "codex",
                "execution_profile": "workspace_write_unattended",
                "read_confinement": "strict_inputs",
                "session_mode": "rolling_window"
            },
            "prompt": { "file": "PROMPT.md" }
        }"#;
        let spec = parse_jsonc(raw).expect("parse");
        let policy = ValidationPolicy {
            min_interval_ms: 90 * 60_000,
            ..ValidationPolicy::default()
        };
        let codes: BTreeSet<String> = spec.validate(policy).into_iter().map(|d| d.code).collect();
        assert!(codes.contains("forbidden_nul_byte"));
        assert!(codes.contains("below_min_interval"));
        assert!(codes.contains("profile_unavailable_in_phase_1a"));
        assert!(codes.contains("session_mode_unavailable_in_phase_1a"));
    }

    #[test]
    fn phase_1a_rejects_unimplemented_workspace_modes() {
        let ro_snap = r#"{
            "schema": "cowboy.automation/v1",
            "slug": "ro-snap",
            "title": "RO Snap",
            "trigger": { "kind": "manual" },
            "target": { "machine": "hawk", "workspace": { "mode": "read_only_snapshot", "project": "cowboy" } },
            "agent": { "provider": "codex", "execution_profile": "read_only_offline", "read_confinement": "strict_inputs" },
            "prompt": { "file": "PROMPT.md" }
        }"#;
        let codes_ro: BTreeSet<String> = parse_jsonc(ro_snap)
            .unwrap()
            .validate(ValidationPolicy::default())
            .into_iter()
            .map(|d| d.code)
            .collect();
        assert!(codes_ro.contains("workspace_mode_unavailable_in_phase_1a"));

        let wt_unattended = r#"{
            "schema": "cowboy.automation/v1",
            "slug": "wt-auto",
            "title": "WT Auto",
            "trigger": { "kind": "manual" },
            "target": { "machine": "hawk", "workspace": { "mode": "isolated_worktree", "project": "cowboy" } },
            "agent": { "provider": "codex", "execution_profile": "trusted_unattended", "read_confinement": "host_wide_acknowledged" },
            "prompt": { "file": "PROMPT.md" }
        }"#;
        let codes_wt: BTreeSet<String> = parse_jsonc(wt_unattended)
            .unwrap()
            .validate(ValidationPolicy::default())
            .into_iter()
            .map(|d| d.code)
            .collect();
        assert!(codes_wt.contains("workspace_mode_unavailable_in_phase_1a"));

        // Future-profile policy still accepts both modes cleanly.
        let future = ValidationPolicy {
            allow_future_profiles: true,
            ..ValidationPolicy::default()
        };
        assert!(parse_jsonc(ro_snap).unwrap().validate(future).is_empty());
        assert!(
            parse_jsonc(wt_unattended)
                .unwrap()
                .validate(future)
                .is_empty()
        );
    }
}
