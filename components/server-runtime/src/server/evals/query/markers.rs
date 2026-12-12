use serde_json::{Value, json};
use tokio::time::timeout_at;

use crate::config::schema::EVALS_RAW_RETENTION_DAYS;
use crate::store::eval_facts::{EVAL_DAY_MS, Family, eval_day_start};

use super::{Bounds, Context, Data, Failure, ScanPlan, Tier};

const LIMIT: usize = 20;

pub(in crate::server::evals) fn raw_floor(ctx: &Context<'_>) -> i64 {
    let days = ctx.state.service_config.get(&EVALS_RAW_RETENTION_DAYS);
    eval_day_start(ctx.now - days * EVAL_DAY_MS)
}

pub(in crate::server::evals) fn plan_markers(plan: &mut ScanPlan, bounds: Bounds, raw_floor: i64) {
    plan.require(
        Tier::Daily,
        &[Family::ReleaseMarker],
        day_bounds(bounds, raw_floor),
    );
}

fn day_bounds(bounds: Bounds, raw_floor: i64) -> Bounds {
    if bounds.from_ms >= raw_floor {
        return Bounds::new(raw_floor, raw_floor);
    }
    let end = eval_day_start(bounds.to_ms + EVAL_DAY_MS - 1).min(raw_floor);
    Bounds::new(eval_day_start(bounds.from_ms), end)
}

pub(in crate::server::evals) async fn markers(
    ctx: &mut Context<'_>,
    data: &Data,
    bounds: Bounds,
) -> Result<Vec<Value>, Failure> {
    let raw_floor = raw_floor(ctx);
    let from = bounds.from_ms.max(raw_floor);
    let to = bounds.to_ms.min(ctx.now);
    let raw_limit = LIMIT.min(ctx.budget.remaining());
    let mut markers = Vec::new();
    if from < to && raw_limit > 0 {
        let result = timeout_at(
            ctx.budget.deadline(),
            ctx.store
                .eval_release_markers(&mut ctx.snapshot.ledger, from, to, raw_limit),
        )
        .await;
        if let Ok(rows) = result {
            let rows = rows.map_err(Failure::storage)?;
            ctx.budget.account_rows(rows.len());
            markers.extend(rows.into_iter().map(|(at, dims)| {
                json!({
                    "at_ms": at, "component": dims["component"], "change": dims["change"],
                    "resolution": "exact",
                })
            }));
        }
    }
    let remaining = LIMIT.saturating_sub(markers.len());
    let families = [Family::ReleaseMarker];
    let bounds = day_bounds(bounds, raw_floor);
    if remaining > 0 && data.covers(Tier::Daily, &families, bounds) {
        let mut daily = std::collections::BTreeMap::<(i64, String, String), i64>::new();
        for row in data.rows(Tier::Daily, &families, bounds) {
            if let (Some(component), Some(change)) = (
                row.rollup.dims["component"].as_str(),
                row.rollup.dims["change"].as_str(),
            ) {
                let count = daily
                    .entry((row.rollup.bucket_start_ms, component.into(), change.into()))
                    .or_default();
                *count = count.saturating_add(row.rollup.n);
            }
        }
        markers.extend(daily.into_iter().rev().take(remaining).map(|((at, component, change), count)| json!({
            "at_ms": at, "component": component, "change": change, "count": count, "resolution": "day",
        })));
    }
    Ok(markers)
}
