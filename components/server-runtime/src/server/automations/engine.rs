//! O(1) Automations scheduler loop, continuous Machine-reconciled stopping &
//! crash recovery, durable admitted-work claiming, CAS schedule advancement,
//! and atomic settlement (`docs/automations.md` §5).

mod launch;
mod observe;
pub mod quota;

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::watch;

use super::super::AppState;
use super::{ServicePolicy, now_ms};
use crate::automations::schedule::{MisfireDecision, compute_next_slot, evaluate_misfire};
use crate::automations::spec::{AutomationSpecV1, IntervalAnchor, TriggerKind};
use crate::core::{Envelope, Status};
use crate::machine_protocol::AUTOMATION_EXECUTION_PROTOCOL_VERSION;
use crate::machine_protocol::execution::{
    Action as ExecAction, Request as ExecRequest, Response as ExecResponse,
};
use crate::store::Store;
use crate::store::automations::{
    AdmitRunOutcome, AdvanceScheduleNeutralInput, AutomationRunRecord, ClaimScheduledSlotInput,
    RunState, SettleRunInput, StateDisposition, TriggerSource,
};
use launch::{ObserverGuard, commit_machine_checkpoint, execute_claimed_run};
use observe::{finalize_observed_turn, observe_bound_run, persisted_turn_end};

pub use quota::{
    QuotaGate, billing_provider_for, bounded_defer_backoff_ms, canonical_billing_provider,
    evaluate_quota_from_observation, evaluate_quota_gate,
};

const MAX_SLEEP_MS: i64 = 30_000;
pub(super) const NOTIFY_EXPIRY_MS: i64 = 24 * 60 * 60 * 1_000;
const RECONNECT_RECOVERY_GRACE_MS: i64 = 60_000;
const STOP_OFFLINE_MAX_WAIT_MS: i64 = 5 * 60_000;
const MAX_HISTORY_STORE_PAGES: usize = 32;
const HISTORY_STORE_PAGE_SIZE: usize = 128;

/// Spawn the long-running Automations scheduler task.
pub fn spawn(state: &Arc<AppState>) -> tokio::task::JoinHandle<()> {
    let state = Arc::clone(state);
    let shutdown = state.shutdown.clone();
    tokio::spawn(run_loop(state, shutdown))
}

async fn run_loop(state: Arc<AppState>, mut shutdown: watch::Receiver<bool>) {
    let Some(store) = state.store.clone() else {
        return;
    };
    let startup_ms = now_ms();
    loop {
        if *shutdown.borrow() {
            return;
        }
        let now = now_ms();
        let policy = ServicePolicy::from_state(&state);
        // Always reconcile stopping runs and crashed/orphaned active runs even if
        // scheduling is disabled so primary slots and checkpoints stay consistent.
        if let Err(error) = reconcile_stopping_runs(&state, &store, policy, now).await {
            tracing::warn!(%error, "reconciling stopping automation runs");
        }
        if let Err(error) =
            reconcile_orphaned_active_runs(&state, &store, policy, startup_ms, now).await
        {
            tracing::warn!(%error, "reconciling orphaned active automation runs");
        }
        if policy.enabled {
            if let Err(error) = process_due_automations(&state, &store, policy, now).await {
                tracing::warn!(%error, "processing due automations");
            }
            if let Err(error) = process_due_deferred_runs(&state, &store, policy, now).await {
                tracing::warn!(%error, "processing due deferred automation runs");
            }
            if let Err(error) = dispatch_admitted_runs(&state, &store, policy, now).await {
                tracing::warn!(%error, "dispatching admitted automation runs");
            }
        }
        let sleep_dur = next_sleep_duration(&store, now_ms()).await;
        tokio::select! {
            _ = tokio::time::sleep(sleep_dur) => {}
            _ = state.automations.wake.notified() => {}
            changed = shutdown.changed() => {
                if changed.is_err() || *shutdown.borrow() {
                    return;
                }
            }
        }
    }
}

async fn next_sleep_duration(store: &Store, now: i64) -> Duration {
    match store.earliest_automation_wake_ms().await {
        Ok(Some(wake_ms)) => {
            let delta = wake_ms.saturating_sub(now).clamp(250, MAX_SLEEP_MS);
            Duration::from_millis(u64::try_from(delta).unwrap_or(1_000))
        }
        Ok(None) | Err(_) => Duration::from_millis(u64::try_from(MAX_SLEEP_MS).unwrap_or(30_000)),
    }
}

/// F11: Reconcile `Stopping` runs against the execution Machine and Hub before
/// releasing primary slots and promoting queued follow-ups.
async fn reconcile_stopping_runs(
    state: &Arc<AppState>,
    store: &Store,
    policy: ServicePolicy,
    now: i64,
) -> anyhow::Result<()> {
    let stopping = store.list_stopping_automation_runs(32).await?;
    for run in stopping {
        if let Some(session_id) = run.session_id.as_deref()
            && state.hub.session_info(session_id).is_some()
        {
            let _ = state.supervisor.hibernate_session(session_id);
        }
        let spec = load_run_spec(store, &run.revision_id).await;
        let machine_ready = state.machine_control.machine_supports(
            &run.execution_machine_id,
            AUTOMATION_EXECUTION_PROTOCOL_VERSION,
        );

        if machine_ready {
            let stop_resp = state
                .machine_control
                .execution_request(
                    &run.execution_machine_id,
                    ExecRequest {
                        service_id: state.service_id.clone(),
                        machine_id: run.execution_machine_id.clone(),
                        action: ExecAction::StopAutomationRun {
                            automation_id: run.automation_id.clone(),
                            run_id: run.id.clone(),
                            session_id: run.session_id.clone(),
                        },
                    },
                )
                .await;
            let quiesced = matches!(
                stop_resp,
                Ok(ExecResponse::AutomationStopped { quiesced: true, .. })
                    | Ok(ExecResponse::AutomationStopped {
                        worker_exited: true,
                        ..
                    })
            );
            if !quiesced {
                continue;
            }
            let _ = commit_machine_checkpoint(
                state,
                &run.execution_machine_id,
                &run.automation_id,
                &run.id,
                run.base_state_version,
                false,
            )
            .await;
            let _ = store.confirm_automation_fence(&run.id, now).await;
            let _ = settle_cancelled(
                state,
                store,
                &run,
                spec.as_ref(),
                policy.max_consecutive_failures,
                run.stop_reason.as_deref().unwrap_or("stopped"),
                StateDisposition::Discarded,
                now,
            )
            .await;
            continue;
        }

        // Execution Machine not yet connected: never drop a started run before
        // quiescence unless it never launched a worker or exceeded bounded wait.
        let requested_at = run.stop_requested_at_ms.unwrap_or(run.updated_at_ms);
        let never_started = run.session_id.is_none() && run.worker_epoch.is_none();
        if never_started || now.saturating_sub(requested_at) >= STOP_OFFLINE_MAX_WAIT_MS {
            let _ = store.confirm_automation_fence(&run.id, now).await;
            let _ = settle_cancelled(
                state,
                store,
                &run,
                spec.as_ref(),
                policy.max_consecutive_failures,
                run.stop_reason
                    .as_deref()
                    .unwrap_or("stopped_machine_offline"),
                if never_started {
                    StateDisposition::NeverStaged
                } else {
                    StateDisposition::Discarded
                },
                now,
            )
            .await;
        }
    }
    Ok(())
}

/// F22: Continuous post-restart reconciliation of active runs without an
/// in-process observer. Waits for Machine reconnect before deciding worker fate
/// and inspects both Machine checkpoint authorship and persisted TurnEnd events.
async fn reconcile_orphaned_active_runs(
    state: &Arc<AppState>,
    store: &Store,
    policy: ServicePolicy,
    startup_ms: i64,
    now: i64,
) -> anyhow::Result<()> {
    let active = store.active_automation_runs_for_recovery().await?;
    for run in active {
        if matches!(
            run.state,
            RunState::Admitted
                | RunState::DeferredQuota
                | RunState::DeferredCapacity
                | RunState::Stopping
        ) {
            continue;
        }
        if state.automations.has_observer(&run.id) {
            continue;
        }
        // Re-attach live observer if session is still running in Hub.
        if let Some(session_id) = run.session_id.as_deref()
            && let Some(info) = state.hub.session_info(session_id)
            && matches!(info.meta.status, Status::Busy | Status::Running)
        {
            if let Some(guard) = ObserverGuard::acquire(state, &run.id) {
                let st = Arc::clone(state);
                let run_clone = run.clone();
                tokio::spawn(async move {
                    let _guard = guard;
                    observe_bound_run(st, run_clone, None).await;
                });
            }
            continue;
        }

        // Check persisted TurnEnd first — handles cases where TurnEnd committed
        // right before Controller restart even before Machine reconnects.
        if let Some(session_id) = run.session_id.as_deref()
            && let Some(stop_reason) =
                persisted_turn_end(state, session_id, run.command_id.as_deref()).await
            && let Ok(Some(revision)) = store.get_automation_revision(&run.revision_id).await
            && let Ok(spec) =
                serde_json::from_str::<AutomationSpecV1>(&revision.canonical_config_json)
        {
            let res = if matches!(stop_reason.as_str(), "end_turn" | "EndTurn") {
                Ok(())
            } else {
                Err((
                    "turn_aborted",
                    format!("Recovered turn ended with stop_reason `{stop_reason}`"),
                ))
            };
            finalize_observed_turn(
                state, store, &revision, &spec, &run, session_id, policy, res,
            )
            .await;
            continue;
        }

        let machine_ready = state.machine_control.machine_supports(
            &run.execution_machine_id,
            AUTOMATION_EXECUTION_PROTOCOL_VERSION,
        );
        if machine_ready {
            let resp = state
                .machine_control
                .execution_request(
                    &run.execution_machine_id,
                    ExecRequest {
                        service_id: state.service_id.clone(),
                        machine_id: run.execution_machine_id.clone(),
                        action: ExecAction::ReconcileAutomationRun {
                            automation_id: run.automation_id.clone(),
                            run_id: run.id.clone(),
                            session_id: run.session_id.clone(),
                        },
                    },
                )
                .await;
            match resp {
                Ok(ExecResponse::AutomationReconciled {
                    worker_alive: true, ..
                }) => {
                    // Worker is still alive on Machine; wait for runtime router / next tick.
                    continue;
                }
                Ok(ExecResponse::AutomationReconciled {
                    worker_alive: false,
                    ..
                }) => {
                    let _ = commit_machine_checkpoint(
                        state,
                        &run.execution_machine_id,
                        &run.automation_id,
                        &run.id,
                        run.base_state_version,
                        false,
                    )
                    .await;
                    let spec = load_run_spec(store, &run.revision_id).await;
                    let _ = settle_failed(
                        state,
                        store,
                        &run,
                        spec.as_ref(),
                        policy.max_consecutive_failures,
                        "worker_lost_after_restart",
                        "Execution Machine confirmed worker exited without TurnEnd",
                        StateDisposition::Discarded,
                        now,
                    )
                    .await;
                    continue;
                }
                _ => continue,
            }
        }

        // Machine still reconnecting after restart: respect reconnect grace before
        // failing pre-launch runs, and respect max_timeout_ms for started runs.
        let since_start = now.saturating_sub(startup_ms);
        let since_update = now.saturating_sub(run.updated_at_ms);
        let pre_session = run.session_id.is_none();
        if (pre_session && since_start >= RECONNECT_RECOVERY_GRACE_MS)
            || since_update >= policy.max_timeout_ms
        {
            let spec = load_run_spec(store, &run.revision_id).await;
            let _ = settle_failed(
                state,
                store,
                &run,
                spec.as_ref(),
                policy.max_consecutive_failures,
                "controller_restarted_interrupted",
                "Run could not be reconciled after Controller restart before timeout",
                if pre_session {
                    StateDisposition::NeverStaged
                } else {
                    StateDisposition::Discarded
                },
                now,
            )
            .await;
        }
    }
    Ok(())
}

/// F15/F16: Due scheduled automation evaluation with full CAS snapshot fencing.
async fn process_due_automations(
    state: &Arc<AppState>,
    store: &Store,
    policy: ServicePolicy,
    now: i64,
) -> anyhow::Result<()> {
    let due = store.due_automations(now, 32).await?;
    for automation in due {
        let Some(rev_id) = automation.active_revision_id.as_deref() else {
            continue;
        };
        let Some(revision) = store.get_automation_revision(rev_id).await? else {
            continue;
        };
        let Ok(spec) = serde_json::from_str::<AutomationSpecV1>(&revision.canonical_config_json)
        else {
            continue;
        };
        let (Some(slot_ms), Some(due_ms)) = (automation.next_slot_at_ms, automation.next_due_at_ms)
        else {
            continue;
        };
        let anchor = automation.schedule_anchor_ms.unwrap_or(now);
        match evaluate_misfire(&automation.id, &spec.trigger, anchor, slot_ms, due_ms, now)? {
            MisfireDecision::NotDueYet => continue,
            MisfireDecision::SkippedMisfire {
                skipped_slot_ms,
                next_slot,
                ..
            } => {
                let _ = store
                    .advance_automation_schedule_neutral(&AdvanceScheduleNeutralInput {
                        automation_id: automation.id.clone(),
                        expected_revision_id: rev_id.to_owned(),
                        expected_pause_epoch: automation.pause_epoch,
                        expected_next_slot_at_ms: slot_ms,
                        expected_next_due_at_ms: due_ms,
                        last_scheduled_slot_ms: skipped_slot_ms,
                        next_slot_at_ms: next_slot.map(|s| s.nominal_slot_ms),
                        next_due_at_ms: next_slot.map(|s| s.due_at_ms),
                        now_ms: now,
                    })
                    .await?;
            }
            MisfireDecision::RunNow {
                nominal_slot_ms,
                due_at_ms,
                next_slot,
                ..
            } => {
                let is_after_completion = spec.trigger.kind == TriggerKind::Interval
                    && spec.trigger.interval_anchor == IntervalAnchor::AfterCompletion;
                let (next_slot_ms, next_due_ms, next_on_skip) = if is_after_completion {
                    let skip_next = compute_next_slot(
                        &automation.id,
                        &spec.trigger,
                        anchor,
                        Some(nominal_slot_ms),
                        now,
                    )?
                    .map(|s| (s.nominal_slot_ms, s.due_at_ms));
                    (None, None, skip_next)
                } else {
                    (
                        next_slot.map(|s| s.nominal_slot_ms),
                        next_slot.map(|s| s.due_at_ms),
                        None,
                    )
                };
                let outcome = store
                    .claim_scheduled_automation_slot(&ClaimScheduledSlotInput {
                        automation_id: automation.id.clone(),
                        expected_revision_id: rev_id.to_owned(),
                        expected_pause_epoch: automation.pause_epoch,
                        expected_next_slot_at_ms: slot_ms,
                        expected_next_due_at_ms: due_ms,
                        nominal_slot_ms,
                        due_at_ms,
                        next_slot_at_ms: next_slot_ms,
                        next_due_at_ms: next_due_ms,
                        next_slot_on_skip: next_on_skip,
                        overlap_policy: overlap_policy_str(&spec).to_owned(),
                        limits: policy.admission_limits(),
                        now_ms: now,
                    })
                    .await?;
                if matches!(
                    outcome,
                    AdmitRunOutcome::Admitted { .. } | AdmitRunOutcome::QueuedFollowup { .. }
                ) {
                    state.automations.wake();
                }
            }
        }
    }
    Ok(())
}

/// F14/F16: Re-admit due deferred runs under shared capacity locks (preserving
/// `defer_expires_at_ms`) or expire them while advancing `after_completion`.
async fn process_due_deferred_runs(
    state: &Arc<AppState>,
    store: &Store,
    policy: ServicePolicy,
    now: i64,
) -> anyhow::Result<()> {
    let deferred = store.due_deferred_automation_runs(now, 32).await?;
    for run in deferred {
        if run.defer_expires_at_ms.is_some_and(|exp| exp <= now) {
            let spec = load_run_spec(store, &run.revision_id).await;
            let is_scheduled = run.trigger_source != TriggerSource::Manual;
            let next_after = if is_scheduled {
                spec.as_ref()
                    .and_then(|s| next_slot_after_completion(&run.automation_id, s, now))
            } else {
                None
            };
            let _ = store
                .settle_automation_run_terminal(&SettleRunInput {
                    run_id: run.id.clone(),
                    terminal_state: RunState::DeferredExpired,
                    max_consecutive_failures: policy.max_consecutive_failures,
                    headline: Some("Run expired while deferred".to_owned()),
                    summary_md: None,
                    outcome_json: None,
                    artifacts_json: None,
                    unstructured: false,
                    usage_json: None,
                    error_code: Some("defer_expired".to_owned()),
                    error_detail: run.defer_reason.clone(),
                    committed_state_version: None,
                    state_digest: None,
                    state_disposition: Some(StateDisposition::NeverStaged),
                    notify_category: None,
                    notify_expires_at_ms: None,
                    next_slot_after_completion: next_after,
                    update_schedule_anchor: is_scheduled,
                    now_ms: now,
                })
                .await?;
            state.automations.wake();
            continue;
        }
        let next_backoff = bounded_defer_backoff_ms(run.defer_attempts + 1);
        if store
            .re_admit_deferred_automation_run(&run.id, policy.admission_limits(), next_backoff, now)
            .await?
            .is_some()
        {
            state.automations.wake();
        }
    }
    Ok(())
}

/// F13: Durable admitted-work dispatcher — claims every `admitted` run (whether
/// scheduled, manual, promoted `queue_one` follow-up, or recovered after restart)
/// atomically into `PreflightRunning` under capacity locks before spawning.
async fn dispatch_admitted_runs(
    state: &Arc<AppState>,
    store: &Store,
    policy: ServicePolicy,
    now: i64,
) -> anyhow::Result<()> {
    let admitted = store.list_admitted_automation_runs(32).await?;
    for run in admitted {
        let Some(guard) = ObserverGuard::acquire(state, &run.id) else {
            continue;
        };
        let claimed = store
            .claim_admitted_run_for_dispatch(
                &run.id,
                RunState::PreflightRunning,
                policy.admission_limits(),
                now,
            )
            .await?;
        let Some(claimed_run) = claimed else {
            continue;
        };
        let st = Arc::clone(state);
        let store_clone = store.clone();
        tokio::spawn(async move {
            execute_claimed_run(st, store_clone, claimed_run, guard).await;
        });
    }
    Ok(())
}

async fn load_run_spec(store: &Store, revision_id: &str) -> Option<AutomationSpecV1> {
    let rev = store.get_automation_revision(revision_id).await.ok()??;
    serde_json::from_str(&rev.canonical_config_json).ok()
}

pub(super) async fn load_session_history(
    state: &AppState,
    session_id: &str,
    command_id: Option<&str>,
) -> Vec<Envelope> {
    let mut by_seq = BTreeMap::<u64, Envelope>::new();
    let mut next_before = u64::MAX;
    if let Some((hub_evs, _, _)) = state.hub.history_page(session_id, u64::MAX) {
        if let Some(first) = hub_evs.first() {
            next_before = first.seq;
        }
        for env in hub_evs {
            by_seq.insert(env.seq, env);
        }
        if command_id
            .is_some_and(|cmid| by_seq.values().any(|env| env.cmid.as_deref() == Some(cmid)))
        {
            return by_seq.into_values().collect();
        }
    }
    if let Some(store) = state.store.as_ref() {
        let mut cursor = next_before;
        for _ in 0..MAX_HISTORY_STORE_PAGES {
            let Ok((page, oldest_seq, has_more)) = store
                .history_page(session_id, cursor, HISTORY_STORE_PAGE_SIZE)
                .await
            else {
                break;
            };
            if page.is_empty() {
                break;
            }
            for env in page {
                by_seq.entry(env.seq).or_insert(env);
            }
            if command_id
                .is_some_and(|cmid| by_seq.values().any(|env| env.cmid.as_deref() == Some(cmid)))
            {
                break;
            }
            if !has_more {
                break;
            }
            let Some(next) = oldest_seq else {
                break;
            };
            if next >= cursor {
                break;
            }
            cursor = next;
        }
    }
    by_seq.into_values().collect()
}

pub(super) fn next_slot_after_completion(
    automation_id: &str,
    spec: &AutomationSpecV1,
    now: i64,
) -> Option<(i64, i64)> {
    if spec.trigger.kind != TriggerKind::Interval
        || spec.trigger.interval_anchor != IntervalAnchor::AfterCompletion
    {
        return None;
    }
    compute_next_slot(automation_id, &spec.trigger, now, None, now)
        .ok()
        .flatten()
        .map(|s| (s.nominal_slot_ms, s.due_at_ms))
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn settle_failed(
    state: &AppState,
    store: &Store,
    run: &AutomationRunRecord,
    spec: Option<&AutomationSpecV1>,
    max_consecutive_failures: i64,
    error_code: &str,
    error_detail: &str,
    disposition: StateDisposition,
    now: i64,
) -> anyhow::Result<()> {
    let bounded_detail: String = error_detail.chars().take(1024).collect();
    let is_scheduled = run.trigger_source != TriggerSource::Manual;
    let next_after = if is_scheduled {
        spec.and_then(|s| next_slot_after_completion(&run.automation_id, s, now))
    } else {
        None
    };
    let notify_failed = spec.is_none_or(|s| s.outcome.notify_on.iter().any(|k| k == "failed"));
    let _ = store
        .settle_automation_run_terminal(&SettleRunInput {
            run_id: run.id.clone(),
            terminal_state: RunState::Failed,
            max_consecutive_failures,
            headline: Some(format!("Run failed: {error_code}")),
            summary_md: None,
            outcome_json: None,
            artifacts_json: None,
            unstructured: false,
            usage_json: None,
            error_code: Some(error_code.to_owned()),
            error_detail: Some(bounded_detail),
            committed_state_version: None,
            state_digest: None,
            state_disposition: Some(disposition),
            notify_category: notify_failed.then(|| "failed".to_owned()),
            notify_expires_at_ms: notify_failed.then(|| now.saturating_add(NOTIFY_EXPIRY_MS)),
            next_slot_after_completion: next_after,
            update_schedule_anchor: is_scheduled,
            now_ms: now,
        })
        .await?;
    state.automations.wake();
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn settle_cancelled(
    state: &AppState,
    store: &Store,
    run: &AutomationRunRecord,
    spec: Option<&AutomationSpecV1>,
    max_consecutive_failures: i64,
    error_code: &str,
    disposition: StateDisposition,
    now: i64,
) -> anyhow::Result<()> {
    let is_scheduled = run.trigger_source != TriggerSource::Manual;
    let next_after = if is_scheduled {
        spec.and_then(|s| next_slot_after_completion(&run.automation_id, s, now))
    } else {
        None
    };
    let _ = store
        .settle_automation_run_terminal(&SettleRunInput {
            run_id: run.id.clone(),
            terminal_state: RunState::Cancelled,
            max_consecutive_failures,
            headline: Some("Run cancelled".to_owned()),
            summary_md: None,
            outcome_json: None,
            artifacts_json: None,
            unstructured: false,
            usage_json: None,
            error_code: Some(error_code.to_owned()),
            error_detail: None,
            committed_state_version: None,
            state_digest: None,
            state_disposition: Some(disposition),
            notify_category: None,
            notify_expires_at_ms: None,
            next_slot_after_completion: next_after,
            update_schedule_anchor: is_scheduled,
            now_ms: now,
        })
        .await?;
    state.automations.wake();
    Ok(())
}

pub fn overlap_policy_str(spec: &AutomationSpecV1) -> &'static str {
    match spec.trigger.overlap {
        crate::automations::spec::OverlapPolicy::Skip => "skip",
        crate::automations::spec::OverlapPolicy::QueueOne => "queue_one",
        crate::automations::spec::OverlapPolicy::CancelPrevious => "cancel_previous",
    }
}
