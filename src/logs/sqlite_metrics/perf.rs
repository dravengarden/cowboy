//! Retained lock-attribution candidates and the existing pool observation
//! markers. Unsupported temporality stays out of the ranked population.
use super::pool_windows::PoolWindows;
use crate::analytical_query::{Stat, Window};
use crate::logs::data::{Entry, attr};
use crate::logs::storage::{
    SqliteStore,
    diagnostics::{ScanBudget, ScanCoverage, Selector, writer_has_gaps},
};
use opentelemetry_proto::tonic::{
    collector::metrics::v1::ExportMetricsServiceRequest,
    metrics::v1::{AggregationTemporality, metric::Data},
};
use prost::Message as _;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub(crate) const LOCK_METRICS: &[&str] =
    &["sqlite.lock.hold.duration", "sqlite.lock.wait.duration"];
const MAX_GROUPS: usize = 256;

#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct LockPointIdentity {
    pool: String,
    fingerprint: String,
    emitter: String,
    start_ns: u64,
    end_ns: u64,
}

#[derive(Default)]
struct LockDetail {
    groups: BTreeMap<(String, String), (u64, f64)>,
    received: BTreeMap<LockPointIdentity, (u64, u64)>,
    issues: BTreeSet<&'static str>,
}

pub(crate) struct SqliteEvidence {
    pub(crate) scan: ScanCoverage,
    pub(crate) rows: Vec<Value>,
    pub(crate) facts: Value,
    pub(crate) population_complete: bool,
}

pub(crate) fn read(
    store: &SqliteStore,
    window: Window,
    metric: &str,
    stat: Stat,
    budget: &mut ScanBudget,
) -> SqliteEvidence {
    let mut detail = LockDetail::default();
    let mut markers = Vec::new();
    let mut scan = store.scan_diagnostics(
        window.from_ms,
        window.to_ms.saturating_add(360_000),
        Selector::Sqlite,
        budget,
        |entry| {
            if entry.event == "db.client.connection.count" {
                markers.push(entry);
            } else if entry.event == metric && window.contains(entry.observed_ms) {
                detail.add(entry, window);
            } else if window.contains(entry.observed_ms)
                && matches!(
                    entry.event.as_str(),
                    "sqlite.outlier.dropped" | "sqlite.connection.unobserved"
                )
            {
                detail.issues.insert("sqlite_observation_loss");
            }
            true
        },
    );
    if writer_has_gaps(store, window.from_ms, budget) {
        scan.issues.insert("writer_evidence_incomplete");
    }
    scan.issues.extend(detail.issues);
    let mut pools = PoolWindows::new(window.from_ms, window.to_ms);
    if pools.add_markers(&markers).is_err() {
        scan.issues.insert("sqlite_marker_unavailable");
    }
    let (pools, gaps, gap_count) = pools.report(!scan.complete || !scan.issues.is_empty());
    if gaps > 0 {
        scan.issues.insert("sqlite_observation_intervals_missing");
    }
    let complete = !markers.is_empty() && scan.complete && scan.issues.is_empty();
    let rows = rank(detail.groups, complete, metric, stat);
    let raw_pools = pools.as_object();
    let mut summaries = serde_json::Map::new();
    for (name, pool) in raw_pools
        .into_iter()
        .flatten()
        .filter(|(name, _)| name.len() <= 96)
        .take(12)
    {
        summaries.insert(
            name.clone(),
            json!({
                "complete":pool["complete"], "sampled_seconds":pool["sampled_seconds"],
                "observed_seconds":pool["observed_seconds"], "unobserved_ms":pool["unobserved_ms"],
                "missing_observation_intervals":pool["missing_observation_intervals"],
            }),
        );
    }
    let omitted = raw_pools
        .map_or(0, |pools| pools.len())
        .saturating_sub(summaries.len());
    if omitted > 0 {
        scan.issues.insert("pool_coverage_descriptors_omitted");
    }
    SqliteEvidence {
        scan,
        rows,
        population_complete: complete,
        facts: json!({
            "pools":summaries, "unobserved_ms":gaps, "missing_observation_intervals":gap_count,
            "omitted_pool_descriptors":omitted,
        }),
    }
}

impl LockDetail {
    fn add(&mut self, entry: Entry, window: Window) {
        let Ok(request) = ExportMetricsServiceRequest::decode(entry.protobuf.as_slice()) else {
            self.issues.insert("sqlite_invalid_histogram");
            return;
        };
        for resource in request.resource_metrics {
            let instance = resource
                .resource
                .as_ref()
                .map(|r| attr(&r.attributes, "service.instance.id"))
                .unwrap_or_default();
            for metric in resource
                .scope_metrics
                .into_iter()
                .flat_map(|scope| scope.metrics)
            {
                let Some(Data::Histogram(histogram)) = metric.data else {
                    continue;
                };
                if histogram.aggregation_temporality != AggregationTemporality::Delta as i32
                    || metric.unit != "s"
                {
                    self.issues.insert("sqlite_detail_temporality_unsupported");
                    continue;
                }
                for point in histogram.data_points {
                    self.point(&instance, point, window);
                }
            }
        }
    }

    fn point(
        &mut self,
        instance: &str,
        point: opentelemetry_proto::tonic::metrics::v1::HistogramDataPoint,
        window: Window,
    ) {
        let fingerprint = attr(&point.attributes, "sqlite.fingerprint");
        if fingerprint.is_empty() {
            return;
        }
        let namespace = attr(&point.attributes, "db.namespace");
        if !closed_token(&namespace) || !closed_token(&fingerprint) || instance.len() > 96 {
            self.issues.insert("sqlite_detail_scope_unavailable");
            return;
        }
        let (start, end) = (point.start_time_unix_nano, point.time_unix_nano);
        if start == 0
            || end < start
            || start / 1_000_000 < window.from_ms as u64
            || end / 1_000_000 > window.to_ms as u64
        {
            self.issues.insert("sqlite_detail_crosses_window");
            return;
        }
        let Some(sum) = point.sum.filter(|sum| sum.is_finite() && *sum >= 0.0) else {
            self.issues.insert("sqlite_detail_sum_unavailable");
            return;
        };
        let key = LockPointIdentity {
            pool: namespace.clone(),
            fingerprint: fingerprint.clone(),
            emitter: instance.to_owned(),
            start_ns: start,
            end_ns: end,
        };
        if let Some(prior) = self.received.get(&key) {
            if *prior != (point.count, sum.to_bits()) {
                self.issues.insert("sqlite_detail_conflicting_point");
            }
            return;
        }
        if self.received.len() >= 8_192
            || (self.groups.len() >= MAX_GROUPS
                && !self
                    .groups
                    .contains_key(&(namespace.clone(), fingerprint.clone())))
        {
            self.issues.insert("sqlite_detail_group_limit");
            return;
        }
        self.received.insert(key, (point.count, sum.to_bits()));
        let total = self.groups.entry((namespace, fingerprint)).or_default();
        total.0 = total.0.saturating_add(point.count);
        total.1 += sum;
    }
}

fn closed_token(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
}

fn rank(
    groups: BTreeMap<(String, String), (u64, f64)>,
    complete: bool,
    metric: &str,
    stat: Stat,
) -> Vec<Value> {
    let value = |count: u64, sum: f64| {
        if stat == Stat::Count {
            count as f64
        } else {
            sum
        }
    };
    let mut groups: Vec<_> = groups.into_iter().collect();
    groups.sort_by(|a, b| {
        value((b.1).0, (b.1).1)
            .total_cmp(&value((a.1).0, (a.1).1))
            .then_with(|| a.0.cmp(&b.0))
    });
    groups
        .into_iter()
        .enumerate()
        .map(|(index, ((pool, fingerprint), (count, sum)))| {
            json!({
                "metric": metric, "pool": pool, "fingerprint":fingerprint, "sample_count":count,
                "value": value(count,sum), "unit": if stat == Stat::Count {"{event}"} else {"s"},
                "rank":complete.then_some(index + 1),
                "coverage":if complete {"valid"} else {"incomplete"},
            })
        })
        .collect()
}
