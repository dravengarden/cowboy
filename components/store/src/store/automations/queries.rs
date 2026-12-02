//! PostgreSQL and SQLite query implementations for Automation definitions,
//! immutable revision staging, single-use action-bound approval challenges,
//! pause fencing, and receipt lookups (`docs/automations.md` §5).

use anyhow::{Context as _, Result, bail, ensure};
use sqlx::Row as _;
use uuid::Uuid;

use super::types::{
    ApprovalChallengeRecord, ApprovalStatus, AutomationRecord, AutomationRevisionRecord,
    AutomationState, ChallengeAction, ConsumeChallengeInput, CreateChallengeInput,
    OperationReceiptRecord, StageRevisionInput, StageRevisionResult,
};
use crate::store::{PostgresStorage, SqliteStorage};

pub(super) const AUTOMATION_COLS: &str = "id, owner_user_id, slug, title, description, state, \
    active_revision_id, pending_revision_id, last_run_id, pause_epoch, schedule_anchor_ms, \
    last_scheduled_slot_ms, next_slot_at_ms, next_due_at_ms, consecutive_failures, \
    last_manual_run_at_ms, state_version, state_digest, created_at_ms, updated_at_ms, \
    archived_at_ms";

pub(super) const REVISION_COLS: &str = "id, automation_id, owner_user_id, revision_seq, \
    approval_status, definition_digest, context_tree_digest, bundle_bytes, \
    canonical_config_json, prompt_text, context_files_json, pinned_files_json, \
    execution_machine_id, execution_machine_fingerprint, runtime_machine_id, \
    runtime_machine_fingerprint, workspace_id, workspace_canonical_path, pinned_runtime_id, \
    pinned_exec_sha256, execution_profile, provider_id, provider_account_id, \
    staged_by_session_id, approved_by_user_id, approved_at_ms, rejected_by_user_id, \
    rejected_at_ms, created_at_ms";

const CHALLENGE_COLS: &str = "challenge_id, automation_id, owner_user_id, action, revision_id, \
    expected_definition_digest, expected_context_tree_digest, state, expires_at_ms, \
    consumed_at_ms, created_at_ms";

#[derive(sqlx::FromRow)]
pub(super) struct AutomationRow {
    id: String,
    owner_user_id: String,
    slug: String,
    title: String,
    description: String,
    state: String,
    active_revision_id: Option<String>,
    pending_revision_id: Option<String>,
    last_run_id: Option<String>,
    pause_epoch: i64,
    schedule_anchor_ms: Option<i64>,
    last_scheduled_slot_ms: Option<i64>,
    next_slot_at_ms: Option<i64>,
    next_due_at_ms: Option<i64>,
    consecutive_failures: i64,
    last_manual_run_at_ms: Option<i64>,
    state_version: i64,
    state_digest: String,
    created_at_ms: i64,
    updated_at_ms: i64,
    archived_at_ms: Option<i64>,
}

impl AutomationRow {
    pub(super) fn decode(self) -> Result<AutomationRecord> {
        Ok(AutomationRecord {
            id: self.id,
            owner_user_id: self.owner_user_id,
            slug: self.slug,
            title: self.title,
            description: self.description,
            state: AutomationState::parse(&self.state)?,
            active_revision_id: self.active_revision_id,
            pending_revision_id: self.pending_revision_id,
            last_run_id: self.last_run_id,
            pause_epoch: self.pause_epoch,
            schedule_anchor_ms: self.schedule_anchor_ms,
            last_scheduled_slot_ms: self.last_scheduled_slot_ms,
            next_slot_at_ms: self.next_slot_at_ms,
            next_due_at_ms: self.next_due_at_ms,
            consecutive_failures: self.consecutive_failures,
            last_manual_run_at_ms: self.last_manual_run_at_ms,
            state_version: self.state_version,
            state_digest: self.state_digest,
            created_at_ms: self.created_at_ms,
            updated_at_ms: self.updated_at_ms,
            archived_at_ms: self.archived_at_ms,
        })
    }
}

#[derive(sqlx::FromRow)]
pub(super) struct RevisionRow {
    id: String,
    automation_id: String,
    owner_user_id: String,
    revision_seq: i64,
    approval_status: String,
    definition_digest: String,
    context_tree_digest: String,
    bundle_bytes: i64,
    canonical_config_json: String,
    prompt_text: String,
    context_files_json: String,
    pinned_files_json: String,
    execution_machine_id: String,
    execution_machine_fingerprint: String,
    runtime_machine_id: String,
    runtime_machine_fingerprint: String,
    workspace_id: String,
    workspace_canonical_path: String,
    pinned_runtime_id: Option<String>,
    pinned_exec_sha256: Option<String>,
    execution_profile: String,
    provider_id: String,
    provider_account_id: Option<String>,
    staged_by_session_id: Option<String>,
    approved_by_user_id: Option<String>,
    approved_at_ms: Option<i64>,
    rejected_by_user_id: Option<String>,
    rejected_at_ms: Option<i64>,
    created_at_ms: i64,
}

impl RevisionRow {
    pub(super) fn decode(self) -> Result<AutomationRevisionRecord> {
        Ok(AutomationRevisionRecord {
            id: self.id,
            automation_id: self.automation_id,
            owner_user_id: self.owner_user_id,
            revision_seq: self.revision_seq,
            approval_status: ApprovalStatus::parse(&self.approval_status)?,
            definition_digest: self.definition_digest,
            context_tree_digest: self.context_tree_digest,
            bundle_bytes: self.bundle_bytes,
            canonical_config_json: self.canonical_config_json,
            prompt_text: self.prompt_text,
            context_files_json: self.context_files_json,
            pinned_files_json: self.pinned_files_json,
            execution_machine_id: self.execution_machine_id,
            execution_machine_fingerprint: self.execution_machine_fingerprint,
            runtime_machine_id: self.runtime_machine_id,
            runtime_machine_fingerprint: self.runtime_machine_fingerprint,
            workspace_id: self.workspace_id,
            workspace_canonical_path: self.workspace_canonical_path,
            pinned_runtime_id: self.pinned_runtime_id,
            pinned_exec_sha256: self.pinned_exec_sha256,
            execution_profile: self.execution_profile,
            provider_id: self.provider_id,
            provider_account_id: self.provider_account_id,
            staged_by_session_id: self.staged_by_session_id,
            approved_by_user_id: self.approved_by_user_id,
            approved_at_ms: self.approved_at_ms,
            rejected_by_user_id: self.rejected_by_user_id,
            rejected_at_ms: self.rejected_at_ms,
            created_at_ms: self.created_at_ms,
        })
    }
}

#[derive(sqlx::FromRow)]
struct ChallengeRow {
    challenge_id: String,
    automation_id: String,
    owner_user_id: String,
    action: String,
    revision_id: Option<String>,
    expected_definition_digest: Option<String>,
    expected_context_tree_digest: Option<String>,
    state: String,
    expires_at_ms: i64,
    consumed_at_ms: Option<i64>,
    created_at_ms: i64,
}

impl ChallengeRow {
    fn decode(self) -> Result<ApprovalChallengeRecord> {
        Ok(ApprovalChallengeRecord {
            challenge_id: self.challenge_id,
            automation_id: self.automation_id,
            owner_user_id: self.owner_user_id,
            action: ChallengeAction::parse(&self.action)?,
            revision_id: self.revision_id,
            expected_definition_digest: self.expected_definition_digest,
            expected_context_tree_digest: self.expected_context_tree_digest,
            state: self.state,
            expires_at_ms: self.expires_at_ms,
            consumed_at_ms: self.consumed_at_ms,
            created_at_ms: self.created_at_ms,
        })
    }
}

#[derive(sqlx::FromRow)]
pub(super) struct ReceiptRow {
    owner_user_id: String,
    operation_id: String,
    action: String,
    request_hash: String,
    status: String,
    response_json: String,
    created_at_ms: i64,
}

impl ReceiptRow {
    pub(super) fn decode(self) -> OperationReceiptRecord {
        OperationReceiptRecord {
            owner_user_id: self.owner_user_id,
            operation_id: self.operation_id,
            action: self.action,
            request_hash: self.request_hash,
            status: self.status,
            response_json: self.response_json,
            created_at_ms: self.created_at_ms,
        }
    }
}

pub(super) fn new_id(prefix: &str) -> String {
    format!("{prefix}_{}", Uuid::new_v4().simple())
}

macro_rules! automation_def_queries_impl {
    ($backend:ty, $db:ty, $begin:literal, $max_fn:literal, $for_update:literal) => {
        impl $backend {
            pub(super) async fn list_automations(
                &self,
                owner_user_id: &str,
                include_archived: bool,
            ) -> Result<Vec<AutomationRecord>> {
                let sql = if include_archived {
                    format!(
                        "SELECT {AUTOMATION_COLS} FROM automations \
                         WHERE owner_user_id = $1 \
                         ORDER BY updated_at_ms DESC, id ASC"
                    )
                } else {
                    format!(
                        "SELECT {AUTOMATION_COLS} FROM automations \
                         WHERE owner_user_id = $1 AND state <> 'archived' \
                         ORDER BY updated_at_ms DESC, id ASC"
                    )
                };
                let rows = sqlx::query_as::<_, AutomationRow>(&sql)
                    .bind(owner_user_id)
                    .fetch_all(&self.pool)
                    .await?;
                rows.into_iter().map(AutomationRow::decode).collect()
            }

            pub(super) async fn get_automation(
                &self,
                owner_user_id: &str,
                id_or_slug: &str,
            ) -> Result<Option<AutomationRecord>> {
                let sql = format!(
                    "SELECT {AUTOMATION_COLS} FROM automations \
                     WHERE owner_user_id = $1 AND (id = $2 OR slug = $2) LIMIT 1"
                );
                let row = sqlx::query_as::<_, AutomationRow>(&sql)
                    .bind(owner_user_id)
                    .bind(id_or_slug)
                    .fetch_optional(&self.pool)
                    .await?;
                row.map(AutomationRow::decode).transpose()
            }

            pub(super) async fn get_automation_by_id(
                &self,
                automation_id: &str,
            ) -> Result<Option<AutomationRecord>> {
                let sql = format!("SELECT {AUTOMATION_COLS} FROM automations WHERE id = $1");
                let row = sqlx::query_as::<_, AutomationRow>(&sql)
                    .bind(automation_id)
                    .fetch_optional(&self.pool)
                    .await?;
                row.map(AutomationRow::decode).transpose()
            }

            pub(super) async fn list_automation_revisions(
                &self,
                automation_id: &str,
                limit: i64,
            ) -> Result<Vec<AutomationRevisionRecord>> {
                let sql = format!(
                    "SELECT {REVISION_COLS} FROM automation_revisions \
                     WHERE automation_id = $1 ORDER BY revision_seq DESC LIMIT $2"
                );
                let rows = sqlx::query_as::<_, RevisionRow>(&sql)
                    .bind(automation_id)
                    .bind(limit.clamp(1, 200))
                    .fetch_all(&self.pool)
                    .await?;
                rows.into_iter().map(RevisionRow::decode).collect()
            }

            pub(super) async fn get_automation_revision(
                &self,
                revision_id: &str,
            ) -> Result<Option<AutomationRevisionRecord>> {
                let sql = format!("SELECT {REVISION_COLS} FROM automation_revisions WHERE id = $1");
                let row = sqlx::query_as::<_, RevisionRow>(&sql)
                    .bind(revision_id)
                    .fetch_optional(&self.pool)
                    .await?;
                row.map(RevisionRow::decode).transpose()
            }

            pub(super) async fn get_automation_operation_receipt(
                &self,
                owner_user_id: &str,
                operation_id: &str,
            ) -> Result<Option<OperationReceiptRecord>> {
                let row = sqlx::query_as::<_, ReceiptRow>(
                    "SELECT owner_user_id, operation_id, action, request_hash, status, \
                            response_json, created_at_ms \
                     FROM automation_operation_receipts \
                     WHERE owner_user_id = $1 AND operation_id = $2",
                )
                .bind(owner_user_id)
                .bind(operation_id)
                .fetch_optional(&self.pool)
                .await?;
                Ok(row.map(ReceiptRow::decode))
            }

            pub(super) async fn stage_automation_revision(
                &self,
                input: &StageRevisionInput,
            ) -> Result<StageRevisionResult> {
                let mut tx = self.pool.begin_with($begin).await?;
                if let Some(receipt) = Self::check_receipt_tx(
                    &mut tx,
                    &input.owner_user_id,
                    &input.operation_id,
                    &input.request_hash,
                )
                .await?
                {
                    let mut parsed: StageRevisionResult =
                        serde_json::from_str(&receipt.response_json)
                            .context("decoding replayed stage receipt")?;
                    parsed.replayed = true;
                    tx.commit().await?;
                    return Ok(parsed);
                }

                let existing = Self::find_or_create_automation_tx(&mut tx, input).await?;
                Self::enforce_revision_quotas_tx(&mut tx, &existing.id, input).await?;

                let next_seq: i64 = sqlx::query_scalar(
                    "SELECT COALESCE(MAX(revision_seq), 0) + 1 \
                     FROM automation_revisions WHERE automation_id = $1",
                )
                .bind(&existing.id)
                .fetch_one(&mut *tx)
                .await?;

                let revision_id = new_id("arev");
                Self::insert_revision_tx(&mut tx, &revision_id, &existing.id, next_seq, input)
                    .await?;

                sqlx::query(&format!(
                    "UPDATE automations \
                     SET title = $1, description = $2, pending_revision_id = $3, \
                         updated_at_ms = {}(updated_at_ms + 1, $4) \
                     WHERE id = $5",
                    $max_fn
                ))
                .bind(&input.title)
                .bind(&input.description)
                .bind(&revision_id)
                .bind(input.now_ms)
                .bind(&existing.id)
                .execute(&mut *tx)
                .await?;

                let auto_sql =
                    format!("SELECT {AUTOMATION_COLS} FROM automations WHERE id = $1");
                let automation = sqlx::query_as::<_, AutomationRow>(&auto_sql)
                    .bind(&existing.id)
                    .fetch_one(&mut *tx)
                    .await?
                    .decode()?;
                let rev_sql = format!(
                    "SELECT {REVISION_COLS} FROM automation_revisions WHERE id = $1"
                );
                let revision = sqlx::query_as::<_, RevisionRow>(&rev_sql)
                    .bind(&revision_id)
                    .fetch_one(&mut *tx)
                    .await?
                    .decode()?;

                let result = StageRevisionResult {
                    automation,
                    revision,
                    replayed: false,
                };
                let response_json = serde_json::to_string(&result)?;
                Self::write_receipt_tx(
                    &mut tx,
                    &input.owner_user_id,
                    &input.operation_id,
                    "stage",
                    &input.request_hash,
                    "committed",
                    &response_json,
                    input.now_ms,
                )
                .await?;
                tx.commit().await?;
                Ok(result)
            }

            async fn find_or_create_automation_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                input: &StageRevisionInput,
            ) -> Result<AutomationRecord> {
                let lookup_sql = match &input.existing_automation_id {
                    Some(_) => format!(
                        "SELECT {AUTOMATION_COLS} FROM automations \
                         WHERE owner_user_id = $1 AND id = $2{}",
                        $for_update
                    ),
                    None => format!(
                        "SELECT {AUTOMATION_COLS} FROM automations \
                         WHERE owner_user_id = $1 AND slug = $2{}",
                        $for_update
                    ),
                };
                let key = input
                    .existing_automation_id
                    .as_deref()
                    .unwrap_or(&input.slug);
                if let Some(row) = sqlx::query_as::<_, AutomationRow>(&lookup_sql)
                    .bind(&input.owner_user_id)
                    .bind(key)
                    .fetch_optional(&mut **tx)
                    .await?
                {
                    let record = row.decode()?;
                    ensure!(
                        record.state != AutomationState::Archived,
                        "automation_archived: cannot stage new revisions onto archived automation"
                    );
                    return Ok(record);
                }
                if input.existing_automation_id.is_some() {
                    bail!("automation_not_found");
                }
                let active_count: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM automations \
                     WHERE owner_user_id = $1 AND state <> 'archived'",
                )
                .bind(&input.owner_user_id)
                .fetch_one(&mut **tx)
                .await?;
                ensure!(
                    active_count < input.max_automations_per_owner,
                    "quota_exceeded: owner already has {active_count} automations (limit {})",
                    input.max_automations_per_owner
                );
                let id = new_id("auto");
                sqlx::query(
                    "INSERT INTO automations ( \
                        id, owner_user_id, slug, title, description, state, \
                        created_at_ms, updated_at_ms \
                     ) VALUES ($1, $2, $3, $4, $5, 'pending_approval', $6, $6)",
                )
                .bind(&id)
                .bind(&input.owner_user_id)
                .bind(&input.slug)
                .bind(&input.title)
                .bind(&input.description)
                .bind(input.now_ms)
                .execute(&mut **tx)
                .await?;
                let sql = format!("SELECT {AUTOMATION_COLS} FROM automations WHERE id = $1");
                sqlx::query_as::<_, AutomationRow>(&sql)
                    .bind(&id)
                    .fetch_one(&mut **tx)
                    .await?
                    .decode()
            }

            async fn enforce_revision_quotas_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                automation_id: &str,
                input: &StageRevisionInput,
            ) -> Result<()> {
                let pending_count: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM automation_revisions \
                     WHERE automation_id = $1 AND approval_status = 'pending'",
                )
                .bind(automation_id)
                .fetch_one(&mut **tx)
                .await?;
                ensure!(
                    pending_count < input.max_pending_revisions_per_automation,
                    "quota_exceeded: automation already has {pending_count} pending revisions (limit {})",
                    input.max_pending_revisions_per_automation
                );
                let owner_bytes: i64 = sqlx::query_scalar(
                    "SELECT COALESCE(SUM(bundle_bytes), 0) FROM automation_revisions \
                     WHERE owner_user_id = $1",
                )
                .bind(&input.owner_user_id)
                .fetch_one(&mut **tx)
                .await?;
                ensure!(
                    owner_bytes.saturating_add(input.bundle_bytes)
                        <= input.max_revision_storage_bytes_per_owner,
                    "quota_exceeded: revision storage bytes exceeded for owner"
                );
                Ok(())
            }

            async fn insert_revision_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                revision_id: &str,
                automation_id: &str,
                revision_seq: i64,
                input: &StageRevisionInput,
            ) -> Result<()> {
                sqlx::query(
                    "INSERT INTO automation_revisions ( \
                        id, automation_id, owner_user_id, revision_seq, approval_status, \
                        definition_digest, context_tree_digest, bundle_bytes, \
                        canonical_config_json, prompt_text, context_files_json, pinned_files_json, \
                        execution_machine_id, execution_machine_fingerprint, \
                        runtime_machine_id, runtime_machine_fingerprint, \
                        workspace_id, workspace_canonical_path, pinned_runtime_id, \
                        pinned_exec_sha256, execution_profile, provider_id, \
                        provider_account_id, staged_by_session_id, created_at_ms \
                     ) VALUES ( \
                        $1, $2, $3, $4, 'pending', \
                        $5, $6, $7, \
                        $8, $9, $10, $11, \
                        $12, $13, \
                        $14, $15, \
                        $16, $17, $18, \
                        $19, $20, $21, \
                        $22, $23, $24 \
                     )",
                )
                .bind(revision_id)
                .bind(automation_id)
                .bind(&input.owner_user_id)
                .bind(revision_seq)
                .bind(&input.definition_digest)
                .bind(&input.context_tree_digest)
                .bind(input.bundle_bytes)
                .bind(&input.canonical_config_json)
                .bind(&input.prompt_text)
                .bind(&input.context_files_json)
                .bind(&input.pinned_files_json)
                .bind(&input.execution_machine_id)
                .bind(&input.execution_machine_fingerprint)
                .bind(&input.runtime_machine_id)
                .bind(&input.runtime_machine_fingerprint)
                .bind(&input.workspace_id)
                .bind(&input.workspace_canonical_path)
                .bind(&input.pinned_runtime_id)
                .bind(&input.pinned_exec_sha256)
                .bind(&input.execution_profile)
                .bind(&input.provider_id)
                .bind(&input.provider_account_id)
                .bind(&input.staged_by_session_id)
                .bind(input.now_ms)
                .execute(&mut **tx)
                .await?;
                Ok(())
            }

            pub(super) async fn create_automation_approval_challenge(
                &self,
                input: &CreateChallengeInput,
            ) -> Result<ApprovalChallengeRecord> {
                let challenge_id = new_id("achl");
                sqlx::query(
                    "INSERT INTO automation_approval_challenges ( \
                        challenge_id, automation_id, owner_user_id, action, revision_id, \
                        expected_definition_digest, expected_context_tree_digest, \
                        token_sha256, state, expires_at_ms, created_at_ms \
                     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9, $10)",
                )
                .bind(&challenge_id)
                .bind(&input.automation_id)
                .bind(&input.owner_user_id)
                .bind(input.action.as_str())
                .bind(&input.revision_id)
                .bind(&input.expected_definition_digest)
                .bind(&input.expected_context_tree_digest)
                .bind(&input.token_sha256)
                .bind(input.expires_at_ms)
                .bind(input.now_ms)
                .execute(&self.pool)
                .await?;
                self.get_automation_approval_challenge(&challenge_id)
                    .await?
                    .context("loading freshly inserted approval challenge")
            }

            pub(super) async fn get_automation_approval_challenge(
                &self,
                challenge_id: &str,
            ) -> Result<Option<ApprovalChallengeRecord>> {
                let sql = format!(
                    "SELECT {CHALLENGE_COLS} FROM automation_approval_challenges \
                     WHERE challenge_id = $1"
                );
                let row = sqlx::query_as::<_, ChallengeRow>(&sql)
                    .bind(challenge_id)
                    .fetch_optional(&self.pool)
                    .await?;
                row.map(ChallengeRow::decode).transpose()
            }

            pub(super) async fn consume_automation_approval_challenge(
                &self,
                input: &ConsumeChallengeInput,
            ) -> Result<AutomationRecord> {
                let mut tx = self.pool.begin_with($begin).await?;
                let ch_sql = format!(
                    "SELECT {CHALLENGE_COLS}, token_sha256 FROM automation_approval_challenges \
                     WHERE challenge_id = $1{}",
                    $for_update
                );
                let row = sqlx::query(&ch_sql)
                    .bind(&input.challenge_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| anyhow::anyhow!("challenge_not_found"))?;
                let stored_owner: String = row.try_get("owner_user_id")?;
                let stored_action: String = row.try_get("action")?;
                let stored_state: String = row.try_get("state")?;
                let stored_token: String = row.try_get("token_sha256")?;
                let stored_expires: i64 = row.try_get("expires_at_ms")?;
                let automation_id: String = row.try_get("automation_id")?;
                let stored_rev: Option<String> = row.try_get("revision_id")?;
                let stored_def: Option<String> = row.try_get("expected_definition_digest")?;
                let stored_tree: Option<String> = row.try_get("expected_context_tree_digest")?;

                ensure!(stored_owner == input.owner_user_id, "challenge_owner_mismatch");
                ensure!(stored_action == input.action.as_str(), "challenge_action_mismatch");
                ensure!(stored_token == input.token_sha256, "challenge_token_invalid");
                ensure!(stored_state == "pending", "challenge_already_consumed");
                ensure!(stored_expires > input.now_ms, "challenge_expired");
                if let Some(ref req_rev) = input.expected_revision_id {
                    ensure!(
                        stored_rev.as_deref() == Some(req_rev.as_str()),
                        "challenge_revision_mismatch"
                    );
                }
                if let Some(ref req_def) = input.expected_definition_digest {
                    ensure!(
                        stored_def.as_deref() == Some(req_def.as_str()),
                        "challenge_digest_mismatch"
                    );
                }
                if let Some(ref req_tree) = input.expected_context_tree_digest {
                    ensure!(
                        stored_tree.as_deref() == Some(req_tree.as_str()),
                        "challenge_digest_mismatch"
                    );
                }

                let consumed = sqlx::query(
                    "UPDATE automation_approval_challenges \
                     SET state = 'consumed', consumed_at_ms = $1 \
                     WHERE challenge_id = $2 AND state = 'pending'",
                )
                .bind(input.now_ms)
                .bind(&input.challenge_id)
                .execute(&mut *tx)
                .await?;
                ensure!(consumed.rows_affected() == 1, "challenge_already_consumed");

                Self::apply_challenge_effect_tx(
                    &mut tx,
                    &automation_id,
                    stored_rev.as_deref(),
                    stored_def.as_deref(),
                    stored_tree.as_deref(),
                    input,
                )
                .await?;

                let auto_sql =
                    format!("SELECT {AUTOMATION_COLS} FROM automations WHERE id = $1");
                let updated = sqlx::query_as::<_, AutomationRow>(&auto_sql)
                    .bind(&automation_id)
                    .fetch_one(&mut *tx)
                    .await?
                    .decode()?;
                tx.commit().await?;
                Ok(updated)
            }

            async fn apply_challenge_effect_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                automation_id: &str,
                revision_id: Option<&str>,
                expected_def: Option<&str>,
                expected_tree: Option<&str>,
                input: &ConsumeChallengeInput,
            ) -> Result<()> {
                match input.action {
                    ChallengeAction::Approve => {
                        Self::apply_approve_challenge_tx(
                            tx,
                            automation_id,
                            revision_id,
                            expected_def,
                            expected_tree,
                            input,
                        )
                        .await
                    }
                    ChallengeAction::Reject => {
                        let rev_id = revision_id
                            .ok_or_else(|| anyhow::anyhow!("reject challenge missing revision_id"))?;
                        sqlx::query(
                            "UPDATE automation_revisions \
                             SET approval_status = 'rejected', rejected_by_user_id = $1, \
                                 rejected_at_ms = $2 \
                             WHERE id = $3 AND automation_id = $4 AND approval_status = 'pending'",
                        )
                        .bind(&input.owner_user_id)
                        .bind(input.now_ms)
                        .bind(rev_id)
                        .bind(automation_id)
                        .execute(&mut **tx)
                        .await?;
                        sqlx::query(&format!(
                            "UPDATE automations \
                             SET pending_revision_id = CASE WHEN pending_revision_id = $1 \
                                 THEN NULL ELSE pending_revision_id END, \
                                 updated_at_ms = {}(updated_at_ms + 1, $2) \
                             WHERE id = $3",
                            $max_fn
                        ))
                        .bind(rev_id)
                        .bind(input.now_ms)
                        .bind(automation_id)
                        .execute(&mut **tx)
                        .await?;
                        Ok(())
                    }
                    ChallengeAction::ResumeCircuit => {
                        let res = sqlx::query(&format!(
                            "UPDATE automations \
                             SET state = 'active', consecutive_failures = 0, \
                                 next_slot_at_ms = $1, next_due_at_ms = $2, \
                                 updated_at_ms = {}(updated_at_ms + 1, $3) \
                             WHERE id = $4 AND active_revision_id IS NOT NULL \
                               AND state IN ('paused', 'circuit_open')",
                            $max_fn
                        ))
                        .bind(input.next_slot_at_ms)
                        .bind(input.next_due_at_ms)
                        .bind(input.now_ms)
                        .bind(automation_id)
                        .execute(&mut **tx)
                        .await?;
                        ensure!(res.rows_affected() == 1, "automation_not_resumable");
                        Ok(())
                    }
                    ChallengeAction::Archive => {
                        sqlx::query(&format!(
                            "UPDATE automations \
                             SET state = 'archived', pause_epoch = pause_epoch + 1, \
                                 next_slot_at_ms = NULL, next_due_at_ms = NULL, \
                                 archived_at_ms = $1, \
                                 updated_at_ms = {}(updated_at_ms + 1, $1) \
                             WHERE id = $2 AND state <> 'archived'",
                            $max_fn
                        ))
                        .bind(input.now_ms)
                        .bind(automation_id)
                        .execute(&mut **tx)
                        .await?;
                        sqlx::query(&format!(
                            "UPDATE automation_runs \
                             SET state = 'cancelled', error_code = 'automation_archived', \
                                 finished_at_ms = $1, \
                                 updated_at_ms = {}(updated_at_ms + 1, $1) \
                             WHERE automation_id = $2 \
                               AND state IN ('queued_followup', 'deferred_quota', 'deferred_capacity')",
                            $max_fn
                        ))
                        .bind(input.now_ms)
                        .bind(automation_id)
                        .execute(&mut **tx)
                        .await?;
                        Ok(())
                    }
                }
            }

            async fn apply_approve_challenge_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                automation_id: &str,
                revision_id: Option<&str>,
                expected_def: Option<&str>,
                expected_tree: Option<&str>,
                input: &ConsumeChallengeInput,
            ) -> Result<()> {
                let rev_id = revision_id
                    .ok_or_else(|| anyhow::anyhow!("approve challenge missing revision_id"))?;
                let rev_sql = format!(
                    "SELECT {REVISION_COLS} FROM automation_revisions \
                     WHERE id = $1 AND automation_id = $2{}",
                    $for_update
                );
                let rev = sqlx::query_as::<_, RevisionRow>(&rev_sql)
                    .bind(rev_id)
                    .bind(automation_id)
                    .fetch_optional(&mut **tx)
                    .await?
                    .ok_or_else(|| anyhow::anyhow!("revision_not_found"))?
                    .decode()?;
                ensure!(
                    rev.approval_status == ApprovalStatus::Pending,
                    "revision_not_pending"
                );
                if let Some(def) = expected_def {
                    ensure!(rev.definition_digest == def, "revision_digest_changed");
                }
                if let Some(tree) = expected_tree {
                    ensure!(rev.context_tree_digest == tree, "revision_digest_changed");
                }
                sqlx::query(
                    "UPDATE automation_revisions \
                     SET approval_status = 'superseded' \
                     WHERE automation_id = $1 AND id <> $2 \
                       AND approval_status IN ('approved', 'pending')",
                )
                .bind(automation_id)
                .bind(rev_id)
                .execute(&mut **tx)
                .await?;
                sqlx::query(
                    "UPDATE automation_revisions \
                     SET approval_status = 'approved', approved_by_user_id = $1, \
                         approved_at_ms = $2 \
                     WHERE id = $3",
                )
                .bind(&input.owner_user_id)
                .bind(input.now_ms)
                .bind(rev_id)
                .execute(&mut **tx)
                .await?;
                sqlx::query(&format!(
                    "UPDATE automations \
                     SET state = 'active', active_revision_id = $1, \
                         pending_revision_id = NULL, consecutive_failures = 0, \
                         schedule_anchor_ms = COALESCE(schedule_anchor_ms, $2), \
                         next_slot_at_ms = $3, next_due_at_ms = $4, \
                         updated_at_ms = {}(updated_at_ms + 1, $2) \
                     WHERE id = $5",
                    $max_fn
                ))
                .bind(rev_id)
                .bind(input.now_ms)
                .bind(input.next_slot_at_ms)
                .bind(input.next_due_at_ms)
                .bind(automation_id)
                .execute(&mut **tx)
                .await?;
                Ok(())
            }

            pub(super) async fn pause_automation(
                &self,
                owner_user_id: &str,
                automation_id: &str,
                operation_id: &str,
                request_hash: &str,
                now_ms: i64,
            ) -> Result<(AutomationRecord, bool)> {
                let mut tx = self.pool.begin_with($begin).await?;
                if let Some(receipt) =
                    Self::check_receipt_tx(&mut tx, owner_user_id, operation_id, request_hash)
                        .await?
                {
                    let record: AutomationRecord = serde_json::from_str(&receipt.response_json)?;
                    tx.commit().await?;
                    return Ok((record, true));
                }
                let auto_sql = format!(
                    "SELECT {AUTOMATION_COLS} FROM automations \
                     WHERE owner_user_id = $1 AND id = $2{}",
                    $for_update
                );
                let current = sqlx::query_as::<_, AutomationRow>(&auto_sql)
                    .bind(owner_user_id)
                    .bind(automation_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or_else(|| anyhow::anyhow!("automation_not_found"))?
                    .decode()?;
                ensure!(
                    current.state != AutomationState::Archived,
                    "automation_archived"
                );
                sqlx::query(&format!(
                    "UPDATE automations \
                     SET state = 'paused', pause_epoch = pause_epoch + 1, \
                         next_slot_at_ms = NULL, next_due_at_ms = NULL, \
                         updated_at_ms = {}(updated_at_ms + 1, $1) \
                     WHERE id = $2",
                    $max_fn
                ))
                .bind(now_ms)
                .bind(automation_id)
                .execute(&mut *tx)
                .await?;
                sqlx::query(&format!(
                    "UPDATE automation_runs \
                     SET state = 'cancelled', error_code = 'automation_paused', \
                         finished_at_ms = $1, updated_at_ms = {}(updated_at_ms + 1, $1) \
                     WHERE automation_id = $2 \
                       AND state IN ('queued_followup', 'deferred_quota', 'deferred_capacity')",
                    $max_fn
                ))
                .bind(now_ms)
                .bind(automation_id)
                .execute(&mut *tx)
                .await?;
                let updated = sqlx::query_as::<_, AutomationRow>(&auto_sql)
                    .bind(owner_user_id)
                    .bind(automation_id)
                    .fetch_one(&mut *tx)
                    .await?
                    .decode()?;
                let response_json = serde_json::to_string(&updated)?;
                Self::write_receipt_tx(
                    &mut tx,
                    owner_user_id,
                    operation_id,
                    "pause",
                    request_hash,
                    "committed",
                    &response_json,
                    now_ms,
                )
                .await?;
                tx.commit().await?;
                Ok((updated, false))
            }

            pub(super) async fn advance_automation_schedule_neutral(
                &self,
                automation_id: &str,
                last_scheduled_slot_ms: i64,
                next_slot_at_ms: Option<i64>,
                next_due_at_ms: Option<i64>,
                now_ms: i64,
            ) -> Result<bool> {
                let res = sqlx::query(&format!(
                    "UPDATE automations \
                     SET last_scheduled_slot_ms = CASE \
                             WHEN last_scheduled_slot_ms IS NULL OR last_scheduled_slot_ms < $1 \
                             THEN $1 ELSE last_scheduled_slot_ms END, \
                         next_slot_at_ms = $2, next_due_at_ms = $3, \
                         updated_at_ms = {}(updated_at_ms + 1, $4) \
                     WHERE id = $5 AND state = 'active'",
                    $max_fn
                ))
                .bind(last_scheduled_slot_ms)
                .bind(next_slot_at_ms)
                .bind(next_due_at_ms)
                .bind(now_ms)
                .bind(automation_id)
                .execute(&self.pool)
                .await?;
                Ok(res.rows_affected() == 1)
            }

            pub(super) async fn due_automations(
                &self,
                now_ms: i64,
                limit: i64,
            ) -> Result<Vec<AutomationRecord>> {
                let sql = format!(
                    "SELECT {AUTOMATION_COLS} FROM automations \
                     WHERE state = 'active' AND active_revision_id IS NOT NULL \
                       AND next_due_at_ms IS NOT NULL AND next_due_at_ms <= $1 \
                     ORDER BY next_due_at_ms ASC, id ASC LIMIT $2"
                );
                let rows = sqlx::query_as::<_, AutomationRow>(&sql)
                    .bind(now_ms)
                    .bind(limit.clamp(1, 200))
                    .fetch_all(&self.pool)
                    .await?;
                rows.into_iter().map(AutomationRow::decode).collect()
            }

            pub(super) async fn earliest_automation_wake_ms(&self) -> Result<Option<i64>> {
                let due_auto: Option<i64> = sqlx::query_scalar(
                    "SELECT MIN(next_due_at_ms) FROM automations \
                     WHERE state = 'active' AND next_due_at_ms IS NOT NULL",
                )
                .fetch_one(&self.pool)
                .await?;
                let due_defer: Option<i64> = sqlx::query_scalar(
                    "SELECT MIN(deferred_until_ms) FROM automation_runs \
                     WHERE state IN ('deferred_quota', 'deferred_capacity') \
                       AND deferred_until_ms IS NOT NULL",
                )
                .fetch_one(&self.pool)
                .await?;
                Ok(match (due_auto, due_defer) {
                    (Some(a), Some(b)) => Some(a.min(b)),
                    (Some(a), None) => Some(a),
                    (None, Some(b)) => Some(b),
                    (None, None) => None,
                })
            }

            pub(super) async fn check_receipt_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                owner_user_id: &str,
                operation_id: &str,
                request_hash: &str,
            ) -> Result<Option<OperationReceiptRecord>> {
                let row = sqlx::query_as::<_, ReceiptRow>(
                    "SELECT owner_user_id, operation_id, action, request_hash, status, \
                            response_json, created_at_ms \
                     FROM automation_operation_receipts \
                     WHERE owner_user_id = $1 AND operation_id = $2",
                )
                .bind(owner_user_id)
                .bind(operation_id)
                .fetch_optional(&mut **tx)
                .await?;
                let Some(receipt) = row.map(ReceiptRow::decode) else {
                    return Ok(None);
                };
                ensure!(
                    receipt.request_hash == request_hash,
                    "operation_id_conflict: operation_id reused with different request parameters"
                );
                Ok(Some(receipt))
            }

            #[allow(clippy::too_many_arguments)]
            pub(super) async fn write_receipt_tx(
                tx: &mut sqlx::Transaction<'_, $db>,
                owner_user_id: &str,
                operation_id: &str,
                action: &str,
                request_hash: &str,
                status: &str,
                response_json: &str,
                now_ms: i64,
            ) -> Result<()> {
                sqlx::query(
                    "INSERT INTO automation_operation_receipts ( \
                        owner_user_id, operation_id, action, request_hash, status, \
                        response_json, created_at_ms \
                     ) VALUES ($1, $2, $3, $4, $5, $6, $7)",
                )
                .bind(owner_user_id)
                .bind(operation_id)
                .bind(action)
                .bind(request_hash)
                .bind(status)
                .bind(response_json)
                .bind(now_ms)
                .execute(&mut **tx)
                .await?;
                Ok(())
            }
        }
    };
}

automation_def_queries_impl!(
    PostgresStorage,
    sqlx::Postgres,
    "BEGIN",
    "GREATEST",
    " FOR UPDATE"
);

automation_def_queries_impl!(SqliteStorage, sqlx::Sqlite, "BEGIN IMMEDIATE", "MAX", "");
