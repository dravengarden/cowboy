use std::{sync::Arc, time::Duration};

use anyhow::Result;
use tokio::sync::Mutex;

use crate::config::{
    Handle,
    schema::{EVALS_HOURLY_RETENTION_DAYS, EVALS_RAW_RETENTION_DAYS},
};
use crate::server::state::AppState;
use crate::store::{
    Store,
    eval_facts::{EVAL_DAY_MS, EVAL_HOUR_MS, EvalSessionRollupMaintenance, Family, eval_day_start},
};

const BATCH: u64 = 5_000;

// Keep retention from deleting input while a rollup pass is folding it.
static MAINTENANCE: Mutex<()> = Mutex::const_new(());

pub(super) async fn run(state: Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let mut shutdown = state.shutdown.clone();
    let mut tick = tokio::time::interval(Duration::from_secs(5 * 60));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut session_days = EvalSessionRollupMaintenance::default();
    loop {
        tokio::select! {
            biased;
            _ = shutdown.wait_for(|stopping| *stopping) => break,
            _ = tick.tick() => {}
        }
        tokio::select! {
            biased;
            _ = shutdown.wait_for(|stopping| *stopping) => break,
            () = rollups(store, &state.service_config, &mut session_days) => {}
        }
    }
}

async fn rollups(store: &Store, config: &Handle, session_days: &mut EvalSessionRollupMaintenance) {
    {
        let _guard = MAINTENANCE.lock().await;
        let now = chrono::Utc::now().timestamp_millis();
        let backfill_days = config
            .get(&EVALS_RAW_RETENTION_DAYS)
            .min(config.get(&EVALS_HOURLY_RETENTION_DAYS));
        if let Err(error) = session_days
            .run(store, now, now - backfill_days * EVAL_DAY_MS)
            .await
        {
            tracing::warn!(%error, "eval session rollup pass failed");
        }
    }
    if let Err(error) = hourly_rollups(store, config).await {
        tracing::warn!(%error, "eval hourly rollup pass failed");
    }
}

async fn hourly_rollups(store: &Store, config: &Handle) -> Result<()> {
    let now = chrono::Utc::now().timestamp_millis();
    let closed_before = now.div_euclid(EVAL_HOUR_MS) * EVAL_HOUR_MS;
    loop {
        let _guard = MAINTENANCE.lock().await;
        let dirty = store.eval_dirty_hours(closed_before).await?;
        if dirty.is_empty() {
            return Ok(());
        }
        let raw_cutoff = eval_day_start(
            chrono::Utc::now().timestamp_millis()
                - config.get(&EVALS_RAW_RETENTION_DAYS) * EVAL_DAY_MS,
        );
        for (family, hour) in dirty {
            store.recompute_eval_hour(family, hour, raw_cutoff).await?;
        }
        drop(_guard);
        tokio::task::yield_now().await;
    }
}

pub(in crate::server) async fn prune(store: &Store, config: &Handle) -> Result<()> {
    if !store.evals_mode().enabled() {
        return Ok(());
    }
    let now = chrono::Utc::now().timestamp_millis();
    let raw = now - config.get(&EVALS_RAW_RETENTION_DAYS) * EVAL_DAY_MS;
    let hourly = now - config.get(&EVALS_HOURLY_RETENTION_DAYS) * EVAL_DAY_MS;
    let _guard = MAINTENANCE.lock().await;
    let sealed_before = store.seal_eval_session_rollup_days_before(raw).await?;
    for &family in Family::ALL {
        while store.prune_eval_facts_before(family, sealed_before).await? == BATCH {
            tokio::task::yield_now().await;
        }
    }
    while store.prune_eval_account_windows_before(raw).await? == BATCH {
        tokio::task::yield_now().await;
    }
    while store
        .prune_eval_rollup_history_before(hourly, sealed_before)
        .await?
        == BATCH
    {
        tokio::task::yield_now().await;
    }
    while store.prune_eval_session_rollups_before(hourly).await? == BATCH {
        tokio::task::yield_now().await;
    }
    Ok(())
}
