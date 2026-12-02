//! Controller runtime for Cowboy Automations (`docs/automations.md`).
//!
//! Coordinates live Service `[automations]` guardrails, owner reauthorization,
//! colocated `trusted_unattended` admission, the O(1) background scheduler,
//! authenticated HTTP routes, and Web Push v2 delivery.

pub mod api;
pub mod auth;
pub mod engine;
pub mod push;
#[cfg(test)]
mod tests;

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Notify;

use super::AppState;
use crate::automations::spec::ValidationPolicy;
use crate::config::schema::{
    AUTOMATIONS_DEFAULT_TIMEOUT, AUTOMATIONS_ENABLED, AUTOMATIONS_MANUAL_RUN_MIN_INTERVAL,
    AUTOMATIONS_MAX_CONCURRENT_PER_ACCOUNT, AUTOMATIONS_MAX_CONCURRENT_RUNS,
    AUTOMATIONS_MAX_CONSECUTIVE_FAILURES, AUTOMATIONS_MAX_PENDING_REVISIONS,
    AUTOMATIONS_MAX_PER_OWNER, AUTOMATIONS_MAX_REVISION_STORAGE_BYTES, AUTOMATIONS_MAX_TIMEOUT,
    AUTOMATIONS_MIN_INTERVAL,
};
use crate::store::automations::AdmissionLimits;

/// Process-local wake handle for the Automations scheduler loop.
#[derive(Clone, Default)]
pub struct Coordinator {
    pub wake: Arc<Notify>,
}

impl Coordinator {
    pub fn wake(&self) {
        self.wake.notify_one();
    }
}

/// Live Service `[automations]` guardrails resolved from `cowboy-service.toml`.
#[derive(Debug, Clone, Copy)]
pub struct ServicePolicy {
    pub enabled: bool,
    pub min_interval_ms: i64,
    pub manual_run_min_interval_ms: i64,
    pub max_automations_per_owner: i64,
    pub max_concurrent_runs: i64,
    pub max_concurrent_per_account: i64,
    pub default_timeout_ms: i64,
    pub max_timeout_ms: i64,
    pub max_consecutive_failures: i64,
    pub max_pending_revisions_per_automation: i64,
    pub max_revision_storage_bytes_per_owner: i64,
}

impl ServicePolicy {
    #[must_use]
    pub fn from_state(state: &AppState) -> Self {
        let cfg = &state.service_config;
        let max_timeout = cfg.get(&AUTOMATIONS_MAX_TIMEOUT);
        let default_timeout = cfg.get(&AUTOMATIONS_DEFAULT_TIMEOUT).min(max_timeout);
        Self {
            enabled: cfg.get(&AUTOMATIONS_ENABLED),
            min_interval_ms: dur_ms(cfg.get(&AUTOMATIONS_MIN_INTERVAL)),
            manual_run_min_interval_ms: dur_ms(cfg.get(&AUTOMATIONS_MANUAL_RUN_MIN_INTERVAL)),
            max_automations_per_owner: cfg.get(&AUTOMATIONS_MAX_PER_OWNER),
            max_concurrent_runs: cfg.get(&AUTOMATIONS_MAX_CONCURRENT_RUNS),
            max_concurrent_per_account: cfg.get(&AUTOMATIONS_MAX_CONCURRENT_PER_ACCOUNT),
            default_timeout_ms: dur_ms(default_timeout),
            max_timeout_ms: dur_ms(max_timeout),
            max_consecutive_failures: cfg.get(&AUTOMATIONS_MAX_CONSECUTIVE_FAILURES),
            max_pending_revisions_per_automation: cfg.get(&AUTOMATIONS_MAX_PENDING_REVISIONS),
            max_revision_storage_bytes_per_owner: i64::try_from(
                cfg.get(&AUTOMATIONS_MAX_REVISION_STORAGE_BYTES),
            )
            .unwrap_or(i64::MAX),
        }
    }

    #[must_use]
    pub const fn validation_policy(&self) -> ValidationPolicy {
        ValidationPolicy {
            min_interval_ms: self.min_interval_ms,
            max_timeout_ms: self.max_timeout_ms,
        }
    }

    #[must_use]
    pub const fn admission_limits(&self) -> AdmissionLimits {
        AdmissionLimits {
            max_concurrent_runs: self.max_concurrent_runs,
            max_concurrent_per_account: self.max_concurrent_per_account,
            manual_run_min_interval_ms: self.manual_run_min_interval_ms,
        }
    }
}

fn dur_ms(duration: Duration) -> i64 {
    i64::try_from(duration.as_millis()).unwrap_or(i64::MAX)
}

#[must_use]
pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// True when either the execution or runtime Machine shares the Controller's
/// OS trust boundary (`local` or listed in `--colocated-machine`).
#[must_use]
pub fn is_colocated_placement(
    state: &AppState,
    execution_machine_id: &str,
    runtime_machine_id: &str,
) -> bool {
    execution_machine_id == "local"
        || runtime_machine_id == "local"
        || state.colocated_machines.contains(execution_machine_id)
        || state.colocated_machines.contains(runtime_machine_id)
}

/// Enforce the `trusted_unattended` colocation boundary (`docs/automations.md` §4.1).
pub fn check_trusted_unattended_placement(
    state: &AppState,
    execution_machine_id: &str,
    runtime_machine_id: &str,
) -> Result<(), &'static str> {
    if is_colocated_placement(state, execution_machine_id, runtime_machine_id)
        && !state.allow_colocated_trusted_unattended
    {
        return Err("colocated_trusted_unattended_refused");
    }
    Ok(())
}

/// Owner-scoped live WebSocket broadcast when a run is marked seen.
pub fn broadcast_run_seen(
    state: &AppState,
    owner_user_id: &str,
    automation_id: &str,
    run_id: &str,
    seen_at_ms: i64,
) {
    state
        .hub
        .announce_automation_run_seen(owner_user_id, automation_id, run_id, seen_at_ms);
}
