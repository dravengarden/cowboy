//! Shared scalar query grammar for analytical read models. Transports deserialize
//! raw fields inline (serde_urlencoded does not support flatten + closed schemas)
//! and forward only fixed, input-independent validation guidance.
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest as _, Sha256};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Stat {
    #[default]
    P95,
    Count,
    Sum,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
pub struct Window {
    pub from_ms: i64,
    pub to_ms: i64,
}

impl Window {
    pub(crate) fn contains(self, observed_ms: i64) -> bool {
        (self.from_ms..self.to_ms).contains(&observed_ms)
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub(crate) struct Filters {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) build: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) engine: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) surface: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) platform: Vec<String>,
}

impl Filters {
    pub(crate) fn is_empty(&self) -> bool {
        self.build.is_empty()
            && self.engine.is_empty()
            && self.surface.is_empty()
            && self.platform.is_empty()
    }
}

pub const MIN_WINDOW_MS: i64 = 5 * 60_000;
pub const MAX_WINDOW_MS: i64 = 30 * 24 * 3_600_000;
pub const MIN_RANGE_MS: i64 = 60_000;
pub const MAX_FUTURE_SKEW_MS: i64 = 5 * 60_000;
pub const CLOSE_GRACE_MS: i64 = 10_000;
pub const CURSOR_ERROR: &str = "invalid cursor or cursor does not match current query filters";
pub const BUSY_ERROR: &str = "observability readers busy; retry after 2s; do not read raw storage";
const WINDOW_ERROR: &str = "window must be <N>(m|h|d) between 5m and 30d";
const RANGE_ERROR: &str = "time range must be between 1m and 30d";
const EPOCH_ERROR: &str = "from_ms and to_ms must be non-negative integer epoch milliseconds";
const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TimeRangeLimits {
    /// Minimum for relative windows. Explicit ranges keep the 1m grammar.
    pub min_window_ms: i64,
    pub max_window_ms: i64,
    pub default_window: &'static str,
}

pub const DIAGNOSTICS_TIME_RANGE_LIMITS: TimeRangeLimits = TimeRangeLimits {
    min_window_ms: MIN_WINDOW_MS,
    max_window_ms: MAX_WINDOW_MS,
    default_window: "24h",
};

impl TimeRangeLimits {
    fn window_error(self) -> &'static str {
        match (self.min_window_ms, self.max_window_ms) {
            (MIN_WINDOW_MS, MAX_WINDOW_MS) => WINDOW_ERROR,
            (MIN_RANGE_MS, MAX_WINDOW_MS) => "window must be <N>(m|h|d) between 1m and 30d",
            _ => "window must be <N>(m|h|d) within the supported window limits",
        }
    }

    fn range_error(self) -> &'static str {
        if self.max_window_ms == MAX_WINDOW_MS {
            RANGE_ERROR
        } else {
            "time range must be at least 1m and within the supported window limit"
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct TimeRangeQuery<'a> {
    pub window: Option<&'a str>,
    pub from_ms: Option<&'a str>,
    pub to_ms: Option<&'a str>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TimeSource {
    Default,
    Window,
    Range,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ResolvedTimeRange {
    pub from_ms: i64,
    pub to_ms: i64,
    pub duration_ms: i64,
    pub bucket_ms: i64,
    pub source: TimeSource,
    /// The caller's label, not the label used to share a cached computation.
    pub window: String,
    pub canonical: String,
}

impl ResolvedTimeRange {
    fn new(from_ms: i64, to_ms: i64, source: TimeSource, window: &str, canonical: &str) -> Self {
        let duration_ms = to_ms - from_ms;
        Self {
            from_ms,
            to_ms,
            duration_ms,
            bucket_ms: trend_bucket_ms(duration_ms),
            source,
            window: window.into(),
            canonical: canonical.into(),
        }
    }

    pub fn bucket_count(&self) -> i64 {
        ceil_div(self.duration_ms, self.bucket_ms)
    }

    /// An inclusive right edge belongs to the final bucket, even when it is
    /// exactly on a bucket boundary.
    pub fn bucket_start(&self, at: i64) -> i64 {
        self.from_ms + (at.min(self.to_ms - 1) - self.from_ms) / self.bucket_ms * self.bucket_ms
    }

    /// Preset cache hits share actual bounds, not request labels.
    pub fn at_bounds(&self, from_ms: i64, to_ms: i64) -> Self {
        Self::new(from_ms, to_ms, self.source, &self.window, &self.canonical)
    }
}

impl TimeRangeQuery<'_> {
    pub fn resolve(
        self,
        now_ms: i64,
        limits: TimeRangeLimits,
    ) -> Result<ResolvedTimeRange, &'static str> {
        if self.window.is_some() && (self.from_ms.is_some() || self.to_ms.is_some()) {
            return Err(
                if limits.max_window_ms == MAX_WINDOW_MS
                    && matches!(limits.min_window_ms, MIN_WINDOW_MS | MIN_RANGE_MS)
                {
                    "pass either window (<N>(m|h|d), 5m..30d) or from_ms/to_ms, not both"
                } else {
                    "pass either window (<N>(m|h|d)) or from_ms/to_ms, not both"
                },
            );
        }
        if let Some(from) = self.from_ms {
            let from = parse_epoch(from)?;
            let to = self.to_ms.map(parse_epoch).transpose()?.unwrap_or(now_ms);
            if to <= from {
                return Err("from_ms must be >= 0 and strictly less than to_ms");
            }
            if to > now_ms.saturating_add(MAX_FUTURE_SKEW_MS) {
                return Err("to_ms cannot be more than 5m in the future");
            }
            return explicit_range(from, to.min(now_ms), limits);
        }
        if self.to_ms.is_some() {
            return Err("to_ms requires from_ms");
        }
        let window = self.window.unwrap_or(limits.default_window);
        let duration = parse_window(window, limits)?;
        let canonical = match duration {
            HOUR => "1h".into(),
            DAY => "24h".into(),
            _ if duration % DAY == 0 => format!("{}d", duration / DAY),
            _ if duration % HOUR == 0 => format!("{}h", duration / HOUR),
            _ => format!("{}m", duration / 60_000),
        };
        Ok(ResolvedTimeRange::new(
            now_ms.saturating_sub(duration).max(0),
            now_ms,
            if self.window.is_some() {
                TimeSource::Window
            } else {
                TimeSource::Default
            },
            window,
            &canonical,
        ))
    }

    /// Continuation requests may omit the time fields, or repeat the original
    /// window/range. Evaluate repeat requests against the pinned clock, never
    /// a new rolling window. A different time range requires a new first page.
    pub fn resolve_pinned(
        self,
        now_ms: i64,
        from_ms: i64,
        to_ms: i64,
        limits: TimeRangeLimits,
    ) -> Result<ResolvedTimeRange, &'static str> {
        if to_ms > now_ms {
            return Err(CURSOR_ERROR);
        }
        let pinned = explicit_range(from_ms, to_ms, limits).map_err(|_| CURSOR_ERROR)?;
        if self.window.is_none() && self.from_ms.is_none() && self.to_ms.is_none() {
            return Ok(pinned);
        }
        let repeated = self.resolve(to_ms, limits)?;
        if repeated.from_ms != from_ms || repeated.to_ms != to_ms {
            return Err(CURSOR_ERROR);
        }
        Ok(repeated)
    }
}

fn explicit_range(
    from: i64,
    to: i64,
    limits: TimeRangeLimits,
) -> Result<ResolvedTimeRange, &'static str> {
    if from < 0 || !(MIN_RANGE_MS..=limits.max_window_ms).contains(&to.saturating_sub(from)) {
        return Err(limits.range_error());
    }
    Ok(ResolvedTimeRange::new(
        from,
        to,
        TimeSource::Range,
        "custom",
        "custom",
    ))
}

fn parse_epoch(raw: &str) -> Result<i64, &'static str> {
    if raw.starts_with('-') && raw.parse::<i64>().is_ok() {
        return Err("from_ms must be >= 0 and strictly less than to_ms");
    }
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(EPOCH_ERROR);
    }
    raw.parse().map_err(|_| EPOCH_ERROR)
}

fn parse_window(raw: &str, limits: TimeRangeLimits) -> Result<i64, &'static str> {
    let unit = match raw.as_bytes().last() {
        Some(b'm') => 60_000,
        Some(b'h') => HOUR,
        Some(b'd') => DAY,
        _ => return Err(limits.window_error()),
    };
    let digits = &raw[..raw.len() - 1];
    if !digits.starts_with(|c: char| ('1'..='9').contains(&c))
        || !digits.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(limits.window_error());
    }
    digits
        .parse::<i64>()
        .ok()
        .and_then(|n| n.checked_mul(unit))
        .filter(|n| (limits.min_window_ms..=limits.max_window_ms).contains(n))
        .ok_or_else(|| limits.window_error())
}

fn ceil_div(duration: i64, step: i64) -> i64 {
    duration / step + i64::from(duration % step > 0)
}

fn trend_bucket_ms(duration: i64) -> i64 {
    [
        5 * 60_000,
        10 * 60_000,
        15 * 60_000,
        30 * 60_000,
        HOUR,
        2 * HOUR,
        6 * HOUR,
        12 * HOUR,
        DAY,
        2 * DAY,
        3 * DAY,
        7 * DAY,
        14 * DAY,
        30 * DAY,
        90 * DAY,
    ]
    .into_iter()
    .find(|step| duration <= 12 * step)
    .unwrap_or_else(|| ceil_div(duration, 12 * DAY) * DAY)
}

/// 'all' alone is the unrestricted set. Count items before deduplication so
/// repetition cannot bypass the grammar's work bound.
pub fn parse_csv_set<T: Ord>(
    raw: Option<&str>,
    max_items: usize,
    parse_item: impl Fn(&str) -> Option<T>,
    err: &'static str,
) -> Result<Option<BTreeSet<T>>, &'static str> {
    let Some(raw) = raw else { return Ok(None) };
    if raw.trim_ascii() == "all" {
        return Ok(None);
    }
    let mut set = BTreeSet::new();
    for (index, item) in raw.split(',').enumerate() {
        let item = item.trim_ascii();
        if index >= max_items.min(16) || item.is_empty() || item == "all" {
            return Err(err);
        }
        set.insert(parse_item(item).ok_or(err)?);
    }
    Ok(Some(set))
}

pub type StringFilter = Option<BTreeSet<String>>;

pub fn enum_filter(
    raw: Option<&str>,
    allowed: &[&str],
    err: &'static str,
) -> Result<StringFilter, &'static str> {
    parse_csv_set(
        raw,
        16,
        |item| allowed.contains(&item).then(|| item.to_owned()),
        err,
    )
}

pub fn token_filter(
    raw: Option<&str>,
    valid: impl Fn(&str) -> bool,
    err: &'static str,
) -> Result<StringFilter, &'static str> {
    parse_csv_set(raw, 16, |item| valid(item).then(|| item.to_owned()), err)
}

pub fn matches(filter: &StringFilter, value: &str) -> bool {
    filter.as_ref().is_none_or(|values| values.contains(value))
}

pub fn valid_token(value: &str, max_len: usize) -> bool {
    !value.is_empty()
        && value.len() <= max_len
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

pub fn valid_lower_token(value: &str, max_len: usize) -> bool {
    !value.is_empty()
        && value.len() <= max_len
        && value.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-')
        })
}

/// Stable content fingerprints (not process-random HashMap hashes). Scope is
/// included by the caller; a cursor is never an authorization credential.
pub fn content_hash(bytes: &[u8]) -> u64 {
    u64::from_be_bytes(Sha256::digest(bytes)[..8].try_into().expect("eight bytes"))
}

pub fn filter_hash(filters: &impl Serialize) -> u64 {
    content_hash(&serde_json::to_vec(filters).expect("closed query filters"))
}

pub fn decode_cursor<T: DeserializeOwned>(raw: &str, max_chars: usize) -> Result<T, &'static str> {
    if raw.is_empty() || raw.len() > max_chars {
        return Err(CURSOR_ERROR);
    }
    let bytes = URL_SAFE_NO_PAD.decode(raw).map_err(|_| CURSOR_ERROR)?;
    serde_json::from_slice(&bytes).map_err(|_| CURSOR_ERROR)
}

pub fn encode_cursor(cursor: &impl Serialize) -> String {
    URL_SAFE_NO_PAD.encode(serde_json::to_vec(cursor).expect("closed analytical cursor"))
}

pub const OVERVIEW_QUERY_FIELDS: &str = "expected window or from_ms/to_ms, surface, engine, operation, milestone, build, budget_status, include_trends, refresh, memory_schema";

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct OverviewQuery {
    pub window: Option<String>,
    pub from_ms: Option<String>,
    pub to_ms: Option<String>,
    pub surface: Option<String>,
    pub engine: Option<String>,
    pub operation: Option<String>,
    pub milestone: Option<String>,
    pub build: Option<String>,
    pub budget_status: Option<String>,
    pub include_trends: bool,
    pub refresh: bool,
    pub memory_schema: Option<u8>,
}

pub(crate) const BUDGET_STATUSES: &[&str] = &[
    "pass",
    "warn",
    "breach",
    "insufficient_samples",
    "incomplete",
    "observed",
];

#[derive(Clone, Debug, Default, Serialize)]
pub struct OverviewFilters {
    pub surface: StringFilter,
    pub engine: StringFilter,
    pub operation: StringFilter,
    pub milestone: StringFilter,
    pub build: StringFilter,
    pub budget_status: StringFilter,
}

impl OverviewFilters {
    pub fn population_matches(&self, surface: &str, engine: &str) -> bool {
        matches(&self.surface, surface) && matches(&self.engine, engine)
    }
}

#[derive(Clone, Debug)]
pub struct ResolvedOverviewQuery {
    pub range: ResolvedTimeRange,
    pub filters: OverviewFilters,
    pub include_trends: bool,
    pub refresh: bool,
    pub memory_schema: crate::memory_observability::MemorySchema,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PresetWindow {
    Hour,
    Day,
    Week,
}

impl ResolvedOverviewQuery {
    pub(crate) fn preset(&self) -> Option<PresetWindow> {
        if self.filters.operation.is_some()
            || self.filters.build.is_some()
            || self.range.source == TimeSource::Range
        {
            return None;
        }
        match self.range.canonical.as_str() {
            "1h" => Some(PresetWindow::Hour),
            "24h" => Some(PresetWindow::Day),
            "7d" => Some(PresetWindow::Week),
            _ => None,
        }
    }
}

impl OverviewQuery {
    pub fn resolve(&self, now: i64) -> Result<ResolvedOverviewQuery, &'static str> {
        Ok(ResolvedOverviewQuery {
            memory_schema: crate::memory_observability::MemorySchema::resolve(self.memory_schema)?,
            range: TimeRangeQuery {
                window: self.window.as_deref(),
                from_ms: self.from_ms.as_deref(),
                to_ms: self.to_ms.as_deref(),
            }
            .resolve(now, DIAGNOSTICS_TIME_RANGE_LIMITS)?,
            filters: OverviewFilters {
                surface: enum_filter(
                    self.surface.as_deref(),
                    &["desktop", "mobile"],
                    "surface must be all or a CSV of desktop,mobile",
                )?,
                engine: enum_filter(
                    self.engine.as_deref(),
                    &["blink", "webkit", "gecko", "other"],
                    "engine must be all or a CSV of blink,webkit,gecko,other",
                )?,
                operation: enum_filter(
                    self.operation.as_deref(),
                    &[
                        "session.switch",
                        "transcript.scrollback",
                        "prompt.input",
                        "prompt.long_input",
                        "transcript.stream",
                        "main_thread_stall",
                    ],
                    "operation must be a CSV of session.switch,transcript.scrollback,prompt.input,prompt.long_input,transcript.stream,main_thread_stall",
                )?,
                milestone: token_filter(
                    self.milestone.as_deref(),
                    |v| valid_lower_token(v, 32),
                    "milestone must be a CSV of up to 16 lowercase milestone tokens (1..32 characters)",
                )?,
                build: token_filter(
                    self.build.as_deref(),
                    |v| valid_token(v, 64),
                    "build must be a CSV of up to 16 build tokens (1..64 characters)",
                )?,
                budget_status: enum_filter(
                    self.budget_status.as_deref(),
                    BUDGET_STATUSES,
                    "budget_status must be a CSV of pass,warn,breach,insufficient_samples,incomplete,observed",
                )?,
            },
            include_trends: self.include_trends,
            refresh: self.refresh,
        })
    }
}

/// The upgrade overview has a retained-history default for old GUI clients;
/// only its optional operation timeline range uses the bounded time grammar.
pub const UPGRADE_QUERY_FIELDS: &str = "expected compact, status, machine or machines, plugin or plugins, drift_status, layers, include_operations, operations_limit, operations_from_ms, operations_to_ms, operations_cursor, refresh";
const OPERATION_CURSOR_CHARS: usize = 512;
const LAYERS: &[&str] = &["fleet", "plugins", "components", "sessions", "operations"];
const DRIFT_STATUSES: &[&str] = &[
    "current",
    "update_available",
    "missing_desired",
    "extra_undesired",
    "ahead_of_catalog",
    "draining_leases",
    "sdk_incompatible",
    "no_admission_target",
    "no_platform_release",
    "unmanaged",
    "digest_mismatch",
    "installing",
    "uninstalling",
    "failed",
    "incompatible",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StatusFilter {
    All,
    Attention,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct UpgradeQuery {
    pub compact: bool,
    pub status: Option<StatusFilter>,
    pub machine: Option<String>,
    pub plugin: Option<String>,
    pub machines: Option<String>,
    pub plugins: Option<String>,
    pub drift_status: Option<String>,
    pub layers: Option<String>,
    pub include_operations: Option<bool>,
    pub operations_limit: usize,
    pub operations_from_ms: Option<String>,
    pub operations_to_ms: Option<String>,
    pub operations_cursor: Option<String>,
    pub refresh: bool,
}

impl Default for UpgradeQuery {
    fn default() -> Self {
        Self {
            compact: true,
            status: None,
            machine: None,
            plugin: None,
            machines: None,
            plugins: None,
            drift_status: None,
            layers: None,
            include_operations: None,
            operations_limit: 25,
            operations_from_ms: None,
            operations_to_ms: None,
            operations_cursor: None,
            refresh: false,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct UpgradeFilters {
    pub machines: StringFilter,
    pub plugins: StringFilter,
    pub drift_status: StringFilter,
    pub layers: StringFilter,
}

impl UpgradeFilters {
    pub fn matches(&self, machine: &str, plugin: &str) -> bool {
        matches(&self.machines, machine) && matches(&self.plugins, plugin)
    }
    pub fn layer(&self, layer: &str) -> bool {
        matches(&self.layers, layer)
    }
}

/// The table kind only breaks an exact pair tie across the two ledgers.
/// Neither it nor the immutable primary key depends on lifecycle progress.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OperationKind {
    Install,
    Uninstall,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperationsCursor {
    pub v: u8,
    pub created_at_ms: i64,
    pub operation_id: String,
    pub kind: OperationKind,
    from_ms: i64,
    to_ms: i64,
    explicit_range: bool,
    filter_hash: u64,
}

#[derive(Debug, Clone)]
pub struct ResolvedOperationsQuery {
    pub from_ms: i64,
    pub to_ms: i64,
    pub range: Option<ResolvedTimeRange>,
    pub after: Option<OperationsCursor>,
    pub limit: usize,
    filter_hash: u64,
}

impl ResolvedOperationsQuery {
    pub fn next_cursor(
        &self,
        created_at_ms: i64,
        operation_id: &str,
        kind: OperationKind,
    ) -> String {
        encode_cursor(&OperationsCursor {
            v: 1,
            created_at_ms,
            operation_id: operation_id.into(),
            kind,
            from_ms: self.from_ms,
            to_ms: self.to_ms,
            explicit_range: self.range.is_some(),
            filter_hash: self.filter_hash,
        })
    }
}

#[derive(Debug, Clone)]
pub struct ResolvedUpgradeQuery {
    pub compact: bool,
    pub status: StatusFilter,
    pub filters: UpgradeFilters,
    pub operations: Option<ResolvedOperationsQuery>,
    pub refresh: bool,
}

impl ResolvedUpgradeQuery {
    pub fn attention_only(&self) -> bool {
        self.status == StatusFilter::Attention
    }
    pub fn echo(&self) -> serde_json::Value {
        serde_json::json!({
            "compact":self.compact, "status":self.status, "filters":self.filters,
            "include_operations":self.operations.is_some(),
            "operations_window":self.operations.as_ref().map(|op| serde_json::json!({
                "from_ms":op.from_ms,"to_ms":op.to_ms,"source":if op.range.is_some() { "range" } else { "retained" },
                "range":op.range,
            })),
            "operations_limit":self.operations.as_ref().map(|op| op.limit),
        })
    }
}

fn target_filter(
    singular: Option<&str>,
    plural: Option<&str>,
    error: &'static str,
) -> Result<StringFilter, &'static str> {
    let valid = |v: &str| {
        !v.is_empty()
            && v.len() <= 128
            && v.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    };
    match (singular, plural) {
        (Some(_), Some(_)) => Err(error),
        (Some(value), None) if valid(value) => Ok(Some(BTreeSet::from([value.into()]))),
        (Some(_), None) => Err(error),
        (None, plural) => token_filter(plural, valid, error),
    }
}

impl UpgradeQuery {
    pub fn resolve(
        &self,
        now: i64,
        scope: &impl Serialize,
    ) -> Result<ResolvedUpgradeQuery, &'static str> {
        let filters = UpgradeFilters {
            machines: target_filter(
                self.machine.as_deref(),
                self.machines.as_deref(),
                "pass machine or machines (CSV of up to 16 Machine IDs), not both",
            )?,
            plugins: target_filter(
                self.plugin.as_deref(),
                self.plugins.as_deref(),
                "pass plugin or plugins (CSV of up to 16 Plugin IDs), not both",
            )?,
            drift_status: enum_filter(
                self.drift_status.as_deref(),
                DRIFT_STATUSES,
                "drift_status must be a CSV of current,update_available,missing_desired,extra_undesired,ahead_of_catalog,draining_leases,sdk_incompatible,no_admission_target,no_platform_release,unmanaged,digest_mismatch,installing,uninstalling,failed,incompatible",
            )?,
            layers: enum_filter(
                self.layers.as_deref(),
                LAYERS,
                "layers must be a CSV of fleet,plugins,components,sessions,operations",
            )?,
        };
        let explicit_history = self.operations_from_ms.is_some()
            || self.operations_to_ms.is_some()
            || self.operations_cursor.is_some();
        let include_operations = filters.layer("operations")
            && self
                .include_operations
                .unwrap_or(!self.compact || filters.layers.is_some() || explicit_history);
        if explicit_history && !include_operations {
            return Err(
                "operation ranges and cursors require the operations layer and include_operations=true",
            );
        }
        if !(1..=50).contains(&self.operations_limit) {
            return Err("operations_limit must be 1..=50");
        }
        let operations = include_operations
            .then(|| self.resolve_operations(now, scope, &filters))
            .transpose()?;
        Ok(ResolvedUpgradeQuery {
            compact: self.compact,
            status: self
                .status
                .unwrap_or(if self.compact && self.drift_status.is_none() {
                    StatusFilter::Attention
                } else {
                    StatusFilter::All
                }),
            filters,
            operations,
            refresh: self.refresh,
        })
    }

    fn resolve_operations(
        &self,
        now: i64,
        scope: &impl Serialize,
        filters: &UpgradeFilters,
    ) -> Result<ResolvedOperationsQuery, &'static str> {
        let filter_hash = filter_hash(&(
            "upgrade-operations/v1",
            scope,
            &filters.machines,
            &filters.plugins,
        ));
        let time = TimeRangeQuery {
            window: None,
            from_ms: self.operations_from_ms.as_deref(),
            to_ms: self.operations_to_ms.as_deref(),
        };
        let explicit = time.from_ms.is_some() || time.to_ms.is_some();
        let after: Option<OperationsCursor> = self
            .operations_cursor
            .as_deref()
            .map(|raw| decode_cursor(raw, OPERATION_CURSOR_CHARS))
            .transpose()?;
        let (from_ms, to_ms, range) = if let Some(cursor) = &after {
            if cursor.v != 1
                || cursor.filter_hash != filter_hash
                || cursor.to_ms > now
                || !(cursor.from_ms..=cursor.to_ms).contains(&cursor.created_at_ms)
                || !(16..=128).contains(&cursor.operation_id.len())
                || !cursor
                    .operation_id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            {
                return Err(CURSOR_ERROR);
            }
            let range = if cursor.explicit_range {
                Some(time.resolve_pinned(
                    now,
                    cursor.from_ms,
                    cursor.to_ms,
                    DIAGNOSTICS_TIME_RANGE_LIMITS,
                )?)
            } else {
                if explicit || cursor.from_ms != 0 || cursor.to_ms < 0 {
                    return Err(CURSOR_ERROR);
                }
                None
            };
            (cursor.from_ms, cursor.to_ms, range)
        } else if explicit {
            let range = time.resolve(now, DIAGNOSTICS_TIME_RANGE_LIMITS)?;
            (range.from_ms, range.to_ms, Some(range))
        } else {
            (0, now, None)
        };
        Ok(ResolvedOperationsQuery {
            from_ms,
            to_ms,
            range,
            after,
            limit: self.operations_limit,
            filter_hash,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_796_820_000_000;
    fn window(raw: &str) -> TimeRangeQuery<'_> {
        TimeRangeQuery {
            window: Some(raw),
            ..Default::default()
        }
    }

    #[test]
    fn analytical_windows_canonical_labels_and_inclusive_trend_buckets() {
        for (label, canonical, step, count) in [
            ("15m", "15m", 300_000, 3),
            ("2h", "2h", 600_000, 12),
            ("60m", "1h", 300_000, 12),
            ("1h", "1h", 300_000, 12),
            ("1d", "24h", 2 * HOUR, 12),
            ("24h", "24h", 2 * HOUR, 12),
            ("1440m", "24h", 2 * HOUR, 12),
            ("168h", "7d", DAY, 7),
            ("7d", "7d", DAY, 7),
            ("13d", "13d", 2 * DAY, 7),
            ("25d", "25d", 3 * DAY, 9),
            ("30d", "30d", 3 * DAY, 10),
        ] {
            let range = window(label)
                .resolve(NOW, DIAGNOSTICS_TIME_RANGE_LIMITS)
                .unwrap();
            assert_eq!(
                (range.window.as_str(), range.canonical.as_str()),
                (label, canonical)
            );
            assert_eq!((range.bucket_ms, range.bucket_count()), (step, count));
            assert_eq!(range.bucket_start(NOW), range.from_ms + (count - 1) * step);
        }
        for minutes in 5..=30 * 24 * 60 {
            assert!(
                window(&format!("{minutes}m"))
                    .resolve(NOW, DIAGNOSTICS_TIME_RANGE_LIMITS)
                    .unwrap()
                    .bucket_count()
                    <= 12
            );
        }
        assert_eq!(
            TimeRangeQuery::default()
                .resolve(NOW, DIAGNOSTICS_TIME_RANGE_LIMITS)
                .unwrap()
                .source,
            TimeSource::Default
        );
    }

    #[test]
    fn analytical_time_ranges_validate_strictly_and_pin() {
        let from = (NOW - MIN_RANGE_MS).to_string();
        let future = (NOW + MAX_FUTURE_SKEW_MS).to_string();
        let input = TimeRangeQuery {
            from_ms: Some(&from),
            to_ms: Some(&future),
            window: None,
        };
        let range = input.resolve(NOW, DIAGNOSTICS_TIME_RANGE_LIMITS).unwrap();
        assert_eq!((range.to_ms, range.duration_ms), (NOW, MIN_RANGE_MS));
        assert_eq!(range.window, "custom");
        assert_eq!(range.bucket_count(), 1);
        assert_eq!(
            input
                .resolve_pinned(
                    NOW + 50_000,
                    range.from_ms,
                    range.to_ms,
                    DIAGNOSTICS_TIME_RANGE_LIMITS
                )
                .unwrap(),
            range
        );
        assert_eq!(
            TimeRangeQuery {
                to_ms: None,
                ..input
            }
            .resolve(NOW, DIAGNOSTICS_TIME_RANGE_LIMITS)
            .unwrap(),
            range
        );
        assert_eq!(
            window("2h")
                .resolve_pinned(
                    NOW + 100,
                    NOW - 2 * HOUR,
                    NOW,
                    DIAGNOSTICS_TIME_RANGE_LIMITS
                )
                .unwrap()
                .to_ms,
            NOW
        );
        for invalid in [
            "0m",
            "4m",
            "31d",
            "01h",
            "2w",
            " 2h",
            "+2h",
            "18446744073709551615d",
            "2.5h",
            "é",
        ] {
            assert_eq!(
                window(invalid).resolve(NOW, DIAGNOSTICS_TIME_RANGE_LIMITS),
                Err(WINDOW_ERROR)
            );
        }
        let too_future = (NOW + MAX_FUTURE_SKEW_MS + 1).to_string();
        let too_short = (NOW - MIN_RANGE_MS + 1).to_string();
        let too_long = (NOW - MAX_WINDOW_MS - 1).to_string();
        let now = NOW.to_string();
        for invalid in [
            TimeRangeQuery {
                window: Some("2h"),
                ..input
            },
            TimeRangeQuery {
                from_ms: None,
                ..input
            },
            TimeRangeQuery {
                to_ms: Some(&too_future),
                ..input
            },
            TimeRangeQuery {
                from_ms: Some("-1"),
                ..input
            },
            TimeRangeQuery {
                from_ms: Some("+123"),
                ..input
            },
            TimeRangeQuery {
                from_ms: Some(&too_short),
                ..input
            },
            TimeRangeQuery {
                from_ms: Some(&too_long),
                ..input
            },
            TimeRangeQuery {
                from_ms: Some(&now),
                to_ms: Some(&now),
                ..input
            },
        ] {
            let error = invalid
                .resolve(NOW, DIAGNOSTICS_TIME_RANGE_LIMITS)
                .unwrap_err();
            assert!(error.len() <= 280);
        }
        assert_eq!(
            window("1h").resolve_pinned(
                NOW,
                NOW - MIN_RANGE_MS,
                NOW,
                DIAGNOSTICS_TIME_RANGE_LIMITS
            ),
            Err(CURSOR_ERROR)
        );
    }

    #[test]
    fn analytical_evals_windows_validate_and_pin_beyond_thirty_days() {
        let limits = TimeRangeLimits {
            min_window_ms: DAY,
            max_window_ms: 365 * DAY,
            default_window: "85d",
        };
        for (label, duration, step, count) in [
            ("85d", 85 * DAY, 14 * DAY, 7),
            ("365d", 365 * DAY, 90 * DAY, 5),
        ] {
            let input = window(label);
            let resolved = input.resolve(NOW, limits).unwrap();
            assert_eq!(resolved.duration_ms, duration);
            assert_eq!((resolved.bucket_ms, resolved.bucket_count()), (step, count));
            assert_eq!(
                input.resolve_pinned(NOW + DAY, resolved.from_ms, resolved.to_ms, limits),
                Ok(resolved)
            );
        }
        let default = TimeRangeQuery::default().resolve(NOW, limits).unwrap();
        assert_eq!(
            (default.source, default.window.as_str()),
            (TimeSource::Default, "85d")
        );
        assert!(window("366d").resolve(NOW, limits).is_err());
        assert!(window("23h").resolve(NOW, limits).is_err());
        let from = (NOW - 365 * DAY).to_string();
        assert_eq!(
            TimeRangeQuery {
                from_ms: Some(&from),
                ..Default::default()
            }
            .resolve(NOW, limits)
            .unwrap()
            .duration_ms,
            365 * DAY
        );
        assert_eq!(
            TimeRangeQuery::default().resolve_pinned(NOW, NOW - 366 * DAY, NOW, limits),
            Err(CURSOR_ERROR)
        );

        let daily = TimeRangeLimits {
            max_window_ms: 3650 * DAY,
            ..limits
        };
        let longest = window("3650d").resolve(NOW, daily).unwrap();
        assert_eq!((longest.bucket_ms, longest.bucket_count()), (305 * DAY, 12));
    }

    #[test]
    fn analytical_upgrade_cursor_binds_scope_filters_and_pinned_range() {
        let raw = UpgradeQuery {
            machines: Some("hawk,ovh".into()),
            plugins: Some("codex,claude-code".into()),
            operations_from_ms: Some((NOW - HOUR).to_string()),
            ..Default::default()
        };
        let initial = raw.resolve(NOW, &"scope-one").unwrap().operations.unwrap();
        let cursor =
            initial.next_cursor(NOW - 1000, "operation-fixture-id", OperationKind::Install);
        let continuation = UpgradeQuery {
            operations_cursor: Some(cursor),
            ..raw
        };
        let pinned = continuation
            .resolve(NOW + 100_000, &"scope-one")
            .unwrap()
            .operations
            .unwrap();
        assert_eq!(
            (pinned.from_ms, pinned.to_ms),
            (initial.from_ms, initial.to_ms)
        );
        assert_eq!(
            continuation
                .resolve(NOW + 100_000, &"scope-two")
                .unwrap_err(),
            CURSOR_ERROR
        );
        let changed = UpgradeQuery {
            plugins: Some("other".into()),
            ..continuation
        };
        assert_eq!(
            changed.resolve(NOW + 100_000, &"scope-one").unwrap_err(),
            CURSOR_ERROR
        );
    }

    #[test]
    fn analytical_csv_closed_sets_are_bounded_normalized_and_non_echoing() {
        let parse = |raw| enum_filter(raw, &["desktop", "mobile"], "invalid surface");
        assert_eq!(
            parse(Some(" desktop,mobile,desktop ")).unwrap().unwrap(),
            BTreeSet::from(["desktop".into(), "mobile".into()])
        );
        assert_eq!(parse(Some("all")), Ok(None));
        for invalid in [
            "",
            ",desktop",
            "desktop,",
            "desktop,,mobile",
            "all,mobile",
            "bad",
            "all,all",
        ] {
            assert_eq!(parse(Some(invalid)), Err("invalid surface"));
        }
        let repeated = ["desktop"; 17].join(",");
        assert!(enum_filter(Some(&repeated), &["desktop"], "invalid surface").is_err());
    }
}
