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
    eval_facts::{EVAL_HOUR_MS, Family},
};

const DAY_MS: i64 = 24 * EVAL_HOUR_MS;
const BATCH: u64 = 5_000;

// Keep retention from deleting an hour's input while it is being folded.
static MAINTENANCE: Mutex<()> = Mutex::const_new(());

pub(super) async fn run(state: Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let mut shutdown = state.shutdown.clone();
    let mut tick = tokio::time::interval(Duration::from_secs(5 * 60));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            biased;
            _ = shutdown.wait_for(|stopping| *stopping) => break,
            _ = tick.tick() => {}
        }
        tokio::select! {
            biased;
            _ = shutdown.wait_for(|stopping| *stopping) => break,
            result = rollups(store, &state.service_config) => {
                if let Err(error) = result {
                    tracing::warn!(%error, "eval rollup pass failed");
                }
            }
        }
    }
}

async fn rollups(store: &Store, config: &Handle) -> Result<()> {
    let now = chrono::Utc::now().timestamp_millis();
    let closed_before = now.div_euclid(EVAL_HOUR_MS) * EVAL_HOUR_MS;
    loop {
        let _guard = MAINTENANCE.lock().await;
        let dirty = store.eval_dirty_hours(closed_before).await?;
        if dirty.is_empty() {
            return Ok(());
        }
        let raw_cutoff =
            chrono::Utc::now().timestamp_millis() - config.get(&EVALS_RAW_RETENTION_DAYS) * DAY_MS;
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
    let raw = now - config.get(&EVALS_RAW_RETENTION_DAYS) * DAY_MS;
    let hourly = now - config.get(&EVALS_HOURLY_RETENTION_DAYS) * DAY_MS;
    let _guard = MAINTENANCE.lock().await;
    for &family in Family::ALL {
        while store.prune_eval_facts_before(family, raw).await? == BATCH {
            tokio::task::yield_now().await;
        }
    }
    while store.prune_eval_account_windows_before(raw).await? == BATCH {
        tokio::task::yield_now().await;
    }
    while store.prune_eval_rollup_history_before(hourly, raw).await? == BATCH {
        tokio::task::yield_now().await;
    }
    Ok(())
}
