//! Snapshot reads over the Evals ledger's materialized tiers.

use std::collections::BTreeMap;

use anyhow::{Result, anyhow};
use serde::Serialize;
use serde_json::Value;
use sqlx::{Postgres, Sqlite, Transaction};

use super::ledger::hour_start;
use super::retention::{SELECT_SESSION_LATE_FACTS, SELECT_SESSION_SEAL};
use super::{EVAL_DAY_MS, EvalLedger, EvalRollupGrain, EvalRollupMeasure, Family, now_ms};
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
        if families.is_empty() {
            return Ok(Vec::new());
        }
        let rows: Vec<EncodedSessionRollup> = read_snapshot!(snapshot, |tx, Db| {
            let mut query = family_query!(
                Db, families,
                "SELECT family, bucket_start_ms, session_id, session_created_at_ms, dims_key, dims, n, stats
                 FROM eval_rollups_session_daily r WHERE family IN ("
            );
            query
                .push(" AND bucket_start_ms >= ")
                .push_bind(from_day_ms)
                .push(" AND bucket_start_ms < ")
                .push_bind(to_day_ms)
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
                .push(EVAL_ROLLUP_PAGE_SIZE);
            sql::wrap(query.build_query_as())
                .fetch_all(&mut **tx)
                .await?
        });
        rows.into_iter()
            .map(|row| {
                Ok(EvalSessionRollupRow {
                    session_id: row.session_id,
                    session_created_at_ms: row.session_created_at_ms,
                    rollup: row.rollup.decode()?,
                })
            })
            .collect()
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
        if families.is_empty() {
            return Ok(Vec::new());
        }
        let table = match tier {
            EvalRollupGrain::Hourly => "eval_rollups_hourly",
            EvalRollupGrain::Daily => "eval_rollups_daily",
        };
        let rows: Vec<EncodedRollup> = read_snapshot!(snapshot, |tx, Db| {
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
                .push(EVAL_ROLLUP_PAGE_SIZE);
            sql::wrap(query.build_query_as())
                .fetch_all(&mut **tx)
                .await?
        });
        rows.into_iter().map(EncodedRollup::decode).collect()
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
}
