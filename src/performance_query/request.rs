use crate::analytical_query::{
    DIAGNOSTICS_TIME_RANGE_LIMITS, MAX_WINDOW_MS, MIN_RANGE_MS, TimeRangeLimits, TimeRangeQuery,
    parse_csv_set,
};
pub(crate) use crate::analytical_query::{Filters, Stat, Window};
use serde::{Deserialize, Serialize};

pub const MAX_QUERY_BYTES: usize = 2_048;
pub(crate) const MAX_ROWS: usize = 32;
pub(crate) const MAX_POINTS: usize = 48;
pub(crate) const LOCAL: &str = "controller";
const PERFORMANCE_TIME_RANGE_LIMITS: TimeRangeLimits = TimeRangeLimits {
    min_window_ms: MIN_RANGE_MS,
    ..DIAGNOSTICS_TIME_RANGE_LIMITS
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    #[default]
    Catalog,
    Find,
    Trace,
    Series,
    Top,
    Compare,
    Around,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Population {
    Operational,
    FrontendLatency,
    Sqlite,
    ClientResource,
    ServerResource,
}

impl Population {
    pub(crate) fn resource(self) -> bool {
        matches!(self, Self::ClientResource | Self::ServerResource)
    }

    pub(crate) fn source(self) -> &'static str {
        match self {
            Self::Operational => "controller_logs",
            Self::FrontendLatency => "frontend_latency",
            Self::Sqlite => "sqlite",
            Self::ClientResource => "client_resource",
            Self::ServerResource => "server_resource",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SignalClass {
    Anomaly,
    Incident,
    Slo,
    ResourceBudget,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Clock {
    Reference,
    Source,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Query {
    pub kind: Kind,
    pub cursor: Option<String>,
    population: Option<Population>,
    machines: Option<String>,
    from_ms: Option<String>,
    to_ms: Option<String>,
    window: Option<String>,
    source: Option<String>,
    role: Option<String>,
    client_kind: Option<String>,
    platform: Option<String>,
    surface: Option<String>,
    engine: Option<String>,
    build: Option<String>,
    source_revision: Option<String>,
    provider_id: Option<String>,
    provider_generation: Option<String>,
    capability_id: Option<String>,
    include_history: Option<bool>,
    pub session_id: Option<String>,
    connection_id: Option<String>,
    turn_id: Option<String>,
    limit: Option<usize>,
    signal_class: Option<SignalClass>,
    code: Option<String>,
    budget_status: Option<String>,
    coverage_detail: Option<bool>,
    trace_id: Option<String>,
    #[serde(rename = "ref")]
    reference: Option<String>,
    clock: Option<Clock>,
    metric_ids: Option<String>,
    step_ms: Option<i64>,
    group_by: Option<String>,
    stat: Option<Stat>,
    baseline_from_ms: Option<String>,
    baseline_to_ms: Option<String>,
    baseline_build: Option<String>,
    anchor_ms: Option<i64>,
    before_ms: Option<i64>,
    after_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Reference {
    Time(i64),
    Span {
        trace_id: String,
        record_id: String,
        observed_ms: i64,
    },
}

impl Reference {
    pub(crate) fn observed_ms(&self) -> i64 {
        match self {
            Self::Time(value) => *value,
            Self::Span { observed_ms, .. } => *observed_ms,
        }
    }

    fn parse(value: &str) -> Option<Self> {
        if value.len() > 512 {
            return None;
        }
        let fields: Vec<_> = value.split(':').collect();
        match fields.as_slice() {
            ["at", at] => Some(Self::Time(epoch(at)?)),
            ["span", trace_id, record_id, at]
                if valid_hex(trace_id, 32) && valid_hex(record_id, 32) =>
            {
                Some(Self::Span {
                    trace_id: (*trace_id).into(),
                    record_id: (*record_id).into(),
                    observed_ms: epoch(at)?,
                })
            }
            _ => None,
        }
    }
}

fn epoch(value: &str) -> Option<i64> {
    value
        .bytes()
        .all(|byte| byte.is_ascii_digit())
        .then(|| value.parse().ok())
        .flatten()
}

pub(crate) fn valid_hex(value: &str, length: usize) -> bool {
    value.len() == length
        && value.bytes().any(|byte| byte != b'0')
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn token(s: &str) -> bool {
    (1..=96).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

pub(crate) fn valid_machine_id(value: &str) -> bool {
    token(value)
}

fn list(value: Option<&str>, max: usize) -> Result<Vec<String>, &'static str> {
    parse_csv_set(
        value,
        max,
        |item| token(item).then(|| item.to_owned()),
        "invalid bounded CSV selector",
    )
    .map(|items| items.into_iter().flatten().collect())
}

#[derive(Clone, Debug, Serialize)]
pub struct ResolvedQuery {
    pub kind: Kind,
    pub population: Population,
    pub window: Option<Window>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub baseline_window: Option<Window>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub metric_ids: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub machines: Vec<String>,
    pub source: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trace_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step_ms: Option<i64>,
    #[serde(rename = "cohort", skip_serializing_if = "Filters::is_empty")]
    pub(crate) arm: Filters,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) baseline_build: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) signal_class: Option<SignalClass>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) budget_status: Option<String>,
    #[serde(skip)]
    pub(crate) reference: Option<Reference>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) role: Option<String>,
    #[serde(rename = "stat", skip_serializing_if = "Option::is_none")]
    output_stat: Option<Stat>,
    #[serde(skip)]
    pub(crate) stat: Stat,
    pub limit: usize,
    #[serde(skip)]
    pub(crate) unsupported: Option<&'static str>,
}

impl Query {
    pub fn continuation(&self) -> Result<Option<&str>, &'static str> {
        let Some(cursor) = &self.cursor else {
            return Ok(None);
        };
        if !valid_hex(cursor, 32) || self.has_non_cursor_parameters() {
            return Err("continue with kind and cursor only");
        }
        Ok(Some(cursor))
    }

    fn has_non_cursor_parameters(&self) -> bool {
        self.population.is_some()
            || self.has_window()
            || self.token_fields().iter().flatten().next().is_some()
            || self.machines.is_some()
            || self.provider_generation.is_some()
            || self.include_history.is_some()
            || self.limit.is_some()
            || self.signal_class.is_some()
            || self.coverage_detail.is_some()
            || self.trace_id.is_some()
            || self.reference.is_some()
            || self.clock.is_some()
            || self.metric_ids.is_some()
            || self.step_ms.is_some()
            || self.group_by.is_some()
            || self.stat.is_some()
            || self.baseline_from_ms.is_some()
            || self.baseline_to_ms.is_some()
            || self.anchor_ms.is_some()
            || self.before_ms.is_some()
            || self.after_ms.is_some()
    }

    fn has_window(&self) -> bool {
        self.from_ms.is_some() || self.to_ms.is_some() || self.window.is_some()
    }

    fn token_fields(&self) -> [Option<&str>; 15] {
        [
            self.source.as_deref(),
            self.role.as_deref(),
            self.client_kind.as_deref(),
            self.source_revision.as_deref(),
            self.provider_id.as_deref(),
            self.capability_id.as_deref(),
            self.session_id.as_deref(),
            self.connection_id.as_deref(),
            self.turn_id.as_deref(),
            self.code.as_deref(),
            self.budget_status.as_deref(),
            self.baseline_build.as_deref(),
            self.engine.as_deref(),
            self.surface.as_deref(),
            self.platform.as_deref(),
        ]
    }

    fn population(&self) -> Population {
        self.population.unwrap_or(match self.signal_class {
            Some(SignalClass::Slo) => Population::FrontendLatency,
            Some(SignalClass::ResourceBudget) => Population::ServerResource,
            _ => match self.kind {
                Kind::Series | Kind::Top | Kind::Compare => Population::FrontendLatency,
                _ => Population::Operational,
            },
        })
    }

    pub fn resolve(self, now_ms: i64) -> Result<ResolvedQuery, &'static str> {
        let population = self.population();
        self.validate_kind(population)?;
        let limit = self.limit.unwrap_or(24);
        if !(1..=MAX_ROWS).contains(&limit) {
            return Err("limit must be 1..32");
        }
        let machines = list(self.machines.as_deref(), 8)?;
        if self.machines.is_some() && machines.is_empty() {
            return Err("select up to eight explicit Machine targets");
        }
        let metric_ids = list(self.metric_ids.as_deref(), 4)?;
        if self.metric_ids.is_some() && metric_ids.is_empty() {
            return Err("select explicit metric IDs");
        }
        if matches!(self.kind, Kind::Top | Kind::Compare) && metric_ids.len() != 1 {
            return Err("top and compare require one metric ID");
        }
        if self.kind == Kind::Series && metric_ids.is_empty() {
            return Err("series requires one to four metric IDs");
        }
        let arm = Filters {
            build: list(self.build.as_deref(), 16)?,
            surface: list(self.surface.as_deref(), 4)?,
            engine: list(self.engine.as_deref(), 5)?,
            platform: list(self.platform.as_deref(), 4)?,
        };
        self.validate_filters(&arm, machines.len() + metric_ids.len())?;
        let source = self.resolve_source(population)?;
        let reference = self
            .reference
            .as_deref()
            .map(Reference::parse)
            .map(|parsed| parsed.ok_or("invalid evidence reference"))
            .transpose()?;
        let window = self.resolve_window(now_ms, reference.as_ref())?;
        let baseline_window = self.baseline(now_ms, window, &arm)?;
        let step_ms = self.resolve_step(window)?;
        let unsupported = self.unavailable_filter(population);
        Ok(ResolvedQuery {
            kind: self.kind,
            population,
            window,
            baseline_window,
            metric_ids,
            machines,
            source,
            session_id: self.session_id,
            trace_id: self.trace_id,
            step_ms,
            arm,
            baseline_build: self.baseline_build,
            signal_class: self.signal_class,
            code: self.code,
            budget_status: self.budget_status,
            reference,
            role: self.role,
            output_stat: self.stat,
            stat: self.stat.unwrap_or_default(),
            limit,
            unsupported,
        })
    }

    fn validate_kind(&self, population: Population) -> Result<(), &'static str> {
        let invalid = self.cursor.is_some()
            || ((self.trace_id.is_some() || self.clock.is_some()) && self.kind != Kind::Trace)
            || (self.reference.is_some() && !matches!(self.kind, Kind::Trace | Kind::Around))
            || ((self.anchor_ms.is_some() || self.before_ms.is_some() || self.after_ms.is_some())
                && self.kind != Kind::Around)
            || ((self.baseline_from_ms.is_some()
                || self.baseline_to_ms.is_some()
                || self.baseline_build.is_some())
                && self.kind != Kind::Compare)
            || (self.step_ms.is_some() && self.kind != Kind::Series)
            || ((self.group_by.is_some() || self.stat.is_some())
                && !matches!(self.kind, Kind::Series | Kind::Top | Kind::Compare))
            || ((self.signal_class.is_some()
                || self.code.is_some()
                || self.budget_status.is_some())
                && self.kind != Kind::Find)
            || (self.coverage_detail.is_some() && self.kind != Kind::Catalog)
            || (self.kind == Kind::Catalog
                && self.has_window()
                && self.coverage_detail != Some(true))
            || (self.kind == Kind::Trace && self.trace_id.is_some() == self.reference.is_some())
            || (self.kind == Kind::Around && self.anchor_ms.is_some() == self.reference.is_some())
            || (self.kind == Kind::Around && self.has_window())
            || (self.kind == Kind::Trace && population != Population::Operational);
        if invalid {
            return Err("parameters conflict with the selected Trace/Perf operation");
        }
        if self.signal_class.is_some_and(|class| {
            !matches!(
                (population, class),
                (
                    Population::Operational,
                    SignalClass::Anomaly | SignalClass::Incident
                ) | (Population::FrontendLatency, SignalClass::Slo)
                    | (
                        Population::ServerResource | Population::ClientResource,
                        SignalClass::ResourceBudget
                    )
            )
        }) || (self.code.is_some() && self.signal_class == Some(SignalClass::Slo))
            || (self.budget_status.is_some()
                && !(population == Population::FrontendLatency || population.resource()))
        {
            return Err("signal filters conflict with the selected population");
        }
        if self
            .trace_id
            .as_deref()
            .is_some_and(|value| !valid_hex(value, 32))
        {
            return Err("trace_id must be a nonzero lower-case W3C trace ID");
        }
        if self.clock == Some(Clock::Source)
            && (self.source.is_none()
                || self.from_ms.is_none()
                || self.to_ms.is_none()
                || self
                    .machines
                    .as_deref()
                    .is_some_and(|machines| machines != LOCAL))
        {
            return Err("source clock requires one local source and an exact range");
        }
        if !population.resource()
            && (self.include_history.is_some()
                || self.provider_generation.is_some()
                || self.capability_id.is_some()
                || (self.provider_id.is_some() && self.kind != Kind::Catalog))
        {
            return Err("Provider scope requires a resource population");
        }
        if self.provider_generation.as_deref().is_some_and(|digest| {
            !digest
                .strip_prefix("sha256:")
                .is_some_and(|hash| valid_hex(hash, 64))
        }) {
            return Err("invalid Provider generation digest");
        }
        Ok(())
    }

    fn validate_filters(&self, arm: &Filters, additional: usize) -> Result<(), &'static str> {
        let scalars = self.token_fields();
        if scalars[..12].iter().flatten().any(|value| !token(value))
            || self
                .role
                .as_deref()
                .is_some_and(|role| !matches!(role, "client" | "controller" | "machine" | "worker"))
            || self
                .budget_status
                .as_deref()
                .is_some_and(|value| !crate::analytical_query::BUDGET_STATUSES.contains(&value))
        {
            return Err("invalid Trace/Perf selector");
        }
        let enums = [
            (&arm.surface, &["desktop", "mobile", "tablet", "other"][..]),
            (
                &arm.engine,
                &["blink", "webkit", "gecko", "other", "unknown"][..],
            ),
            (&arm.platform, &["web", "macos", "ios", "other"][..]),
        ];
        if enums.iter().any(|(values, allowed)| {
            values
                .iter()
                .any(|value| !allowed.contains(&value.as_str()))
        }) {
            return Err("unsupported client cohort selector");
        }
        // Count CSV items before deduplication or the special all selector.
        let csv_items: usize = [
            &self.machines,
            &self.metric_ids,
            &self.build,
            &self.engine,
            &self.surface,
            &self.platform,
            &self.group_by,
        ]
        .into_iter()
        .flatten()
        .map(|value| value.split(',').count())
        .sum();
        if csv_items.max(additional) + scalars[..12].iter().flatten().count() > 16 {
            return Err("at most 16 selector values per query");
        }
        Ok(())
    }

    fn resolve_source(&self, population: Population) -> Result<&'static str, &'static str> {
        let expected = match (population, self.kind, self.signal_class) {
            (Population::Operational, Kind::Find, None | Some(SignalClass::Anomaly)) => {
                "ui_anomalies"
            }
            (Population::Operational, Kind::Find, Some(SignalClass::Incident)) => "incidents",
            _ => population.source(),
        };
        if self
            .source
            .as_deref()
            .is_some_and(|source| source != expected)
        {
            return Err("source is incompatible with operation or population");
        }
        Ok(expected)
    }

    fn resolve_window(
        &self,
        now_ms: i64,
        reference: Option<&Reference>,
    ) -> Result<Option<Window>, &'static str> {
        if self.kind == Kind::Catalog && !self.has_window() {
            return Ok(None);
        }
        if self.kind == Kind::Around {
            let anchor = reference
                .map(Reference::observed_ms)
                .or(self.anchor_ms)
                .ok_or("anchor is required")?;
            let before = self.before_ms.unwrap_or(300_000);
            let after = self.after_ms.unwrap_or(300_000);
            let duration = before.checked_add(after).ok_or("invalid around window")?;
            if anchor < 0
                || anchor > now_ms
                || before < 0
                || after < 0
                || !(1..=MAX_WINDOW_MS).contains(&duration)
            {
                return Err("around requires a retained anchor and positive bounded range");
            }
            let from_ms = anchor.saturating_sub(before).max(0);
            let to_ms = anchor.saturating_add(after).min(now_ms);
            return (from_ms < to_ms)
                .then_some(Some(Window { from_ms, to_ms }))
                .ok_or("empty around window");
        }
        if self.from_ms.is_some() != self.to_ms.is_some() {
            return Err("exact windows require both from_ms and to_ms");
        }
        // Evidence references carry the observation anchor. A link should
        // open its retained interval even after the default window moves.
        if !self.has_window()
            && let Some(reference) = reference
        {
            let at = reference.observed_ms();
            if at > now_ms {
                return Err("evidence anchor is outside the retained window");
            }
            return Ok(Some(Window {
                from_ms: at.saturating_sub(300_000).max(0),
                to_ms: at.saturating_add(300_000).min(now_ms),
            }));
        }
        let time = TimeRangeQuery {
            window: self.window.as_deref(),
            from_ms: self.from_ms.as_deref(),
            to_ms: self.to_ms.as_deref(),
        }
        .resolve(now_ms, PERFORMANCE_TIME_RANGE_LIMITS)?;
        Ok(Some(Window {
            from_ms: time.from_ms,
            to_ms: time.to_ms,
        }))
    }

    fn baseline(
        &self,
        now_ms: i64,
        window: Option<Window>,
        arm: &Filters,
    ) -> Result<Option<Window>, &'static str> {
        if self.kind != Kind::Compare {
            return Ok(None);
        }
        match (
            self.baseline_from_ms.as_deref(),
            self.baseline_to_ms.as_deref(),
            self.baseline_build.as_deref(),
        ) {
            (Some(from), Some(to), None) => {
                let baseline = TimeRangeQuery {
                    window: None,
                    from_ms: Some(from),
                    to_ms: Some(to),
                }
                .resolve(now_ms, PERFORMANCE_TIME_RANGE_LIMITS)?;
                let current = window.ok_or("comparison requires target window")?;
                if current.to_ms - current.from_ms != baseline.duration_ms {
                    return Err("comparison windows must have equal duration");
                }
                Ok(Some(Window {
                    from_ms: baseline.from_ms,
                    to_ms: baseline.to_ms,
                }))
            }
            (None, None, Some(_)) if arm.build.len() == 1 => Ok(window),
            _ => Err("compare requires an exact baseline range or two exact builds"),
        }
    }

    fn resolve_step(&self, window: Option<Window>) -> Result<Option<i64>, &'static str> {
        if self.kind != Kind::Series {
            return Ok(None);
        }
        let window = window.ok_or("series requires a window")?;
        let duration = window.to_ms - window.from_ms;
        let default = ((duration + 11_999) / 12_000).max(1) * 1_000;
        let step = self.step_ms.unwrap_or(default);
        if !(1_000..=MAX_WINDOW_MS).contains(&step)
            || duration > step.saturating_mul(MAX_POINTS as i64)
        {
            return Err("narrow the window or use a step with at most 48 points");
        }
        Ok(Some(step))
    }

    fn unavailable_filter(&self, population: Population) -> Option<&'static str> {
        if self.clock == Some(Clock::Source) {
            return Some("source_clock_range_unavailable");
        }
        if self.connection_id.is_some()
            || self.turn_id.is_some()
            || self.client_kind.is_some()
            || self
                .source_revision
                .as_deref()
                .is_some_and(|revision| revision != "1")
        {
            return Some("scope_not_retained");
        }
        if self.session_id.is_some()
            && !matches!(self.kind, Kind::Trace | Kind::Around | Kind::Find)
        {
            return Some("unsupported_session_aggregate");
        }
        if self.group_by.as_deref().is_some_and(|group| {
            !matches!(
                (population, group),
                (Population::FrontendLatency, "cohort") | (Population::Sqlite, "pool,fingerprint")
            )
        }) {
            return Some("unsupported_grouping");
        }
        if self.role.is_some() && !matches!(self.kind, Kind::Trace | Kind::Around) {
            return Some("unsupported_role_selector");
        }
        if (population == Population::Sqlite
            || self.signal_class == Some(SignalClass::Incident)
            || matches!(self.kind, Kind::Trace | Kind::Around))
            && [
                self.build.as_ref(),
                self.engine.as_ref(),
                self.surface.as_ref(),
                self.platform.as_ref(),
            ]
            .iter()
            .any(|v| v.is_some())
        {
            return Some("unsupported_cohort_selector");
        }
        None
    }
}
