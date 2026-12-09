//! Local evidence only. No tracing capture or metrics egress.
use super::{
    capture::{submit_local_event, submit_local_metric},
    data::{now_ms, text},
};
use opentelemetry_proto::tonic::{
    common::v1::KeyValue,
    metrics::v1::{
        Gauge, Histogram, HistogramDataPoint, Metric, NumberDataPoint, Sum, metric::Data,
        number_data_point::Value,
    },
};
use sqlite_observe::{BUCKETS, Distribution, Row, Snapshot};
use std::collections::HashMap;
use std::time::Duration;

fn attrs(namespace: &str) -> Vec<KeyValue> {
    vec![
        text("db.system.name", "sqlite"),
        text("db.namespace", namespace),
    ]
}

fn histogram(name: &str, d: &Distribution, attrs: Vec<KeyValue>, start: u64, end: u64) {
    if d.count() == 0 {
        return;
    }
    // Merge empty finite buckets into the next nonempty bucket. OTLP
    // permits arbitrary explicit boundaries; occupied upper bounds and
    // the +Inf bucket are unchanged, with considerably less stored data.
    let mut bounds = Vec::new();
    let mut counts = Vec::new();
    for (i, count) in d.buckets.iter().take(BUCKETS - 1).enumerate() {
        if *count > 0 {
            bounds.push(((1u64 << (i + 1)) - 1) as f64 / 1e9);
            counts.push(*count);
        }
    }
    counts.push(d.buckets.get(BUCKETS - 1).copied().unwrap_or_default());
    submit_local_metric(Metric {
        name: name.into(),
        unit: "s".into(),
        data: Some(Data::Histogram(Histogram {
            aggregation_temporality: 1,
            data_points: vec![HistogramDataPoint {
                attributes: attrs,
                start_time_unix_nano: start,
                time_unix_nano: end,
                count: d.count(),
                sum: Some(d.sum_ns as f64 / 1e9),
                bucket_counts: counts,
                explicit_bounds: bounds,
                ..Default::default()
            }],
        })),
        ..Default::default()
    });
}
fn number(
    name: &str,
    unit: &str,
    value: u64,
    attrs: Vec<KeyValue>,
    start: u64,
    end: u64,
    sum: bool,
) {
    if sum && value == 0 {
        return;
    }
    let point = NumberDataPoint {
        attributes: attrs,
        start_time_unix_nano: start,
        time_unix_nano: end,
        value: Some(Value::AsInt(value.min(i64::MAX as u64) as i64)),
        ..Default::default()
    };
    let data = if sum {
        Data::Sum(Sum {
            data_points: vec![point],
            aggregation_temporality: 1,
            is_monotonic: true,
        })
    } else {
        Data::Gauge(Gauge {
            data_points: vec![point],
        })
    };
    submit_local_metric(Metric {
        name: name.into(),
        unit: unit.into(),
        data: Some(data),
        ..Default::default()
    });
}
#[derive(Default, serde::Serialize, serde::Deserialize)]
struct Caps {
    day: i64,
    minute: i64,
    minute_outliers: usize,
    outliers: usize,
    fingerprints: usize,
    #[serde(skip)]
    path: Option<std::path::PathBuf>,
}
impl Caps {
    fn load(path: std::path::PathBuf) -> Self {
        let mut caps = match path.try_exists() {
            Ok(false) => Self::default(),
            _ => super::storage::private_read(&path, 4096)
                .ok()
                .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                // Uncertain reservations must never reopen today's allowance.
                .unwrap_or_else(|| Self {
                    day: now_ms().div_euclid(86_400_000),
                    outliers: 500,
                    fingerprints: 1500,
                    ..Default::default()
                }),
        };
        caps.path = Some(path);
        caps
    }
    fn advance(&mut self, now: i64) {
        let day = now.div_euclid(86_400_000);
        if day > self.day {
            self.day = day;
            self.outliers = 0;
            self.fingerprints = 0;
        }
        let minute = now.div_euclid(60_000);
        if minute > self.minute {
            self.minute = minute;
            self.minute_outliers = 0;
        }
    }
    fn reserve(&mut self, wanted: usize, outlier: bool) -> usize {
        if wanted == 0 {
            return 0;
        }
        let path = self.path.clone();
        // Serialize reload + reservation + atomic replacement, including across
        // controller processes. Refuse admission on lock/storage uncertainty.
        let _lock = if let Some(path) = &path {
            use std::os::unix::fs::OpenOptionsExt;
            let lock_path = path.with_extension("lock");
            let Ok(lock) = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW)
                .open(lock_path)
            else {
                return 0;
            };
            if super::storage::private(&path.with_extension("lock"), false).is_err()
                || fs2::FileExt::try_lock_exclusive(&lock).is_err()
            {
                return 0;
            }
            let mut fresh = Self::load(path.clone());
            fresh.advance(self.minute.saturating_mul(60_000));
            *self = fresh;
            Some(lock)
        } else {
            None
        };
        let count = if outlier {
            let n = wanted
                .min(30usize.saturating_sub(self.minute_outliers))
                .min(500usize.saturating_sub(self.outliers));
            self.minute_outliers += n;
            self.outliers += n;
            n
        } else {
            let n = wanted.min(1500usize.saturating_sub(self.fingerprints));
            self.fingerprints += n;
            n
        };
        if count > 0
            && path
                .as_ref()
                .is_none_or(|p| super::storage::atomic_json(p, self).is_ok())
        {
            count
        } else {
            0
        }
    }
    fn reserve_outliers(&mut self, wanted: usize) -> usize {
        self.reserve(wanted, true)
    }
    fn reserve_fingerprints(&mut self, wanted: usize) -> usize {
        self.reserve(wanted, false)
    }
}
#[derive(Default)]
struct Interval {
    rows: HashMap<(u64, String), Row>,
    dropped: u64,
    busy: u64,
    busy_snapshot: u64,
    unobserved: u64,
    sample: sqlite_observe::PoolSample,
}
impl Interval {
    fn add(&mut self, mut snap: Snapshot, caps: &mut Caps) {
        self.dropped += snap.dropped;
        self.busy += snap.busy;
        self.busy_snapshot += snap.busy_snapshot;
        self.unobserved += snap.unobserved;
        for row in snap.rows.drain(..) {
            let mut key = (row.fingerprint, row.origin.clone());
            if self.rows.len() >= 4096 && !self.rows.contains_key(&key) {
                key = (0, String::new());
            }
            let target = self.rows.entry(key.clone()).or_insert_with(|| Row {
                fingerprint: key.0,
                summary: if key.0 == 0 {
                    "other".into()
                } else {
                    row.summary.clone()
                },
                origin: key.1,
                ..Default::default()
            });
            target.wait.merge(&row.wait);
            target.hold.merge(&row.hold);
            target.exec.merge(&row.exec);
            target.timed_out += row.timed_out;
            target.interesting |= row.interesting;
        }
        let saturated = self.sample.saturated + snap.sample.saturated;
        let max_used = self.sample.max_used.max(snap.sample.max_used);
        self.sample = snap.sample;
        self.sample.saturated = saturated;
        self.sample.max_used = max_used;
        let admitted = caps.reserve_outliers(snap.outliers.len());
        self.dropped += (snap.outliers.len() - admitted) as u64;
        for outlier in snap.outliers.into_iter().take(admitted) {
            let mut attributes = attrs(&snap.namespace);
            if let Ok(serde_json::Value::Object(fields)) = serde_json::to_value(outlier) {
                attributes.extend(fields.into_iter().filter_map(|(k, v)| {
                    let key = format!("sqlite.{k}");
                    // Fingerprints are opaque u64s, not lossy floating point
                    // numbers. Durations and counts stay numeric in OTLP.
                    if k.ends_with("fingerprint") {
                        v.as_u64().map(|n| text(&key, &format!("{n:016x}")))
                    } else {
                        super::data::scalar(&key, &v)
                    }
                }));
            }
            submit_local_event("sqlite.lock.outlier", attributes);
        }
    }
    fn export(mut self, namespace: &str, caps: &mut Caps, start: u64, end: u64) {
        let mut wait = Distribution::default();
        let mut hold = Distribution::default();
        let mut exec = Distribution::default();
        let mut timed_out = 0;
        for row in self.rows.values() {
            wait.merge(&row.wait);
            hold.merge(&row.hold);
            exec.merge(&row.exec);
            timed_out += row.timed_out;
        }
        for (name, d) in [
            ("sqlite.lock.wait.duration", &wait),
            ("sqlite.lock.hold.duration", &hold),
            ("db.client.operation.duration", &exec),
        ] {
            histogram(name, d, attrs(namespace), start, end);
        }
        for (error, value) in [
            ("busy", self.busy),
            ("busy_snapshot", self.busy_snapshot),
            ("busy_timeout", timed_out),
        ] {
            let mut a = attrs(namespace);
            a.push(text("sqlite.error", error));
            number("sqlite.busy.errors", "{error}", value, a, start, end, true);
        }
        let mut rows: Vec<_> = self
            .rows
            .into_values()
            .filter(|r| r.timed_out > 0 || r.interesting)
            .collect();
        rows.sort_unstable_by_key(|r| {
            std::cmp::Reverse(r.wait.sum_ns.saturating_add(r.hold.sum_ns))
        });
        rows.truncate(5);
        let wanted = rows
            .iter()
            .map(|r| usize::from(r.wait.count() > 0) + usize::from(r.hold.count() > 0))
            .sum();
        let mut admitted = caps.reserve_fingerprints(wanted);
        self.dropped += (wanted - admitted) as u64;
        for row in rows {
            let mut a = attrs(namespace);
            a.extend([
                text("db.query.summary", &row.summary),
                text("sqlite.fingerprint", &format!("{:016x}", row.fingerprint)),
                text("sqlite.origin", &row.origin),
            ]);
            for (name, d) in [
                ("sqlite.lock.wait.duration", &row.wait),
                ("sqlite.lock.hold.duration", &row.hold),
            ] {
                if d.count() > 0 && admitted > 0 {
                    admitted -= 1;
                    histogram(name, d, a.clone(), start, end);
                }
            }
        }
        number(
            "sqlite.outlier.dropped",
            "{event}",
            self.dropped,
            attrs(namespace),
            start,
            end,
            true,
        );
        number(
            "sqlite.connection.unobserved",
            "{connection}",
            self.unobserved,
            attrs(namespace),
            start,
            end,
            true,
        );
        for (state, value) in [("used", self.sample.used), ("idle", self.sample.idle)] {
            let mut a = attrs(namespace);
            a.extend([
                text("db.client.connection.state", state),
                text("db.client.connection.pool.name", namespace),
            ]);
            number(
                "db.client.connection.count",
                "{connection}",
                value,
                a,
                start,
                end,
                false,
            );
        }
        number(
            "db.client.connection.saturated",
            "s",
            self.sample.saturated,
            attrs(namespace),
            start,
            end,
            true,
        );
        number(
            "db.client.connection.max_used",
            "{connection}",
            self.sample.max_used,
            attrs(namespace),
            start,
            end,
            false,
        );
        for (name, unit, v) in [
            ("sqlite.db.size", "By", self.sample.db_bytes),
            ("sqlite.wal.size", "By", self.sample.wal_bytes),
            ("sqlite.freelist.pages", "{page}", self.sample.freelist),
        ] {
            if let Some(v) = v {
                number(name, unit, v, attrs(namespace), start, end, false);
            }
        }
    }
}
pub(super) async fn run(directory: std::path::PathBuf) {
    let mut tick = tokio::time::interval(Duration::from_secs(60));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    tick.tick().await;
    let mut intervals: HashMap<String, Interval> = HashMap::new();
    let mut caps = Caps::load(directory.join("sqlite-observe-caps.json"));
    let mut start = now_ms() as u64 * 1_000_000;
    let mut minutes = 0u8;
    loop {
        tick.tick().await;
        let at = now_ms();
        caps.advance(at);
        for snap in sqlite_observe::drain() {
            intervals
                .entry(snap.namespace.clone())
                .or_default()
                .add(snap, &mut caps);
        }
        minutes += 1;
        if minutes == 5 {
            minutes = 0;
            let end = at as u64 * 1_000_000;
            for (name, interval) in intervals.drain() {
                interval.export(&name, &mut caps, start, end);
            }
            start = end;
        }
    }
}

pub(crate) fn overview(
    store: &super::SqliteStore,
    from: i64,
    to: i64,
) -> anyhow::Result<serde_json::Value> {
    use super::data::Query;
    use opentelemetry_proto::tonic::collector::metrics::v1::ExportMetricsServiceRequest;
    use prost::Message as _;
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
    let mut pages = |event: &str| -> anyhow::Result<(Vec<super::data::Entry>, bool)> {
        let mut q = query(event);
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
    for (event, key) in [
        ("sqlite.lock.hold.duration", "top_holders"),
        ("sqlite.lock.wait.duration", "top_waiters"),
        ("sqlite.busy.errors", "busy_errors"),
        ("db.client.connection.saturated", "saturation_seconds"),
        ("sqlite.outlier.dropped", "dropped"),
        ("sqlite.connection.unobserved", "unobserved"),
    ] {
        let mut totals = HashMap::<String, f64>::new();
        let (items, partial) = pages(event)?;
        truncated |= partial;
        available |= !items.is_empty();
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
                            let origin = super::data::attr(&p.attributes, "sqlite.origin");
                            let fingerprint =
                                super::data::attr(&p.attributes, "sqlite.fingerprint");
                            if !fingerprint.is_empty() {
                                let label = if origin.is_empty() {
                                    super::data::attr(&p.attributes, "db.query.summary")
                                } else {
                                    origin
                                };
                                *totals.entry(label).or_default() += p.sum.unwrap_or_default();
                            }
                        }
                    }
                    Some(Data::Sum(s)) => {
                        for p in s.data_points {
                            let label = super::data::attr(&p.attributes, "sqlite.error");
                            if let Some(Value::AsInt(n)) = p.value {
                                *totals.entry(label).or_default() += n as f64;
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        let mut ranked: Vec<_> = totals.into_iter().collect();
        ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
        ranked.truncate(5);
        let value = match key {
            "top_holders" | "top_waiters" => json!(ranked),
            "busy_errors" => json!(
                ranked
                    .into_iter()
                    .collect::<std::collections::BTreeMap<_, _>>()
            ),
            _ => json!(ranked.iter().map(|(_, n)| n).sum::<f64>()),
        };
        result.insert(key.into(), value);
    }
    let (items, partial) = pages("sqlite.lock.outlier")?;
    truncated |= partial;
    available |= !items.is_empty();
    result.insert("outliers".into(), json!(items.len()));
    // A pool gauge proves observation even in a quiet interval.
    let (pool, partial) = pages("db.client.connection.count")?;
    available |= !pool.is_empty();
    truncated |= partial;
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sqlite_observe_caps_survive_restart() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("caps.json");
        let mut caps = Caps::load(path.clone());
        caps.advance(60_000);
        assert_eq!(caps.reserve_outliers(64), 30);
        assert_eq!(caps.reserve_fingerprints(1500), 1500);
        let mut caps = Caps::load(path);
        caps.advance(60_000);
        assert_eq!(caps.reserve_outliers(1), 0);
        assert_eq!(caps.reserve_fingerprints(1), 0);
        caps.advance(120_000);
        assert_eq!(caps.reserve_outliers(1), 1);
    }

    #[test]
    fn sqlite_observe_overview_reports_incomplete_quiet_evidence() {
        let dir = tempfile::tempdir().unwrap();
        let store = super::super::SqliteStore::open(dir.path().join("logs"), true).unwrap();
        let entries = super::super::capture::collect_local_entries(|| {
            number(
                "db.client.connection.count",
                "{connection}",
                1,
                attrs("matrix"),
                0,
                1,
                false,
            )
        });
        let now = entries[0].observed_ms;
        store.append(&entries, now).unwrap();
        let result = overview(&store, now - 1000, now + 1000).unwrap();
        assert_eq!(result["available"], true);
        assert_eq!(result["complete"], false);
        assert!(
            result["coverage_issues"]
                .as_array()
                .unwrap()
                .iter()
                .any(|v| v == "requested_window_precedes_retained_evidence")
        );
    }
    #[test]
    fn sqlite_observe_concurrent_caps_reserve_once() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("caps.json");
        let mut a = Caps::load(path.clone());
        let mut b = Caps::load(path);
        a.advance(60000);
        b.advance(60000);
        assert_eq!(a.reserve_outliers(30), 30);
        assert_eq!(b.reserve_outliers(30), 0);
        assert_eq!(b.reserve_fingerprints(1500), 1500);
        assert_eq!(a.reserve_fingerprints(1500), 0);
    }
    #[test]
    fn sqlite_observe_daily_caps() {
        use super::super::capture::collect_local_entries;
        for incident in [false, true] {
            let mut caps = Caps::default();
            let entries = collect_local_entries(|| {
                let mut interval = Interval::default();
                for minute in 0..1440u64 {
                    caps.advance((minute * 60_000) as i64);
                    let distribution = Distribution {
                        buckets: {
                            let mut b = vec![0; BUCKETS];
                            b[26] = 1;
                            b
                        },
                        sum_ns: 80_000_000,
                    };
                    let rows = (0..5)
                        .map(|i| Row {
                            fingerprint: i + 1,
                            summary: "UPDATE table SET value = ?".into(),
                            origin: "provider_accounts::renewals".into(),
                            wait: distribution.clone(),
                            hold: distribution.clone(),
                            exec: distribution.clone(),
                            interesting: incident,
                            timed_out: u64::from(incident),
                            ..Default::default()
                        })
                        .collect();
                    let outliers = if incident {
                        (0..64)
                            .map(|_| sqlite_observe::Outlier {
                                kind: "hold",
                                connection: 1,
                                fingerprint: 123,
                                summary: "UPDATE table SET value = ?".into(),
                                origin: "provider_accounts::renewals".into(),
                                holder_connection: 2,
                                holder_fingerprint: 222,
                                holder_start_ns: 100,
                                holder_summary:
                                    "UPDATE provider_account_registries SET revision = revision"
                                        .into(),
                                holder_origin: "provider_accounts::renewals".into(),
                                hold_ms: 1000.0,
                                wait_ms: 0.0,
                                exec_ms: 1.0,
                                stmt_count: 3,
                                sql_exec_ms: 1.0,
                                idle_ms: 999.0,
                                last_fingerprint: 444,
                                busy_timeout: false,
                                error_code: None,
                            })
                            .collect()
                    } else {
                        vec![]
                    };
                    interval.add(
                        Snapshot {
                            namespace: "matrix".into(),
                            rows,
                            outliers,
                            busy: u64::from(incident),
                            busy_snapshot: u64::from(incident),
                            sample: sqlite_observe::PoolSample {
                                used: 2,
                                idle: 10,
                                saturated: u64::from(incident),
                                max_used: 2,
                                db_bytes: Some(100000),
                                wal_bytes: Some(10000),
                                freelist: Some(2),
                            },
                            ..Default::default()
                        },
                        &mut caps,
                    );
                    if (minute + 1).is_multiple_of(5) {
                        std::mem::take(&mut interval).export(
                            "matrix",
                            &mut caps,
                            minute.saturating_sub(4) * 60_000_000_000,
                            (minute + 1) * 60_000_000_000,
                        );
                    }
                }
            });
            // Measure actual protobufs and bodies stored in the evidence DB,
            // not an assumed per-row size. Append through the real store too.
            let bytes: usize = entries
                .iter()
                .map(|e| e.protobuf.len() + e.body.len())
                .sum();
            let root = tempfile::tempdir().unwrap();
            let dir = root.path().join("logs");
            let store = super::super::SqliteStore::open(dir.clone(), true).unwrap();
            for chunk in entries.chunks(256) {
                store.append(chunk, now_ms()).unwrap();
            }
            let mut physical = 0u64;
            let mut stored = 0usize;
            for file in std::fs::read_dir(&dir).unwrap().map(|entry| entry.unwrap()) {
                if file.file_name().to_string_lossy().starts_with("otel-")
                    && file.path().extension().is_some_and(|e| e == "sqlite")
                {
                    physical += file.metadata().unwrap().len();
                    let db = rusqlite::Connection::open_with_flags(
                        file.path(),
                        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
                    )
                    .unwrap();
                    stored += db
                        .query_row(
                            "SELECT coalesce(sum(length(protobuf)+length(body)),0) FROM entries",
                            [],
                            |r| r.get::<_, usize>(0),
                        )
                        .unwrap();
                }
            }
            assert_eq!(stored, bytes, "all serialized rows must be retained");
            eprintln!(
                "SQLite volume incident={incident}: {} rows, {bytes} serialized bytes, {physical} physical bytes",
                entries.len()
            );
            assert_eq!(caps.outliers, if incident { 500 } else { 0 });
            assert_eq!(caps.fingerprints, if incident { 1500 } else { 0 });
            assert!(
                bytes
                    < if incident {
                        4 * 1024 * 1024
                    } else {
                        2 * 1024 * 1024
                    }
            );
        }
    }
}
