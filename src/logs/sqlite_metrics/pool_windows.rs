//! Pool-specific local projections. Historical main intervals stay main-only;
//! a reservation is expected from the first marker proving it existed, even
//! if its own marker is missing. Lookahead proves interval coverage, never
//! credits future receipt counters or fabricates older reservation history.

use super::{Data, NumberDataPoint, Value, execution};
use crate::logs::data::{Entry, attr};
use opentelemetry_proto::tonic::{
    collector::metrics::v1::ExportMetricsServiceRequest, common::v1::any_value,
};
use prost::Message as _;
use serde_json::{Value as Json, json};
use std::collections::BTreeMap;

const CONTROL: &str = "::control_read";
const CONTENT: &str = "::content_read";

pub(super) fn is_reserved(name: &str) -> bool {
    name.ends_with(CONTROL) || name.ends_with(CONTENT)
}

#[derive(Default)]
struct PoolWindow {
    expected_from: Option<i64>,
    ranges: Vec<(i64, i64)>,
    sampled: Option<u64>,
    observed: Option<u64>,
    saturation: u64,
    max_used: Option<u64>,
    max_sampler_lag_ns: Option<u64>,
    max_runtime_queue_depth: Option<u64>,
    max_reader_return_ns: Option<u64>,
    last_execution: Option<(i64, Json)>,
    dropped: u64,
    unobserved: u64,
}

impl PoolWindow {
    fn expect_from(&mut self, from: i64) {
        self.expected_from = Some(self.expected_from.map_or(from, |old| old.min(from)));
    }

    fn report(mut self, to: i64, truncated: bool) -> (Json, u64, u64) {
        let from = self.expected_from.unwrap_or(to);
        self.ranges.sort_unstable();
        let mut cursor = from;
        let mut missing = 0;
        let mut gaps = 0;
        for (start, end) in self.ranges {
            if start > cursor {
                missing += start.abs_diff(cursor);
                gaps += 1;
            }
            cursor = cursor.max(end);
        }
        if cursor < to {
            missing += to.abs_diff(cursor);
            gaps += 1;
        }
        (
            json!({
                "expected_from_ms": from,
                "saturation_seconds": self.saturation,
                "max_used": self.max_used,
                "max_sampler_lag_ms": self.max_sampler_lag_ns.map(ns_to_ms),
                "max_runtime_queue_depth": self.max_runtime_queue_depth,
                "max_reader_return_ms": self.max_reader_return_ns.map(ns_to_ms),
                "last_execution_interval": self.last_execution.map(|(_, report)| report),
                "sampled_seconds": self.sampled,
                "observed_seconds": self.observed,
                "unobserved_ms": missing,
                "missing_observation_intervals": gaps,
                "dropped": self.dropped,
                "unobserved": self.unobserved,
                "complete": !truncated && missing == 0 && self.dropped == 0 && self.unobserved == 0,
            }),
            missing,
            gaps,
        )
    }
}

fn ns_to_ms(ns: u64) -> f64 {
    ns as f64 / 1e6
}

fn marker_unsigned(point: &NumberDataPoint, name: &str) -> Option<u64> {
    point
        .attributes
        .iter()
        .find(|a| a.key == name)
        .and_then(|a| a.value.as_ref())
        .and_then(|a| a.value.as_ref())
        .and_then(|v| match v {
            any_value::Value::IntValue(n) => u64::try_from(*n).ok(),
            _ => None,
        })
}

pub(super) struct PoolWindows {
    from: i64,
    to: i64,
    pools: BTreeMap<String, PoolWindow>,
}

impl PoolWindows {
    pub(super) fn new(from: i64, to: i64) -> Self {
        Self {
            from,
            to,
            pools: BTreeMap::new(),
        }
    }

    fn range(&self, p: &NumberDataPoint) -> Option<(i64, i64)> {
        let start = i64::try_from(p.start_time_unix_nano / 1_000_000)
            .ok()?
            .max(self.from);
        let end = i64::try_from(p.time_unix_nano / 1_000_000)
            .ok()?
            .min(self.to);
        (start < end).then_some((start, end))
    }

    fn expect(&mut self, namespace: &str, from: i64) -> &mut PoolWindow {
        // A reader's presence also proves a main pool exists. Missing main
        // markers must not turn otherwise pristine reader evidence complete.
        if let Some(main) = namespace
            .strip_suffix(CONTROL)
            .or_else(|| namespace.strip_suffix(CONTENT))
        {
            self.pools
                .entry(main.into())
                .or_default()
                .expect_from(self.from);
        }
        let window = self.pools.entry(namespace.into()).or_default();
        window.expect_from(if is_reserved(namespace) {
            from
        } else {
            self.from
        });
        window
    }

    pub(super) fn count(&mut self, key: &str, point: &NumberDataPoint, value: u64) {
        let namespace = attr(&point.attributes, "db.namespace");
        if namespace.is_empty() {
            return;
        }
        let Some((from, _)) = self.range(point) else {
            return;
        };
        let window = self.expect(&namespace, from);
        match key {
            "saturation_seconds" => window.saturation += value,
            "dropped" => window.dropped += value,
            "unobserved" => window.unobserved += value,
            _ => {}
        }
    }

    pub(super) fn max_used(&mut self, point: &NumberDataPoint) {
        let namespace = attr(&point.attributes, "db.namespace");
        if namespace.is_empty() {
            return;
        }
        let Some((from, _)) = self.range(point) else {
            return;
        };
        let Some(Value::AsInt(n)) = point.value else {
            return;
        };
        let value = u64::try_from(n).unwrap_or_default();
        let window = self.expect(&namespace, from);
        window.max_used = Some(window.max_used.map_or(value, |old| old.max(value)));
    }

    pub(super) fn add_markers(&mut self, rows: &[Entry]) -> anyhow::Result<()> {
        for row in rows {
            let request = ExportMetricsServiceRequest::decode(row.protobuf.as_slice())?;
            for metric in request
                .resource_metrics
                .into_iter()
                .flat_map(|r| r.scope_metrics)
                .flat_map(|s| s.metrics)
            {
                if let Some(Data::Gauge(gauge)) = metric.data {
                    for point in gauge.data_points {
                        self.add_marker(&point, row.observed_ms);
                    }
                }
            }
        }
        Ok(())
    }

    fn add_marker(&mut self, point: &NumberDataPoint, receipt_ms: i64) {
        let in_receipt_window = (self.from..=self.to).contains(&receipt_ms);
        if attr(&point.attributes, "db.system.name") != "sqlite" {
            return;
        }
        let complete = attr(&point.attributes, "sqlite.observation.complete");
        if complete.is_empty() {
            return;
        }
        let namespace = attr(&point.attributes, "db.namespace");
        if namespace.is_empty() {
            return;
        }
        let Some((start, end)) = self.range(point) else {
            return;
        };
        let window = self.expect(&namespace, start);
        if complete == "true" {
            window.ranges.push((start, end));
        }
        if in_receipt_window {
            for (name, target) in [
                ("sqlite.observation.sampled_seconds", &mut window.sampled),
                ("sqlite.observation.observed_seconds", &mut window.observed),
            ] {
                if let Some(n) = marker_unsigned(point, name) {
                    *target = Some(target.unwrap_or_default().saturating_add(n));
                }
            }
            for (name, target) in [
                (
                    "sqlite.observation.max_sampler_lag_ns",
                    &mut window.max_sampler_lag_ns,
                ),
                (
                    "sqlite.observation.max_runtime_queue_depth",
                    &mut window.max_runtime_queue_depth,
                ),
                (
                    "sqlite.observation.max_reader_return_ns",
                    &mut window.max_reader_return_ns,
                ),
            ] {
                *target = (*target).max(marker_unsigned(point, name));
            }
        }
        if in_receipt_window
            && !is_reserved(&namespace)
            && window
                .last_execution
                .as_ref()
                .is_none_or(|(old, _)| receipt_ms >= *old)
            && let Some(execution) =
                execution::ExecutionMarker::decode(&attr(&point.attributes, execution::ATTRIBUTE))
        {
            window.last_execution = Some((
                receipt_ms,
                json!({
                    "from_ms": point.start_time_unix_nano / 1_000_000,
                    "to_ms": point.time_unix_nano / 1_000_000,
                    "observed_ms": receipt_ms,
                    "complete": complete == "true",
                    "timing": execution.report(),
                }),
            ));
        }
        if !is_reserved(&namespace)
            && attr(&point.attributes, "sqlite.observation.read_reservations") == "true"
        {
            for suffix in [CONTROL, CONTENT] {
                self.expect(&format!("{namespace}{suffix}"), start);
            }
        }
    }

    pub(super) fn report(self, truncated: bool) -> (Json, u64, u64) {
        if self.pools.is_empty() {
            return (json!({}), self.to.abs_diff(self.from), 1);
        }
        let mut report = serde_json::Map::new();
        let mut missing = 0;
        let mut gaps = 0;
        for (namespace, window) in self.pools {
            let (value, gap, count) = window.report(self.to, truncated);
            report.insert(namespace, value);
            missing = missing.max(gap);
            gaps += count;
        }
        (Json::Object(report), missing, gaps)
    }
}
