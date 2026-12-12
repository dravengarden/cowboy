//! Cooperative snapshot reads for Trace/Perf. The file-store lock covers
//! short SQLite slices only. Decode and projection run after releasing it.
use super::{Busy, Entry, MAX_SEGMENTS, Segment, SqliteStore, State};
use crate::logs::data::MAX_RECORD_BYTES;
use anyhow::{Result, ensure};
use rusqlite::params;
use std::collections::BTreeSet;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::time::{Duration, Instant};

const READ_SLICE: Duration = Duration::from_millis(50);
const WRITER_YIELD: Duration = Duration::from_millis(50);
const MAX_RECORDS: usize = 8_192;
const MAX_BYTES: usize = 16 * 1024 * 1024;
const CHUNK_RECORDS: usize = 128;
const CHUNK_BYTES: usize = 192 * 1024;
const PROJECTION_REFUSED: &str = "projection_budget_exhausted";

pub(crate) struct ScanBudget {
    deadline: Instant,
    cancelled: Arc<AtomicBool>,
    last_release: Option<Instant>,
    records: usize,
    bytes: usize,
    segments: usize,
}

pub(crate) fn writer_has_gaps(store: &SqliteStore, from: i64, budget: &ScanBudget) -> bool {
    budget.exhausted()
        || !super::super::capture::health_issues(&store.directory, from)
            .is_ok_and(|issues| issues.is_empty())
        || budget.exhausted()
}

impl ScanBudget {
    pub(crate) fn new(deadline: Instant, cancelled: Arc<AtomicBool>) -> Self {
        Self {
            deadline,
            cancelled,
            last_release: None,
            records: 0,
            bytes: 0,
            segments: 0,
        }
    }

    pub(crate) fn exhausted(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed) || Instant::now() >= self.deadline
    }

    fn next_slice(&self) -> Option<Instant> {
        if let Some(last) = self.last_release {
            let remaining = WRITER_YIELD.saturating_sub(last.elapsed());
            if remaining > self.deadline.saturating_duration_since(Instant::now()) {
                return None;
            }
            std::thread::sleep(remaining);
        }
        (!self.exhausted()).then(|| (Instant::now() + READ_SLICE).min(self.deadline))
    }

    fn charge(&mut self, bytes: usize) -> bool {
        if self.records >= MAX_RECORDS || self.bytes.saturating_add(bytes) > MAX_BYTES {
            return false;
        }
        self.records += 1;
        self.bytes += bytes;
        true
    }
}

#[derive(Clone, Copy)]
pub(crate) enum Selector<'a> {
    Trace {
        trace_id: Option<&'a str>,
        record_id: Option<&'a str>,
    },
    Frontend,
    Sqlite,
}

impl Selector<'_> {
    fn filter(self) -> (&'static str, Option<String>, Option<String>) {
        match self {
            Self::Trace {
                trace_id,
                record_id,
            } => {
                let filter = match (trace_id, record_id) {
                    (Some(_), Some(_)) => "signal='traces' AND trace_id=?6 AND id=?7",
                    (Some(_), None) => "signal='traces' AND trace_id=?6",
                    (None, Some(_)) => "signal='traces' AND id=?7",
                    (None, None) => "signal='traces'",
                };
                (
                    filter,
                    trace_id.map(str::to_owned),
                    record_id.map(str::to_owned),
                )
            }
            Self::Frontend => ("signal='metrics' AND service='cowboy-web'", None, None),
            Self::Sqlite => (
                concat!(
                    "((signal='metrics' AND event IN ('sqlite.lock.hold.duration','sqlite.lock.wait.duration',",
                    "'sqlite.busy.errors','sqlite.pool.acquire.timeouts','db.client.connection.saturated',",
                    "'db.client.connection.max_used','sqlite.outlier.dropped','sqlite.connection.unobserved',",
                    "'db.client.connection.count')) OR (signal='logs' AND event='sqlite.lock.outlier'))"
                ),
                None,
                None,
            ),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct ScanCoverage {
    pub(crate) oldest: Option<i64>,
    pub(crate) newest: Option<i64>,
    pub(crate) complete: bool,
    pub(crate) opened: bool,
    pub(crate) issues: BTreeSet<&'static str>,
}

impl ScanCoverage {
    fn failed(mut self, reason: &'static str) -> Self {
        self.issues.insert(reason);
        self.complete = false;
        self
    }
}

struct SnapshotSegment {
    segment: Segment,
    high_water: i64,
}

struct Snapshot {
    state: State,
    segments: Vec<SnapshotSegment>,
    oldest: Option<i64>,
    newest: Option<i64>,
}

impl SqliteStore {
    fn diagnostic_snapshot(&self, until: Instant, remaining: usize) -> Result<Snapshot> {
        let _lock = self.acquire_lock(false, true, Duration::ZERO)?;
        let state = self.state()?;
        let segments = self.segments()?;
        ensure!(segments.len() <= remaining, "diagnostic segment cap");
        let mut snapshot = Snapshot {
            state,
            segments: Vec::with_capacity(segments.len()),
            oldest: None,
            newest: None,
        };
        for segment in segments {
            ensure!(Instant::now() < until, "diagnostic snapshot deadline");
            let db = Self::connection_bounded(&segment.path, false, Some(until))?;
            let high_water =
                db.query_row("SELECT coalesce(max(rowid),0) FROM entries", [], |row| {
                    row.get(0)
                })?;
            let first = observed_edge(&db, false)?;
            let last = observed_edge(&db, true)?;
            snapshot.oldest = lower(snapshot.oldest, first);
            snapshot.newest = upper(snapshot.newest, last);
            snapshot.segments.push(SnapshotSegment {
                segment,
                high_water,
            });
        }
        ensure!(Instant::now() < until, "diagnostic snapshot deadline");
        Ok(snapshot)
    }

    /// Materializes a bounded, fixed record population. An append after the
    /// first slice cannot enter the snapshot, even with an older event time.
    pub(crate) fn scan_diagnostics(
        &self,
        from: i64,
        to: i64,
        selector: Selector<'_>,
        budget: &mut ScanBudget,
        mut accept: impl FnMut(Entry) -> bool,
    ) -> ScanCoverage {
        let Some(until) = budget.next_slice() else {
            return ScanCoverage::default().failed("query_budget_exhausted");
        };
        let snapshot =
            self.diagnostic_snapshot(until, MAX_SEGMENTS.saturating_sub(budget.segments));
        budget.last_release = Some(Instant::now());
        let snapshot = match snapshot {
            Ok(snapshot) => snapshot,
            Err(error) => return ScanCoverage::default().failed(read_reason(&error, until)),
        };
        budget.segments += snapshot.segments.len();
        let mut coverage = ScanCoverage {
            oldest: snapshot.oldest,
            newest: snapshot.newest,
            opened: true,
            ..Default::default()
        };
        let mut positions = ScanPositions::new(from, to, selector);
        while positions.segment < snapshot.segments.len() {
            let Some(until) = budget.next_slice() else {
                return coverage.failed("query_budget_exhausted");
            };
            let slice = self.diagnostic_slice(&snapshot, &mut positions, budget, until);
            budget.last_release = Some(Instant::now());
            let slice = match slice {
                Ok(slice) => slice,
                Err(error) => return coverage.failed(read_reason(&error, until)),
            };
            for entry in slice.entries {
                if budget.exhausted() {
                    return coverage.failed("query_budget_exhausted");
                }
                if !accept(entry) {
                    return coverage.failed(PROJECTION_REFUSED);
                }
            }
            if let Some(reason) = slice.issue {
                return coverage.failed(reason);
            }
        }
        coverage.complete = true;
        if coverage.oldest.is_none_or(|oldest| oldest > from) {
            coverage
                .issues
                .insert("requested_window_precedes_retained_evidence");
        }
        coverage
    }

    fn diagnostic_slice(
        &self,
        snapshot: &Snapshot,
        position: &mut ScanPositions,
        budget: &mut ScanBudget,
        until: Instant,
    ) -> Result<Slice> {
        let _lock = self.acquire_lock(false, true, Duration::ZERO)?;
        let state = self.state()?;
        let mut slice = Slice::default();
        if state.id != snapshot.state.id
            || state.expired_records != snapshot.state.expired_records
            || state.capacity_evicted_segments != snapshot.state.capacity_evicted_segments
        {
            slice.issue = Some("retention_changed_during_scan");
            return Ok(slice);
        }
        let initial_segment = position.segment;
        while let Some(segment) = snapshot.segments.get(position.segment) {
            if Instant::now() >= until {
                break;
            }
            if budget.exhausted() {
                slice.issue = Some("query_budget_exhausted");
                break;
            }
            if !read_chunk(segment, position, budget, until, &mut slice)? {
                break;
            }
        }
        if Instant::now() > until
            || (slice.entries.is_empty()
                && position.segment == initial_segment
                && position.segment < snapshot.segments.len())
        {
            slice.issue.get_or_insert("diagnostic_slice_exhausted");
        }
        Ok(slice)
    }
}

#[derive(Default)]
struct Slice {
    entries: Vec<Entry>,
    bytes: usize,
    issue: Option<&'static str>,
}

struct ScanPositions {
    segment: usize,
    from: i64,
    to: i64,
    at: i64,
    id: String,
    sql: String,
    trace_id: Option<String>,
    record_id: Option<String>,
}

impl ScanPositions {
    fn new(from: i64, to: i64, selector: Selector<'_>) -> Self {
        let (filter, trace_id, record_id) = selector.filter();
        let sql = format!(
            "SELECT id,observed_ms,timestamp_ms,signal,severity,event,service,trace_id,length(protobuf),\
             CASE WHEN length(protobuf)<=?8 THEN protobuf END FROM entries \
             WHERE observed_ms>=?1 AND observed_ms<?2 AND rowid<=?3 AND (observed_ms,id)>(?4,?5) \
             AND ({filter}) \
             ORDER BY observed_ms,id LIMIT ?9"
        );
        Self {
            segment: 0,
            from,
            to,
            at: from,
            id: String::new(),
            sql,
            trace_id,
            record_id,
        }
    }
}

fn read_chunk(
    segment: &SnapshotSegment,
    position: &mut ScanPositions,
    budget: &mut ScanBudget,
    until: Instant,
    slice: &mut Slice,
) -> Result<bool> {
    let limit = CHUNK_RECORDS.saturating_sub(slice.entries.len());
    if limit == 0 {
        return Ok(false);
    }
    let db = SqliteStore::connection_bounded(&segment.segment.path, false, Some(until))?;
    let mut query = db.prepare(&position.sql)?;
    let remaining = {
        let mut rows = query.query(params![
            position.from,
            position.to,
            segment.high_water,
            position.at,
            position.id,
            position.trace_id,
            position.record_id,
            MAX_RECORD_BYTES as i64,
            limit as i64,
        ])?;
        let mut yielded = 0;
        while let Some(row) = rows.next()? {
            let size: usize = row.get(8)?;
            if size > MAX_RECORD_BYTES {
                slice.issue = Some("oversized_retained_record");
                return Ok(false);
            }
            if slice.bytes.saturating_add(size) > CHUNK_BYTES {
                return Ok(false);
            }
            if !budget.charge(size) {
                slice.issue = Some("query_budget_exhausted");
                return Ok(false);
            }
            let entry = Entry {
                id: row.get(0)?,
                observed_ms: row.get(1)?,
                timestamp_ms: row.get(2)?,
                signal: row.get(3)?,
                severity: row.get(4)?,
                event: row.get(5)?,
                service: row.get(6)?,
                trace_id: row.get(7)?,
                protobuf: row.get(9)?,
                session: String::new(),
                machine: String::new(),
                environment: String::new(),
                duration_ms: None,
                body: String::new(),
                attributes: Default::default(),
                metric: None,
            };
            slice.bytes += size;
            position.at = entry.observed_ms;
            position.id.clone_from(&entry.id);
            slice.entries.push(entry);
            yielded += 1;
        }
        yielded == limit
    };
    if remaining {
        return Ok(false);
    }
    position.segment += 1;
    position.at = position.from;
    position.id.clear();
    Ok(true)
}

fn observed_edge(db: &rusqlite::Connection, newest: bool) -> rusqlite::Result<Option<i64>> {
    let sql = if newest {
        "SELECT max(observed_ms) FROM entries"
    } else {
        "SELECT min(observed_ms) FROM entries"
    };
    db.query_row(sql, [], |row| row.get(0))
}

fn lower(a: Option<i64>, b: Option<i64>) -> Option<i64> {
    a.zip(b).map(|(a, b)| a.min(b)).or(a).or(b)
}
fn upper(a: Option<i64>, b: Option<i64>) -> Option<i64> {
    a.zip(b).map(|(a, b)| a.max(b)).or(a).or(b)
}

fn read_reason(error: &anyhow::Error, until: Instant) -> &'static str {
    if error.is::<Busy>() {
        "store_writer_pressure"
    } else if Instant::now() >= until {
        "diagnostic_slice_exhausted"
    } else {
        "local_evidence_unavailable"
    }
}
