use std::collections::BTreeMap;

use anyhow::{Context as _, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::ledger::{MARK_DIRTY, decode_projector, hour_start};
use super::{
    EvalLedger, EvalProjectorState, Family, canonical_json, is_token48, read_ledger, write_ledger,
};
use crate::store::{Store, observed_sql as sql, strip_nul_str};

pub const EVAL_HOUR_MS: i64 = 3_600_000;
pub const EVAL_DAY_MS: i64 = 24 * EVAL_HOUR_MS;
const PRUNE_BATCH: i64 = 5_000;

#[must_use]
pub const fn eval_day_start(at_ms: i64) -> i64 {
    at_ms.saturating_sub(at_ms.rem_euclid(EVAL_DAY_MS))
}

pub(super) const SELECT_SESSION_SEAL: &str = "SELECT COALESCE(
    (SELECT CAST(value AS BIGINT) FROM eval_meta WHERE key = 'session_daily_sealed_before_ms'),
    CAST('-9223372036854775808' AS BIGINT)
)";
pub(super) const SELECT_SESSION_LATE_FACTS: &str = "SELECT COALESCE(
    (SELECT CAST(value AS BIGINT) FROM eval_meta WHERE key = 'session_daily_late_facts'), 0
)";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EvalRollupGrain {
    Hourly,
    Daily,
}

impl EvalRollupGrain {
    fn bucket_size_ms(self) -> i64 {
        match self {
            Self::Hourly => EVAL_HOUR_MS,
            Self::Daily => EVAL_DAY_MS,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EvalRollup {
    pub family: Family,
    pub bucket_start_ms: i64,
    pub dims_key: String,
    pub dims: Value,
    pub n: i64,
    pub stats: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, sqlx::FromRow)]
pub struct EvalAccountWindow {
    pub account_id: String,
    pub provider: String,
    pub limit_id: String,
    pub observed_at_ms: i64,
    pub used_ppm: i64,
    pub resets_at_ms: Option<i64>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct EvalHealthCounts {
    pub backend: &'static str,
    pub rows: i64,
    pub bytes: Option<i64>,
    pub emitted: i64,
    pub dropped: i64,
    pub session_daily_late_facts: i64,
    pub projectors: BTreeMap<String, EvalProjectorState>,
    pub facts: BTreeMap<Family, i64>,
}

macro_rules! seal_session_days {
    ($tx:ident, $requested:expr) => {{
        let previous: i64 = sql::query_scalar(SELECT_SESSION_SEAL)
            .fetch_one(&mut *$tx)
            .await?;
        let pending: Option<i64> = sql::query_scalar(
            "SELECT MIN(day_start_ms) FROM eval_session_rollup_dirty
             WHERE day_start_ms >= $1 AND day_start_ms < $2",
        )
        .bind(previous)
        .bind($requested)
        .fetch_one(&mut *$tx)
        .await?;
        let cutoff = pending.unwrap_or($requested).max(previous);
        if cutoff > previous {
            sql::query(
                "UPDATE eval_session_rollup_days SET state = 'sealed'
                 WHERE day_start_ms >= $1 AND day_start_ms < $2 AND state = 'materialized'",
            )
            .bind(previous)
            .bind(cutoff)
            .execute(&mut *$tx)
            .await?;
            sql::query(
                "INSERT INTO eval_meta (key, value) VALUES ('session_daily_sealed_before_ms', $1)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            )
            .bind(cutoff.to_string())
            .execute(&mut *$tx)
            .await?;
        }
        cutoff
    }};
}

impl Store {
    pub async fn mark_eval_rollup_dirty(&self, family: Family, observed_at_ms: i64) -> Result<()> {
        if self.evals_mode().enabled() {
            write_ledger!(self, |tx| {
                sql::query(MARK_DIRTY)
                    .bind(family.as_str())
                    .bind(hour_start(observed_at_ms))
                    .execute(&mut *tx)
                    .await?;
            });
        }
        Ok(())
    }

    pub async fn upsert_eval_rollups(
        &self,
        grain: EvalRollupGrain,
        rows: &[EvalRollup],
    ) -> Result<()> {
        if !self.evals_mode().enabled() || rows.is_empty() {
            return Ok(());
        }
        let table = match grain {
            EvalRollupGrain::Hourly => "eval_rollups_hourly",
            EvalRollupGrain::Daily => "eval_rollups_daily",
        };
        let query = format!(
            "INSERT INTO {table} (family, bucket_start_ms, dims_key, dims, n, stats)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (family, bucket_start_ms, dims_key) DO UPDATE SET
                dims = excluded.dims, n = excluded.n, stats = excluded.stats"
        );
        let prepared = rows
            .iter()
            .map(|row| {
                ensure!(
                    row.bucket_start_ms.rem_euclid(grain.bucket_size_ms()) == 0,
                    "misaligned eval rollup bucket"
                );
                ensure!(
                    row.dims.is_object() && row.stats.is_object() && row.n >= 0,
                    "invalid eval rollup"
                );
                Ok((
                    row,
                    canonical_json(row.dims.clone())?,
                    canonical_json(row.stats.clone())?,
                ))
            })
            .collect::<Result<Vec<_>>>()?;

        write_ledger!(self, |tx| {
            for (row, dims, stats) in &prepared {
                sql::query(&query)
                    .bind(row.family.as_str())
                    .bind(row.bucket_start_ms)
                    .bind(&row.dims_key)
                    .bind(dims)
                    .bind(row.n)
                    .bind(stats)
                    .execute(&mut *tx)
                    .await?;
            }
        });
        Ok(())
    }

    /// Delete at most one bounded batch. The caller decides when to yield
    /// between batches and supplies the cutoff from the Service config.
    pub async fn prune_eval_facts_before(&self, family: Family, cutoff_ms: i64) -> Result<u64> {
        if !self.evals_mode().enabled() {
            return Ok(0);
        }
        Ok(write_ledger!(self, |tx| {
            sql::query(
                "DELETE FROM eval_facts WHERE fact_id IN (
                    SELECT fact_id FROM eval_facts WHERE family = $1 AND observed_at_ms < $2
                    ORDER BY observed_at_ms, fact_id LIMIT $3
                )",
            )
            .bind(family.as_str())
            .bind(cutoff_ms)
            .bind(PRUNE_BATCH)
            .execute(&mut *tx)
            .await?
            .rows_affected()
        }))
    }

    /// Fence raw pruning at a UTC day boundary. Pending days keep their raw
    /// input until maintenance has published their latest fold. The persisted
    /// boundary also protects days whose rows have since expired.
    pub async fn seal_eval_session_rollup_days_before(&self, cutoff_ms: i64) -> Result<i64> {
        let requested = eval_day_start(cutoff_ms);
        if !self.evals_mode().enabled() {
            return Ok(requested);
        }
        let cutoff = match self.eval_ledger()? {
            EvalLedger::Postgres(pool) => {
                let mut tx = sql::begin(pool).await?;
                // A raw insert and its dirty mark commit together. Take
                // this lock before looking at the marks so a racing insert
                // either delays sealing or sees the new late-fact boundary.
                sql::query("LOCK TABLE eval_facts IN SHARE ROW EXCLUSIVE MODE")
                    .execute(&mut *tx)
                    .await?;
                let cutoff = seal_session_days!(tx, requested);
                sql::commit(tx).await?;
                cutoff
            }
            EvalLedger::Sqlite(ledger) => {
                let mut tx = sql::immediate(ledger.writer(), "eval_ledger").await?;
                let cutoff = seal_session_days!(tx, requested);
                sql::commit(tx).await?;
                cutoff
            }
        };
        Ok(cutoff.min(requested))
    }

    pub async fn prune_eval_session_rollups_before(&self, cutoff_ms: i64) -> Result<u64> {
        if !self.evals_mode().enabled() {
            return Ok(0);
        }
        let cutoff = eval_day_start(cutoff_ms);
        Ok(write_ledger!(self, |tx| {
            let days = sql::query(
                "DELETE FROM eval_session_rollup_days WHERE (family, day_start_ms) IN (
                    SELECT family, day_start_ms FROM eval_session_rollup_days WHERE day_start_ms < $1
                    ORDER BY day_start_ms, family LIMIT $2
                )",
            )
            .bind(cutoff).bind(PRUNE_BATCH).execute(&mut *tx).await?.rows_affected();
            let rows = sql::query(
                "DELETE FROM eval_rollups_session_daily
                 WHERE (family, bucket_start_ms, session_id, session_created_at_ms, dims_key) IN (
                    SELECT family, bucket_start_ms, session_id, session_created_at_ms, dims_key
                    FROM eval_rollups_session_daily r WHERE bucket_start_ms < $1
                    AND NOT EXISTS (
                        SELECT 1 FROM eval_session_rollup_days d
                        WHERE d.family = r.family AND d.day_start_ms = r.bucket_start_ms
                    )
                    ORDER BY bucket_start_ms, family, session_id, session_created_at_ms, dims_key LIMIT $2
                )",
            )
            .bind(cutoff).bind(PRUNE_BATCH).execute(&mut *tx).await?.rows_affected();
            days.max(rows)
        }))
    }

    pub async fn prune_eval_hourly_before(&self, cutoff_ms: i64) -> Result<u64> {
        if !self.evals_mode().enabled() {
            return Ok(0);
        }
        Ok(write_ledger!(self, |tx| {
            sql::query(
                "DELETE FROM eval_rollups_hourly WHERE (family, bucket_start_ms, dims_key) IN (
                    SELECT family, bucket_start_ms, dims_key FROM eval_rollups_hourly
                    WHERE bucket_start_ms < $1
                    ORDER BY bucket_start_ms, family, dims_key LIMIT $2
                )",
            )
            .bind(cutoff_ms)
            .bind(PRUNE_BATCH)
            .execute(&mut *tx)
            .await?
            .rows_affected()
        }))
    }

    pub async fn prune_eval_account_windows_before(&self, cutoff_ms: i64) -> Result<u64> {
        if !self.evals_mode().enabled() {
            return Ok(0);
        }
        Ok(write_ledger!(self, |tx| {
            sql::query(
                "DELETE FROM eval_account_windows WHERE (account_id, limit_id, observed_at_ms) IN (
                    SELECT account_id, limit_id, observed_at_ms FROM eval_account_windows
                    WHERE observed_at_ms < $1
                    ORDER BY observed_at_ms, account_id, limit_id LIMIT $2
                )",
            )
            .bind(cutoff_ms)
            .bind(PRUNE_BATCH)
            .execute(&mut *tx)
            .await?
            .rows_affected()
        }))
    }

    /// Persist a normalized observation. Replayed observations keep their
    /// original values so a repeated source delivery cannot rewrite history.
    pub async fn insert_eval_account_window(&self, window: &EvalAccountWindow) -> Result<bool> {
        if !self.evals_mode().enabled() {
            return Ok(false);
        }
        ensure!(
            is_token48(&window.limit_id),
            "invalid eval account limit id"
        );
        ensure!(
            (0..=1_000_000).contains(&window.used_ppm),
            "invalid eval account use in ppm"
        );
        Ok(write_ledger!(self, |tx| {
            sql::query(
                "INSERT INTO eval_account_windows (account_id, provider, limit_id, observed_at_ms, used_ppm, resets_at_ms)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (account_id, limit_id, observed_at_ms) DO NOTHING"
            )
            .bind(strip_nul_str(&window.account_id)).bind(strip_nul_str(&window.provider)).bind(&window.limit_id)
            .bind(window.observed_at_ms).bind(window.used_ppm).bind(window.resets_at_ms)
            .execute(&mut *tx).await?.rows_affected() == 1
        }))
    }

    /// Keyset read over normalized account observations. A projector can
    /// replay its lookback by omitting `after` on the first page.
    pub async fn eval_account_windows(
        &self,
        since_ms: i64,
        after: Option<&EvalAccountWindow>,
        limit: u32,
    ) -> Result<Vec<EvalAccountWindow>> {
        let time = after.map(|row| row.observed_at_ms);
        let account = after.map(|row| row.account_id.as_str());
        let key = after.map(|row| row.limit_id.as_str());
        Ok(read_ledger!(self.eval_ledger()?, |pool| {
            sql::query_as(
            "SELECT account_id, provider, limit_id, observed_at_ms, used_ppm, resets_at_ms
             FROM eval_account_windows WHERE observed_at_ms >= $1
               AND (CAST($2 AS BIGINT) IS NULL OR (observed_at_ms, account_id, limit_id) > ($2, $3, $4))
             ORDER BY observed_at_ms, account_id, limit_id LIMIT $5"
        )
        .bind(since_ms).bind(time).bind(account).bind(key).bind(i64::from(limit))
        .fetch_all(pool).await
        })?)
    }

    pub async fn eval_health_counts(&self, since_ms: i64) -> Result<EvalHealthCounts> {
        let (backend, bytes) = match self.eval_ledger()? {
            EvalLedger::Postgres(_) => ("postgres", None),
            EvalLedger::Sqlite(ledger) => {
                let pages: i64 = sql::query_scalar("PRAGMA page_count")
                    .fetch_one(ledger.readers())
                    .await?;
                let page_bytes: i64 = sql::query_scalar("PRAGMA page_size")
                    .fetch_one(ledger.readers())
                    .await?;
                ("sqlite", pages.checked_mul(page_bytes))
            }
        };

        let mut counts = EvalHealthCounts {
            backend,
            bytes,
            rows: read_ledger!(self.eval_ledger()?, |pool| sql::query_scalar(
                "SELECT COUNT(*) FROM eval_facts"
            )
            .fetch_one(pool)
            .await)?,
            session_daily_late_facts: read_ledger!(self.eval_ledger()?, |pool| {
                sql::query_scalar(SELECT_SESSION_LATE_FACTS)
                    .fetch_one(pool)
                    .await
            })?,
            ..EvalHealthCounts::default()
        };

        let families: Vec<(String, i64)> =
            read_ledger!(self.eval_ledger()?, |pool| sql::query_as(
                "SELECT family, COUNT(*) FROM eval_facts WHERE observed_at_ms >= $1 GROUP BY family"
            )
            .bind(since_ms)
            .fetch_all(pool)
            .await)?;
        counts.facts = families
            .into_iter()
            .filter_map(|(family, n)| Some((Family::parse(&family)?, n)))
            .collect();

        let projectors: Vec<(String, String, i64, Option<String>, i64)> = read_ledger!(
            self.eval_ledger()?,
            |pool| {
                sql::query_as(
            "SELECT family, cursor, rows_projected, last_error_code, updated_at_ms FROM eval_projector_state"
        ).fetch_all(pool).await
            }
        )?;
        for (family, cursor, n, error, at_ms) in projectors {
            counts
                .projectors
                .insert(family, decode_projector((cursor, n, error, at_ms))?);
        }

        let intervals: Vec<String> = read_ledger!(self.eval_ledger()?, |pool| {
            sql::query_scalar(
            "SELECT measures FROM eval_facts WHERE family = 'lane_health' AND lane = 'capture' AND observed_at_ms >= $1"
        ).bind(since_ms).fetch_all(pool).await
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
