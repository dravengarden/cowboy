//! Snapshot reads over the Evals ledger's materialized tiers.

use std::collections::BTreeMap;

use anyhow::{Context as _, Result, anyhow};
use serde::Serialize;
use serde_json::Value;
use sqlx::{Postgres, Sqlite, Transaction};

use super::ledger::{decode_projector, hour_start};
use super::retention::{SELECT_SESSION_LATE_FACTS, SELECT_SESSION_SEAL};
use super::{
    EVAL_DAY_MS, EvalHealthCounts, EvalLedger, EvalRollupGrain, EvalRollupMeasure, Family, now_ms,
};
use crate::store::{Store, observed_sql as sql};

pub const EVAL_ROLLUP_PAGE_SIZE: usize = 5_000;

pub struct EvalReadSnapshot {
    pub(super) transaction: EvalReadTransaction,
    pub(super) sealed_before_ms: i64,
    as_of_ms: i64,
}

pub(super) enum EvalReadTransaction {
    Postgres(Transaction<'static, Postgres>),
    Sqlite(Transaction<'static, Sqlite>),
}

macro_rules! read_snapshot {
    ($snapshot:expr, |$tx:ident, $db:ident| $body:expr) => {
        match &mut $snapshot.transaction {
            EvalReadTransaction::Postgres($tx) => {
                type $db = sqlx::Postgres;
                $body
            }
            EvalReadTransaction::Sqlite($tx) => {
                type $db = sqlx::Sqlite;
                $body
            }
        }
    };
}
pub(super) use read_snapshot;

impl EvalReadSnapshot {
    pub(super) async fn finish(self) -> Result<()> {
        match self.transaction {
            EvalReadTransaction::Postgres(tx) => sql::rollback(tx).await?,
            EvalReadTransaction::Sqlite(tx) => sql::rollback(tx).await?,
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EvalRollupRow {
    pub family: Family,
    pub bucket_start_ms: i64,
    pub dims_key: String,
    pub dims: Value,
    pub n: i64,
    pub stats: BTreeMap<String, EvalRollupMeasure>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EvalSessionRollupRow {
    pub session_id: String,
    pub session_created_at_ms: i64,
    #[serde(flatten)]
    pub rollup: EvalRollupRow,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EvalSessionRollupCoverage {
    pub family: Family,
    pub from_day_ms: i64,
    /// Exclusive UTC day boundary.
    pub to_day_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EvalSessionRollupDay {
    pub family: Family,
    pub day_start_ms: i64,
    pub sealed: bool,
    pub source_facts: i64,
    pub excluded_facts: i64,
}

/// A bounded keyset page. Lookahead is never decoded as a rollup row.
pub struct EvalRollupPage<'a, T> {
    pub families: &'a [Family],
    pub from_ms: i64,
    pub to_ms: i64,
    pub after: Option<&'a T>,
    pub limit: usize,
}

#[derive(sqlx::FromRow)]
struct EncodedRollup {
    family: String,
    bucket_start_ms: i64,
    dims_key: String,
    dims: String,
    n: i64,
    stats: String,
}

#[derive(sqlx::FromRow)]
struct EncodedSessionRollup {
    session_id: String,
    session_created_at_ms: i64,
    #[sqlx(flatten)]
    rollup: EncodedRollup,
}

impl EncodedRollup {
    fn decode(self) -> Result<EvalRollupRow> {
        Ok(EvalRollupRow {
            family: parse_family(&self.family)?,
            bucket_start_ms: self.bucket_start_ms,
            dims_key: self.dims_key,
            dims: serde_json::from_str(&self.dims)?,
            n: self.n,
            stats: serde_json::from_str(&self.stats)?,
        })
    }
}

fn parse_family(name: &str) -> Result<Family> {
    Family::parse(name).ok_or_else(|| anyhow!("unknown eval rollup family"))
}

macro_rules! family_query {
    ($db:ty, $families:expr, $start:expr) => {{
        let mut query = sqlx::QueryBuilder::<$db>::new($start);
        let mut names = query.separated(", ");
        for family in $families {
            names.push_bind(family.as_str());
        }
        names.push_unseparated(")");
        query
    }};
}

impl Store {
    pub async fn begin_eval_read_snapshot(&self) -> Result<EvalReadSnapshot> {
        let as_of_ms = now_ms();
        // The first query pins the database view, including on SQLite where
        // BEGIN DEFERRED alone does not establish a snapshot.
        let (transaction, sealed_before_ms) = match self.eval_ledger()? {
            EvalLedger::Postgres(pool) => {
                let mut tx = sql::begin_with(
                    pool,
                    "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
                )
                .await?;
                let cutoff = sql::query_scalar(SELECT_SESSION_SEAL)
                    .fetch_one(&mut *tx)
                    .await?;
                (EvalReadTransaction::Postgres(tx), cutoff)
            }
            EvalLedger::Sqlite(ledger) => {
                let mut tx = sql::begin_with(ledger.readers(), "BEGIN DEFERRED").await?;
                let cutoff = sql::query_scalar(SELECT_SESSION_SEAL)
                    .fetch_one(&mut *tx)
                    .await?;
                (EvalReadTransaction::Sqlite(tx), cutoff)
            }
        };
        Ok(EvalReadSnapshot {
            transaction,
            sealed_before_ms,
            as_of_ms,
        })
    }

    pub async fn eval_session_rollup_coverage(
        &self,
        snapshot: &mut EvalReadSnapshot,
        families: &[Family],
    ) -> Result<Vec<EvalSessionRollupCoverage>> {
        if families.is_empty() {
            return Ok(Vec::new());
        }
        let days: Vec<(String, i64)> = read_snapshot!(snapshot, |tx, Db| {
            let mut query = family_query!(
                Db,
                families,
                "SELECT family, day_start_ms FROM eval_session_rollup_days WHERE family IN ("
            );
            query.push(" ORDER BY family, day_start_ms");
            sql::wrap(query.build_query_as())
                .fetch_all(&mut **tx)
                .await?
        });
        let mut ranges: Vec<EvalSessionRollupCoverage> = Vec::new();
        for (family, day) in days {
            let family = parse_family(&family)?;
            let to_day_ms = day.saturating_add(EVAL_DAY_MS);
            match ranges.last_mut() {
                Some(last) if last.family == family && last.to_day_ms == day => {
                    last.to_day_ms = to_day_ms;
                }
                _ => ranges.push(EvalSessionRollupCoverage {
                    family,
                    from_day_ms: day,
                    to_day_ms,
                }),
            }
        }
        Ok(ranges)
    }

    /// Coverage counts can be restricted to the exact window used by a metric.
    pub async fn eval_session_rollup_days(
        &self,
        snapshot: &mut EvalReadSnapshot,
        families: &[Family],
        from_day_ms: i64,
        to_day_ms: i64,
    ) -> Result<Vec<EvalSessionRollupDay>> {
        if families.is_empty() {
            return Ok(Vec::new());
        }
        let days: Vec<(String, i64, bool, i64, i64)> = read_snapshot!(snapshot, |tx, Db| {
            let mut query = family_query!(
                Db,
                families,
                "SELECT family, day_start_ms, state = 'sealed', source_facts, excluded_facts
                 FROM eval_session_rollup_days WHERE family IN ("
            );
            query
                .push(" AND day_start_ms >= ")
                .push_bind(from_day_ms)
                .push(" AND day_start_ms < ")
                .push_bind(to_day_ms)
                .push(" ORDER BY family, day_start_ms");
            sql::wrap(query.build_query_as())
                .fetch_all(&mut **tx)
                .await?
        });
        days.into_iter()
            .map(
                |(family, day_start_ms, sealed, source_facts, excluded_facts)| {
                    Ok(EvalSessionRollupDay {
                        family: parse_family(&family)?,
                        day_start_ms,
                        sealed,
                        source_facts,
                        excluded_facts,
                    })
                },
            )
            .collect()
    }

    /// Keyset page in primary-key order, for bucket starts in [from, to).
    pub async fn eval_session_rollup_rows(
        &self,
        snapshot: &mut EvalReadSnapshot,
        families: &[Family],
        from_day_ms: i64,
        to_day_ms: i64,
        after: Option<&EvalSessionRollupRow>,
    ) -> Result<Vec<EvalSessionRollupRow>> {
        self.eval_session_rollup_page(
            snapshot,
            EvalRollupPage {
                families,
                from_ms: from_day_ms,
                to_ms: to_day_ms,
                after,
                limit: EVAL_ROLLUP_PAGE_SIZE,
            },
        )
        .await
        .map(|(rows, _)| rows)
    }

    pub async fn eval_session_rollup_page(
        &self,
        snapshot: &mut EvalReadSnapshot,
        page: EvalRollupPage<'_, EvalSessionRollupRow>,
    ) -> Result<(Vec<EvalSessionRollupRow>, bool)> {
        let EvalRollupPage {
            families,
            from_ms,
            to_ms,
            after,
            limit,
        } = page;
        if families.is_empty() || limit == 0 {
            return Ok((Vec::new(), false));
        }
        let limit = limit.min(EVAL_ROLLUP_PAGE_SIZE);
        let mut rows: Vec<EncodedSessionRollup> = read_snapshot!(snapshot, |tx, Db| {
            let mut query = family_query!(
                Db, families,
                "SELECT family, bucket_start_ms, session_id, session_created_at_ms, dims_key, dims, n, stats
                 FROM eval_rollups_session_daily r WHERE family IN ("
            );
            query
                .push(" AND bucket_start_ms >= ")
                .push_bind(from_ms)
                .push(" AND bucket_start_ms < ")
                .push_bind(to_ms)
                .push(
                    " AND EXISTS (SELECT 1 FROM eval_session_rollup_days d
                    WHERE d.family = r.family AND d.day_start_ms = r.bucket_start_ms)",
                );
            if let Some(after) = after {
                let key = &after.rollup;
                query.push(" AND (family, bucket_start_ms, session_id, session_created_at_ms, dims_key) > (");
                let mut fields = query.separated(", ");
                fields
                    .push_bind(key.family.as_str())
                    .push_bind(key.bucket_start_ms)
                    .push_bind(&after.session_id)
                    .push_bind(after.session_created_at_ms)
                    .push_bind(&key.dims_key)
                    .push_unseparated(")");
            }
            query.push(" ORDER BY family, bucket_start_ms, session_id, session_created_at_ms, dims_key LIMIT ")
                .push(limit + 1);
            sql::wrap(query.build_query_as())
                .fetch_all(&mut **tx)
                .await?
        });
        let more = rows.len() > limit;
        rows.truncate(limit);
        let rows = rows
            .into_iter()
            .map(|row| {
                Ok(EvalSessionRollupRow {
                    session_id: row.session_id,
                    session_created_at_ms: row.session_created_at_ms,
                    rollup: row.rollup.decode()?,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        Ok((rows, more))
    }

    /// Keyset page in primary-key order, for bucket starts in [from, to).
    pub async fn eval_rollup_rows(
        &self,
        snapshot: &mut EvalReadSnapshot,
        tier: EvalRollupGrain,
        families: &[Family],
        from_ms: i64,
        to_ms: i64,
        after: Option<&EvalRollupRow>,
    ) -> Result<Vec<EvalRollupRow>> {
        self.eval_rollup_page(
            snapshot,
            tier,
            EvalRollupPage {
                families,
                from_ms,
                to_ms,
                after,
                limit: EVAL_ROLLUP_PAGE_SIZE,
            },
        )
        .await
        .map(|(rows, _)| rows)
    }

    pub async fn eval_rollup_page(
        &self,
        snapshot: &mut EvalReadSnapshot,
        tier: EvalRollupGrain,
        page: EvalRollupPage<'_, EvalRollupRow>,
    ) -> Result<(Vec<EvalRollupRow>, bool)> {
        let EvalRollupPage {
            families,
            from_ms,
            to_ms,
            after,
            limit,
        } = page;
        if families.is_empty() || limit == 0 {
            return Ok((Vec::new(), false));
        }
        let limit = limit.min(EVAL_ROLLUP_PAGE_SIZE);
        let table = match tier {
            EvalRollupGrain::Hourly => "eval_rollups_hourly",
            EvalRollupGrain::Daily => "eval_rollups_daily",
        };
        let mut rows: Vec<EncodedRollup> = read_snapshot!(snapshot, |tx, Db| {
            let mut query = family_query!(
                Db,
                families,
                format!(
                    "SELECT family, bucket_start_ms, dims_key, dims, n, stats FROM {table} WHERE family IN ("
                )
            );
            query
                .push(" AND bucket_start_ms >= ")
                .push_bind(from_ms)
                .push(" AND bucket_start_ms < ")
                .push_bind(to_ms);
            if let Some(key) = after {
                query.push(" AND (family, bucket_start_ms, dims_key) > (");
                let mut fields = query.separated(", ");
                fields
                    .push_bind(key.family.as_str())
                    .push_bind(key.bucket_start_ms)
                    .push_bind(&key.dims_key)
                    .push_unseparated(")");
            }
            query
                .push(" ORDER BY family, bucket_start_ms, dims_key LIMIT ")
                .push(limit + 1);
            sql::wrap(query.build_query_as())
                .fetch_all(&mut **tx)
                .await?
        });
        let more = rows.len() > limit;
        rows.truncate(limit);
        let rows = rows
            .into_iter()
            .map(EncodedRollup::decode)
            .collect::<Result<_>>()?;
        Ok((rows, more))
    }

    /// Exclusive upper bound of closed hours through the first pending hour.
    pub async fn eval_rollup_complete_through_ms(
        &self,
        snapshot: &mut EvalReadSnapshot,
    ) -> Result<i64> {
        let closed_before = hour_start(snapshot.as_of_ms);
        Ok(read_snapshot!(snapshot, |tx, _Db| {
            sql::query_scalar("SELECT COALESCE(MIN(bucket_start_ms), $1) FROM eval_rollup_dirty WHERE bucket_start_ms < $1")
                .bind(closed_before).fetch_one(&mut **tx).await?
        }))
    }

    pub async fn eval_projector_updates(
        &self,
        snapshot: &mut EvalReadSnapshot,
    ) -> Result<BTreeMap<String, i64>> {
        let rows: Vec<(String, i64)> = read_snapshot!(snapshot, |tx, _Db| {
            sql::query_as("SELECT family, updated_at_ms FROM eval_projector_state")
                .fetch_all(&mut **tx)
                .await?
        });
        Ok(rows.into_iter().collect())
    }

    /// Counts of pending aggregate work and excluded source observations.
    pub async fn eval_rollup_health_counts(
        &self,
        snapshot: &mut EvalReadSnapshot,
    ) -> Result<(i64, i64, i64)> {
        Ok(read_snapshot!(snapshot, |tx, _Db| {
            sql::query_as(
                "SELECT
                    (SELECT COUNT(*) FROM eval_rollup_dirty),
                    (SELECT COUNT(*) FROM eval_session_rollup_dirty),
                    (SELECT CAST(COALESCE(SUM(excluded_facts), 0) AS BIGINT)
                     FROM eval_session_rollup_days)",
            )
            .fetch_one(&mut **tx)
            .await?
        }))
    }

    pub async fn eval_session_rollup_late_facts(
        &self,
        snapshot: &mut EvalReadSnapshot,
    ) -> Result<i64> {
        Ok(read_snapshot!(snapshot, |tx, _Db| {
            sql::query_scalar(SELECT_SESSION_LATE_FACTS)
                .fetch_one(&mut **tx)
                .await?
        }))
    }

    pub async fn eval_health_counts(&self, since_ms: i64) -> Result<EvalHealthCounts> {
        let mut snapshot = self.begin_eval_read_snapshot().await?;
        let counts = self
            .eval_health_counts_in_snapshot(&mut snapshot, since_ms)
            .await?;
        snapshot.finish().await?;
        Ok(counts)
    }

    pub async fn eval_health_counts_in_snapshot(
        &self,
        snapshot: &mut EvalReadSnapshot,
        since_ms: i64,
    ) -> Result<EvalHealthCounts> {
        let (backend, bytes) = match &mut snapshot.transaction {
            EvalReadTransaction::Postgres(_) => ("postgres", None),
            EvalReadTransaction::Sqlite(tx) => {
                let pages: i64 = sql::query_scalar("PRAGMA page_count")
                    .fetch_one(&mut **tx)
                    .await?;
                let page_bytes: i64 = sql::query_scalar("PRAGMA page_size")
                    .fetch_one(&mut **tx)
                    .await?;
                ("sqlite", pages.checked_mul(page_bytes))
            }
        };

        let mut counts = EvalHealthCounts {
            backend,
            bytes,
            rows: read_snapshot!(snapshot, |tx, _Db| sql::query_scalar(
                "SELECT COUNT(*) FROM eval_facts"
            )
            .fetch_one(&mut **tx)
            .await)?,
            session_daily_late_facts: read_snapshot!(snapshot, |tx, _Db| {
                sql::query_scalar(SELECT_SESSION_LATE_FACTS)
                    .fetch_one(&mut **tx)
                    .await
            })?,
            ..EvalHealthCounts::default()
        };

        let families: Vec<(String, i64)> = read_snapshot!(snapshot, |tx, _Db| sql::query_as(
            "SELECT family, COUNT(*) FROM eval_facts WHERE observed_at_ms >= $1 GROUP BY family"
        )
        .bind(since_ms)
        .fetch_all(&mut **tx)
        .await)?;
        counts.facts = families
            .into_iter()
            .filter_map(|(family, n)| Some((Family::parse(&family)?, n)))
            .collect();

        let projectors: Vec<(String, String, i64, Option<String>, i64)> = read_snapshot!(
            snapshot,
            |tx, _Db| {
                sql::query_as(
            "SELECT family, cursor, rows_projected, last_error_code, updated_at_ms FROM eval_projector_state"
        ).fetch_all(&mut **tx).await
            }
        )?;
        for (family, cursor, n, error, at_ms) in projectors {
            counts
                .projectors
                .insert(family, decode_projector((cursor, n, error, at_ms))?);
        }

        let intervals: Vec<String> = read_snapshot!(snapshot, |tx, _Db| {
            sql::query_scalar(
            "SELECT measures FROM eval_facts WHERE family = 'lane_health' AND lane = 'capture' AND observed_at_ms >= $1"
        ).bind(since_ms).fetch_all(&mut **tx).await
        })?;
        for interval in intervals {
            let measures: BTreeMap<String, i64> =
                serde_json::from_str(&interval).context("decoding eval capture health")?;
            counts.emitted = counts
                .emitted
                .saturating_add(measures.get("emitted").copied().unwrap_or(0));
            counts.dropped = counts
                .dropped
                .saturating_add(measures.get("dropped").copied().unwrap_or(0));
        }
        Ok(counts)
    }
}
