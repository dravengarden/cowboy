//! Transactional reference checking, `'purging'` claim admission, and state
//! transitions for `native_conversation_purges` on PostgreSQL and SQLite.

use crate::store::observed_sql as sql;
use anyhow::{Context as _, Result};
use sqlx::{Postgres, Sqlite, Transaction};

use super::{
    DEFERRED_RECHECK_MS, NativeConversationPurgeClaim, NativeConversationReferenceState,
    PurgeTuple, fork_destination_id, fork_setting_references_native_id, fork_source_session_id,
    tuple_to_record, uuid_advisory_lock_key,
};
use crate::store::{PostgresStorage, SqliteStorage, StorageBackend, Store};
use crate::transcript_anchors::{BACKFILL_SENTINEL, SUBAGENT_PREFIX, SUBAGENT_UPDATE};

fn deferred_detail(state: NativeConversationReferenceState) -> &'static str {
    match state {
        NativeConversationReferenceState::RetainedByLiveSession => {
            "referenced by surviving session, subagent, or staging/pending fork"
        }
        NativeConversationReferenceState::ActiveManagedCall => {
            "source session still pinned by active managed call"
        }
        NativeConversationReferenceState::PinnedByUninstall => {
            "machine provider still pinned by unfinished plugin uninstall"
        }
        NativeConversationReferenceState::Unreferenced => "",
    }
}

/// Resolve EVERY surviving session scope (`(machine_id, provider, provider_account_id)`)
/// referenced by a `session_fork:<dest>` setting (both destination and source).
/// Shared between reference checking and fork-setting writers so both fence and
/// retain the exact same set of scopes.
pub(super) async fn resolve_fork_scopes_pg(
    tx: &mut Transaction<'_, Postgres>,
    key: &str,
    value: &serde_json::Value,
) -> Result<std::collections::BTreeSet<(String, String, String)>> {
    let mut scopes = std::collections::BTreeSet::new();
    for (candidate, number) in [
        (fork_destination_id(key), 1i32),
        (
            fork_source_session_id(value),
            value
                .get("source_agent_no")
                .and_then(serde_json::Value::as_i64)
                .and_then(|n| i32::try_from(n).ok())
                .unwrap_or(1),
        ),
    ] {
        let Some(candidate) = candidate else {
            continue;
        };
        if let Some(scope) = sql::query_as::<_, (String, String, String)>(
            "SELECT s.machine_id, a.provider, a.provider_account_id FROM sessions s JOIN session_agents a ON a.session_id=s.id WHERE s.id = $1 AND a.agent_no=$2",
        )
        .bind(candidate)
        .bind(number)
        .fetch_optional(&mut **tx)
        .await
        .context("resolve PG fork setting scope")?
        {
            scopes.insert(scope);
        }
    }
    Ok(scopes)
}

pub(super) async fn resolve_fork_scopes_sqlite(
    tx: &mut Transaction<'_, Sqlite>,
    key: &str,
    value: &serde_json::Value,
) -> Result<std::collections::BTreeSet<(String, String, String)>> {
    let mut scopes = std::collections::BTreeSet::new();
    for (candidate, number) in [
        (fork_destination_id(key), 1i32),
        (
            fork_source_session_id(value),
            value
                .get("source_agent_no")
                .and_then(serde_json::Value::as_i64)
                .and_then(|n| i32::try_from(n).ok())
                .unwrap_or(1),
        ),
    ] {
        let Some(candidate) = candidate else {
            continue;
        };
        if let Some(scope) = sql::query_as::<_, (String, String, String)>(
            "SELECT s.machine_id, a.provider, a.provider_account_id FROM sessions s JOIN session_agents a ON a.session_id=s.id WHERE s.id = ?1 AND a.agent_no=?2",
        )
        .bind(candidate)
        .bind(number)
        .fetch_optional(&mut **tx)
        .await
        .context("resolve SQLite fork setting scope")?
        {
            scopes.insert(scope);
        }
    }
    Ok(scopes)
}

async fn fork_scope_retains_pg(
    tx: &mut Transaction<'_, Postgres>,
    key: &str,
    value: &serde_json::Value,
    machine_id: &str,
    provider_id: &str,
    account_id: &str,
) -> Result<bool> {
    let scopes = resolve_fork_scopes_pg(tx, key, value).await?;
    Ok(scopes.is_empty()
        || scopes
            .iter()
            .any(|(m, p, a)| m == machine_id && p == provider_id && a == account_id))
}

async fn fork_scope_retains_sqlite(
    tx: &mut Transaction<'_, Sqlite>,
    key: &str,
    value: &serde_json::Value,
    machine_id: &str,
    provider_id: &str,
    account_id: &str,
) -> Result<bool> {
    let scopes = resolve_fork_scopes_sqlite(tx, key, value).await?;
    Ok(scopes.is_empty()
        || scopes
            .iter()
            .any(|(m, p, a)| m == machine_id && p == provider_id && a == account_id))
}

pub(in crate::store) async fn check_references_pg_tx(
    tx: &mut Transaction<'_, Postgres>,
    machine_id: &str,
    provider_id: &str,
    account_id: &str,
    source_session_id: &str,
    native_conversation_id: &str,
) -> Result<NativeConversationReferenceState> {
    let anchor_key = format!("{SUBAGENT_PREFIX}{native_conversation_id}");
    let session_ref: bool = sql::query_scalar(
        "SELECT EXISTS ( \
           SELECT 1 FROM sessions s JOIN session_agents a ON a.session_id=s.id \
           WHERE s.machine_id = $1 \
             AND a.provider = $2 \
             AND a.provider_account_id = $3 \
             AND ( \
               a.agent_session_id = $4 \
               OR EXISTS (SELECT 1 FROM subagent_events se WHERE se.session_id = s.id AND se.child_id = $4) \
               OR EXISTS (SELECT 1 FROM transcript_anchors ta WHERE ta.session_id = s.id AND ta.anchor_key = $5) \
               OR ( \
                 NOT EXISTS (SELECT 1 FROM transcript_anchors td WHERE td.session_id = s.id AND td.anchor_key = $6) \
                 AND EXISTS ( \
                   SELECT 1 FROM events e \
                   WHERE e.session_id = s.id \
                     AND e.payload->'update'->>'sessionUpdate' = $7 \
                     AND e.payload->'update'->>'sessionId' = $4 \
                 ) \
               ) \
             ) \
         )",
    )
    .bind(machine_id)
    .bind(provider_id)
    .bind(account_id)
    .bind(native_conversation_id)
    .bind(&anchor_key)
    .bind(BACKFILL_SENTINEL)
    .bind(SUBAGENT_UPDATE)
    .fetch_one(&mut **tx)
    .await
    .context("check PG surviving native conversation references")?;
    if session_ref {
        return Ok(NativeConversationReferenceState::RetainedByLiveSession);
    }

    let fork_rows: Vec<(String, serde_json::Value)> =
        sql::query_as("SELECT key, value FROM settings WHERE key LIKE 'session_fork:%'")
            .fetch_all(&mut **tx)
            .await
            .context("check PG staging/pending fork references")?;
    for (key, value) in &fork_rows {
        if fork_setting_references_native_id(value, native_conversation_id)
            && fork_scope_retains_pg(tx, key, value, machine_id, provider_id, account_id).await?
        {
            return Ok(NativeConversationReferenceState::RetainedByLiveSession);
        }
    }

    let active_call: bool = sql::query_scalar(
        "SELECT EXISTS ( \
           SELECT 1 FROM managed_agent_calls \
           WHERE (parent_session_id = $1 OR child_session_id = $1) \
             AND state NOT IN ('completed', 'failed', 'cancelled') \
         )",
    )
    .bind(source_session_id)
    .fetch_one(&mut **tx)
    .await
    .context("check PG active managed call references")?;
    if active_call {
        return Ok(NativeConversationReferenceState::ActiveManagedCall);
    }

    let active_uninstall: bool = sql::query_scalar(
        "SELECT EXISTS ( \
           SELECT 1 FROM plugin_uninstall_operations \
           WHERE machine_id = $1 AND plugin_id = $2 \
             AND phase NOT IN ('completed', 'compensated', 'aborted') \
         )",
    )
    .bind(machine_id)
    .bind(provider_id)
    .fetch_one(&mut **tx)
    .await
    .context("check PG unfinished plugin uninstall operations")?;
    if active_uninstall {
        return Ok(NativeConversationReferenceState::PinnedByUninstall);
    }
    Ok(NativeConversationReferenceState::Unreferenced)
}

pub(in crate::store) async fn check_references_sqlite_tx(
    tx: &mut Transaction<'_, Sqlite>,
    machine_id: &str,
    provider_id: &str,
    account_id: &str,
    source_session_id: &str,
    native_conversation_id: &str,
) -> Result<NativeConversationReferenceState> {
    let anchor_key = format!("{SUBAGENT_PREFIX}{native_conversation_id}");
    let session_ref: i64 = sql::query_scalar(
        "SELECT EXISTS ( \
           SELECT 1 FROM sessions s JOIN session_agents a ON a.session_id=s.id \
           WHERE s.machine_id = ?1 \
             AND a.provider = ?2 \
             AND a.provider_account_id = ?3 \
             AND ( \
               a.agent_session_id = ?4 \
               OR EXISTS (SELECT 1 FROM subagent_events se WHERE se.session_id = s.id AND se.child_id = ?4) \
               OR EXISTS (SELECT 1 FROM transcript_anchors ta WHERE ta.session_id = s.id AND ta.anchor_key = ?5) \
               OR ( \
                 NOT EXISTS (SELECT 1 FROM transcript_anchors td WHERE td.session_id = s.id AND td.anchor_key = ?6) \
                 AND EXISTS ( \
                   SELECT 1 FROM events e \
                   WHERE e.session_id = s.id \
                     AND json_type(e.payload, '$.update.sessionUpdate') = 'text' \
                     AND json_extract(e.payload, '$.update.sessionUpdate') = ?7 \
                     AND json_type(e.payload, '$.update.sessionId') = 'text' \
                     AND json_extract(e.payload, '$.update.sessionId') = ?4 \
                 ) \
               ) \
             ) \
         )",
    )
    .bind(machine_id)
    .bind(provider_id)
    .bind(account_id)
    .bind(native_conversation_id)
    .bind(&anchor_key)
    .bind(BACKFILL_SENTINEL)
    .bind(SUBAGENT_UPDATE)
    .fetch_one(&mut **tx)
    .await
    .context("check SQLite surviving native conversation references")?;
    if session_ref != 0 {
        return Ok(NativeConversationReferenceState::RetainedByLiveSession);
    }

    let fork_rows: Vec<(String, serde_json::Value)> =
        sql::query_as("SELECT key, value FROM settings WHERE key LIKE 'session_fork:%'")
            .fetch_all(&mut **tx)
            .await
            .context("check SQLite staging/pending fork references")?;
    for (key, value) in &fork_rows {
        if fork_setting_references_native_id(value, native_conversation_id)
            && fork_scope_retains_sqlite(tx, key, value, machine_id, provider_id, account_id)
                .await?
        {
            return Ok(NativeConversationReferenceState::RetainedByLiveSession);
        }
    }

    let active_call: i64 = sql::query_scalar(
        "SELECT EXISTS ( \
           SELECT 1 FROM managed_agent_calls \
           WHERE (parent_session_id = ?1 OR child_session_id = ?1) \
             AND state NOT IN ('completed', 'failed', 'cancelled') \
         )",
    )
    .bind(source_session_id)
    .fetch_one(&mut **tx)
    .await
    .context("check SQLite active managed call references")?;
    if active_call != 0 {
        return Ok(NativeConversationReferenceState::ActiveManagedCall);
    }

    let active_uninstall: i64 = sql::query_scalar(
        "SELECT EXISTS ( \
           SELECT 1 FROM plugin_uninstall_operations \
           WHERE machine_id = ?1 AND plugin_id = ?2 \
             AND phase NOT IN ('completed', 'compensated', 'aborted') \
         )",
    )
    .bind(machine_id)
    .bind(provider_id)
    .fetch_one(&mut **tx)
    .await
    .context("check SQLite unfinished plugin uninstall operations")?;
    if active_uninstall != 0 {
        return Ok(NativeConversationReferenceState::PinnedByUninstall);
    }
    Ok(NativeConversationReferenceState::Unreferenced)
}

#[allow(clippy::too_many_lines)]
pub(super) async fn claim_pg(
    pg: &PostgresStorage,
    operation_id: &str,
    now_ms: i64,
    lease_ms: i64,
) -> Result<NativeConversationPurgeClaim> {
    let mut tx = sql::begin(&pg.pool).await?;
    let row: Option<PurgeTuple> = sql::query_as(
        "SELECT operation_id, machine_id, provider_id, account_id, source_session_id, \
                native_conversation_id, state, attempts, last_detail, \
                next_attempt_at_ms, created_at_ms, updated_at_ms \
         FROM native_conversation_purges WHERE operation_id = $1 FOR UPDATE",
    )
    .bind(operation_id)
    .fetch_optional(&mut *tx)
    .await
    .with_context(|| format!("lock PG native purge {operation_id}"))?;
    let Some(row) = row else {
        return Ok(NativeConversationPurgeClaim::AlreadyClaimedOrSettled);
    };
    let mut record = tuple_to_record(row);
    if record.state == "completed" || record.next_attempt_at_ms > now_ms {
        return Ok(NativeConversationPurgeClaim::AlreadyClaimedOrSettled);
    }
    sql::query("SELECT pg_advisory_xact_lock($1)")
        .bind(uuid_advisory_lock_key(&record.native_conversation_id))
        .execute(&mut *tx)
        .await
        .context("acquire PG native purge advisory lock")?;

    let lease_until = now_ms.saturating_add(lease_ms);
    let next_attempt = record
        .attempts
        .checked_add(1)
        .context("PG native purge attempt counter overflow")?;
    if record.state == "purging" {
        sql::query(
            "UPDATE native_conversation_purges \
             SET attempts = $2, next_attempt_at_ms = $3, updated_at_ms = $4 \
             WHERE operation_id = $1 AND state = 'purging'",
        )
        .bind(operation_id)
        .bind(next_attempt)
        .bind(lease_until)
        .bind(now_ms)
        .execute(&mut *tx)
        .await
        .context("extend PG native purge claim lease")?;
        sql::commit(tx).await?;
        record.attempts = next_attempt;
        record.next_attempt_at_ms = lease_until;
        record.updated_at_ms = now_ms;
        return Ok(NativeConversationPurgeClaim::Claimed {
            record,
            recovered: true,
        });
    }

    let other_purging: bool = sql::query_scalar(
        "SELECT EXISTS ( \
           SELECT 1 FROM native_conversation_purges \
           WHERE machine_id = $1 AND provider_id = $2 AND account_id = $3 \
             AND native_conversation_id = $4 AND state = 'purging' AND operation_id <> $5 \
         )",
    )
    .bind(&record.machine_id)
    .bind(&record.provider_id)
    .bind(&record.account_id)
    .bind(&record.native_conversation_id)
    .bind(operation_id)
    .fetch_one(&mut *tx)
    .await
    .context("check PG concurrent purging claim")?;
    if other_purging {
        return Ok(NativeConversationPurgeClaim::AlreadyClaimedOrSettled);
    }

    let ref_state = check_references_pg_tx(
        &mut tx,
        &record.machine_id,
        &record.provider_id,
        &record.account_id,
        &record.source_session_id,
        &record.native_conversation_id,
    )
    .await?;
    if ref_state != NativeConversationReferenceState::Unreferenced {
        let detail = deferred_detail(ref_state);
        let next = now_ms.saturating_add(DEFERRED_RECHECK_MS);
        sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'deferred', next_attempt_at_ms = $2, last_detail = $3, updated_at_ms = $4 \
             WHERE operation_id = $1 AND state IN ('pending', 'deferred')",
        )
        .bind(operation_id)
        .bind(next)
        .bind(detail)
        .bind(now_ms)
        .execute(&mut *tx)
        .await
        .context("defer PG native purge")?;
        sql::commit(tx).await?;
        return Ok(NativeConversationPurgeClaim::Deferred {
            state: ref_state,
            detail: detail.to_owned(),
        });
    }

    sql::query(
        "UPDATE native_conversation_purges \
         SET state = 'purging', attempts = $2, next_attempt_at_ms = $3, updated_at_ms = $4 \
         WHERE operation_id = $1 AND state IN ('pending', 'deferred')",
    )
    .bind(operation_id)
    .bind(next_attempt)
    .bind(lease_until)
    .bind(now_ms)
    .execute(&mut *tx)
    .await
    .context("claim PG native purge")?;
    sql::commit(tx).await?;
    "purging".clone_into(&mut record.state);
    record.attempts = next_attempt;
    record.next_attempt_at_ms = lease_until;
    record.updated_at_ms = now_ms;
    Ok(NativeConversationPurgeClaim::Claimed {
        record,
        recovered: false,
    })
}

#[allow(clippy::too_many_lines)]
pub(super) async fn claim_sqlite(
    db: &SqliteStorage,
    operation_id: &str,
    now_ms: i64,
    lease_ms: i64,
) -> Result<NativeConversationPurgeClaim> {
    let mut tx = sql::immediate(&db.pool, "native_conversation_purges::claim_sqlite").await?;
    let row: Option<PurgeTuple> = sql::query_as(
        "SELECT operation_id, machine_id, provider_id, account_id, source_session_id, \
                native_conversation_id, state, attempts, last_detail, \
                next_attempt_at_ms, created_at_ms, updated_at_ms \
         FROM native_conversation_purges WHERE operation_id = ?1",
    )
    .bind(operation_id)
    .fetch_optional(&mut *tx)
    .await
    .with_context(|| format!("read SQLite native purge {operation_id}"))?;
    let Some(row) = row else {
        return Ok(NativeConversationPurgeClaim::AlreadyClaimedOrSettled);
    };
    let mut record = tuple_to_record(row);
    if record.state == "completed" || record.next_attempt_at_ms > now_ms {
        return Ok(NativeConversationPurgeClaim::AlreadyClaimedOrSettled);
    }

    let lease_until = now_ms.saturating_add(lease_ms);
    let next_attempt = record
        .attempts
        .checked_add(1)
        .context("SQLite native purge attempt counter overflow")?;
    if record.state == "purging" {
        sql::query(
            "UPDATE native_conversation_purges \
             SET attempts = ?2, next_attempt_at_ms = ?3, updated_at_ms = ?4 \
             WHERE operation_id = ?1 AND state = 'purging'",
        )
        .bind(operation_id)
        .bind(next_attempt)
        .bind(lease_until)
        .bind(now_ms)
        .execute(&mut *tx)
        .await
        .context("extend SQLite native purge claim lease")?;
        sql::commit(tx).await?;
        record.attempts = next_attempt;
        record.next_attempt_at_ms = lease_until;
        record.updated_at_ms = now_ms;
        return Ok(NativeConversationPurgeClaim::Claimed {
            record,
            recovered: true,
        });
    }

    let other_purging: i64 = sql::query_scalar(
        "SELECT EXISTS ( \
           SELECT 1 FROM native_conversation_purges \
           WHERE machine_id = ?1 AND provider_id = ?2 AND account_id = ?3 \
             AND native_conversation_id = ?4 AND state = 'purging' AND operation_id <> ?5 \
         )",
    )
    .bind(&record.machine_id)
    .bind(&record.provider_id)
    .bind(&record.account_id)
    .bind(&record.native_conversation_id)
    .bind(operation_id)
    .fetch_one(&mut *tx)
    .await
    .context("check SQLite concurrent purging claim")?;
    if other_purging != 0 {
        return Ok(NativeConversationPurgeClaim::AlreadyClaimedOrSettled);
    }

    let ref_state = check_references_sqlite_tx(
        &mut tx,
        &record.machine_id,
        &record.provider_id,
        &record.account_id,
        &record.source_session_id,
        &record.native_conversation_id,
    )
    .await?;
    if ref_state != NativeConversationReferenceState::Unreferenced {
        let detail = deferred_detail(ref_state);
        let next = now_ms.saturating_add(DEFERRED_RECHECK_MS);
        sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'deferred', next_attempt_at_ms = ?2, last_detail = ?3, updated_at_ms = ?4 \
             WHERE operation_id = ?1 AND state IN ('pending', 'deferred')",
        )
        .bind(operation_id)
        .bind(next)
        .bind(detail)
        .bind(now_ms)
        .execute(&mut *tx)
        .await
        .context("defer SQLite native purge")?;
        sql::commit(tx).await?;
        return Ok(NativeConversationPurgeClaim::Deferred {
            state: ref_state,
            detail: detail.to_owned(),
        });
    }

    sql::query(
        "UPDATE native_conversation_purges \
         SET state = 'purging', attempts = ?2, next_attempt_at_ms = ?3, updated_at_ms = ?4 \
         WHERE operation_id = ?1 AND state IN ('pending', 'deferred')",
    )
    .bind(operation_id)
    .bind(next_attempt)
    .bind(lease_until)
    .bind(now_ms)
    .execute(&mut *tx)
    .await
    .context("claim SQLite native purge")?;
    sql::commit(tx).await?;
    "purging".clone_into(&mut record.state);
    record.attempts = next_attempt;
    record.next_attempt_at_ms = lease_until;
    record.updated_at_ms = now_ms;
    Ok(NativeConversationPurgeClaim::Claimed {
        record,
        recovered: false,
    })
}

pub(super) async fn settle_completed(
    store: &Store,
    operation_id: &str,
    expected_attempts: i32,
    detail: Option<&str>,
    now_ms: i64,
) -> Result<bool> {
    let rows = match &store.backend {
        StorageBackend::Postgres(pg) => sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'completed', last_detail = $3, updated_at_ms = $4 \
             WHERE operation_id = $1 AND state = 'purging' AND attempts = $2",
        )
        .bind(operation_id)
        .bind(expected_attempts)
        .bind(detail)
        .bind(now_ms)
        .execute(&pg.pool)
        .await
        .with_context(|| format!("settle PG native purge {operation_id}"))?
        .rows_affected(),
        StorageBackend::Sqlite(db) => sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'completed', last_detail = ?3, updated_at_ms = ?4 \
             WHERE operation_id = ?1 AND state = 'purging' AND attempts = ?2",
        )
        .bind(operation_id)
        .bind(expected_attempts)
        .bind(detail)
        .bind(now_ms)
        .execute(&db.pool)
        .await
        .with_context(|| format!("settle SQLite native purge {operation_id}"))?
        .rows_affected(),
    };
    Ok(rows == 1)
}

pub(super) async fn defer_entry(
    store: &Store,
    operation_id: &str,
    purging_expected_attempts: Option<i32>,
    next_attempt_at_ms: i64,
    detail: Option<&str>,
    now_ms: i64,
) -> Result<bool> {
    let rows = match (&store.backend, purging_expected_attempts) {
        (StorageBackend::Postgres(pg), Some(expected_attempts)) => sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'deferred', next_attempt_at_ms = $3, last_detail = $4, updated_at_ms = $5 \
             WHERE operation_id = $1 AND state = 'purging' AND attempts = $2",
        )
        .bind(operation_id)
        .bind(expected_attempts)
        .bind(next_attempt_at_ms)
        .bind(detail)
        .bind(now_ms)
        .execute(&pg.pool)
        .await
        .with_context(|| format!("release PG undispatched native purge {operation_id}"))?
        .rows_affected(),
        (StorageBackend::Postgres(pg), None) => sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'deferred', next_attempt_at_ms = $2, last_detail = $3, updated_at_ms = $4 \
             WHERE operation_id = $1 AND state IN ('pending', 'deferred')",
        )
        .bind(operation_id)
        .bind(next_attempt_at_ms)
        .bind(detail)
        .bind(now_ms)
        .execute(&pg.pool)
        .await
        .with_context(|| format!("defer PG native purge {operation_id}"))?
        .rows_affected(),
        (StorageBackend::Sqlite(db), Some(expected_attempts)) => sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'deferred', next_attempt_at_ms = ?3, last_detail = ?4, updated_at_ms = ?5 \
             WHERE operation_id = ?1 AND state = 'purging' AND attempts = ?2",
        )
        .bind(operation_id)
        .bind(expected_attempts)
        .bind(next_attempt_at_ms)
        .bind(detail)
        .bind(now_ms)
        .execute(&db.pool)
        .await
        .with_context(|| format!("release SQLite undispatched native purge {operation_id}"))?
        .rows_affected(),
        (StorageBackend::Sqlite(db), None) => sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'deferred', next_attempt_at_ms = ?2, last_detail = ?3, updated_at_ms = ?4 \
             WHERE operation_id = ?1 AND state IN ('pending', 'deferred')",
        )
        .bind(operation_id)
        .bind(next_attempt_at_ms)
        .bind(detail)
        .bind(now_ms)
        .execute(&db.pool)
        .await
        .with_context(|| format!("defer SQLite native purge {operation_id}"))?
        .rows_affected(),
    };
    Ok(rows == 1)
}

pub(super) async fn release_claim_to_pending(
    store: &Store,
    operation_id: &str,
    expected_attempts: i32,
    next_attempt_at_ms: i64,
    detail: Option<&str>,
    now_ms: i64,
) -> Result<bool> {
    let rows = match &store.backend {
        StorageBackend::Postgres(pg) => sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'pending', next_attempt_at_ms = $3, \
                 last_detail = $4, updated_at_ms = $5 \
             WHERE operation_id = $1 AND state = 'purging' AND attempts = $2",
        )
        .bind(operation_id)
        .bind(expected_attempts)
        .bind(next_attempt_at_ms)
        .bind(detail)
        .bind(now_ms)
        .execute(&pg.pool)
        .await
        .with_context(|| format!("release PG native purge claim {operation_id}"))?
        .rows_affected(),
        StorageBackend::Sqlite(db) => sql::query(
            "UPDATE native_conversation_purges \
             SET state = 'pending', next_attempt_at_ms = ?3, \
                 last_detail = ?4, updated_at_ms = ?5 \
             WHERE operation_id = ?1 AND state = 'purging' AND attempts = ?2",
        )
        .bind(operation_id)
        .bind(expected_attempts)
        .bind(next_attempt_at_ms)
        .bind(detail)
        .bind(now_ms)
        .execute(&db.pool)
        .await
        .with_context(|| format!("release SQLite native purge claim {operation_id}"))?
        .rows_affected(),
    };
    Ok(rows == 1)
}

pub(super) async fn keep_claim_with_backoff(
    store: &Store,
    operation_id: &str,
    expected_attempts: i32,
    next_attempt_at_ms: i64,
    detail: Option<&str>,
    now_ms: i64,
) -> Result<bool> {
    let rows = match &store.backend {
        StorageBackend::Postgres(pg) => sql::query(
            "UPDATE native_conversation_purges \
             SET next_attempt_at_ms = $3, \
                 last_detail = $4, updated_at_ms = $5 \
             WHERE operation_id = $1 AND state = 'purging' AND attempts = $2",
        )
        .bind(operation_id)
        .bind(expected_attempts)
        .bind(next_attempt_at_ms)
        .bind(detail)
        .bind(now_ms)
        .execute(&pg.pool)
        .await
        .with_context(|| format!("keep PG native purge claim {operation_id}"))?
        .rows_affected(),
        StorageBackend::Sqlite(db) => sql::query(
            "UPDATE native_conversation_purges \
             SET next_attempt_at_ms = ?3, \
                 last_detail = ?4, updated_at_ms = ?5 \
             WHERE operation_id = ?1 AND state = 'purging' AND attempts = ?2",
        )
        .bind(operation_id)
        .bind(expected_attempts)
        .bind(next_attempt_at_ms)
        .bind(detail)
        .bind(now_ms)
        .execute(&db.pool)
        .await
        .with_context(|| format!("keep SQLite native purge claim {operation_id}"))?
        .rows_affected(),
    };
    Ok(rows == 1)
}

pub(super) async fn reschedule_pending(
    store: &Store,
    operation_id: &str,
    next_attempt_at_ms: i64,
    detail: Option<&str>,
    now_ms: i64,
) -> Result<()> {
    match &store.backend {
        StorageBackend::Postgres(pg) => {
            sql::query(
                "UPDATE native_conversation_purges \
                 SET attempts = attempts + 1, next_attempt_at_ms = $2, \
                     last_detail = $3, updated_at_ms = $4 \
                 WHERE operation_id = $1 AND state = 'pending'",
            )
            .bind(operation_id)
            .bind(next_attempt_at_ms)
            .bind(detail)
            .bind(now_ms)
            .execute(&pg.pool)
            .await
            .with_context(|| format!("reschedule PG native purge {operation_id}"))?;
        }
        StorageBackend::Sqlite(db) => {
            sql::query(
                "UPDATE native_conversation_purges \
                 SET attempts = attempts + 1, next_attempt_at_ms = ?2, \
                     last_detail = ?3, updated_at_ms = ?4 \
                 WHERE operation_id = ?1 AND state = 'pending'",
            )
            .bind(operation_id)
            .bind(next_attempt_at_ms)
            .bind(detail)
            .bind(now_ms)
            .execute(&db.pool)
            .await
            .with_context(|| format!("reschedule SQLite native purge {operation_id}"))?;
        }
    }
    Ok(())
}
