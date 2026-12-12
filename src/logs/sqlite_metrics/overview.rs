use super::{
    peak_holders,
    pool_windows::{self, PoolWindows},
};
use crate::logs::{self as evidence, Entry, SqliteStore};
use opentelemetry_proto::tonic::metrics::v1::{metric::Data, number_data_point::Value};
use std::{collections::HashMap, time::Duration};

pub(super) fn aggregate_overview(
    key: &str,
    items: Vec<Entry>,
    pools: &mut PoolWindows,
) -> anyhow::Result<serde_json::Value> {
    use opentelemetry_proto::tonic::collector::metrics::v1::ExportMetricsServiceRequest;
    use prost::Message as _;
    use serde_json::json;
    let mut totals = HashMap::<String, f64>::new();
    for row in items {
        let request = ExportMetricsServiceRequest::decode(row.protobuf.as_slice())?;
        for metric in request
            .resource_metrics
            .into_iter()
            .flat_map(|r| r.scope_metrics)
            .flat_map(|s| s.metrics)
        {
            match metric.data {
                Some(Data::Histogram(h)) => {
                    for p in h.data_points {
                        let origin = evidence::data::attr(&p.attributes, "sqlite.origin");
                        let fingerprint = evidence::data::attr(&p.attributes, "sqlite.fingerprint");
                        if !fingerprint.is_empty() {
                            let label = if origin.is_empty() {
                                evidence::data::attr(&p.attributes, "db.query.summary")
                            } else {
                                origin
                            };
                            *totals.entry(label).or_default() += p.sum.unwrap_or_default();
                        }
                    }
                }
                Some(Data::Sum(s)) => {
                    for p in s.data_points {
                        let label = if key == "pool_timeouts" {
                            evidence::data::attr(&p.attributes, "sqlite.pool.lane")
                        } else {
                            evidence::data::attr(&p.attributes, "sqlite.error")
                        };
                        if let Some(Value::AsInt(n)) = p.value {
                            pools.count(key, &p, u64::try_from(n).unwrap_or_default());
                            // Historical saturation remains a main-pool metric.
                            if key != "saturation_seconds"
                                || !pool_windows::is_reserved(&evidence::data::attr(
                                    &p.attributes,
                                    "db.namespace",
                                ))
                            {
                                *totals.entry(label).or_default() += n as f64;
                            }
                        }
                    }
                }
                Some(Data::Gauge(g)) if key == "max_used" => {
                    for p in g.data_points {
                        pools.max_used(&p);
                    }
                }
                _ => {}
            }
        }
    }
    let mut ranked: Vec<_> = totals.into_iter().collect();
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
    ranked.truncate(5);
    Ok(match key {
        "top_holders" | "top_waiters" => json!(ranked),
        "busy_errors" | "pool_timeouts" => json!(
            ranked
                .into_iter()
                .collect::<std::collections::BTreeMap<_, _>>()
        ),
        _ => json!(ranked.iter().map(|(_, n)| n).sum::<f64>()),
    })
}

pub(crate) fn overview(
    store: &SqliteStore,
    from: i64,
    to: i64,
) -> anyhow::Result<serde_json::Value> {
    use evidence::Query;
    use serde_json::json;
    let query = |event: &str| Query {
        id: None,
        from_ms: from,
        to_ms: to,
        session: None,
        machine: None,
        environment: None,
        trace_id: None,
        event: Some(event.into()),
        service: None,
        signal: None,
        min_severity: 0,
        contains: None,
        limit: 1000,
        after: None,
        include_protobuf: true,
    };
    let mut result = serde_json::Map::new();
    let mut truncated = false;
    let mut available = false;
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    let mut issues = std::collections::BTreeSet::new();
    let mut pages = |event: &str, lookahead_ms: i64| -> anyhow::Result<(Vec<Entry>, bool)> {
        let mut q = query(event);
        q.to_ms = q
            .to_ms
            .saturating_add(lookahead_ms)
            .min(from.saturating_add(90 * 86_400_000));
        let mut items = Vec::new();
        let mut partial = false;
        loop {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            if remaining.is_zero() || items.len() >= 4000 {
                issues.insert("sqlite_query_budget_exhausted".to_owned());
                return Ok((items, true));
            }
            let page = store.query_with_deadline(&q, remaining.min(Duration::from_millis(190)))?;
            issues.extend(page.coverage.issues);
            partial |= page.coverage.truncated && page.next_cursor.is_none();
            items.extend(page.items);
            q.after = page.next_cursor;
            if q.after.is_none() {
                return Ok((items, partial));
            }
        }
    };
    let mut pools = PoolWindows::new(from, to);
    for (event, key) in [
        ("sqlite.lock.hold.duration", "top_holders"),
        ("sqlite.lock.wait.duration", "top_waiters"),
        ("sqlite.busy.errors", "busy_errors"),
        ("sqlite.pool.acquire.timeouts", "pool_timeouts"),
        ("db.client.connection.saturated", "saturation_seconds"),
        ("db.client.connection.max_used", "max_used"),
        ("sqlite.outlier.dropped", "dropped"),
        ("sqlite.connection.unobserved", "unobserved"),
    ] {
        let (items, partial) = pages(event, 0)?;
        truncated |= partial;
        available |= !items.is_empty();
        let value = aggregate_overview(key, items, &mut pools)?;
        if key != "max_used" {
            result.insert(key.into(), value);
        }
    }
    let (items, partial) = pages("sqlite.lock.outlier", 0)?;
    truncated |= partial;
    available |= !items.is_empty();
    result.insert("outliers".into(), json!(items.len()));
    // A pool gauge proves observation even in a quiet interval.
    // A gauge is stored by receipt time, after its observation interval
    // ended. A bounded lookahead admits the marker that covers the end
    // of a historical query, without crediting time outside that query.
    let (pool, partial) = pages("db.client.connection.count", 360_000)?;
    available |= !pool.is_empty();
    truncated |= partial;
    result.insert("peak_holders".into(), json!(peak_holders(&pool, from, to)));
    pools.add_markers(&pool)?;
    let (per_pool, gaps, gap_count) = pools.report(truncated || !issues.is_empty());
    result.insert("pools".into(), per_pool);
    if gaps > 0 {
        issues.insert("sqlite_observation_intervals_missing".into());
    }
    result.insert("unobserved_ms".into(), json!(gaps));
    result.insert("missing_observation_intervals".into(), json!(gap_count));
    if result["dropped"].as_f64().unwrap_or_default() > 0.0 {
        issues.insert("sqlite_outliers_dropped".into());
    }
    if result["unobserved"].as_f64().unwrap_or_default() > 0.0 {
        issues.insert("sqlite_connections_unobserved".into());
    }
    let complete = available && !truncated && issues.is_empty();
    result.insert("coverage_issues".into(), json!(issues));
    result.insert("complete".into(), json!(complete));
    result.insert("available".into(), json!(available));
    result.insert("truncated".into(), json!(truncated));
    Ok(json!(result))
}
