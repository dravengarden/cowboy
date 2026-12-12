//! Reconcile and materialize session-incarnation rollups in bounded passes.

use std::{collections::BTreeMap, time::Duration};

use anyhow::{Result, ensure};
use tokio::time::{Instant, timeout_at};

use super::rollups::{Aggregate, RollupInput};
use super::tier_reads::{EvalReadSnapshot, EvalReadTransaction, read_snapshot};
use super::{EVAL_DAY_MS, EvalLedger, Family, eval_day_start, now_ms, read_ledger, write_ledger};
use crate::{
    digest::hex_sha256,
    store::{Store, observed_sql as sql},
};

const MAX_RAW_ROWS: usize = 200_000;
const MAX_ELAPSED: Duration = Duration::from_secs(10);
const RECONCILE_PAIRS: usize = 14;
const RAW_PAGE: usize = 1_000;
const WRITE_BATCH: usize = 100;
const DIRTY_PAGE: usize = 500;

pub struct EvalSessionRollupBudget {
    pub(super) rows_left: usize,
    pub(super) deadline: Instant,
}

impl Default for EvalSessionRollupBudget {
    fn default() -> Self {
        Self {
            rows_left: MAX_RAW_ROWS,
            deadline: Instant::now() + MAX_ELAPSED,
        }
    }
}

impl EvalSessionRollupBudget {
    fn exhausted(&self) -> bool {
        self.rows_left == 0 || Instant::now() >= self.deadline
    }
}

type DirtyPosition = (i64, String);

#[derive(Default)]
pub struct EvalSessionRollupMaintenance {
    // These positions rotate work within the durable dirty queue and through
    // reconciliation. Restarting repeats checks without losing pending work.
    dirty_after: Option<DirtyPosition>,
    reconcile_next: Option<(i64, usize)>,
}

impl EvalSessionRollupMaintenance {
    pub async fn run(&mut self, store: &Store, now: i64, reconcile_from: i64) -> Result<()> {
        self.run_bounded(
            store,
            now,
            reconcile_from,
            &mut EvalSessionRollupBudget::default(),
        )
        .await
    }

    pub(super) async fn run_bounded(
        &mut self,
        store: &Store,
        now: i64,
        reconcile_from: i64,
        budget: &mut EvalSessionRollupBudget,
    ) -> Result<()> {
        if !store.evals_mode().enabled() || budget.exhausted() {
            return Ok(());
        }
        let today = eval_day_start(now);
        let deadline = budget.deadline;
        let work = async {
            self.reconcile(store, today, eval_day_start(reconcile_from), budget)
                .await?;
            self.fold_dirty(store, today, budget).await
        };
        timeout_at(deadline, work).await.unwrap_or(Ok(()))
    }

    async fn reconcile(
        &mut self,
        store: &Store,
        today: i64,
        since: i64,
        budget: &mut EvalSessionRollupBudget,
    ) -> Result<()> {
        let (mut day, mut index) = self
            .reconcile_next
            .filter(|(day, _)| *day <= today)
            .unwrap_or((today, 0));
        for _ in 0..RECONCILE_PAIRS {
            if budget.exhausted() {
                break;
            }
            if day < since {
                self.reconcile_next = None;
                break;
            }
            store
                .reconcile_eval_session_rollup_day(Family::ALL[index], day, budget)
                .await?;
            index += 1;
            if index == Family::ALL.len() {
                day = day.saturating_sub(EVAL_DAY_MS);
                index = 0;
            }
            self.reconcile_next = Some((day, index));
        }
        Ok(())
    }

    async fn fold_dirty(
        &mut self,
        store: &Store,
        today: i64,
        budget: &mut EvalSessionRollupBudget,
    ) -> Result<()> {
        while !budget.exhausted() {
            let dirty = store
                .eval_dirty_session_days(today, self.dirty_after.as_ref())
                .await?;
            let last_page = dirty.len() < DIRTY_PAGE;
            for (day, name) in dirty {
                if budget.exhausted() {
                    return Ok(());
                }
                let family = Family::parse(&name)
                    .ok_or_else(|| anyhow::anyhow!("unknown session rollup family"))?;
                // Advance even if a single oversized day consumes the pass.
                // The next sweep revisits it and newer days still make progress.
                self.dirty_after = Some((day, name));
                store
                    .upsert_eval_session_rollups_for_day(family, day, budget)
                    .await?;
            }
            if last_page {
                self.dirty_after = None;
                break;
            }
        }
        Ok(())
    }
}

#[derive(sqlx::FromRow)]
struct SessionFact {
    fact_id: String,
    observed_at_ms: i64,
    session_id: Option<String>,
    session_created_at_ms: Option<i64>,
    #[sqlx(flatten)]
    input: RollupInput,
}

#[derive(sqlx::FromRow)]
struct DayVersion {
    token: String,
    materialized_at_ms: Option<i64>,
}

#[derive(Default)]
struct DayFold {
    source_facts: i64,
    excluded_facts: i64,
    groups: BTreeMap<(String, i64, String), Aggregate>,
}

impl DayFold {
    fn observe(&mut self, family: Family, fact: SessionFact) -> Result<()> {
        if let (Some(id), Some(created)) = (fact.session_id, fact.session_created_at_ms) {
            self.source_facts += 1;
            self.groups
                .entry((id, created, fact.input.group(family)?))
                .or_default()
                .observe(family, &fact.input)?;
        } else {
            self.excluded_facts += 1;
        }
        Ok(())
    }

    fn encode(&mut self, deadline: Instant) -> Result<Option<Vec<EncodedGroup>>> {
        let mut encoded = Vec::with_capacity(self.groups.len());
        for ((session_id, created, dims), group) in std::mem::take(&mut self.groups) {
            if Instant::now() >= deadline {
                return Ok(None);
            }
            encoded.push(EncodedGroup {
                session_id,
                created,
                dims_key: hex_sha256(dims.as_bytes()),
                dims,
                n: group.n,
                stats: serde_json::to_string(&group.stats)?,
            });
        }
        Ok(Some(encoded))
    }
}

struct EncodedGroup {
    session_id: String,
    created: i64,
    dims_key: String,
    dims: String,
    n: i64,
    stats: String,
}

async fn fold_session_day(
    snapshot: &mut EvalReadSnapshot,
    family: Family,
    day: i64,
    budget: &mut EvalSessionRollupBudget,
) -> Result<Option<DayFold>> {
    let mut fold = DayFold::default();
    let mut after = (day, String::new());
    while !budget.exhausted() {
        let limit = budget.rows_left.min(RAW_PAGE);
        let facts: Vec<SessionFact> = read_snapshot!(snapshot, |tx, _Db| {
            sql::query_as(
                "SELECT fact_id, observed_at_ms, session_id, session_created_at_ms,
                        provider, model, account_id, machine_id, execution_mode, session_origin, dims, measures
                 FROM eval_facts WHERE family = $1 AND observed_at_ms >= $2 AND observed_at_ms < $3
                 AND (observed_at_ms, fact_id) > ($4, $5)
                 ORDER BY observed_at_ms, fact_id LIMIT $6",
            )
            .bind(family.as_str()).bind(day).bind(day.saturating_add(EVAL_DAY_MS))
            .bind(after.0).bind(&after.1).bind(i64::try_from(limit)?)
            .fetch_all(&mut **tx).await?
        });
        budget.rows_left -= facts.len();
        let complete = facts.len() < limit;
        if let Some(last) = facts.last() {
            after = (last.observed_at_ms, last.fact_id.clone());
        }
        for fact in facts {
            fold.observe(family, fact)?;
        }
        if complete {
            return Ok(Some(fold));
        }
        if budget.rows_left == 0 {
            // Confirm an exact fit with an index-only probe. No additional
            // fact is fetched or decoded after the row budget is spent.
            let more: bool = read_snapshot!(snapshot, |tx, _Db| {
                sql::query_scalar(
                    "SELECT EXISTS (SELECT 1 FROM eval_facts
                     WHERE family = $1 AND observed_at_ms < $2 AND (observed_at_ms, fact_id) > ($3, $4))",
                )
                .bind(family.as_str()).bind(day.saturating_add(EVAL_DAY_MS))
                .bind(after.0).bind(&after.1).fetch_one(&mut **tx).await?
            });
            return Ok((!more).then_some(fold));
        }
    }
    Ok(None)
}

impl Store {
    /// Fold on a reader, then atomically replace the aggregate rows and
    /// coverage for a pending day. A racing capture keeps its newer mark.
    pub async fn upsert_eval_session_rollups_for_day(
        &self,
        family: Family,
        day: i64,
        budget: &mut EvalSessionRollupBudget,
    ) -> Result<bool> {
        if !self.evals_mode().enabled() || budget.exhausted() {
            return Ok(false);
        }
        ensure!(
            day == eval_day_start(day),
            "misaligned eval session rollup day"
        );
        timeout_at(
            budget.deadline,
            self.refresh_eval_session_day(family, day, budget),
        )
        .await
        .unwrap_or(Ok(false))
    }

    async fn refresh_eval_session_day(
        &self,
        family: Family,
        day: i64,
        budget: &mut EvalSessionRollupBudget,
    ) -> Result<bool> {
        let mut snapshot = self.begin_eval_read_snapshot().await?;
        if day < snapshot.sealed_before_ms {
            return Ok(false);
        }
        let version: Option<DayVersion> = read_snapshot!(snapshot, |tx, _Db| {
            sql::query_as(
                "SELECT q.token, d.materialized_at_ms FROM eval_session_rollup_dirty q
                 LEFT JOIN eval_session_rollup_days d USING (family, day_start_ms)
                 WHERE q.family = $1 AND q.day_start_ms = $2 AND (d.state IS NULL OR d.state = 'materialized')",
            )
            .bind(family.as_str()).bind(day).fetch_optional(&mut **tx).await?
        });
        let Some(version) = version else {
            return Ok(false);
        };
        let folded = fold_session_day(&mut snapshot, family, day, budget).await?;
        snapshot.finish().await?;
        let Some(mut fold) = folded else {
            return Ok(false);
        };
        let Some(rows) = fold.encode(budget.deadline)? else {
            return Ok(false);
        };
        self.publish_eval_session_day(family, day, version, &fold, &rows)
            .await
    }

    async fn eval_dirty_session_days(
        &self,
        today: i64,
        after: Option<&DirtyPosition>,
    ) -> Result<Vec<DirtyPosition>> {
        let (day, family) = after.map_or((i64::MIN, ""), |(day, family)| (*day, family.as_str()));
        Ok(read_ledger!(self.eval_ledger()?, |pool| {
            sql::query_as(
                "SELECT day_start_ms, family FROM eval_session_rollup_dirty
                 WHERE (day_start_ms, family) > ($1, $2) AND day_start_ms <= $3
                   AND day_start_ms >= COALESCE(
                       (SELECT CAST(value AS BIGINT) FROM eval_meta WHERE key = 'session_daily_sealed_before_ms'),
                       CAST('-9223372036854775808' AS BIGINT)
                   )
                 ORDER BY day_start_ms, family LIMIT $4",
            )
            .bind(day).bind(family).bind(today).bind(i64::try_from(DIRTY_PAGE)?)
            .fetch_all(pool).await?
        }))
    }

    async fn reconcile_eval_session_rollup_day(
        &self,
        family: Family,
        day: i64,
        budget: &mut EvalSessionRollupBudget,
    ) -> Result<()> {
        // COUNT uses only index keys. Charge even those keys to the row
        // budget. A pending unit already has a fold scheduled.
        let limit = i64::try_from(budget.rows_left)?;
        let counts: Option<(Option<i64>, i64)> = read_ledger!(self.eval_ledger()?, |pool| {
            sql::query_as(
                "SELECT (SELECT source_facts + excluded_facts FROM eval_session_rollup_days
                         WHERE family = $1 AND day_start_ms = $2),
                        (SELECT COUNT(*) FROM (
                             SELECT 1 FROM eval_facts
                             WHERE family = $1 AND observed_at_ms >= $2 AND observed_at_ms < $3
                             LIMIT $4
                        ) retained)
                 WHERE $2 >= COALESCE(
                     (SELECT CAST(value AS BIGINT) FROM eval_meta WHERE key = 'session_daily_sealed_before_ms'),
                     CAST('-9223372036854775808' AS BIGINT)
                 ) AND NOT EXISTS (
                     SELECT 1 FROM eval_session_rollup_dirty WHERE family = $1 AND day_start_ms = $2
                 )",
            )
            .bind(family.as_str()).bind(day).bind(day.saturating_add(EVAL_DAY_MS)).bind(limit)
            .fetch_optional(pool).await?
        });
        let Some((saved, raw)) = counts else {
            return Ok(());
        };
        budget.rows_left -= usize::try_from(raw)?;
        let needs_fold = saved.is_none_or(|saved| saved < raw || (raw < limit && saved != raw));
        if needs_fold {
            let token = format!("{:032x}", rand::random::<u128>());
            write_ledger!(self, |tx| {
                sql::query(
                    "INSERT INTO eval_session_rollup_dirty (family, day_start_ms, token)
                     SELECT $1, $2, $3 WHERE $2 >= COALESCE(
                         (SELECT CAST(value AS BIGINT) FROM eval_meta WHERE key = 'session_daily_sealed_before_ms'),
                         CAST('-9223372036854775808' AS BIGINT)
                     ) ON CONFLICT (family, day_start_ms) DO NOTHING",
                )
                .bind(family.as_str()).bind(day).bind(token).execute(&mut *tx).await?;
            });
        }
        Ok(())
    }
}

macro_rules! publish_day {
    ($tx:ident, $db:ty, $family:expr, $day:expr, $version:expr, $fold:expr, $rows:expr) => {{
        let materialized_at = now_ms().max(
            $version.materialized_at_ms.unwrap_or(i64::MIN).saturating_add(1),
        );
        // The version check prevents a fold overtaken by another publisher
        // from replacing its newer rows. A new dirty token alone still
        // permits publishing the snapshot, which keeps busy days progressing.
        let published = sql::query(
            "INSERT INTO eval_session_rollup_days
                (family, day_start_ms, state, source_facts, excluded_facts, materialized_at_ms)
             SELECT $1, $2, 'materialized', $3, $4, $5
             WHERE EXISTS (
                 SELECT 1 FROM eval_session_rollup_dirty WHERE family = $1 AND day_start_ms = $2
             ) AND $2 >= COALESCE(
                 (SELECT CAST(value AS BIGINT) FROM eval_meta WHERE key = 'session_daily_sealed_before_ms'),
                 CAST('-9223372036854775808' AS BIGINT)
             )
             ON CONFLICT (family, day_start_ms) DO UPDATE SET
                 source_facts = excluded.source_facts, excluded_facts = excluded.excluded_facts,
                 materialized_at_ms = excluded.materialized_at_ms
             WHERE eval_session_rollup_days.state = 'materialized'
               AND eval_session_rollup_days.materialized_at_ms = $6",
        )
        .bind($family).bind($day).bind($fold.source_facts).bind($fold.excluded_facts)
        .bind(materialized_at).bind($version.materialized_at_ms)
        .execute(&mut *$tx).await?.rows_affected() == 1;
        if published {
            sql::query("DELETE FROM eval_rollups_session_daily WHERE family = $1 AND bucket_start_ms = $2")
                .bind($family).bind($day).execute(&mut *$tx).await?;
            for batch in $rows.chunks(WRITE_BATCH) {
                let mut insert = sqlx::QueryBuilder::<$db>::new(
                    "INSERT INTO eval_rollups_session_daily
                     (family, bucket_start_ms, session_id, session_created_at_ms, dims_key, dims, n, stats) ",
                );
                insert.push_values(batch, |mut values, row| {
                    values.push_bind($family).push_bind($day).push_bind(&row.session_id)
                        .push_bind(row.created).push_bind(&row.dims_key).push_bind(&row.dims)
                        .push_bind(row.n).push_bind(&row.stats);
                });
                sql::wrap(insert.build()).execute(&mut *$tx).await?;
            }
            sql::query(
                "DELETE FROM eval_session_rollup_dirty WHERE family = $1 AND day_start_ms = $2 AND token = $3",
            )
            .bind($family).bind($day).bind($version.token).execute(&mut *$tx).await?;
        }
        published
    }};
}

impl Store {
    async fn publish_eval_session_day(
        &self,
        family: Family,
        day: i64,
        version: DayVersion,
        fold: &DayFold,
        rows: &[EncodedGroup],
    ) -> Result<bool> {
        let family = family.as_str();
        let published = match self.eval_ledger()? {
            EvalLedger::Postgres(pool) => {
                let mut tx = sql::begin(pool).await?;
                let published = publish_day!(tx, sqlx::Postgres, family, day, version, fold, rows);
                sql::commit(tx).await?;
                published
            }
            EvalLedger::Sqlite(ledger) => {
                let mut tx = sql::immediate(ledger.writer(), "eval_ledger").await?;
                let published = publish_day!(tx, sqlx::Sqlite, family, day, version, fold, rows);
                sql::commit(tx).await?;
                published
            }
        };
        Ok(published)
    }
}
