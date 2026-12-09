//! Content-free Clio projections for the operator HTTP and MCP read surfaces.
//! Time windows use the local store's observation clock, like the daily Clio
//! report. Neither the projections nor the caches are persisted.
use crate::core::Hub;
use crate::logs::storage::{Entry, Query, SqliteStore, StoreSummary};
use crate::observability::{Observability, redact_message};
use crate::otlp::performance_evidence::{
    CoverageCounts, DeliveryCoverage, Histogram, Labels, Point, Population, operation, parse_point,
};
use crate::store::Store;
use crate::ui_logs::{self, UiAnomalyFilter, UiAnomalyLevel, UiDomain, UiLogWriter};
use anyhow::Result;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};
use tokio::sync::watch;

const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 24 * HOUR_MS;
const SCAN_TIME: Duration = Duration::from_millis(1500);
const OP_DAY_RECORDS: usize = 8192;
const WINDOW_POINTS: usize = 65_536;
const HOUR_CACHE_ENTRIES: usize = 256;
const OVERVIEW_ENTRIES: usize = 16;
const TTL: Duration = Duration::from_secs(10);
const REFRESH_INTERVAL: Duration = Duration::from_secs(3);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Window {
    #[serde(rename = "1h")]
    Hour,
    #[default]
    #[serde(rename = "24h")]
    Day,
    #[serde(rename = "7d")]
    Week,
}

impl Window {
    pub fn start(self, now: i64) -> i64 {
        now.saturating_sub(match self {
            Self::Hour => HOUR_MS,
            Self::Day => DAY_MS,
            Self::Week => 7 * DAY_MS,
        })
        .max(0)
    }

    fn trend_width(self) -> i64 {
        match self {
            Self::Hour => HOUR_MS / 12,
            Self::Day => 2 * HOUR_MS,
            Self::Week => DAY_MS,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SurfaceFilter {
    #[default]
    All,
    Desktop,
    Mobile,
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineFilter {
    #[default]
    All,
    Blink,
    Webkit,
    Gecko,
    Other,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct OverviewQuery {
    pub window: Window,
    pub surface: SurfaceFilter,
    pub engine: EngineFilter,
    pub include_trends: bool,
    pub refresh: bool,
}

impl OverviewQuery {
    fn matches(&self, labels: &Labels) -> bool {
        let surface = match self.surface {
            SurfaceFilter::All => None,
            SurfaceFilter::Desktop => Some("desktop"),
            SurfaceFilter::Mobile => Some("mobile"),
        };
        let engine = match self.engine {
            EngineFilter::All => None,
            EngineFilter::Blink => Some("blink"),
            EngineFilter::Webkit => Some("webkit"),
            EngineFilter::Gecko => Some("gecko"),
            EngineFilter::Other => Some("other"),
        };
        surface.is_none_or(|value| labels.surface == value)
            && engine.is_none_or(|value| labels.engine == value)
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct UiAnomaliesQuery {
    pub window: Window,
    pub domain: Option<UiDomain>,
    pub code: Option<String>,
    pub level: Option<UiAnomalyLevel>,
    pub trace_id: Option<String>,
    pub limit: usize,
}

impl Default for UiAnomaliesQuery {
    fn default() -> Self {
        Self {
            window: Window::Day,
            domain: None,
            code: None,
            level: None,
            trace_id: None,
            limit: 30,
        }
    }
}

impl UiAnomaliesQuery {
    pub fn filter(&self) -> UiAnomalyFilter {
        UiAnomalyFilter {
            domain: self.domain,
            code: self.code.clone(),
            level: self.level,
            trace_id: self.trace_id.clone(),
            limit: self.limit,
        }
    }
}

/// Constructed only from the authenticated handler identity. Product Owners
/// are still product principals, not admin-cookie identities.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PrincipalScope {
    All,
    Product(String),
}

impl PrincipalScope {
    fn owner(&self) -> Option<&str> {
        match self {
            Self::All => None,
            Self::Product(owner) => Some(owner),
        }
    }
}

#[derive(Clone, Debug, Default)]
struct Evidence {
    points: Vec<Point>,
    common_issues: BTreeSet<String>,
    operation_issues: BTreeMap<&'static str, BTreeSet<String>>,
    truncated: bool,
}

impl Evidence {
    fn issue(&mut self, issue: &str) {
        self.common_issues.insert(issue.into());
        self.truncated = true;
    }

    fn add(&mut self, entry: Entry, op: &'static str) {
        match parse_point(
            entry.observed_ms,
            &entry.attributes,
            &entry.event,
            op,
            entry.metric.as_ref().unwrap_or(&Value::Null),
        ) {
            Ok(point) => self.points.push(point),
            Err(issue) => {
                self.operation_issues
                    .entry(op)
                    .or_default()
                    .insert(issue.into());
            }
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct Slice {
    from: i64,
    to: i64,
    closed: bool,
}

fn slices(window: Window, from: i64, to: i64) -> Vec<Slice> {
    let end = to.saturating_add(1); // SQL query upper edge is exclusive.
    if window == Window::Hour {
        return vec![Slice {
            from,
            to: end,
            closed: false,
        }];
    }
    let mut cursor = from;
    let mut slices = Vec::new();
    while cursor < end {
        let next = ((cursor / HOUR_MS + 1) * HOUR_MS).min(end);
        // An hour is closed only AFTER the clock leaves it.
        slices.push(Slice {
            from: cursor,
            to: next,
            closed: cursor % HOUR_MS == 0 && next - cursor == HOUR_MS && next <= to,
        });
        cursor = next;
    }
    slices.reverse();
    slices
}

#[derive(Default)]
struct HourCache {
    entries: VecDeque<(i64, Arc<Evidence>)>,
    generation: Option<(String, u64, u64)>,
    last_now: i64,
    point_count: usize,
}

impl HourCache {
    fn prepare(&mut self, summary: &StoreSummary, now: i64) {
        let generation = (
            summary.store_id.clone(),
            summary.expired_records,
            summary.capacity_evicted_segments,
        );
        if self.generation.as_ref() != Some(&generation) || now < self.last_now {
            self.entries.clear();
            self.point_count = 0;
        }
        self.generation = Some(generation);
        self.last_now = now;
    }
    fn get(&mut self, hour: i64) -> Option<Arc<Evidence>> {
        let index = self.entries.iter().position(|(at, _)| *at == hour)?;
        let entry = self.entries.remove(index)?;
        let evidence = Arc::clone(&entry.1);
        self.entries.push_back(entry);
        Some(evidence)
    }
    fn put(&mut self, hour: i64, evidence: Arc<Evidence>) {
        if evidence.truncated || evidence.points.len() > WINDOW_POINTS {
            return;
        }
        while self.entries.len() >= HOUR_CACHE_ENTRIES
            || self.point_count + evidence.points.len() > WINDOW_POINTS
        {
            if let Some((_, old)) = self.entries.pop_front() {
                self.point_count -= old.points.len();
            }
        }
        self.point_count += evidence.points.len();
        self.entries.push_back((hour, evidence));
    }
}

fn local_issue(issue: &str) -> Option<&'static str> {
    Some(match issue {
        // Each subquery sees the store-wide oldest timestamp. Evaluate this
        // once against the actual rolling window, not every slice.
        "requested_window_precedes_retained_evidence" => return None,
        "query_budget_exhausted" => "query_budget_exhausted",
        "writer_health_inventory_truncated" => "writer_health_inventory_truncated",
        "writer_history_compacted" => "writer_history_compacted",
        _ => "local_evidence_incomplete",
    })
}

fn page_query(from: i64, to: i64) -> Query {
    Query {
        from_ms: from,
        to_ms: to,
        limit: 128,
        id: None,
        session: None,
        machine: None,
        environment: None,
        trace_id: None,
        event: None,
        service: Some("cowboy-web".into()),
        signal: Some("metrics".into()),
        min_severity: 0,
        contains: None,
        after: None,
        include_protobuf: false,
    }
}

/// Read contiguous missing slices together, at most one UTC day per scan.
/// The cap is per operation/day, even when a day is split across cached and
/// live slices. Partial or truncated scans cannot populate the hour cache.
fn read_slices(store: &SqliteStore, slices: &[Slice]) -> Result<Vec<Evidence>> {
    let mut evidence = vec![Evidence::default(); slices.len()];
    let mut common = Evidence::default();
    let mut query = page_query(slices.last().unwrap().from, slices[0].to);
    let until = Instant::now() + SCAN_TIME;
    let mut counts = BTreeMap::<&str, usize>::new();
    let mut total = 0;
    loop {
        let remaining = until.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            common.issue("query_budget_exhausted");
            break;
        }
        let page = store.query_with_deadline(&query, remaining)?;
        for issue in &page.coverage.issues {
            if let Some(issue) = local_issue(issue) {
                common.issue(issue);
            }
        }
        for entry in page.items {
            total += 1;
            let Some(op) = operation(&entry.event) else {
                continue;
            };
            let count = counts.entry(op).or_default();
            *count += 1;
            if *count > OP_DAY_RECORDS {
                common
                    .operation_issues
                    .entry(op)
                    .or_default()
                    .insert("operation_record_budget_exhausted".into());
                common.truncated = true;
                continue;
            }
            if let Some(index) = slices
                .iter()
                .position(|slice| entry.observed_ms >= slice.from && entry.observed_ms < slice.to)
            {
                evidence[index].add(entry, op);
            }
        }
        if common.common_issues.contains("query_budget_exhausted")
            || (total >= 6 * OP_DAY_RECORDS && page.next_cursor.is_some())
        {
            common.issue("query_budget_exhausted");
            break;
        }
        match page.next_cursor {
            Some(cursor) if page.coverage.truncated && query.after.as_ref() != Some(&cursor) => {
                query.after = Some(cursor)
            }
            None if !page.coverage.truncated => break,
            _ => {
                common.issue("incomplete_pagination");
                break;
            }
        }
    }
    for slice in &mut evidence {
        slice.truncated |= common.truncated;
        slice.common_issues.extend(common.common_issues.clone());
        for (op, issues) in &common.operation_issues {
            slice
                .operation_issues
                .entry(op)
                .or_default()
                .extend(issues.clone());
        }
    }
    Ok(evidence)
}

fn window_evidence(
    store: &SqliteStore,
    cache: &mut HourCache,
    window: Window,
    from: i64,
    to: i64,
) -> Result<Vec<Arc<Evidence>>> {
    let slices = slices(window, from, to);
    let mut results: Vec<Option<Arc<Evidence>>> = slices
        .iter()
        .map(|slice| slice.closed.then(|| cache.get(slice.from)).flatten())
        .collect();
    let mut index = 0;
    let mut points = 0;
    while index < slices.len() {
        if points >= WINDOW_POINTS {
            let mut incomplete = Evidence::default();
            incomplete.issue("window_record_budget_exhausted");
            results.truncate(index);
            results.push(Some(Arc::new(incomplete)));
            break;
        }
        if let Some(evidence) = &results[index] {
            points += evidence.points.len();
            index += 1;
            continue;
        }
        let mut end = index + 1;
        // A 1h window is direct; for longer windows partial leading and active
        // hours are always live independently of any adjacent cached hours.
        if slices[index].closed {
            while end < slices.len()
                && results[end].is_none()
                && slices[end].closed
                && slices[end].from / DAY_MS == slices[index].from / DAY_MS
            {
                end += 1;
            }
        }
        for (offset, evidence) in read_slices(store, &slices[index..end])?
            .into_iter()
            .enumerate()
        {
            let slot = index + offset;
            let evidence = Arc::new(evidence);
            if slices[slot].closed {
                cache.put(slices[slot].from, Arc::clone(&evidence));
            }
            points += evidence.points.len();
            results[slot] = Some(evidence);
        }
        index = end;
    }
    Ok(results.into_iter().flatten().collect())
}

struct Group {
    histogram: Histogram,
    trend: BTreeMap<i64, Histogram>,
}

#[derive(Default)]
struct OperationRollup {
    groups: BTreeMap<Labels, Group>,
    deliveries: BTreeMap<Population, DeliveryCoverage>,
    issues: BTreeSet<String>,
}

impl OperationRollup {
    fn add(&mut self, point: &Point, bucket: i64) {
        let labels = &point.labels;
        if let Some(delivery) = &point.delivery
            && !self.deliveries.entry(labels.population()).or_default().add(
                delivery,
                labels,
                &point.histogram,
            )
        {
            return;
        }
        if labels.milestone == "coverage" {
            return;
        }
        let empty = || Histogram {
            modern: point.histogram.modern,
            buckets: vec![0; point.histogram.buckets.len()],
        };
        let group = self.groups.entry(labels.clone()).or_insert_with(|| Group {
            histogram: empty(),
            trend: BTreeMap::new(),
        });
        if !group.histogram.add(&point.histogram) {
            self.issues.insert("incompatible_histogram".into());
            return;
        }
        group
            .trend
            .entry(bucket)
            .or_insert_with(empty)
            .add(&point.histogram);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum CoverageStatus {
    Valid,
    Incomplete,
    NoData,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum BudgetStatus {
    Pass,
    Warn,
    Breach,
    InsufficientSamples,
    Incomplete,
    Observed,
}

#[derive(Deserialize)]
struct BudgetContract {
    production: ProductionBudgets,
}
#[derive(Deserialize)]
struct ProductionBudgets {
    min_samples: u64,
    min_delivery_ratio: f64,
    duration_slos: Vec<DurationBudget>,
}
#[derive(Deserialize)]
struct DurationBudget {
    id: String,
    operation: String,
    milestone: String,
    source: String,
    pass_p95_ms: f64,
    warn_p95_ms: Option<f64>,
    breach_p95_ms: Option<f64>,
    recurring_over_ms: Option<f64>,
    recurring_count: Option<u64>,
}

static BUDGETS: LazyLock<ProductionBudgets> = LazyLock::new(|| {
    serde_json::from_str::<BudgetContract>(include_str!(
        "../contracts/frontend-performance-budgets.json"
    ))
    .expect("validated frontend performance budget contract")
    .production
});

fn budget(labels: &Labels) -> Option<&'static DurationBudget> {
    if labels.outcome != "completed"
        || labels.surface != "desktop"
        || labels.engine != "blink"
        || !matches!(labels.platform, "web" | "macos")
    {
        return None;
    }
    BUDGETS.duration_slos.iter().find(|budget| {
        budget.operation == labels.operation
            && budget.milestone == labels.milestone
            && budget.source == labels.source
    })
}

#[derive(Clone, Debug, Serialize)]
struct SloRow {
    #[serde(flatten)]
    labels: Labels,
    sample_count: u64,
    delivery_ratio: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    delivery: Option<CoverageCounts>,
    coverage_status: CoverageStatus,
    budget_status: BudgetStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    budget_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    budget_target_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    budget_breach_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    over_budget_samples: Option<u64>,
    p50_upper_ms: Option<f64>,
    p95_upper_ms: Option<f64>,
    p99_upper_ms: Option<f64>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    p95_overflow: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    trend: Option<Vec<(i64, u64, Option<f64>)>>,
}

fn budget_verdict(
    budget: Option<&DurationBudget>,
    histogram: &Histogram,
    coverage: CoverageStatus,
) -> BudgetStatus {
    let Some(budget) = budget else {
        return BudgetStatus::Observed;
    };
    if coverage != CoverageStatus::Valid {
        return BudgetStatus::Incomplete;
    }
    if histogram.count() < BUDGETS.min_samples {
        return BudgetStatus::InsufficientSamples;
    }
    let p95 = histogram.percentile(95).unwrap_or(f64::INFINITY);
    let over = budget
        .recurring_over_ms
        .map_or(0, |edge| histogram.count_over(edge));
    if budget.breach_p95_ms.is_some_and(|edge| p95 > edge)
        || budget.recurring_count.is_some_and(|count| over >= count)
    {
        BudgetStatus::Breach
    } else if p95 > budget.pass_p95_ms
        || budget.warn_p95_ms.is_some_and(|edge| p95 > edge)
        || over > 0
    {
        BudgetStatus::Warn
    } else {
        BudgetStatus::Pass
    }
}

fn row_from_group(
    labels: Labels,
    group: Group,
    counts: Option<&CoverageCounts>,
    complete: bool,
    window: Window,
    from: i64,
) -> SloRow {
    let ratio = counts.and_then(CoverageCounts::ratio);
    let coverage_status =
        if complete && ratio.is_some_and(|value| value >= BUDGETS.min_delivery_ratio) {
            CoverageStatus::Valid
        } else {
            CoverageStatus::Incomplete
        };
    let sample_count = group.histogram.count();
    let reliable = coverage_status == CoverageStatus::Valid && sample_count >= BUDGETS.min_samples;
    let percentile = |rank| reliable.then(|| group.histogram.percentile(rank)).flatten();
    let budget = budget(&labels);
    let points = match window {
        Window::Hour | Window::Day => 12,
        Window::Week => 7,
    };
    let trend = (0..points)
        .map(|index| {
            let start = from + index * window.trend_width();
            let Some(histogram) = group.trend.get(&start) else {
                return (start, 0, None);
            };
            let count = histogram.count();
            let p95 = (complete
                && coverage_status == CoverageStatus::Valid
                && count >= BUDGETS.min_samples)
                .then(|| histogram.percentile(95))
                .flatten();
            (start, count, p95)
        })
        .collect();
    SloRow {
        labels,
        sample_count,
        delivery_ratio: ratio,
        delivery: counts.cloned(),
        coverage_status,
        budget_status: budget_verdict(budget, &group.histogram, coverage_status),
        budget_id: budget.map(|b| b.id.clone()),
        budget_target_ms: budget.map(|b| b.pass_p95_ms),
        budget_breach_ms: budget.and_then(|b| b.breach_p95_ms),
        over_budget_samples: budget
            .and_then(|b| b.recurring_over_ms)
            .map(|edge| group.histogram.count_over(edge)),
        p50_upper_ms: percentile(50),
        p95_upper_ms: percentile(95),
        p99_upper_ms: percentile(99),
        p95_overflow: reliable && percentile(95).is_none(),
        trend: Some(trend),
    }
}

#[derive(Default)]
struct Performance {
    rows: Vec<SloRow>,
    issues: BTreeSet<String>,
    truncated: bool,
    omitted_rows: usize,
}

fn rollup_operation(
    op: OperationRollup,
    common_issues: &BTreeSet<String>,
    result: &mut Performance,
    window: Window,
    from: i64,
) {
    let mut issues = op.issues;
    let delivery: BTreeMap<_, _> = op
        .deliveries
        .into_iter()
        .map(|(key, state)| {
            let summary = state.summarize();
            if summary.is_none() {
                issues.insert("inconsistent_delivery".into());
            }
            (key, summary)
        })
        .collect();
    let mut groups: Vec<_> = op.groups.into_iter().collect();
    groups.sort_by(|(a, _), (b, _)| b.build_rank().cmp(&a.build_rank()).then_with(|| a.cmp(b)));
    let original = groups.len();
    let mut builds = BTreeSet::new();
    groups.retain(|(labels, _)| {
        if builds.len() >= 8 && !builds.contains(&labels.build) {
            return false;
        }
        builds.insert(labels.build.clone());
        true
    });
    if groups.len() > 512 {
        issues.insert("group_budget_exhausted".into());
        result.truncated = true;
        groups.truncate(512);
    }
    result.omitted_rows += original - groups.len();
    let complete = issues.is_empty() && common_issues.is_empty();
    result.issues.extend(issues);
    for (labels, group) in groups {
        let counts = delivery.get(&labels.population()).and_then(Option::as_ref);
        result.rows.push(row_from_group(
            labels, group, counts, complete, window, from,
        ));
    }
}

fn aggregate(
    evidence: &[Arc<Evidence>],
    window: Window,
    from: i64,
    to: i64,
    mut common: BTreeSet<String>,
) -> Performance {
    let mut operations = BTreeMap::<&str, OperationRollup>::new();
    let mut per_day = BTreeMap::<(&str, i64), usize>::new();
    let mut result = Performance::default();
    let mut total = 0;
    for slice in evidence {
        common.extend(slice.common_issues.clone());
        result.truncated |= slice.truncated;
        for (operation, issues) in &slice.operation_issues {
            operations
                .entry(operation)
                .or_default()
                .issues
                .extend(issues.clone());
        }
        for point in &slice.points {
            if point.at < from || point.at > to {
                continue;
            }
            let op = operations.entry(point.labels.operation).or_default();
            let count = per_day
                .entry((point.labels.operation, point.at / DAY_MS))
                .or_default();
            *count += 1;
            total += 1;
            if total > WINDOW_POINTS {
                common.insert("window_record_budget_exhausted".into());
                result.truncated = true;
                continue;
            }
            if *count > OP_DAY_RECORDS {
                op.issues.insert("operation_record_budget_exhausted".into());
                result.truncated = true;
                continue;
            }
            // The right edge is inclusive. Assign an exact right-edge sample
            // to the last bucket rather than adding an extra trend bucket.
            let bucket = from
                + ((point.at.min(to - 1) - from) / window.trend_width()) * window.trend_width();
            op.add(point, bucket);
        }
    }
    result.issues = common.clone();
    for op in operations.into_values() {
        rollup_operation(op, &common, &mut result, window, from);
    }
    result.rows.sort_by(|a, b| {
        let priority = |row: &SloRow| match row.budget_status {
            BudgetStatus::Breach => 0,
            BudgetStatus::Warn => 1,
            BudgetStatus::Pass => 2,
            BudgetStatus::Incomplete | BudgetStatus::InsufficientSamples => 3,
            BudgetStatus::Observed => 4,
        };
        priority(a)
            .cmp(&priority(b))
            .then_with(|| b.labels.build_rank().cmp(&a.labels.build_rank()))
            .then_with(|| a.labels.cmp(&b.labels))
    });
    result
}

fn read_performance(
    store: &SqliteStore,
    hours: &Mutex<HourCache>,
    window: Window,
    from: i64,
    now: i64,
) -> Result<(Performance, StoreSummary)> {
    let mut cache = hours.lock();
    let before = store.summary()?;
    cache.prepare(&before, now);
    let evidence = window_evidence(store, &mut cache, window, from, now)?;
    let after = store.summary()?;
    let mut issues = BTreeSet::new();
    if after.oldest_record_ms.is_none_or(|oldest| oldest > from) {
        issues.insert("requested_window_precedes_retained_evidence".into());
    }
    if before.store_id != after.store_id
        || before.expired_records != after.expired_records
        || before.capacity_evicted_segments != after.capacity_evicted_segments
    {
        issues.insert("retention_changed_during_scan".into());
        cache.prepare(&after, now);
    }
    drop(cache);
    let mut performance = aggregate(&evidence, window, from, now, issues);
    performance.truncated |= performance.issues.contains("retention_changed_during_scan");
    Ok((performance, after))
}

#[derive(Clone)]
pub struct OverviewSources {
    pub frontend_performance_store: Option<SqliteStore>,
    pub logs_dir: Option<PathBuf>,
    pub ui_logs: UiLogWriter,
    pub observability: Observability,
    pub store: Option<Store>,
    pub hub: Hub,
    pub pilot_scope: String,
}

struct OverviewData {
    window: Window,
    from_ms: i64,
    to_ms: i64,
    performance: Performance,
    anomaly_rollups: Vec<ui_logs::UiAnomalyRollup>,
    omitted_anomaly_rollups: usize,
    ui_coverage: Value,
    runtime_incidents: Vec<Value>,
    storage: Value,
    sqlite: Value,
    pilot: Value,
    cacheable: bool,
}

fn sqlite_health(summary: Option<StoreSummary>, counters: Value, from: i64) -> Value {
    match summary {
        Some(summary) => json!({
            "available": true, "bytes_used": summary.bytes_used, "segment_count": summary.segment_count,
            "policy": summary.policy, "oldest_record_ms": summary.oldest_record_ms,
            "retention_limited": summary.oldest_record_ms.is_some_and(|at| at > from),
            "degraded_layout": false, "evictions": summary.capacity_evicted_segments,
            "expired_records": summary.expired_records, "maintained_ms": summary.maintained_ms, "health": counters,
        }),
        None => json!({"available":false, "health":counters}),
    }
}

fn ui_health(writer: &UiLogWriter, report: &ui_logs::UiAnomalyReport) -> Value {
    let health = writer.health();
    json!({
        "available": writer.dir().is_some(), "bytes_used": report.bytes_used,
        "segment_count": report.segment_count, "policy":writer.policy(),
        "oldest_record_ms":report.oldest_record_ms, "degraded_layout":report.degraded_layout,
        "retention_limited":report.retention_limited,
        "evictions": health.evicted_segments(),
        "eviction_observation_failures": health.eviction_observation_failures(),
        "health":{
            "accepted":health.accepted_batches(), "accepted_events":health.accepted_events(),
            "refused":health.refused_batches(), "dropped":health.dropped_batches(), "errors":health.write_failures(),
            "maintenance_runs":health.maintenance_runs(), "maintenance_failures":health.maintenance_failures()
        }
    })
}

fn read_ui(
    writer: &UiLogWriter,
    scope: &PrincipalScope,
    from: i64,
    now: i64,
    filter: &UiAnomalyFilter,
) -> Result<ui_logs::UiAnomalyReport> {
    if let Some(dir) = writer.dir() {
        return ui_logs::read_anomalies(dir, from, now, scope.owner(), filter);
    }
    let mut report = ui_logs::UiAnomalyReport {
        truncated: true,
        ..Default::default()
    };
    report.issues.insert("ui_logs_unavailable");
    Ok(report)
}

fn runtime_memory() -> Value {
    let status = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    let bytes = |label: &str| {
        status.lines().find_map(|line| {
            line.strip_prefix(label)?
                .split_whitespace()
                .next()?
                .parse::<u64>()
                .ok()
                .map(|kb| kb.saturating_mul(1024))
        })
    };
    let cgroup = crate::memory_observability::own_cgroup_memory();
    json!({"daemon_rss_bytes":bytes("VmRSS:"), "daemon_rss_peak_bytes":bytes("VmHWM:"),
        "cgroup_memory_bytes":cgroup.map(|m|m.current_bytes), "cgroup_memory_peak_bytes":cgroup.map(|m|m.peak_bytes)})
}

fn blocking_overview(
    sources: &OverviewSources,
    scope: &PrincipalScope,
    hours: &Mutex<HourCache>,
    window: Window,
    now: i64,
) -> Result<OverviewData> {
    let from = window.start(now);
    let (performance, summary) = match &sources.frontend_performance_store {
        Some(store) => {
            let (performance, summary) = read_performance(store, hours, window, from, now)?;
            (performance, Some(summary))
        }
        None => (
            Performance {
                issues: BTreeSet::from(["frontend_performance_unavailable".into()]),
                ..Default::default()
            },
            None,
        ),
    };
    let controller = sources
        .logs_dir
        .as_ref()
        .filter(|dir| dir.join("store.json").is_file())
        .map(|dir| SqliteStore::open(dir.clone(), false).and_then(|store| store.summary()))
        .transpose()?;
    let sqlite = sources
        .logs_dir
        .as_ref()
        .filter(|dir| dir.join("store.json").is_file())
        .map(|dir| {
            SqliteStore::open(dir.clone(), false)
                .and_then(|store| crate::logs::sqlite_metrics::overview(&store, from, now))
        })
        .map(|value| value.unwrap_or_else(|_| json!({"available":false,"reason":"SQLite contention evidence unavailable; retry the local logs query"})))
        .unwrap_or_else(|| json!({"available":false,"reason":"Controller local logs unavailable"}));
    let ui = read_ui(
        &sources.ui_logs,
        scope,
        from,
        now,
        &UiAnomalyFilter::default(),
    )?;
    let health = sources.observability.health();
    let storage = json!({
        "frontend_performance":sqlite_health(summary, health.frontend_performance_health(), from),
        "ui_logs":ui_health(&sources.ui_logs, &ui),
        "controller_logs":sqlite_health(controller, health.controller_logs_health(), from),
        "runtime":runtime_memory(),
    });
    let ui_coverage = json!({"oldest_record_ms":ui.oldest_record_ms, "retention_limited":ui.retention_limited,
        "degraded_layout":ui.degraded_layout,"truncated":ui.truncated,"issues":ui.issues});
    let cacheable = !performance.truncated && !ui.truncated;
    Ok(OverviewData {
        window,
        from_ms: from,
        to_ms: now,
        performance,
        anomaly_rollups: ui.rollups,
        omitted_anomaly_rollups: ui.omitted_rollups,
        ui_coverage,
        runtime_incidents: Vec::new(),
        storage,
        sqlite,
        pilot: json!({"enabled":sources.pilot_scope == "desktop-blink", "scope":sources.pilot_scope}),
        cacheable,
    })
}

fn brief(value: &str, max: usize) -> String {
    redact_message(value).chars().take(max).collect()
}

async fn attach_runtime(
    data: &mut OverviewData,
    sources: &OverviewSources,
    scope: &PrincipalScope,
) -> Result<()> {
    let Some(store) = &sources.store else {
        data.storage["runtime"]["db_bytes"] = Value::Null;
        return Ok(());
    };
    let (bytes, _, _) = store.observed_storage_metrics().await?;
    data.storage["runtime"]["db_bytes"] = bytes.into();
    // Existing incident ledger is bounded. Only project content-free fields;
    // for a product account, require exact ownership of the incident session.
    // Unattributed incidents remain admin-only in this scoped read.
    let incidents = store.runtime_incidents(200).await?;
    for incident in incidents.into_iter().filter(|incident| {
        incident.occurred_at_ms >= data.from_ms && incident.occurred_at_ms <= data.to_ms
    }) {
        if scope.owner().is_some_and(|owner| {
            incident
                .session_id
                .as_deref()
                .and_then(|id| sources.hub.session_info(id))
                .is_none_or(|info| info.meta.owner_user_id.as_deref() != Some(owner))
        }) {
            continue;
        }
        data.runtime_incidents.push(json!({
            "occurred_at_ms":incident.occurred_at_ms, "classification":brief(&incident.classification,64),
            "severity":brief(&incident.severity,16), "state":brief(&incident.state,32),
            "summary":brief(&incident.summary,96),
            "session_id":incident.session_id.as_deref().map(|v|brief(v,64)),
            "trace_id":incident.trace_id.as_deref().map(|v|brief(v,64)),
        }));
        if data.runtime_incidents.len() == 10 {
            break;
        }
    }
    Ok(())
}

impl OverviewData {
    fn view(&self, query: &OverviewQuery) -> Value {
        let mut rows: Vec<_> = self
            .performance
            .rows
            .iter()
            .filter(|row| query.matches(&row.labels))
            .cloned()
            .collect();
        let coverage_status = if rows.is_empty() {
            CoverageStatus::NoData
        } else if self.performance.issues.is_empty()
            && rows
                .iter()
                .all(|row| row.coverage_status == CoverageStatus::Valid)
        {
            CoverageStatus::Valid
        } else {
            CoverageStatus::Incomplete
        };
        let omitted = rows.len().saturating_sub(24) + self.performance.omitted_rows;
        rows.truncate(24);
        if !query.include_trends {
            for row in &mut rows {
                row.trend = None;
            }
        }
        let mut report = json!({
            "schema":"cowboy.observability.overview/v1", "window":self.window,
            "from_ms":self.from_ms, "to_ms":self.to_ms, "pilot":self.pilot, "storage":self.storage, "sqlite":self.sqlite,
            "coverage_status":coverage_status, "local_query_complete":self.performance.issues.is_empty(),
            "unobserved_page_tail":"unknown", "slo_rows":rows, "omitted_slo_rows":omitted,
            "anomaly_rollups":self.anomaly_rollups, "omitted_anomaly_rollups":self.omitted_anomaly_rollups,
            "ui_anomalies":self.ui_coverage, "runtime_incidents":self.runtime_incidents,
            "truncated":self.performance.truncated || self.ui_coverage["truncated"] == true,
            "issues":self.performance.issues,
        });
        fit_overview(&mut report, query.include_trends);
        report
    }
}

fn fit_overview(report: &mut Value, trends: bool) {
    let cap = if trends { 24 * 1024 } else { 10 * 1024 };
    // All three arrays are priority ordered, with their least important row at
    // the end. Preserve aggregate health and honest omission counts.
    while serde_json::to_vec(report).is_ok_and(|bytes| bytes.len() > cap) {
        let Some((array, omitted)) = [
            ("slo_rows", "omitted_slo_rows"),
            ("anomaly_rollups", "omitted_anomaly_rollups"),
            ("runtime_incidents", "omitted_runtime_incidents"),
        ]
        .into_iter()
        .filter(|(name, _)| {
            report[name]
                .as_array()
                .is_some_and(|array| !array.is_empty())
        })
        .max_by_key(|(name, _)| serde_json::to_vec(&report[name]).map_or(0, |bytes| bytes.len())) else {
            break;
        };
        report[array].as_array_mut().unwrap().pop();
        report[omitted] = (report[omitted].as_u64().unwrap_or(0) + 1).into();
        report["truncated"] = true.into();
        let issues = report["issues"].as_array_mut().unwrap();
        if !issues
            .iter()
            .any(|issue| issue == "response_budget_exhausted")
        {
            issues.push("response_budget_exhausted".into());
        }
    }
}

type FlightResult = std::result::Result<Arc<OverviewData>, &'static str>;
type Flight = watch::Receiver<Option<FlightResult>>;
type Key = (PrincipalScope, Window);

struct CacheEntry {
    key: Key,
    started: Option<Instant>,
    cached: Option<(Instant, Arc<OverviewData>)>,
    flight: Option<Flight>,
}

pub struct ObservabilityOverviewCache {
    entries: Mutex<VecDeque<CacheEntry>>,
    hours: Arc<Mutex<HourCache>>,
    // Bound independent scopes' disk readers too, not just identical requests.
    // The number of pending flights is bounded by OVERVIEW_ENTRIES.
    readers: Arc<tokio::sync::Semaphore>,
}

impl Default for ObservabilityOverviewCache {
    fn default() -> Self {
        Self::new()
    }
}

impl ObservabilityOverviewCache {
    pub fn new() -> Self {
        Self {
            entries: Mutex::default(),
            hours: Arc::default(),
            readers: Arc::new(tokio::sync::Semaphore::new(2)),
        }
    }

    pub async fn overview(
        self: &Arc<Self>,
        sources: OverviewSources,
        scope: PrincipalScope,
        query: OverviewQuery,
    ) -> Result<Value> {
        let key = (scope.clone(), query.window);
        let window = query.window;
        let cache = Arc::clone(self);
        let data = self
            .get(key, query.refresh, async move {
                let _permit = cache.readers.acquire().await?;
                let now = crate::logs::now_ms();
                let blocking_sources = sources.clone();
                let blocking_scope = scope.clone();
                let hours = Arc::clone(&cache.hours);
                let mut data = tokio::task::spawn_blocking(move || {
                    blocking_overview(&blocking_sources, &blocking_scope, &hours, window, now)
                })
                .await??;
                attach_runtime(&mut data, &sources, &scope).await?;
                Ok(data)
            })
            .await
            .map_err(anyhow::Error::msg)?;
        Ok(data.view(&query))
    }

    pub async fn ui_anomalies(
        &self,
        writer: UiLogWriter,
        scope: PrincipalScope,
        query: UiAnomaliesQuery,
    ) -> Result<Value> {
        let filter = query.filter();
        filter.validate()?;
        let permit = Arc::clone(&self.readers)
            .try_acquire_owned()
            .map_err(|_| anyhow::anyhow!("observability readers busy"))?;
        let now = crate::logs::now_ms();
        let from = query.window.start(now);
        let mut report = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            read_ui(&writer, &scope, from, now, &filter)
        })
        .await??;
        report.fit_response();
        let mut value = serde_json::to_value(report)?;
        value["schema"] = "cowboy.observability.ui-anomalies/v1".into();
        value["window"] = json!(query.window);
        value["from_ms"] = from.into();
        value["to_ms"] = now.into();
        Ok(value)
    }

    async fn get(
        self: &Arc<Self>,
        key: Key,
        refresh: bool,
        compute: impl Future<Output = Result<OverviewData>> + Send + 'static,
    ) -> FlightResult {
        let mut receiver = {
            let mut entries = self.entries.lock();
            let mut entry = if let Some(index) = entries.iter().position(|entry| entry.key == key) {
                entries.remove(index).unwrap()
            } else {
                if entries.len() == OVERVIEW_ENTRIES {
                    let Some(index) = entries.iter().position(|entry| entry.flight.is_none())
                    else {
                        return Err("observability readers busy");
                    };
                    entries.remove(index);
                }
                CacheEntry {
                    key: key.clone(),
                    started: None,
                    cached: None,
                    flight: None,
                }
            };
            if let Some(flight) = &entry.flight
                && flight.has_changed().is_ok()
            {
                let receiver = flight.clone();
                entries.push_back(entry);
                receiver
            } else if let Some((at, value)) = &entry.cached
                && at.elapsed() < TTL
                && (!refresh
                    || entry
                        .started
                        .is_some_and(|at| at.elapsed() < REFRESH_INTERVAL))
            {
                let result = Arc::clone(value);
                entry.flight = None;
                entries.push_back(entry);
                return Ok(result);
            } else if refresh
                && entry
                    .started
                    .is_some_and(|at| at.elapsed() < REFRESH_INTERVAL)
            {
                entries.push_back(entry);
                return Err("observability refresh rate limited");
            } else {
                let (sender, receiver) = watch::channel(None);
                entry.started = Some(Instant::now());
                entry.flight = Some(receiver.clone());
                entries.push_back(entry);
                let cache = Arc::clone(self);
                // This task owns the flight even when the originating HTTP
                // request is canceled. Waiters use the very same result.
                tokio::spawn(async move {
                    let result = match tokio::spawn(compute).await {
                        Ok(Ok(data)) => Ok(Arc::new(data)),
                        Ok(Err(_)) | Err(_) => Err("observability evidence unavailable"),
                    };
                    if let Some(entry) = cache
                        .entries
                        .lock()
                        .iter_mut()
                        .find(|entry| entry.key == key)
                    {
                        entry.cached = result
                            .as_ref()
                            .ok()
                            .filter(|data| data.cacheable)
                            .map(|data| (Instant::now(), Arc::clone(data)));
                        entry.flight = None;
                    }
                    sender.send_replace(Some(result));
                });
                receiver
            }
        };
        loop {
            if let Some(result) = receiver.borrow_and_update().as_ref() {
                return result.clone();
            }
            receiver
                .changed()
                .await
                .map_err(|_| "observability evidence unavailable")?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const GOLDEN: &str = include_str!("../contracts/frontend-performance-report.fixture.json");

    fn fixture() -> Value {
        serde_json::from_str(GOLDEN).unwrap()
    }

    fn fixture_points() -> Vec<Point> {
        fixture()["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| {
                let instrument = item["event"].as_str().unwrap();
                parse_point(
                    item["observed_ms"].as_i64().unwrap(),
                    &serde_json::from_value(item["attributes"].clone()).unwrap(),
                    instrument,
                    operation(instrument).unwrap(),
                    &item["metric"],
                )
                .unwrap()
            })
            .collect()
    }

    fn fixture_performance() -> (i64, i64, Performance) {
        let fixture = fixture();
        let from = fixture["from_ms"].as_i64().unwrap();
        let to = fixture["to_ms"].as_i64().unwrap();
        let points = fixture_points();
        // Assemble the same rolling slices as the disk reader, including
        // retries at a different UTC hour than their original observation.
        let evidence: Vec<_> = slices(Window::Day, from, to)
            .iter()
            .map(|slice| {
                Arc::new(Evidence {
                    points: points
                        .iter()
                        .filter(|p| p.at >= slice.from && p.at < slice.to)
                        .cloned()
                        .collect(),
                    ..Default::default()
                })
            })
            .collect();
        (
            from,
            to,
            aggregate(&evidence, Window::Day, from, to, BTreeSet::new()),
        )
    }

    #[test]
    fn golden_parity_with_frontend_performance_report() {
        let (_, _, performance) = fixture_performance();
        assert!(performance.issues.is_empty());
        let golden = fixture();
        let expected = golden["expected"].as_array().unwrap();
        assert_eq!(performance.rows.len(), expected.len());
        for expected in expected {
            let row = performance
                .rows
                .iter()
                .map(|row| serde_json::to_value(row).unwrap())
                .find(|row| {
                    [
                        "operation",
                        "milestone",
                        "platform",
                        "surface",
                        "engine",
                        "build",
                        "source",
                        "outcome",
                    ]
                    .iter()
                    .all(|key| row[key] == expected[key])
                })
                .expect("same closed grouping");
            for key in [
                "sample_count",
                "delivery_ratio",
                "p50_upper_ms",
                "p95_upper_ms",
            ] {
                if expected[key].is_number() {
                    assert_eq!(row[key].as_f64(), expected[key].as_f64(), "{key}: {row}");
                } else {
                    assert_eq!(row[key], expected[key], "{key}");
                }
            }
            assert_eq!(row["coverage_status"], "valid");
            let trend_count: u64 = row["trend"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| p[1].as_u64().unwrap())
                .sum();
            assert_eq!(trend_count, row["sample_count"].as_u64().unwrap());
            assert!(!row.to_string().contains("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
            if row["operation"] == "session.switch" && row["milestone"] == "first_screen"
                || row["milestone"] == "active"
            {
                assert_eq!(row["budget_status"], "breach");
            }
            if row["outcome"] == "timeout" || row["engine"] == "webkit" {
                assert_eq!(row["budget_status"], "observed");
            }
        }
    }

    fn retained_fixture_entry(row: &Value, at: i64) -> Entry {
        use opentelemetry_proto::tonic::common::v1::{AnyValue, KeyValue, any_value};
        use opentelemetry_proto::tonic::metrics::v1::HistogramDataPoint;
        let mut point: HistogramDataPoint =
            serde_json::from_value(row["metric"]["histogram"]["dataPoints"][0].clone()).unwrap();
        point.attributes = row["attributes"]
            .as_object()
            .unwrap()
            .iter()
            .map(|(key, value)| {
                let value = if let Some(value) = value.as_str() {
                    any_value::Value::StringValue(value.into())
                } else {
                    any_value::Value::IntValue(value.as_i64().unwrap())
                };
                KeyValue {
                    key: key.clone(),
                    value: Some(AnyValue { value: Some(value) }),
                    ..Default::default()
                }
            })
            .collect();
        Entry::legacy(&json!({
            "signal":"metrics",
            "resource":{"attributes":[{"key":"service.name","value":{"stringValue":"cowboy-web"}}]},
            "name":row["event"], "unit":"s",
            "point":{"histogram":point,"aggregation_temporality":1},
        }), at).unwrap()
    }

    #[test]
    fn sqlite_hour_cache_reads_live_edges_and_reuses_closed_hours() {
        let fixture = fixture();
        let from = fixture["from_ms"].as_i64().unwrap();
        let now = fixture["to_ms"].as_i64().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let store = SqliteStore::open(dir.path().join("performance"), true).unwrap();
        let rows = fixture["items"].as_array().unwrap();
        let mut entries: Vec<_> = rows
            .iter()
            .map(|row| retained_fixture_entry(row, row["observed_ms"].as_i64().unwrap()))
            .collect();
        entries.push(retained_fixture_entry(&rows[0], from - 1));
        store.append(&entries, now).unwrap();
        let cache = Mutex::new(HourCache::default());
        let (first, summary) = read_performance(&store, &cache, Window::Day, from, now).unwrap();
        assert!(first.issues.is_empty(), "{:?}", first.issues);
        assert_eq!(summary.oldest_record_ms, Some(from - 1));
        let closed = cache.lock().get(2 * HOUR_MS).unwrap();
        let first_screen = |performance: &Performance| {
            performance
                .rows
                .iter()
                .find(|row| row.labels.milestone == "first_screen" && row.labels.engine == "blink")
                .map(|row| row.sample_count)
                .unwrap()
        };
        assert_eq!(first_screen(&first), 42);
        // The original first-screen/end samples at the leading edge leave
        // the rolling window, a new sample arrives exactly on the right edge.
        let later = now + 2_000;
        let new: Vec<_> = ["end", "first_screen"]
            .into_iter()
            .map(|milestone| {
                let mut row = rows
                    .iter()
                    .find(|row| {
                        row["event"] == crate::otlp::SESSION_SWITCH_DURATION
                            && row["attributes"]["milestone"] == milestone
                            && row["attributes"]["sequence"] == 1
                            && row["attributes"]["page"] == "a".repeat(32)
                    })
                    .unwrap()
                    .clone();
                row["attributes"]["page"] = "e".repeat(32).into();
                retained_fixture_entry(&row, later)
            })
            .collect();
        store.append(&new, later).unwrap();
        let (second, _) =
            read_performance(&store, &cache, Window::Day, from + 2_000, later).unwrap();
        assert!(second.issues.is_empty(), "{:?}", second.issues);
        assert_eq!(first_screen(&second), 42); // 42 - 16 + 16
        assert!(Arc::ptr_eq(
            &closed,
            &cache.lock().get(2 * HOUR_MS).unwrap()
        ));
        let row = second
            .rows
            .iter()
            .find(|row| row.labels.milestone == "first_screen")
            .unwrap();
        assert_eq!(row.trend.as_ref().unwrap().last().unwrap().1, 16);
        assert_eq!(
            row.trend
                .as_ref()
                .unwrap()
                .iter()
                .map(|(_, count, _)| *count)
                .sum::<u64>(),
            42
        );
        // Rotation/retention counters are part of the cache identity.
        let mut summary = store.summary().unwrap();
        summary.capacity_evicted_segments += 1;
        cache.lock().prepare(&summary, later);
        assert!(cache.lock().entries.is_empty());
    }

    #[test]
    fn exact_hour_boundaries_and_live_edges_at_utc_day_rollover() {
        for window in [Window::Hour, Window::Day, Window::Week] {
            let now = 12 * DAY_MS + 123_456;
            let from = window.start(now);
            let ranges = slices(window, from, now);
            assert_eq!(ranges.last().unwrap().from, from);
            assert_eq!(ranges[0].to, now + 1);
            assert!(!ranges[0].closed && !ranges.last().unwrap().closed);
            for pair in ranges.windows(2) {
                assert_eq!(pair[0].from, pair[1].to);
            }
            assert_eq!(
                ranges
                    .iter()
                    .map(|slice| slice.to - slice.from)
                    .sum::<i64>(),
                now + 1 - from
            );
            assert!(
                ranges
                    .iter()
                    .filter(|slice| slice.closed)
                    .all(|slice| slice.from % HOUR_MS == 0 && slice.to - slice.from == HOUR_MS)
            );
        }
        let mut cache = HourCache::default();
        for hour in 0..300 {
            cache.put(hour * HOUR_MS, Arc::new(Evidence::default()));
        }
        assert_eq!(cache.entries.len(), 256);
        assert!(cache.get(0).is_none());
        assert!(cache.get(299 * HOUR_MS).is_some());
    }

    #[test]
    fn production_verdicts_are_coverage_sample_and_population_gated() {
        let point = fixture_points()
            .into_iter()
            .find(|point| point.labels.milestone == "first_screen")
            .unwrap();
        let budget = budget(&point.labels).unwrap();
        let histogram = |edge: f64, count: u64| {
            let mut buckets = vec![0; crate::otlp::PERFORMANCE_TEST_BOUNDS.len() + 1];
            let index = crate::otlp::PERFORMANCE_TEST_BOUNDS
                .iter()
                .position(|bound| *bound * 1000. == edge)
                .unwrap();
            buckets[index] = count;
            Histogram {
                modern: true,
                buckets,
            }
        };
        assert_eq!(
            budget_verdict(Some(budget), &histogram(100., 20), CoverageStatus::Valid),
            BudgetStatus::Pass
        );
        assert_eq!(
            budget_verdict(Some(budget), &histogram(150., 20), CoverageStatus::Valid),
            BudgetStatus::Warn
        );
        assert_eq!(
            budget_verdict(Some(budget), &histogram(200., 20), CoverageStatus::Valid),
            BudgetStatus::Breach
        );
        assert_eq!(
            budget_verdict(Some(budget), &histogram(100., 19), CoverageStatus::Valid),
            BudgetStatus::InsufficientSamples
        );
        assert_eq!(
            budget_verdict(
                Some(budget),
                &histogram(200., 20),
                CoverageStatus::Incomplete
            ),
            BudgetStatus::Incomplete
        );
        let mut other = point.labels.clone();
        other.outcome = "failed";
        assert!(super::budget(&other).is_none());
        other.outcome = "completed";
        other.engine = "webkit";
        assert!(super::budget(&other).is_none());
        other.engine = "blink";
        other.source = "network";
        assert!(super::budget(&other).is_none());
    }

    #[test]
    fn conflicting_retry_and_incomplete_window_suppress_percentiles() {
        let (_, to, _) = fixture_performance();
        let from = Window::Day.start(to);
        let mut points = fixture_points();
        let mut conflict = points
            .iter()
            .find(|p| p.labels.milestone == "first_screen")
            .unwrap()
            .clone();
        conflict.histogram.buckets[0] += 1;
        points.push(conflict);
        let performance = aggregate(
            &[Arc::new(Evidence {
                points,
                ..Default::default()
            })],
            Window::Day,
            from,
            to,
            BTreeSet::new(),
        );
        assert!(performance.issues.contains("inconsistent_delivery"));
        let slo = performance
            .rows
            .iter()
            .find(|row| row.labels.milestone == "first_screen")
            .unwrap();
        assert_eq!(slo.coverage_status, CoverageStatus::Incomplete);
        assert_eq!(slo.budget_status, BudgetStatus::Incomplete);
        assert_eq!(slo.p95_upper_ms, None);
    }

    fn cached_fixture() -> OverviewData {
        let (from, to, performance) = fixture_performance();
        OverviewData {
            window: Window::Day,
            from_ms: from,
            to_ms: to,
            performance,
            anomaly_rollups: vec![],
            omitted_anomaly_rollups: 0,
            ui_coverage: json!({}),
            runtime_incidents: vec![],
            storage: json!({}),
            sqlite: json!({}),
            pilot: json!({}),
            cacheable: true,
        }
    }

    #[tokio::test]
    async fn overview_cache_unfiltered_single_flight_refresh_scope_and_error_retry() {
        let cache = Arc::new(ObservabilityOverviewCache::new());
        let key = (PrincipalScope::Product("a".into()), Window::Day);
        let computations = Arc::new(AtomicUsize::new(0));
        let work = || {
            let computations = Arc::clone(&computations);
            async move {
                computations.fetch_add(1, Ordering::Relaxed);
                tokio::time::sleep(Duration::from_millis(10)).await;
                Ok(cached_fixture())
            }
        };
        let (a, b) = tokio::join!(
            cache.get(key.clone(), false, work()),
            cache.get(key.clone(), true, work())
        );
        let a = a.unwrap();
        assert!(Arc::ptr_eq(&a, &b.unwrap()));
        assert_eq!(computations.load(Ordering::Relaxed), 1);
        let blink = a.view(&OverviewQuery {
            engine: EngineFilter::Blink,
            ..Default::default()
        });
        let webkit = a.view(&OverviewQuery {
            engine: EngineFilter::Webkit,
            include_trends: true,
            ..Default::default()
        });
        assert_eq!(blink["slo_rows"].as_array().unwrap().len(), 5);
        assert!(blink["slo_rows"][0].get("trend").is_none());
        assert_eq!(webkit["slo_rows"].as_array().unwrap().len(), 1);
        assert!(webkit["slo_rows"][0]["trend"].is_array());
        assert!(Arc::ptr_eq(
            &a,
            &cache.get(key.clone(), true, work()).await.unwrap()
        ));
        assert_eq!(computations.load(Ordering::Relaxed), 1);
        cache.entries.lock().back_mut().unwrap().started = Some(Instant::now() - REFRESH_INTERVAL);
        assert!(!Arc::ptr_eq(
            &a,
            &cache.get(key.clone(), true, work()).await.unwrap()
        ));
        assert_eq!(computations.load(Ordering::Relaxed), 2);
        let other = (PrincipalScope::Product("b".into()), Window::Day);
        assert!(
            cache
                .get(other.clone(), false, async {
                    anyhow::bail!("fixture read failure")
                })
                .await
                .is_err()
        );
        assert!(cache.get(other, false, work()).await.is_ok());
        assert_eq!(computations.load(Ordering::Relaxed), 3);
        cache
            .entries
            .lock()
            .iter_mut()
            .find(|entry| entry.key == key)
            .unwrap()
            .cached
            .as_mut()
            .unwrap()
            .0 = Instant::now() - TTL;
        assert!(cache.get(key, false, work()).await.is_ok());
        assert_eq!(computations.load(Ordering::Relaxed), 4);
    }

    #[test]
    fn response_caps_and_query_enums_are_closed() {
        for query in [
            json!({"window":"30d"}),
            json!({"surface":"tablet"}),
            json!({"engine":"unknown"}),
            json!({"owner":"foreign"}),
        ] {
            assert!(serde_json::from_value::<OverviewQuery>(query).is_err());
        }
        let mut data = cached_fixture();
        let row = data.performance.rows[0].clone();
        data.performance.rows = vec![row; 100];
        let report = data.view(&OverviewQuery::default());
        assert!(serde_json::to_vec(&report).unwrap().len() <= 10 * 1024);
        assert!(report["slo_rows"].as_array().unwrap().len() <= 24);
        assert!(report["omitted_slo_rows"].as_u64().unwrap() >= 76);
        assert!(serde_json::from_value::<UiAnomaliesQuery>(json!({"domain":"other"})).is_err());
        assert!(serde_json::from_value::<UiAnomaliesQuery>(json!({"level":"info"})).is_err());
        assert!(
            serde_json::from_value::<UiAnomaliesQuery>(json!({"limit":51}))
                .unwrap()
                .filter()
                .validate()
                .is_err()
        );
    }
}
