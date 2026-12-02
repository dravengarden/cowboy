//! PostgreSQL and SQLite query implementations for Automation runs,
//! serialized SQL capacity admission, terminal settlement, circuit breaker,
//! triage, and Automation Web Push v2 delivery (`docs/automations.md` §5-6).

use anyhow::{Context as _, Result, ensure};

use super::queries::{AUTOMATION_COLS, AutomationRow, REVISION_COLS, RevisionRow, new_id};
use super::types::{
    AdmissionLimits, AdmitManualRunInput, AdmitRunOutcome, AutomationNotificationDeliveryRecord,
    AutomationNotificationIntentRecord, AutomationRecord, AutomationRevisionRecord,
    AutomationRunRecord, AutomationState, ClaimScheduledSlotInput, RecordRunReportInput, RunState,
    SettleRunInput, SettleRunResult, StateDisposition, TriageRunItem, TriggerSource,
};
use crate::store::{PostgresStorage, SqliteStorage};

const RUN_COLS: &str = "id, automation_id, revision_id, owner_user_id, trigger_source, \
    scheduled_slot_ms, due_at_ms, pause_epoch, provider_account_id, execution_machine_id, \
    runtime_machine_id, session_id, active_turn_id, state, deferred_until_ms, \
    defer_expires_at_ms, defer_attempts, defer_reason, base_state_version, \
    committed_state_version, state_disposition, preflight_json, outcome_json, headline, \
    summary_md, artifacts_json, unstructured, usage_json, error_code, error_detail, \
    seen_at_ms, created_at_ms, started_at_ms, finished_at_ms, updated_at_ms";

const PRIMARY_STATES_SQL: &str = "('admitted', 'deferred_quota', 'deferred_capacity', \
    'preflight_running', 'session_starting', 'running', 'awaiting_input', 'stopping', 'settling')";

const ACTIVE_CAPACITY_STATES_SQL: &str = "('admitted', 'preflight_running', \
    'session_starting', 'running', 'awaiting_input', 'stopping', 'settling')";

#[derive(sqlx::FromRow)]
struct RunRow {
    id: String,
    automation_id: String,
    revision_id: String,
    owner_user_id: String,
    trigger_source: String,
    scheduled_slot_ms: Option<i64>,
    due_at_ms: Option<i64>,
    pause_epoch: i64,
    provider_account_id: String,
    execution_machine_id: String,
    runtime_machine_id: String,
    session_id: Option<String>,
    active_turn_id: Option<String>,
    state: String,
    deferred_until_ms: Option<i64>,
    defer_expires_at_ms: Option<i64>,
    defer_attempts: i64,
    defer_reason: Option<String>,
    base_state_version: i64,
    committed_state_version: Option<i64>,
    state_disposition: Option<String>,
    preflight_json: Option<String>,
    outcome_json: Option<String>,
    headline: Option<String>,
    summary_md: Option<String>,
    artifacts_json: Option<String>,
    unstructured: bool,
    usage_json: Option<String>,
    error_code: Option<String>,
    error_detail: Option<String>,
    seen_at_ms: Option<i64>,
    created_at_ms: i64,
    started_at_ms: Option<i64>,
    finished_at_ms: Option<i64>,
    updated_at_ms: i64,
}

impl RunRow {
    fn decode(self) -> Result<AutomationRunRecord> {
        Ok(AutomationRunRecord {
            id: self.id,
            automation_id: self.automation_id,
            revision_id: self.revision_id,
            owner_user_id: self.owner_user_id,
            trigger_source: TriggerSource::parse(&self.trigger_source)?,
            scheduled_slot_ms: self.scheduled_slot_ms,
            due_at_ms: self.due_at_ms,
            pause_epoch: self.pause_epoch,
            provider_account_id: self.provider_account_id,
            execution_machine_id: self.execution_machine_id,
            runtime_machine_id: self.runtime_machine_id,
            session_id: self.session_id,
            active_turn_id: self.active_turn_id,
            state: RunState::parse(&self.state)?,
            deferred_until_ms: self.deferred_until_ms,
            defer_expires_at_ms: self.defer_expires_at_ms,
            defer_attempts: self.defer_attempts,
            defer_reason: self.defer_reason,
            base_state_version: self.base_state_version,
            committed_state_version: self.committed_state_version,
            state_disposition: self
                .state_disposition
                .as_deref()
                .map(StateDisposition::parse)
                .transpose()?,
            preflight_json: self.preflight_json,
            outcome_json: self.outcome_json,
            headline: self.headline,
            summary_md: self.summary_md,
            artifacts_json: self.artifacts_json,
            unstructured: self.unstructured,
            usage_json: self.usage_json,
            error_code: self.error_code,
            error_detail: self.error_detail,
            seen_at_ms: self.seen_at_ms,
            created_at_ms: self.created_at_ms,
            started_at_ms: self.started_at_ms,
            finished_at_ms: self.finished_at_ms,
            updated_at_ms: self.updated_at_ms,
        })
    }
}

#[derive(sqlx::FromRow)]
struct TriageRow {
    #[sqlx(flatten)]
    run: RunRow,
    automation_slug: String,
    automation_title: String,
    automation_state: String,
}

#[derive(sqlx::FromRow)]
struct IntentRow {
    dedupe_key: String,
    owner_user_id: String,
    automation_id: String,
    run_id: String,
    category: String,
    headline: String,
    due_at_ms: i64,
    expires_at_ms: i64,
    state: String,
    created_at_ms: i64,
}

#[derive(sqlx::FromRow)]
struct DeliveryRow {
    dedupe_key: String,
    owner_user_id: String,
    automation_id: String,
    run_id: String,
    category: String,
    headline: String,
    expires_at_ms: i64,
    endpoint_sha256: String,
    subscription_generation: i64,
    attempts: i64,
}

struct InsertRunParams<'a> {
    run_id: &'a str,
    automation: &'a AutomationRecord,
    revision: &'a AutomationRevisionRecord,
    trigger_source: TriggerSource,
    scheduled_slot_ms: Option<i64>,
    due_at_ms: Option<i64>,
    state: RunState,
    deferred_until_ms: Option<i64>,
    defer_expires_at_ms: Option<i64>,
    defer_reason: Option<&'a str>,
    error_code: Option<&'a str>,
    now_ms: i64,
}

macro_rules! automation_run_queries_impl {
    ($backend:ty, $db:ty, $begin:literal, $max_fn:literal, $for_update:literal) => {
        impl $backend {
            async fn lock_capacity_rows_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                provider_account_id: &str,
                automation_id: &str,
                now_ms: i64,
            ) -> Result<()> {
                let mut keys = vec!["global".to_owned()];
                if !provider_account_id.is_empty() {
                    keys.push(format!("account:{provider_account_id}"));
                }
                keys.push(format!("automation:{automation_id}"));
                for key in &keys {
                    sqlx::query(
                        "INSERT INTO automation_capacity_locks (lock_key, updated_at_ms) \
                         VALUES ($1, $2) ON CONFLICT (lock_key) DO NOTHING",
                    )
                    .bind(key)
                    .bind(now_ms)
                    .execute(&mut **tx)
                    .await?;
                    sqlx::query(&format!(
                        "SELECT lock_key FROM automation_capacity_locks \
                         WHERE lock_key = $1{}",
                        $for_update
                    ))
                    .bind(key)
                    .fetch_one(&mut **tx)
                    .await?;
                }
                Ok(())
            }

            async fn insert_run_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                params: &InsertRunParams<'_>,
            ) -> Result<AutomationRunRecord> {
                let finished_at = params.state.is_terminal().then_some(params.now_ms);
                let account_id = params
                    .revision
                    .provider_account_id
                    .as_deref()
                    .unwrap_or("");
                sqlx::query(
                    "INSERT INTO automation_runs ( \
                        id, automation_id, revision_id, owner_user_id, trigger_source, \
                        scheduled_slot_ms, due_at_ms, pause_epoch, provider_account_id, \
                        execution_machine_id, runtime_machine_id, state, deferred_until_ms, \
                        defer_expires_at_ms, defer_reason, base_state_version, error_code, \
                        created_at_ms, finished_at_ms, updated_at_ms \
                     ) VALUES ( \
                        $1, $2, $3, $4, $5, \
                        $6, $7, $8, $9, \
                        $10, $11, $12, $13, \
                        $14, $15, $16, $17, \
                        $18, $19, $18 \
                     )",
                )
                .bind(params.run_id)
                .bind(&params.automation.id)
                .bind(&params.revision.id)
                .bind(&params.automation.owner_user_id)
                .bind(params.trigger_source.as_str())
                .bind(params.scheduled_slot_ms)
                .bind(params.due_at_ms)
                .bind(params.automation.pause_epoch)
                .bind(account_id)
                .bind(&params.revision.execution_machine_id)
                .bind(&params.revision.runtime_machine_id)
                .bind(params.state.as_str())
                .bind(params.deferred_until_ms)
                .bind(params.defer_expires_at_ms)
                .bind(params.defer_reason)
                .bind(params.automation.state_version)
                .bind(params.error_code)
                .bind(params.now_ms)
                .bind(finished_at)
                .execute(&mut **tx)
                .await?;
                let sql = format!("SELECT {RUN_COLS} FROM automation_runs WHERE id = $1");
                sqlx::query_as::<_, RunRow>(&sql)
                    .bind(params.run_id)
                    .fetch_one(&mut **tx)
                    .await?
                    .decode()
            }

            #[allow(clippy::too_many_arguments)]
            async fn handle_overlap_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                existing_id: String,
                automation: &AutomationRecord,
                revision: &AutomationRevisionRecord,
                trigger_source: TriggerSource,
                scheduled_slot_ms: Option<i64>,
                due_at_ms: Option<i64>,
                overlap_policy: &str,
                now_ms: i64,
            ) -> Result<std::result::Result<Option<String>, AdmitRunOutcome>> {
                match overlap_policy {
                    "queue_one" => {
                        let existing_queued: Option<String> = sqlx::query_scalar(
                            "SELECT id FROM automation_runs \
                             WHERE automation_id = $1 AND state = 'queued_followup' LIMIT 1",
                        )
                        .bind(&automation.id)
                        .fetch_optional(&mut **tx)
                        .await?;
                        if existing_queued.is_some() {
                            let run = Self::insert_run_tx(
                                tx,
                                &InsertRunParams {
                                    run_id: &new_id("arun"),
                                    automation,
                                    revision,
                                    trigger_source,
                                    scheduled_slot_ms,
                                    due_at_ms,
                                    state: RunState::Skipped,
                                    deferred_until_ms: None,
                                    defer_expires_at_ms: None,
                                    defer_reason: None,
                                    error_code: Some("overlap_queue_full"),
                                    now_ms,
                                },
                            )
                            .await?;
                            return Ok(Err(AdmitRunOutcome::SkippedOverlap { run }));
                        }
                        let run = Self::insert_run_tx(
                            tx,
                            &InsertRunParams {
                                run_id: &new_id("arun"),
                                automation,
                                revision,
                                trigger_source: TriggerSource::QueuedFollowup,
                                scheduled_slot_ms,
                                due_at_ms,
                                state: RunState::QueuedFollowup,
                                deferred_until_ms: None,
                                defer_expires_at_ms: None,
                                defer_reason: None,
                                error_code: None,
                                now_ms,
                            },
                        )
                        .await?;
                        Ok(Err(AdmitRunOutcome::QueuedFollowup { run }))
                    }
                    "cancel_previous" => {
                        sqlx::query(&format!(
                            "UPDATE automation_runs \
                             SET state = 'cancelled', error_code = 'cancelled_by_overlap', \
                                 finished_at_ms = $1, updated_at_ms = {}(updated_at_ms + 1, $1) \
                             WHERE id = $2",
                            $max_fn
                        ))
                        .bind(now_ms)
                        .bind(&existing_id)
                        .execute(&mut **tx)
                        .await?;
                        Ok(Ok(Some(existing_id)))
                    }
                    _ => {
                        let run = Self::insert_run_tx(
                            tx,
                            &InsertRunParams {
                                run_id: &new_id("arun"),
                                automation,
                                revision,
                                trigger_source,
                                scheduled_slot_ms,
                                due_at_ms,
                                state: RunState::Skipped,
                                deferred_until_ms: None,
                                defer_expires_at_ms: None,
                                defer_reason: None,
                                error_code: Some("overlap_skipped"),
                                now_ms,
                            },
                        )
                        .await?;
                        Ok(Err(AdmitRunOutcome::SkippedOverlap { run }))
                    }
                }
            }

            #[allow(clippy::too_many_arguments)]
            async fn admit_under_locks_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                automation: &AutomationRecord,
                revision: &AutomationRevisionRecord,
                trigger_source: TriggerSource,
                scheduled_slot_ms: Option<i64>,
                due_at_ms: Option<i64>,
                overlap_policy: &str,
                limits: AdmissionLimits,
                now_ms: i64,
            ) -> Result<AdmitRunOutcome> {
                let account_id = revision.provider_account_id.as_deref().unwrap_or("");
                Self::lock_capacity_rows_tx(tx, account_id, &automation.id, now_ms).await?;

                let active_primary: Option<String> = sqlx::query_scalar(&format!(
                    "SELECT id FROM automation_runs \
                     WHERE automation_id = $1 AND state IN {PRIMARY_STATES_SQL} LIMIT 1"
                ))
                .bind(&automation.id)
                .fetch_optional(&mut **tx)
                .await?;

                let cancelled_previous_run_id = if let Some(existing_id) = active_primary {
                    match Self::handle_overlap_tx(
                        tx,
                        existing_id,
                        automation,
                        revision,
                        trigger_source,
                        scheduled_slot_ms,
                        due_at_ms,
                        overlap_policy,
                        now_ms,
                    )
                    .await?
                    {
                        Ok(cancelled) => cancelled,
                        Err(early_outcome) => return Ok(early_outcome),
                    }
                } else {
                    None
                };

                let global_active: i64 = sqlx::query_scalar(&format!(
                    "SELECT COUNT(*) FROM automation_runs WHERE state IN {ACTIVE_CAPACITY_STATES_SQL}"
                ))
                .fetch_one(&mut **tx)
                .await?;
                let acct_active: i64 = if account_id.is_empty() {
                    0
                } else {
                    sqlx::query_scalar(&format!(
                        "SELECT COUNT(*) FROM automation_runs \
                         WHERE provider_account_id = $1 AND state IN {ACTIVE_CAPACITY_STATES_SQL}"
                    ))
                    .bind(account_id)
                    .fetch_one(&mut **tx)
                    .await?
                };

                if global_active >= limits.max_concurrent_runs
                    || (!account_id.is_empty() && acct_active >= limits.max_concurrent_per_account)
                {
                    let reason = if global_active >= limits.max_concurrent_runs {
                        "global_concurrency_limit"
                    } else {
                        "account_concurrency_limit"
                    };
                    let run = Self::insert_run_tx(
                        tx,
                        &InsertRunParams {
                            run_id: &new_id("arun"),
                            automation,
                            revision,
                            trigger_source,
                            scheduled_slot_ms,
                            due_at_ms,
                            state: RunState::DeferredCapacity,
                            deferred_until_ms: Some(now_ms.saturating_add(60_000)),
                            defer_expires_at_ms: Some(now_ms.saturating_add(12 * 3_600_000)),
                            defer_reason: Some(reason),
                            error_code: None,
                            now_ms,
                        },
                    )
                    .await?;
                    return Ok(AdmitRunOutcome::DeferredCapacity {
                        run,
                        reason: reason.to_owned(),
                    });
                }

                let run = Self::insert_run_tx(
                    tx,
                    &InsertRunParams {
                        run_id: &new_id("arun"),
                        automation,
                        revision,
                        trigger_source,
                        scheduled_slot_ms,
                        due_at_ms,
                        state: RunState::Admitted,
                        deferred_until_ms: None,
                        defer_expires_at_ms: None,
                        defer_reason: None,
                        error_code: None,
                        now_ms,
                    },
                )
                .await?;
                Ok(AdmitRunOutcome::Admitted {
                    run,
                    cancelled_previous_run_id,
                })
            }

            pub(super) async fn claim_scheduled_automation_slot(
                &self,
                input: &ClaimScheduledSlotInput,
            ) -> Result<AdmitRunOutcome> {
                let mut tx = self.pool.begin_with($begin).await?;
                let auto_sql = format!(
                    "SELECT {AUTOMATION_COLS} FROM automations WHERE id = $1{}",
                    $for_update
                );
                let Some(automation) = sqlx::query_as::<_, AutomationRow>(&auto_sql)
                    .bind(&input.automation_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .map(AutomationRow::decode)
                    .transpose()?
                else {
                    tx.commit().await?;
                    return Ok(AdmitRunOutcome::NotRunnable {
                        reason: "automation_not_found".to_owned(),
                    });
                };
                if automation.state != AutomationState::Active {
                    tx.commit().await?;
                    return Ok(AdmitRunOutcome::NotRunnable {
                        reason: format!("automation_state_{}", automation.state.as_str()),
                    });
                }
                let Some(rev_id) = automation.active_revision_id.as_deref() else {
                    tx.commit().await?;
                    return Ok(AdmitRunOutcome::NotRunnable {
                        reason: "no_active_revision".to_owned(),
                    });
                };
                let existing_slot: Option<String> = sqlx::query_scalar(
                    "SELECT id FROM automation_runs \
                     WHERE automation_id = $1 AND scheduled_slot_ms = $2 LIMIT 1",
                )
                .bind(&automation.id)
                .bind(input.nominal_slot_ms)
                .fetch_optional(&mut *tx)
                .await?;
                if existing_slot.is_some() {
                    tx.commit().await?;
                    return Ok(AdmitRunOutcome::SlotAlreadyClaimed);
                }
                let rev_sql = format!("SELECT {REVISION_COLS} FROM automation_revisions WHERE id = $1");
                let revision = sqlx::query_as::<_, RevisionRow>(&rev_sql)
                    .bind(rev_id)
                    .fetch_one(&mut *tx)
                    .await?
                    .decode()?;

                sqlx::query(&format!(
                    "UPDATE automations \
                     SET last_scheduled_slot_ms = $1, next_slot_at_ms = $2, \
                         next_due_at_ms = $3, updated_at_ms = {}(updated_at_ms + 1, $4) \
                     WHERE id = $5",
                    $max_fn
                ))
                .bind(input.nominal_slot_ms)
                .bind(input.next_slot_at_ms)
                .bind(input.next_due_at_ms)
                .bind(input.now_ms)
                .bind(&automation.id)
                .execute(&mut *tx)
                .await?;

                let outcome = Self::admit_under_locks_tx(
                    &mut tx,
                    &automation,
                    &revision,
                    TriggerSource::Scheduled,
                    Some(input.nominal_slot_ms),
                    Some(input.due_at_ms),
                    &input.overlap_policy,
                    input.limits,
                    input.now_ms,
                )
                .await?;
                tx.commit().await?;
                Ok(outcome)
            }

            pub(super) async fn admit_manual_automation_run(
                &self,
                input: &AdmitManualRunInput,
            ) -> Result<AdmitRunOutcome> {
                let mut tx = self.pool.begin_with($begin).await?;
                if let Some(receipt) = Self::check_receipt_tx(
                    &mut tx,
                    &input.owner_user_id,
                    &input.operation_id,
                    &input.request_hash,
                )
                .await?
                {
                    tx.commit().await?;
                    return Ok(AdmitRunOutcome::Replayed {
                        response_json: receipt.response_json,
                    });
                }
                let auto_sql = format!(
                    "SELECT {AUTOMATION_COLS} FROM automations \
                     WHERE owner_user_id = $1 AND id = $2{}",
                    $for_update
                );
                let Some(automation) = sqlx::query_as::<_, AutomationRow>(&auto_sql)
                    .bind(&input.owner_user_id)
                    .bind(&input.automation_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .map(AutomationRow::decode)
                    .transpose()?
                else {
                    tx.commit().await?;
                    return Ok(AdmitRunOutcome::NotRunnable {
                        reason: "automation_not_found".to_owned(),
                    });
                };
                if !matches!(
                    automation.state,
                    AutomationState::Active | AutomationState::Paused
                ) {
                    tx.commit().await?;
                    return Ok(AdmitRunOutcome::NotRunnable {
                        reason: format!("automation_state_{}", automation.state.as_str()),
                    });
                }
                let Some(rev_id) = automation.active_revision_id.as_deref() else {
                    tx.commit().await?;
                    return Ok(AdmitRunOutcome::NotRunnable {
                        reason: "no_active_revision".to_owned(),
                    });
                };
                if let Some(last_manual) = automation.last_manual_run_at_ms {
                    let elapsed = input.now_ms.saturating_sub(last_manual);
                    if elapsed < input.limits.manual_run_min_interval_ms {
                        let retry_after_ms = input
                            .limits
                            .manual_run_min_interval_ms
                            .saturating_sub(elapsed);
                        tx.commit().await?;
                        return Ok(AdmitRunOutcome::RateLimited { retry_after_ms });
                    }
                }
                let rev_sql = format!("SELECT {REVISION_COLS} FROM automation_revisions WHERE id = $1");
                let revision = sqlx::query_as::<_, RevisionRow>(&rev_sql)
                    .bind(rev_id)
                    .fetch_one(&mut *tx)
                    .await?
                    .decode()?;
                let outcome = Self::admit_under_locks_tx(
                    &mut tx,
                    &automation,
                    &revision,
                    TriggerSource::Manual,
                    None,
                    Some(input.now_ms),
                    &input.overlap_policy,
                    input.limits,
                    input.now_ms,
                )
                .await?;
                Self::commit_manual_run_bookkeeping_tx(&mut tx, &automation.id, input, &outcome)
                    .await?;
                tx.commit().await?;
                Ok(outcome)
            }

            async fn commit_manual_run_bookkeeping_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                automation_id: &str,
                input: &AdmitManualRunInput,
                outcome: &AdmitRunOutcome,
            ) -> Result<()> {
                sqlx::query(&format!(
                    "UPDATE automations \
                     SET last_manual_run_at_ms = $1, updated_at_ms = {}(updated_at_ms + 1, $1) \
                     WHERE id = $2",
                    $max_fn
                ))
                .bind(input.now_ms)
                .bind(automation_id)
                .execute(&mut **tx)
                .await?;
                let response_json = serde_json::to_string(outcome)?;
                Self::write_receipt_tx(
                    tx,
                    &input.owner_user_id,
                    &input.operation_id,
                    "run_now",
                    &input.request_hash,
                    "committed",
                    &response_json,
                    input.now_ms,
                )
                .await
            }

            pub(super) async fn list_automation_runs(
                &self,
                automation_id: &str,
                limit: i64,
            ) -> Result<Vec<AutomationRunRecord>> {
                let sql = format!(
                    "SELECT {RUN_COLS} FROM automation_runs \
                     WHERE automation_id = $1 ORDER BY created_at_ms DESC, id DESC LIMIT $2"
                );
                let rows = sqlx::query_as::<_, RunRow>(&sql)
                    .bind(automation_id)
                    .bind(limit.clamp(1, 200))
                    .fetch_all(&self.pool)
                    .await?;
                rows.into_iter().map(RunRow::decode).collect()
            }

            pub(super) async fn get_automation_run(
                &self,
                run_id: &str,
            ) -> Result<Option<AutomationRunRecord>> {
                let sql = format!("SELECT {RUN_COLS} FROM automation_runs WHERE id = $1");
                let row = sqlx::query_as::<_, RunRow>(&sql)
                    .bind(run_id)
                    .fetch_optional(&self.pool)
                    .await?;
                row.map(RunRow::decode).transpose()
            }

            pub(super) async fn get_automation_run_by_session(
                &self,
                session_id: &str,
            ) -> Result<Option<AutomationRunRecord>> {
                let sql = format!(
                    "SELECT {RUN_COLS} FROM automation_runs \
                     WHERE session_id = $1 ORDER BY created_at_ms DESC LIMIT 1"
                );
                let row = sqlx::query_as::<_, RunRow>(&sql)
                    .bind(session_id)
                    .fetch_optional(&self.pool)
                    .await?;
                row.map(RunRow::decode).transpose()
            }

            pub(super) async fn list_automation_triage_runs(
                &self,
                owner_user_id: &str,
                limit: i64,
            ) -> Result<Vec<TriageRunItem>> {
                let prefixed: String = RUN_COLS
                    .split(", ")
                    .map(|col| format!("r.{col}"))
                    .collect::<Vec<_>>()
                    .join(", ");
                let sql = format!(
                    "SELECT {prefixed}, a.slug AS automation_slug, a.title AS automation_title, \
                            a.state AS automation_state \
                     FROM automation_runs r \
                     JOIN automations a ON a.id = r.automation_id \
                     WHERE r.owner_user_id = $1 AND r.seen_at_ms IS NULL \
                       AND r.state IN ('completed', 'needs_attention', 'failed') \
                     ORDER BY r.finished_at_ms DESC, r.id DESC LIMIT $2"
                );
                let rows = sqlx::query_as::<_, TriageRow>(&sql)
                    .bind(owner_user_id)
                    .bind(limit.clamp(1, 200))
                    .fetch_all(&self.pool)
                    .await?;
                rows.into_iter()
                    .map(|row| {
                        Ok(TriageRunItem {
                            run: row.run.decode()?,
                            automation_slug: row.automation_slug,
                            automation_title: row.automation_title,
                            automation_state: AutomationState::parse(&row.automation_state)?,
                        })
                    })
                    .collect()
            }

            pub(super) async fn mark_automation_run_seen(
                &self,
                owner_user_id: &str,
                run_id: &str,
                now_ms: i64,
            ) -> Result<Option<AutomationRunRecord>> {
                let mut tx = self.pool.begin_with($begin).await?;
                let res = sqlx::query(&format!(
                    "UPDATE automation_runs \
                     SET seen_at_ms = COALESCE(seen_at_ms, $1), \
                         updated_at_ms = {}(updated_at_ms + 1, $1) \
                     WHERE id = $2 AND owner_user_id = $3",
                    $max_fn
                ))
                .bind(now_ms)
                .bind(run_id)
                .bind(owner_user_id)
                .execute(&mut *tx)
                .await?;
                if res.rows_affected() == 0 {
                    tx.commit().await?;
                    return Ok(None);
                }
                sqlx::query(
                    "UPDATE automation_notification_intents \
                     SET state = 'resolved' \
                     WHERE run_id = $1 AND state IN ('pending', 'expanded')",
                )
                .bind(run_id)
                .execute(&mut *tx)
                .await?;
                let sql = format!("SELECT {RUN_COLS} FROM automation_runs WHERE id = $1");
                let run = sqlx::query_as::<_, RunRow>(&sql)
                    .bind(run_id)
                    .fetch_one(&mut *tx)
                    .await?
                    .decode()?;
                tx.commit().await?;
                Ok(Some(run))
            }

            pub(super) async fn due_deferred_automation_runs(
                &self,
                now_ms: i64,
                limit: i64,
            ) -> Result<Vec<AutomationRunRecord>> {
                let sql = format!(
                    "SELECT {RUN_COLS} FROM automation_runs \
                     WHERE state IN ('deferred_quota', 'deferred_capacity') \
                       AND deferred_until_ms IS NOT NULL AND deferred_until_ms <= $1 \
                     ORDER BY deferred_until_ms ASC, id ASC LIMIT $2"
                );
                let rows = sqlx::query_as::<_, RunRow>(&sql)
                    .bind(now_ms)
                    .bind(limit.clamp(1, 200))
                    .fetch_all(&self.pool)
                    .await?;
                rows.into_iter().map(RunRow::decode).collect()
            }

            pub(super) async fn active_automation_runs_for_recovery(
                &self,
            ) -> Result<Vec<AutomationRunRecord>> {
                let sql = format!(
                    "SELECT {RUN_COLS} FROM automation_runs \
                     WHERE state IN {ACTIVE_CAPACITY_STATES_SQL} \
                     ORDER BY created_at_ms ASC, id ASC"
                );
                let rows = sqlx::query_as::<_, RunRow>(&sql)
                    .fetch_all(&self.pool)
                    .await?;
                rows.into_iter().map(RunRow::decode).collect()
            }

            pub(super) async fn mark_automation_run_deferred(
                &self,
                run_id: &str,
                state: RunState,
                deferred_until_ms: i64,
                defer_expires_at_ms: i64,
                reason: &str,
                now_ms: i64,
            ) -> Result<bool> {
                ensure!(
                    matches!(state, RunState::DeferredQuota | RunState::DeferredCapacity),
                    "invalid deferred run state"
                );
                let res = sqlx::query(&format!(
                    "UPDATE automation_runs \
                     SET state = $1, deferred_until_ms = $2, \
                         defer_expires_at_ms = COALESCE(defer_expires_at_ms, $3), \
                         defer_attempts = defer_attempts + 1, defer_reason = $4, \
                         updated_at_ms = {}(updated_at_ms + 1, $5) \
                     WHERE id = $6 AND state IN ('admitted', 'deferred_quota', 'deferred_capacity')",
                    $max_fn
                ))
                .bind(state.as_str())
                .bind(deferred_until_ms)
                .bind(defer_expires_at_ms)
                .bind(reason)
                .bind(now_ms)
                .bind(run_id)
                .execute(&self.pool)
                .await?;
                Ok(res.rows_affected() == 1)
            }

            pub(super) async fn transition_automation_run_state(
                &self,
                run_id: &str,
                expected_from: &[RunState],
                to: RunState,
                now_ms: i64,
            ) -> Result<bool> {
                ensure!(!expected_from.is_empty(), "expected_from must not be empty");
                let allowed = expected_from
                    .iter()
                    .map(|s| format!("'{}'", s.as_str()))
                    .collect::<Vec<_>>()
                    .join(", ");
                let started_expr = if matches!(
                    to,
                    RunState::PreflightRunning | RunState::SessionStarting | RunState::Running
                ) {
                    "COALESCE(started_at_ms, $2)"
                } else {
                    "started_at_ms"
                };
                let res = sqlx::query(&format!(
                    "UPDATE automation_runs \
                     SET state = $1, started_at_ms = {started_expr}, \
                         deferred_until_ms = NULL, \
                         updated_at_ms = {}(updated_at_ms + 1, $2) \
                     WHERE id = $3 AND state IN ({allowed})",
                    $max_fn
                ))
                .bind(to.as_str())
                .bind(now_ms)
                .bind(run_id)
                .execute(&self.pool)
                .await?;
                Ok(res.rows_affected() == 1)
            }

            pub(super) async fn bind_automation_run_session(
                &self,
                run_id: &str,
                session_id: &str,
                turn_id: &str,
                now_ms: i64,
            ) -> Result<bool> {
                let res = sqlx::query(&format!(
                    "UPDATE automation_runs \
                     SET session_id = $1, active_turn_id = $2, state = 'running', \
                         started_at_ms = COALESCE(started_at_ms, $3), \
                         updated_at_ms = {}(updated_at_ms + 1, $3) \
                     WHERE id = $4 AND state IN ('admitted', 'preflight_running', 'session_starting')",
                    $max_fn
                ))
                .bind(session_id)
                .bind(turn_id)
                .bind(now_ms)
                .bind(run_id)
                .execute(&self.pool)
                .await?;
                Ok(res.rows_affected() == 1)
            }

            pub(super) async fn record_automation_run_report(
                &self,
                input: &RecordRunReportInput<'_>,
            ) -> Result<bool> {
                let res = sqlx::query(&format!(
                    "UPDATE automation_runs \
                     SET headline = $1, summary_md = $2, outcome_json = $3, \
                         artifacts_json = $4, unstructured = $5, \
                         updated_at_ms = {}(updated_at_ms + 1, $6) \
                     WHERE id = $7 AND active_turn_id = $8 \
                       AND state IN ('running', 'awaiting_input', 'settling')",
                    $max_fn
                ))
                .bind(input.headline)
                .bind(input.summary_md)
                .bind(input.outcome_json)
                .bind(input.artifacts_json)
                .bind(false)
                .bind(input.now_ms)
                .bind(input.run_id)
                .bind(input.turn_id)
                .execute(&self.pool)
                .await?;
                Ok(res.rows_affected() == 1)
            }

            pub(super) async fn settle_automation_run_terminal(
                &self,
                input: &SettleRunInput,
            ) -> Result<SettleRunResult> {
                ensure!(
                    input.terminal_state.is_terminal(),
                    "terminal_state must be a terminal RunState"
                );
                let mut tx = self.pool.begin_with($begin).await?;
                let run_sql = format!(
                    "SELECT {RUN_COLS} FROM automation_runs WHERE id = $1{}",
                    $for_update
                );
                let current = sqlx::query_as::<_, RunRow>(&run_sql)
                    .bind(&input.run_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .context("automation_run_not_found")?
                    .decode()?;
                if current.state.is_terminal() {
                    tx.commit().await?;
                    return Ok(SettleRunResult {
                        settled: false,
                        run: current,
                        circuit_opened: false,
                        promoted_followup_run_id: None,
                    });
                }

                sqlx::query(&format!(
                    "UPDATE automation_runs \
                     SET state = $1, headline = COALESCE($2, headline), \
                         summary_md = COALESCE($3, summary_md), \
                         outcome_json = COALESCE($4, outcome_json), \
                         artifacts_json = COALESCE($5, artifacts_json), \
                         unstructured = $6, usage_json = COALESCE($7, usage_json), \
                         error_code = $8, error_detail = $9, \
                         committed_state_version = $10, state_disposition = $11, \
                         deferred_until_ms = NULL, finished_at_ms = $12, \
                         updated_at_ms = {}(updated_at_ms + 1, $12) \
                     WHERE id = $13",
                    $max_fn
                ))
                .bind(input.terminal_state.as_str())
                .bind(&input.headline)
                .bind(&input.summary_md)
                .bind(&input.outcome_json)
                .bind(&input.artifacts_json)
                .bind(input.unstructured)
                .bind(&input.usage_json)
                .bind(&input.error_code)
                .bind(&input.error_detail)
                .bind(input.committed_state_version)
                .bind(input.state_disposition.map(StateDisposition::as_str))
                .bind(input.now_ms)
                .bind(&input.run_id)
                .execute(&mut *tx)
                .await?;

                let circuit_opened =
                    Self::update_automation_on_settle_tx(&mut tx, &current, input).await?;
                Self::insert_notification_intent_tx(&mut tx, &current, input).await?;

                let promoted_followup_run_id = if !circuit_opened {
                    Self::promote_queued_followup_tx(&mut tx, &current.automation_id, input.now_ms)
                        .await?
                } else {
                    None
                };

                let settled_run = sqlx::query_as::<_, RunRow>(&run_sql)
                    .bind(&input.run_id)
                    .fetch_one(&mut *tx)
                    .await?
                    .decode()?;
                tx.commit().await?;
                Ok(SettleRunResult {
                    settled: true,
                    run: settled_run,
                    circuit_opened,
                    promoted_followup_run_id,
                })
            }

            async fn insert_notification_intent_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                current: &AutomationRunRecord,
                input: &SettleRunInput,
            ) -> Result<()> {
                let (Some(category), Some(expires_at_ms)) =
                    (input.notify_category.as_deref(), input.notify_expires_at_ms)
                else {
                    return Ok(());
                };
                let dedupe_key = format!("auto:{}:{category}", current.id);
                let headline = input
                    .headline
                    .as_deref()
                    .or(current.headline.as_deref())
                    .unwrap_or("Automation finished");
                sqlx::query(
                    "INSERT INTO automation_notification_intents ( \
                        dedupe_key, owner_user_id, automation_id, run_id, category, \
                        headline, due_at_ms, expires_at_ms, state, created_at_ms \
                     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $7) \
                     ON CONFLICT (dedupe_key) DO NOTHING",
                )
                .bind(&dedupe_key)
                .bind(&current.owner_user_id)
                .bind(&current.automation_id)
                .bind(&current.id)
                .bind(category)
                .bind(headline)
                .bind(input.now_ms)
                .bind(expires_at_ms)
                .execute(&mut **tx)
                .await?;
                Ok(())
            }

            async fn update_automation_on_settle_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                run: &AutomationRunRecord,
                input: &SettleRunInput,
            ) -> Result<bool> {
                let auto_sql = format!(
                    "SELECT {AUTOMATION_COLS} FROM automations WHERE id = $1{}",
                    $for_update
                );
                let automation = sqlx::query_as::<_, AutomationRow>(&auto_sql)
                    .bind(&run.automation_id)
                    .fetch_one(&mut **tx)
                    .await?
                    .decode()?;

                let new_failures = match input.terminal_state {
                    RunState::Failed => automation.consecutive_failures.saturating_add(1),
                    RunState::Completed | RunState::Quiet | RunState::NeedsAttention => 0,
                    _ => automation.consecutive_failures,
                };
                let open_circuit = automation.state == AutomationState::Active
                    && input.terminal_state == RunState::Failed
                    && new_failures >= input.max_consecutive_failures;
                let next_state = if open_circuit {
                    AutomationState::CircuitOpen
                } else {
                    automation.state
                };
                let (next_slot, next_due) = if open_circuit {
                    (None, None)
                } else if let Some((slot, due)) = input.next_slot_after_completion {
                    (Some(slot), Some(due))
                } else {
                    (automation.next_slot_at_ms, automation.next_due_at_ms)
                };
                let new_state_ver = input
                    .committed_state_version
                    .unwrap_or(automation.state_version);
                let new_state_digest = input
                    .state_digest
                    .as_deref()
                    .unwrap_or(&automation.state_digest);

                sqlx::query(&format!(
                    "UPDATE automations \
                     SET state = $1, last_run_id = $2, consecutive_failures = $3, \
                         next_slot_at_ms = $4, next_due_at_ms = $5, \
                         state_version = $6, state_digest = $7, \
                         updated_at_ms = {}(updated_at_ms + 1, $8) \
                     WHERE id = $9",
                    $max_fn
                ))
                .bind(next_state.as_str())
                .bind(&run.id)
                .bind(new_failures)
                .bind(next_slot)
                .bind(next_due)
                .bind(new_state_ver)
                .bind(new_state_digest)
                .bind(input.now_ms)
                .bind(&automation.id)
                .execute(&mut **tx)
                .await?;
                Ok(open_circuit)
            }

            async fn promote_queued_followup_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                automation_id: &str,
                now_ms: i64,
            ) -> Result<Option<String>> {
                let queued_id: Option<String> = sqlx::query_scalar(
                    "SELECT id FROM automation_runs \
                     WHERE automation_id = $1 AND state = 'queued_followup' LIMIT 1",
                )
                .bind(automation_id)
                .fetch_optional(&mut **tx)
                .await?;
                let Some(queued_id) = queued_id else {
                    return Ok(None);
                };
                let res = sqlx::query(&format!(
                    "UPDATE automation_runs \
                     SET state = 'admitted', updated_at_ms = {}(updated_at_ms + 1, $1) \
                     WHERE id = $2 AND state = 'queued_followup'",
                    $max_fn
                ))
                .bind(now_ms)
                .bind(&queued_id)
                .execute(&mut **tx)
                .await?;
                Ok((res.rows_affected() == 1).then_some(queued_id))
            }

            pub(super) async fn due_automation_notification_intents(
                &self,
                now_ms: i64,
                limit: i64,
            ) -> Result<Vec<AutomationNotificationIntentRecord>> {
                let rows = sqlx::query_as::<_, IntentRow>(
                    "SELECT dedupe_key, owner_user_id, automation_id, run_id, category, \
                            headline, due_at_ms, expires_at_ms, state, created_at_ms \
                     FROM automation_notification_intents \
                     WHERE state = 'pending' AND due_at_ms <= $1 \
                     ORDER BY due_at_ms ASC LIMIT $2",
                )
                .bind(now_ms)
                .bind(limit.clamp(1, 200))
                .fetch_all(&self.pool)
                .await?;
                Ok(rows
                    .into_iter()
                    .map(|r| AutomationNotificationIntentRecord {
                        dedupe_key: r.dedupe_key,
                        owner_user_id: r.owner_user_id,
                        automation_id: r.automation_id,
                        run_id: r.run_id,
                        category: r.category,
                        headline: r.headline,
                        due_at_ms: r.due_at_ms,
                        expires_at_ms: r.expires_at_ms,
                        state: r.state,
                        created_at_ms: r.created_at_ms,
                    })
                    .collect())
            }

            pub(super) async fn expand_automation_notification_intent(
                &self,
                dedupe_key: &str,
                now_ms: i64,
            ) -> Result<usize> {
                let mut tx = self.pool.begin_with($begin).await?;
                let Some(intent) = sqlx::query_as::<_, IntentRow>(
                    "SELECT dedupe_key, owner_user_id, automation_id, run_id, category, \
                            headline, due_at_ms, expires_at_ms, state, created_at_ms \
                     FROM automation_notification_intents \
                     WHERE dedupe_key = $1 AND state = 'pending'",
                )
                .bind(dedupe_key)
                .fetch_optional(&mut *tx)
                .await?
                else {
                    tx.commit().await?;
                    return Ok(0);
                };
                if intent.expires_at_ms <= now_ms {
                    sqlx::query(
                        "UPDATE automation_notification_intents SET state = 'expired' \
                         WHERE dedupe_key = $1",
                    )
                    .bind(dedupe_key)
                    .execute(&mut *tx)
                    .await?;
                    tx.commit().await?;
                    return Ok(0);
                }
                let subs: Vec<(String, i64)> = sqlx::query_as(
                    "SELECT c.endpoint_sha256, c.subscription_generation \
                     FROM web_push_subscription_capabilities c \
                     JOIN web_push_subscriptions s ON s.endpoint_sha256 = c.endpoint_sha256 \
                     LEFT JOIN automation_notification_prefs p \
                            ON p.endpoint_sha256 = c.endpoint_sha256 \
                     WHERE c.owner_user_id = $1 AND s.owner_user_id = $1 \
                       AND c.max_payload_version >= 2 \
                       AND ( \
                           ($2 = 'completed' AND COALESCE(p.completed, TRUE)) \
                           OR ($2 = 'needs_attention' AND COALESCE(p.needs_attention, TRUE)) \
                           OR ($2 = 'failed' AND COALESCE(p.failed, TRUE)) \
                       )",
                )
                .bind(&intent.owner_user_id)
                .bind(&intent.category)
                .fetch_all(&mut *tx)
                .await?;
                for (endpoint_sha256, generation) in &subs {
                    sqlx::query(
                        "INSERT INTO automation_notification_deliveries ( \
                            dedupe_key, endpoint_sha256, subscription_generation, \
                            state, attempts, next_attempt_at_ms \
                         ) VALUES ($1, $2, $3, 'pending', 0, $4) \
                         ON CONFLICT (dedupe_key, endpoint_sha256) DO NOTHING",
                    )
                    .bind(dedupe_key)
                    .bind(endpoint_sha256)
                    .bind(generation)
                    .bind(now_ms)
                    .execute(&mut *tx)
                    .await?;
                }
                sqlx::query(
                    "UPDATE automation_notification_intents SET state = 'expanded' \
                     WHERE dedupe_key = $1",
                )
                .bind(dedupe_key)
                .execute(&mut *tx)
                .await?;
                tx.commit().await?;
                Ok(subs.len())
            }

            pub(super) async fn due_automation_notification_deliveries(
                &self,
                now_ms: i64,
                limit: i64,
            ) -> Result<Vec<AutomationNotificationDeliveryRecord>> {
                let rows = sqlx::query_as::<_, DeliveryRow>(
                    "SELECT d.dedupe_key, i.owner_user_id, i.automation_id, i.run_id, \
                            i.category, i.headline, i.expires_at_ms, d.endpoint_sha256, \
                            d.subscription_generation, d.attempts \
                     FROM automation_notification_deliveries d \
                     JOIN automation_notification_intents i ON i.dedupe_key = d.dedupe_key \
                     WHERE d.state = 'pending' AND d.next_attempt_at_ms <= $1 \
                     ORDER BY d.next_attempt_at_ms ASC LIMIT $2",
                )
                .bind(now_ms)
                .bind(limit.clamp(1, 200))
                .fetch_all(&self.pool)
                .await?;
                Ok(rows
                    .into_iter()
                    .map(|r| AutomationNotificationDeliveryRecord {
                        dedupe_key: r.dedupe_key,
                        owner_user_id: r.owner_user_id,
                        automation_id: r.automation_id,
                        run_id: r.run_id,
                        category: r.category,
                        headline: r.headline,
                        expires_at_ms: r.expires_at_ms,
                        endpoint_sha256: r.endpoint_sha256,
                        subscription_generation: r.subscription_generation,
                        attempts: r.attempts,
                    })
                    .collect())
            }

            pub(super) async fn finish_automation_notification_delivery(
                &self,
                dedupe_key: &str,
                endpoint_sha256: &str,
                state: &str,
            ) -> Result<()> {
                sqlx::query(
                    "UPDATE automation_notification_deliveries SET state = $1 \
                     WHERE dedupe_key = $2 AND endpoint_sha256 = $3",
                )
                .bind(state)
                .bind(dedupe_key)
                .bind(endpoint_sha256)
                .execute(&self.pool)
                .await?;
                Ok(())
            }

            pub(super) async fn retry_automation_notification_delivery(
                &self,
                dedupe_key: &str,
                endpoint_sha256: &str,
                attempts: i64,
                next_attempt_at_ms: i64,
            ) -> Result<()> {
                sqlx::query(
                    "UPDATE automation_notification_deliveries \
                     SET attempts = $1, next_attempt_at_ms = $2 \
                     WHERE dedupe_key = $3 AND endpoint_sha256 = $4 AND state = 'pending'",
                )
                .bind(attempts)
                .bind(next_attempt_at_ms)
                .bind(dedupe_key)
                .bind(endpoint_sha256)
                .execute(&self.pool)
                .await?;
                Ok(())
            }

            pub(super) async fn upsert_web_push_subscription_capability(
                &self,
                endpoint_sha256: &str,
                owner_user_id: &str,
                max_payload_version: i64,
                now_ms: i64,
            ) -> Result<i64> {
                sqlx::query(
                    "INSERT INTO web_push_subscription_capabilities ( \
                        endpoint_sha256, owner_user_id, subscription_generation, \
                        max_payload_version, updated_at_ms \
                     ) VALUES ($1, $2, 1, $3, $4) \
                     ON CONFLICT (endpoint_sha256) DO UPDATE SET \
                        owner_user_id = excluded.owner_user_id, \
                        subscription_generation = web_push_subscription_capabilities.subscription_generation + 1, \
                        max_payload_version = excluded.max_payload_version, \
                        updated_at_ms = excluded.updated_at_ms",
                )
                .bind(endpoint_sha256)
                .bind(owner_user_id)
                .bind(max_payload_version)
                .bind(now_ms)
                .execute(&self.pool)
                .await?;
                let generation: i64 = sqlx::query_scalar(
                    "SELECT subscription_generation FROM web_push_subscription_capabilities \
                     WHERE endpoint_sha256 = $1",
                )
                .bind(endpoint_sha256)
                .fetch_one(&self.pool)
                .await?;
                Ok(generation)
            }

            pub(super) async fn upsert_automation_notification_prefs(
                &self,
                endpoint_sha256: &str,
                owner_user_id: &str,
                completed: bool,
                needs_attention: bool,
                failed: bool,
                now_ms: i64,
            ) -> Result<()> {
                sqlx::query(
                    "INSERT INTO automation_notification_prefs ( \
                        endpoint_sha256, owner_user_id, completed, needs_attention, \
                        failed, updated_at_ms \
                     ) VALUES ($1, $2, $3, $4, $5, $6) \
                     ON CONFLICT (endpoint_sha256) DO UPDATE SET \
                        owner_user_id = excluded.owner_user_id, \
                        completed = excluded.completed, \
                        needs_attention = excluded.needs_attention, \
                        failed = excluded.failed, \
                        updated_at_ms = excluded.updated_at_ms",
                )
                .bind(endpoint_sha256)
                .bind(owner_user_id)
                .bind(completed)
                .bind(needs_attention)
                .bind(failed)
                .bind(now_ms)
                .execute(&self.pool)
                .await?;
                Ok(())
            }

            pub(super) async fn verify_automation_delivery_eligibility(
                &self,
                run_id: &str,
                endpoint_sha256: &str,
                expected_generation: i64,
                category: &str,
            ) -> Result<bool> {
                let count: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) \
                     FROM automation_runs r \
                     JOIN web_push_subscriptions s ON s.owner_user_id = r.owner_user_id \
                     JOIN web_push_subscription_capabilities c \
                       ON c.endpoint_sha256 = s.endpoint_sha256 \
                     LEFT JOIN automation_notification_prefs p \
                       ON p.endpoint_sha256 = s.endpoint_sha256 \
                     WHERE r.id = $1 AND r.seen_at_ms IS NULL \
                       AND s.endpoint_sha256 = $2 \
                       AND c.subscription_generation = $3 \
                       AND c.max_payload_version >= 2 \
                       AND ( \
                           ($4 = 'completed' AND COALESCE(p.completed, TRUE)) \
                           OR ($4 = 'needs_attention' AND COALESCE(p.needs_attention, TRUE)) \
                           OR ($4 = 'failed' AND COALESCE(p.failed, TRUE)) \
                       )",
                )
                .bind(run_id)
                .bind(endpoint_sha256)
                .bind(expected_generation)
                .bind(category)
                .fetch_one(&self.pool)
                .await?;
                Ok(count > 0)
            }
        }
    };
}

automation_run_queries_impl!(
    PostgresStorage,
    sqlx::Postgres,
    "BEGIN",
    "GREATEST",
    " FOR UPDATE"
);

automation_run_queries_impl!(SqliteStorage, sqlx::Sqlite, "BEGIN IMMEDIATE", "MAX", "");
