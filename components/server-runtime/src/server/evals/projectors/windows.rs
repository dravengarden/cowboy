use anyhow::Result as MapResult;
use serde_json::json;

use crate::store::eval_facts::{EvalAccountWindow, EvalEnvelope, EvalLane, Family};

use super::{
    BATCH, Classify, EvalFact, EvalTimeKey, Result, SourceDecode, Step, Store, StoreUnavailable,
    TWO_HOURS_MS, TimeScan, cursor,
};

pub(super) async fn step(store: &Store) -> Result<Step> {
    const LANE: &str = "account_window";
    let scan: TimeScan = cursor(store, LANE).await?;
    let (since, through) = scan.bounds(TWO_HOURS_MS);
    let rows = store
        .eval_account_window_page(since, through, &scan.after, i64::from(BATCH))
        .await
        .classify(StoreUnavailable)?;
    let mut facts = Vec::new();
    for row in &rows {
        let previous = previous_window(store, row).await?;
        facts.push(window_fact(row, previous.as_ref()).classify(SourceDecode)?);
    }
    let last = rows.last().map(|row| EvalTimeKey {
        at_ms: row.observed_at_ms,
        id: row.account_id.clone(),
        sub_id: row.limit_id.clone(),
        ..Default::default()
    });
    scan.finish(
        store,
        LANE,
        through,
        last,
        rows.len() == usize::from(BATCH),
        &facts,
    )
    .await
}

async fn previous_window(
    store: &Store,
    row: &EvalAccountWindow,
) -> Result<Option<EvalAccountWindow>> {
    let previous = store
        .eval_account_window_before(row)
        .await
        .classify(StoreUnavailable)?;
    if let Some((previous, deadline)) = previous
        .as_ref()
        .and_then(|previous| previous.resets_at_ms.map(|deadline| (previous, deadline)))
        && previous.observed_at_ms >= deadline
        && row
            .resets_at_ms
            .is_some_and(|next| next > row.observed_at_ms)
    {
        // A lagged refresh can still report the expired deadline. Its use
        // belongs to an uncertain interval. Read the last pre-deadline use.
        let mut before = row.clone();
        before.observed_at_ms = deadline;
        return Ok(store
            .eval_account_window_before(&before)
            .await
            .classify(StoreUnavailable)?
            .filter(|snapshot| snapshot.resets_at_ms == Some(deadline)));
    }
    Ok(previous)
}

pub(super) fn window_fact(
    row: &EvalAccountWindow,
    previous: Option<&EvalAccountWindow>,
) -> MapResult<EvalFact> {
    // The snapshot table encodes both halves in its existing limit key.
    let (limit, window) = row
        .limit_id
        .rsplit_once('.')
        .filter(|(limit, window)| !limit.is_empty() && matches!(*window, "primary" | "secondary"))
        .unwrap_or((&row.limit_id, "primary"));
    let mut fact = EvalFact::new(
        Family::AccountWindow,
        EvalLane::Projector,
        row.observed_at_ms,
        &(&row.account_id, limit, window, row.observed_at_ms),
    )?;
    fact.envelope = EvalEnvelope {
        account_id: Some(row.account_id.clone()),
        provider: Some(row.provider.clone()),
        ..Default::default()
    };
    let expired = previous.and_then(|previous| {
        let deadline = previous.resets_at_ms?;
        let next_deadline = row.resets_at_ms?;
        (previous.provider == row.provider
            && previous.observed_at_ms < deadline
            && deadline <= row.observed_at_ms
            && row.observed_at_ms < next_deadline)
            .then_some(1_000_000 - previous.used_ppm)
    });
    // The first observation of a new window carries the previous window's
    // expired quota. It still has the observation's one canonical source id.
    let phase = if expired.is_some() {
        "reset"
    } else {
        "observed"
    };
    fact.dims.extend([
        ("limit_id".into(), json!(limit)),
        ("window".into(), json!(window)),
        ("phase".into(), json!(phase)),
    ]);
    fact.measures.insert("used_ppm".into(), row.used_ppm);
    if let Some(expired) = expired {
        fact.measures.insert("expired_unused_ppm".into(), expired);
    }
    Ok(fact)
}
