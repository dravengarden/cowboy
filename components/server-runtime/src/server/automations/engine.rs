//! O(1) Automations scheduler loop, startup recovery, quota admission,
//! session dispatch, turn observation, and atomic settlement (`docs/automations.md` §5).

use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::sync::watch;
use uuid::Uuid;

use super::super::AppState;
use super::{ServicePolicy, auth, check_trusted_unattended_placement, now_ms};
use crate::acp::AgentCommand;
use crate::automations::schedule::{MisfireDecision, compute_next_slot, evaluate_misfire};
use crate::automations::spec::{
    AutomationSpecV1, ExecutionProfile, IntervalAnchor, StaleQuotaPolicy, TriggerKind,
    UnparsedOutcomeDefault,
};
use crate::automations::{AutomationOutcomeV1, ReportedOutcomeKind, parse_duration_ms};
use crate::core::{Event, Outbound, SessionOrigin, SessionRegistration, Status};
use crate::execution_environment::{
    AUTOMATION_RUN_BINDING_PHASE, AutomationRunV1, ExecutionBinding,
};
use crate::store::Store;
use crate::store::automations::{
    AdmitRunOutcome, AutomationRecord, AutomationRevisionRecord, AutomationRunRecord,
    ClaimScheduledSlotInput, RunState, SettleRunInput, StateDisposition,
};
use agent_client_protocol::schema::v1::ContentBlock;
use cowboy_provider_sdk::AutomationRuntimeProfile;

const MAX_SLEEP_MS: i64 = 30_000;
const QUOTA_FRESHNESS_MS: i64 = 15 * 60 * 1_000;
const MIN_BACKOFF_MS: i64 = 60_000;
const MAX_BACKOFF_MS: i64 = 15 * 60 * 1_000;
const AUTO_HIBERNATE_GRACE_SECS: u64 = 30;
const NOTIFY_EXPIRY_MS: i64 = 24 * 60 * 60 * 1_000;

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
    if let Err(error) = recover_active_runs(&state, &store).await {
        tracing::warn!(%error, "automations startup crash recovery encountered an error");
    }
    loop {
        if *shutdown.borrow() {
            return;
        }
        let now = now_ms();
        let policy = ServicePolicy::from_state(&state);
        if policy.enabled {
            if let Err(error) = process_due_automations(&state, &store, policy, now).await {
                tracing::warn!(%error, "processing due automations");
            }
            if let Err(error) = process_due_deferred_runs(&state, &store, policy, now).await {
                tracing::warn!(%error, "processing due deferred automation runs");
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

/// Startup crash recovery (`docs/automations.md` §5.3):
/// Re-attach to any run whose bound session is still active in Hub; fail closed
/// any orphaned in-flight run whose session/worker is gone so primary slots never wedge.
async fn recover_active_runs(state: &Arc<AppState>, store: &Store) -> anyhow::Result<()> {
    let active = store.active_automation_runs_for_recovery().await?;
    let policy = ServicePolicy::from_state(state);
    let now = now_ms();
    for run in active {
        if let Some(session_id) = run.session_id.as_deref()
            && let Some(info) = state.hub.session_info(session_id)
            && matches!(info.meta.status, Status::Busy | Status::Running)
        {
            let st = Arc::clone(state);
            let run_clone = run.clone();
            tokio::spawn(async move {
                observe_bound_run(st, run_clone).await;
            });
            continue;
        }
        let _ = settle_failed(
            state,
            store,
            &run,
            policy.max_consecutive_failures,
            "controller_restarted_interrupted",
            "Controller restarted while run was in flight without a live worker",
            now,
        )
        .await;
    }
    Ok(())
}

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
        let Some(slot_ms) = automation.next_slot_at_ms else {
            continue;
        };
        let Some(due_ms) = automation.next_due_at_ms else {
            continue;
        };
        match evaluate_misfire(&spec.trigger, slot_ms, due_ms, now)? {
            MisfireDecision::NotDueYet => continue,
            MisfireDecision::SkippedMisfire { skipped_slot_ms } => {
                let anchor = automation.schedule_anchor_ms.unwrap_or(now);
                let next = compute_next_slot(
                    &automation.id,
                    &spec.trigger,
                    anchor,
                    Some(skipped_slot_ms),
                    now,
                )?;
                let _ = store
                    .advance_automation_schedule_neutral(
                        &automation.id,
                        skipped_slot_ms,
                        next.map(|s| s.nominal_slot_ms),
                        next.map(|s| s.due_at_ms),
                        now,
                    )
                    .await?;
            }
            MisfireDecision::RunNow {
                nominal_slot_ms,
                due_at_ms,
            } => {
                let next = match (spec.trigger.kind, spec.trigger.interval_anchor) {
                    (TriggerKind::Interval, IntervalAnchor::AfterCompletion) => None,
                    _ => compute_next_slot(
                        &automation.id,
                        &spec.trigger,
                        automation.schedule_anchor_ms.unwrap_or(now),
                        Some(nominal_slot_ms),
                        nominal_slot_ms,
                    )?,
                };
                let outcome = store
                    .claim_scheduled_automation_slot(&ClaimScheduledSlotInput {
                        automation_id: automation.id.clone(),
                        nominal_slot_ms,
                        due_at_ms,
                        next_slot_at_ms: next.map(|s| s.nominal_slot_ms),
                        next_due_at_ms: next.map(|s| s.due_at_ms),
                        overlap_policy: overlap_policy_str(&spec).to_owned(),
                        limits: policy.admission_limits(),
                        now_ms: now,
                    })
                    .await?;
                if let AdmitRunOutcome::Admitted { run, .. } = outcome {
                    trigger_admitted_run(Arc::clone(state), run);
                }
            }
        }
    }
    Ok(())
}

async fn process_due_deferred_runs(
    state: &Arc<AppState>,
    store: &Store,
    policy: ServicePolicy,
    now: i64,
) -> anyhow::Result<()> {
    let deferred = store.due_deferred_automation_runs(now, 32).await?;
    for run in deferred {
        if run.defer_expires_at_ms.is_some_and(|exp| exp <= now) {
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
                    error_code: Some("defer_window_expired".to_owned()),
                    error_detail: run.defer_reason.clone(),
                    committed_state_version: None,
                    state_digest: None,
                    state_disposition: Some(StateDisposition::NeverStaged),
                    notify_category: None,
                    notify_expires_at_ms: None,
                    next_slot_after_completion: None,
                    now_ms: now,
                })
                .await;
            continue;
        }
        let promoted = store
            .transition_automation_run_state(
                &run.id,
                &[RunState::DeferredQuota, RunState::DeferredCapacity],
                RunState::Admitted,
                now,
            )
            .await?;
        if promoted {
            let mut admitted = run;
            admitted.state = RunState::Admitted;
            trigger_admitted_run(Arc::clone(state), admitted);
        }
    }
    Ok(())
}

/// Spawn execution of an already-admitted run on the background runtime.
pub fn trigger_admitted_run(state: Arc<AppState>, run: AutomationRunRecord) {
    tokio::spawn(async move {
        execute_admitted_run(state, run).await;
    });
}

async fn execute_admitted_run(state: Arc<AppState>, run: AutomationRunRecord) {
    let Some(store) = state.store.clone() else {
        return;
    };
    let policy = ServicePolicy::from_state(&state);
    let now = now_ms();

    let Ok(Some(automation)) = store.get_automation_by_id(&run.automation_id).await else {
        return;
    };
    if automation.pause_epoch != run.pause_epoch {
        let _ = settle_cancelled(
            &store,
            &run,
            policy.max_consecutive_failures,
            "paused_before_start",
            now,
        )
        .await;
        return;
    }
    let Ok(Some(revision)) = store.get_automation_revision(&run.revision_id).await else {
        let _ = settle_failed(
            &state,
            &store,
            &run,
            policy.max_consecutive_failures,
            "revision_missing",
            "Active revision missing",
            now,
        )
        .await;
        return;
    };
    let Ok(spec) = serde_json::from_str::<AutomationSpecV1>(&revision.canonical_config_json) else {
        let _ = settle_failed(
            &state,
            &store,
            &run,
            policy.max_consecutive_failures,
            "invalid_revision_spec",
            "Stored spec could not be decoded",
            now,
        )
        .await;
        return;
    };

    // Gate 1: 4-point owner reauthorization.
    if let Err(code) = auth::reauthorize_owner(
        &state,
        &run.owner_user_id,
        revision.provider_account_id.as_deref(),
    )
    .await
    {
        let _ = settle_failed(
            &state,
            &store,
            &run,
            policy.max_consecutive_failures,
            code,
            "Owner reauthorization failed",
            now,
        )
        .await;
        return;
    }

    // Gate 2: Colocation boundary for trusted_unattended.
    if spec.agent.execution_profile == ExecutionProfile::TrustedUnattended
        && let Err(code) = check_trusted_unattended_placement(
            &state,
            &revision.execution_machine_id,
            &revision.runtime_machine_id,
        )
    {
        let _ = settle_failed(
            &state,
            &store,
            &run,
            policy.max_consecutive_failures,
            code,
            "Colocated trusted_unattended refused by host policy",
            now,
        )
        .await;
        return;
    }

    // Gate 3: Machine enrollment fingerprint verification.
    if let Err(code) = verify_machine_fingerprints(&state, &revision).await {
        let _ = settle_failed(
            &state,
            &store,
            &run,
            policy.max_consecutive_failures,
            code,
            "Machine enrollment fingerprint changed; human re-approval required",
            now,
        )
        .await;
        return;
    }

    // Gate 4: Quota admission (fresh blocking window ALWAYS beats on_stale).
    match evaluate_quota_gate(&state, &spec, &revision, now).await {
        QuotaGate::Allow => {}
        QuotaGate::Defer { reason } => {
            let max_defer_ms =
                parse_duration_ms(&spec.agent.quota_policy.max_defer).unwrap_or(12 * 3_600_000);
            let backoff = bounded_defer_backoff_ms(run.defer_attempts);
            let _ = store
                .mark_automation_run_deferred(
                    &run.id,
                    RunState::DeferredQuota,
                    now.saturating_add(backoff),
                    run.defer_expires_at_ms
                        .unwrap_or_else(|| now.saturating_add(max_defer_ms)),
                    reason,
                    now,
                )
                .await;
            state.automations.wake();
            return;
        }
        QuotaGate::Fail { code } => {
            let _ = settle_failed(
                &state,
                &store,
                &run,
                policy.max_consecutive_failures,
                code,
                "Quota policy rejected stale observation",
                now,
            )
            .await;
            return;
        }
    }

    launch_and_observe_session(&state, &store, &automation, &revision, &spec, &run, policy).await;
}

async fn verify_machine_fingerprints(
    state: &AppState,
    revision: &AutomationRevisionRecord,
) -> std::result::Result<(), &'static str> {
    if !revision.execution_machine_fingerprint.is_empty() {
        let current = auth::machine_fingerprint(state, &revision.execution_machine_id).await?;
        if current != revision.execution_machine_fingerprint {
            return Err("execution_machine_fingerprint_changed");
        }
    }
    if !revision.runtime_machine_fingerprint.is_empty() {
        let current = auth::machine_fingerprint(state, &revision.runtime_machine_id).await?;
        if current != revision.runtime_machine_fingerprint {
            return Err("runtime_machine_fingerprint_changed");
        }
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QuotaGate {
    Allow,
    Defer { reason: &'static str },
    Fail { code: &'static str },
}

/// Evaluate quota admission from cached usage observations without invoking any
/// external collector. Fresh blocking window ALWAYS wins over `on_stale`.
pub async fn evaluate_quota_gate(
    state: &AppState,
    spec: &AutomationSpecV1,
    revision: &AutomationRevisionRecord,
    now: i64,
) -> QuotaGate {
    let (usage_val, observed_at_ms, marked_stale) =
        cached_usage_for_revision(state, revision).await;
    evaluate_quota_from_observation(
        spec.agent.quota_policy.defer_above_used_percent,
        spec.agent.quota_policy.on_stale,
        usage_val.as_ref(),
        observed_at_ms,
        marked_stale,
        now,
    )
}

#[must_use]
pub fn evaluate_quota_from_observation(
    defer_above_used_percent: Option<u8>,
    on_stale: StaleQuotaPolicy,
    usage_val: Option<&Value>,
    observed_at_ms: Option<i64>,
    marked_stale: bool,
    now: i64,
) -> QuotaGate {
    let Some(threshold) = defer_above_used_percent else {
        return QuotaGate::Allow;
    };
    let is_fresh = observed_at_ms
        .is_some_and(|obs| !marked_stale && now.saturating_sub(obs) <= QUOTA_FRESHNESS_MS);

    if let Some(val) = usage_val {
        let max_used = max_used_percent_in_value(val);
        if is_fresh && max_used.is_some_and(|pct| pct >= f64::from(threshold)) {
            return QuotaGate::Defer {
                reason: "quota_threshold_exceeded",
            };
        }
        if is_fresh && max_used.is_some() {
            return QuotaGate::Allow;
        }
    }

    match on_stale {
        StaleQuotaPolicy::Allow => QuotaGate::Allow,
        StaleQuotaPolicy::Defer => QuotaGate::Defer {
            reason: "quota_observation_stale",
        },
        StaleQuotaPolicy::Fail => QuotaGate::Fail {
            code: "quota_observation_stale",
        },
    }
}

async fn cached_usage_for_revision(
    state: &AppState,
    revision: &AutomationRevisionRecord,
) -> (Option<Value>, Option<i64>, bool) {
    if let Some(account_id) = revision.provider_account_id.as_deref()
        && !account_id.is_empty()
    {
        let slot = state
            .usage
            .native
            .entry(&revision.owner_user_id, account_id);
        let data = slot.data.lock();
        let observed = data
            .usage
            .as_ref()
            .and_then(|v| v.get("observed_at_ms").and_then(Value::as_i64))
            .or_else(|| (data.last_attempt_at_ms > 0).then_some(data.last_attempt_at_ms));
        let stale = data.error.is_some();
        return (data.usage.clone(), observed, stale);
    }
    let snapshot = state.usage.snapshot().await;
    if let Some(card) = snapshot
        .providers
        .iter()
        .find(|p| p.provider == revision.provider_id)
    {
        let stale = card.refresh.as_ref().is_some_and(|r| r.stale);
        return (card.rate_limits.clone(), Some(card.observed_at_ms), stale);
    }
    (None, None, true)
}

fn max_used_percent_in_value(value: &Value) -> Option<f64> {
    let mut max_pct: Option<f64> = None;
    collect_used_percent(value, &mut max_pct);
    max_pct
}

fn collect_used_percent(value: &Value, max_pct: &mut Option<f64>) {
    match value {
        Value::Object(map) => {
            for (k, v) in map {
                if matches!(k.as_str(), "used_percent" | "usedPercent" | "utilization")
                    && let Some(num) = v.as_f64()
                    && num.is_finite()
                {
                    *max_pct = Some(max_pct.map_or(num, |cur| cur.max(num)));
                } else {
                    collect_used_percent(v, max_pct);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_used_percent(item, max_pct);
            }
        }
        _ => {}
    }
}

#[must_use]
pub fn bounded_defer_backoff_ms(attempts: i64) -> i64 {
    let shift = u32::try_from(attempts.clamp(0, 4)).unwrap_or(0);
    MIN_BACKOFF_MS
        .saturating_mul(1_i64 << shift)
        .clamp(MIN_BACKOFF_MS, MAX_BACKOFF_MS)
}

async fn launch_and_observe_session(
    state: &Arc<AppState>,
    store: &Store,
    automation: &AutomationRecord,
    revision: &AutomationRevisionRecord,
    spec: &AutomationSpecV1,
    run: &AutomationRunRecord,
    policy: ServicePolicy,
) {
    let now = now_ms();
    let _ = store
        .transition_automation_run_state(
            &run.id,
            &[RunState::Admitted],
            RunState::SessionStarting,
            now,
        )
        .await;

    let session_id = format!("asess_{}", Uuid::new_v4().simple());
    let turn_id = format!("aturn_{}", Uuid::new_v4().simple());
    let cwd = if revision.workspace_canonical_path.is_empty() {
        "/".to_owned()
    } else {
        revision.workspace_canonical_path.clone()
    };
    let runtime_profile = match spec.agent.execution_profile {
        ExecutionProfile::ReadOnlyOffline => AutomationRuntimeProfile::ReadOnlyV1,
        ExecutionProfile::InteractiveApproval => AutomationRuntimeProfile::InteractiveV1,
        ExecutionProfile::TrustedUnattended => AutomationRuntimeProfile::UnattendedV1,
        ExecutionProfile::WorkspaceWriteUnattended => AutomationRuntimeProfile::WorkspaceWriteV1,
    };
    let exec_binding_val = AutomationRunV1 {
        schema: 1,
        phase: AUTOMATION_RUN_BINDING_PHASE.to_owned(),
        automation_id: automation.id.clone(),
        run_id: run.id.clone(),
        revision_id: revision.id.clone(),
        session_id: session_id.clone(),
        execution_machine_id: revision.execution_machine_id.clone(),
        runtime_machine_id: revision.runtime_machine_id.clone(),
        workspace_id: (!revision.workspace_id.is_empty()).then(|| revision.workspace_id.clone()),
        workspace_incarnation_id: format!("winc_{}", Uuid::new_v4().simple()),
        cwd: cwd.clone(),
        profile: runtime_profile,
        provider_generation_digest: revision.definition_digest.clone(),
        target_executor_digest: revision.context_tree_digest.clone(),
    };
    let execution_binding = serde_json::to_value(&exec_binding_val)
        .ok()
        .map(ExecutionBinding::from_record);

    let owner_username = store
        .user_by_id(&run.owner_user_id)
        .await
        .ok()
        .flatten()
        .map(|u| u.username);
    let account_id = revision
        .provider_account_id
        .as_deref()
        .and_then(|s| crate::provider_account::ProviderAccountId::try_from(s.to_owned()).ok())
        .unwrap_or_default();

    state.hub.create_session(SessionRegistration {
        id: session_id.clone(),
        provider: revision.provider_id.clone(),
        provider_version: String::new(),
        provider_generation_digest: String::new(),
        provider_account_id: account_id,
        provider_auth_generation: None,
        provider_behavior: None,
        machine_id: revision.runtime_machine_id.clone(),
        workspace_id: (!revision.workspace_id.is_empty()).then(|| revision.workspace_id.clone()),
        workspace_name: None,
        workspace_source_path: Some(cwd.clone()),
        execution_binding,
        cwd,
        title: format!("[Auto] {}", automation.title),
        origin: SessionOrigin::Api,
        system: false,
        owner_user_id: Some(run.owner_user_id.clone()),
        owner_username,
    });

    if !store
        .bind_automation_run_session(&run.id, &session_id, &turn_id, now_ms())
        .await
        .unwrap_or(false)
    {
        return;
    }

    let prompt_body = build_run_prompt(automation, revision, run, &turn_id);
    let cmid = format!("auto:{}:{turn_id}", run.id);
    if let Err(err) = state.supervisor.send(
        &session_id,
        AgentCommand::Prompt(vec![ContentBlock::from(prompt_body)], Some(cmid), None),
    ) {
        let _ = settle_failed(
            state,
            store,
            run,
            policy.max_consecutive_failures,
            "prompt_dispatch_failed",
            &err,
            now_ms(),
        )
        .await;
        return;
    }

    let mut bound = run.clone();
    bound.session_id = Some(session_id);
    bound.active_turn_id = Some(turn_id);
    bound.state = RunState::Running;
    observe_bound_run(Arc::clone(state), bound).await;
}

fn build_run_prompt(
    automation: &AutomationRecord,
    revision: &AutomationRevisionRecord,
    run: &AutomationRunRecord,
    turn_id: &str,
) -> String {
    format!(
        "Cowboy Automation Run\n\
         - automation_id: {}\n\
         - slug: {}\n\
         - run_id: {}\n\
         - turn_id: {}\n\
         - revision_id: {}\n\n\
         When finished, call `cowboy_execute` with action `automations.report_outcome` \
         (passing your structured AutomationOutcomeV1 JSON).\n\n\
         ---\n\n{}",
        automation.id, automation.slug, run.id, turn_id, revision.id, revision.prompt_text
    )
}

async fn observe_bound_run(state: Arc<AppState>, run: AutomationRunRecord) {
    let Some(store) = state.store.clone() else {
        return;
    };
    let Some(session_id) = run.session_id.clone() else {
        return;
    };
    let policy = ServicePolicy::from_state(&state);
    let Ok(Some(revision)) = store.get_automation_revision(&run.revision_id).await else {
        return;
    };
    let Ok(spec) = serde_json::from_str::<AutomationSpecV1>(&revision.canonical_config_json) else {
        return;
    };
    let timeout_ms = parse_duration_ms(&spec.agent.timeout)
        .unwrap_or(policy.default_timeout_ms)
        .clamp(60_000, policy.max_timeout_ms);
    let deadline = tokio::time::Instant::now()
        + Duration::from_millis(u64::try_from(timeout_ms).unwrap_or(900_000));
    let mut events = state.hub.subscribe();
    let mut shutdown = state.shutdown.clone();
    let mut started = false;

    let turn_result: Result<(), (&'static str, String)> = loop {
        tokio::select! {
            _ = tokio::time::sleep_until(deadline) => {
                break Err(("run_timeout", format!("Automation run exceeded timeout ({timeout_ms} ms)")));
            }
            changed = shutdown.changed() => {
                if changed.is_err() || *shutdown.borrow() {
                    return;
                }
            }
            recv = events.recv() => {
                match recv {
                    Ok(frame) => match frame.outbound() {
                        Outbound::Event { envelope }
                            if envelope.session_id == session_id
                                && matches!(envelope.event, Event::TurnEnd { .. }) =>
                        {
                            break Ok(());
                        }
                        Outbound::SessionUpdated { session } if session.id == session_id => {
                            if matches!(session.status, Status::Running | Status::Busy) {
                                started = true;
                            } else if matches!(session.status, Status::Crashed)
                                || (started && matches!(session.status, Status::Exited))
                            {
                                break Err((
                                    "worker_terminated",
                                    "Session terminated before TurnEnd".to_owned(),
                                ));
                            }
                        }
                        _ => {}
                    },
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => {
                        break Err(("hub_closed", "Hub broadcast closed".to_owned()));
                    }
                }
            }
        }
    };

    let now = now_ms();
    match turn_result {
        Ok(()) => {
            let latest = store
                .get_automation_run(&run.id)
                .await
                .ok()
                .flatten()
                .unwrap_or(run.clone());
            let (terminal, unstructured, headline) = resolve_turn_outcome(&latest, &spec);
            let notify_cat = notify_category_for(&spec, terminal);
            let next_after = next_slot_after_completion(&run.automation_id, &spec, now);
            let _ = store
                .settle_automation_run_terminal(&SettleRunInput {
                    run_id: run.id.clone(),
                    terminal_state: terminal,
                    max_consecutive_failures: policy.max_consecutive_failures,
                    headline: Some(headline),
                    summary_md: latest.summary_md.clone(),
                    outcome_json: latest.outcome_json.clone(),
                    artifacts_json: latest.artifacts_json.clone(),
                    unstructured,
                    usage_json: latest.usage_json.clone(),
                    error_code: None,
                    error_detail: None,
                    committed_state_version: None,
                    state_digest: None,
                    state_disposition: Some(StateDisposition::Unchanged),
                    notify_category: notify_cat.map(str::to_owned),
                    notify_expires_at_ms: notify_cat.map(|_| now.saturating_add(NOTIFY_EXPIRY_MS)),
                    next_slot_after_completion: next_after,
                    now_ms: now,
                })
                .await;
            schedule_auto_hibernate(Arc::clone(&state), session_id);
            state.automations.wake();
        }
        Err((code, detail)) => {
            let _ = settle_failed(
                &state,
                &store,
                &run,
                policy.max_consecutive_failures,
                code,
                &detail,
                now,
            )
            .await;
            schedule_auto_hibernate(Arc::clone(&state), session_id);
        }
    }
}

fn resolve_turn_outcome(
    run: &AutomationRunRecord,
    spec: &AutomationSpecV1,
) -> (RunState, bool, String) {
    if let Some(raw) = run.outcome_json.as_deref() {
        match AutomationOutcomeV1::parse_bounded(raw.as_bytes()) {
            Ok(parsed) => {
                let state = match parsed.outcome {
                    ReportedOutcomeKind::Quiet => RunState::Quiet,
                    ReportedOutcomeKind::Completed => RunState::Completed,
                    ReportedOutcomeKind::NeedsAttention => RunState::NeedsAttention,
                };
                return (state, false, parsed.headline);
            }
            Err(_) => {
                return (
                    RunState::Failed,
                    false,
                    "Malformed structured outcome payload".to_owned(),
                );
            }
        }
    }
    let state = match spec.outcome.default_on_unparsed {
        UnparsedOutcomeDefault::Completed => RunState::Completed,
        UnparsedOutcomeDefault::NeedsAttention => RunState::NeedsAttention,
    };
    (state, true, format!("{} finished", spec.title))
}

fn notify_category_for(spec: &AutomationSpecV1, terminal: RunState) -> Option<&'static str> {
    let key = match terminal {
        RunState::Completed => "completed",
        RunState::NeedsAttention => "needs_attention",
        RunState::Failed => "failed",
        _ => return None,
    };
    spec.outcome
        .notify_on
        .iter()
        .any(|k| k == key)
        .then_some(key)
}

fn next_slot_after_completion(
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

fn schedule_auto_hibernate(state: Arc<AppState>, session_id: String) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(AUTO_HIBERNATE_GRACE_SECS)).await;
        if let Some(info) = state.hub.session_info(&session_id)
            && info.meta.status == Status::Running
        {
            let _ = state.supervisor.hibernate_session(&session_id);
        }
    });
}

async fn settle_failed(
    state: &AppState,
    store: &Store,
    run: &AutomationRunRecord,
    max_consecutive_failures: i64,
    error_code: &str,
    error_detail: &str,
    now: i64,
) -> anyhow::Result<()> {
    let bounded_detail: String = error_detail.chars().take(1024).collect();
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
            state_disposition: Some(StateDisposition::Discarded),
            notify_category: Some("failed".to_owned()),
            notify_expires_at_ms: Some(now.saturating_add(NOTIFY_EXPIRY_MS)),
            next_slot_after_completion: None,
            now_ms: now,
        })
        .await?;
    state.automations.wake();
    Ok(())
}

async fn settle_cancelled(
    store: &Store,
    run: &AutomationRunRecord,
    max_consecutive_failures: i64,
    error_code: &str,
    now: i64,
) -> anyhow::Result<()> {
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
            state_disposition: Some(StateDisposition::NeverStaged),
            notify_category: None,
            notify_expires_at_ms: None,
            next_slot_after_completion: None,
            now_ms: now,
        })
        .await?;
    Ok(())
}

pub fn overlap_policy_str(spec: &AutomationSpecV1) -> &'static str {
    match spec.trigger.overlap {
        crate::automations::spec::OverlapPolicy::Skip => "skip",
        crate::automations::spec::OverlapPolicy::QueueOne => "queue_one",
        crate::automations::spec::OverlapPolicy::CancelPrevious => "cancel_previous",
    }
}
