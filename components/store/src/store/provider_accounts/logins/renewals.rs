//! Durable per-(owner, account, Machine) advisory renewal observations for
//! named native logins (e.g., Claude Code OAuth refresh token time-limit expiry).
//!
//! Strictly monotonic by `(generation, observed_at_ms)`:
//! - A stale generation that has already been superseded by a newer committed
//!   native login cannot write a renewal observation.
//! - A successful usage/reset check clears a renewal only when the attempt
//!   started strictly after `observed_at_ms` (or targets a newer generation).
//! - Login finalization clears any renewal for generations `< new_generation`.

use super::{ProviderAccountId, Receipt, Result, StorageBackend, Store};
use anyhow::ensure;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeLoginRenewal {
    pub generation: u64,
    pub request_id: String,
    pub reason: String,
    pub observed_at_ms: i64,
}

fn renewal_target_is_current(
    values: &[String],
    account: &ProviderAccountId,
    machine: &str,
    generation: u64,
    request_id: &str,
) -> bool {
    let mut target_admitted = false;
    for value in values {
        let Ok(receipt) = serde_json::from_str::<Receipt>(value) else {
            continue;
        };
        if &receipt.input.account_id != account || receipt.input.machine_id != machine {
            continue;
        }
        let Some(receipt_gen) = receipt.native_generation else {
            continue;
        };
        let bound = !receipt.cancel_requested
            && receipt.dispatch_rejection.is_none()
            && receipt.native_logout.is_none()
            && receipt.native_binding_revision.is_some()
            && receipt.native_completion.is_some();
        if bound && receipt_gen > generation {
            return false;
        }
        if bound && receipt_gen == generation && receipt.request_id == request_id {
            target_admitted = true;
        }
    }
    target_admitted
}

impl Store {
    /// Read the current advisory renewal observation for `(owner, account, machine)`.
    pub async fn native_login_renewal(
        &self,
        owner: &str,
        account: &ProviderAccountId,
        machine: &str,
    ) -> Result<Option<NativeLoginRenewal>> {
        if account.is_default() {
            return Ok(None);
        }
        let query = "SELECT generation, request_id, reason, observed_at_ms FROM provider_native_login_renewals WHERE owner_user_id=$1 AND account_id=$2 AND machine_id=$3";
        let row: Option<(i64, String, String, i64)> = match &self.backend {
            StorageBackend::Postgres(db) => {
                sqlx::query_as(query)
                    .bind(owner)
                    .bind(account.as_str())
                    .bind(machine)
                    .fetch_optional(&db.pool)
                    .await?
            }
            StorageBackend::Sqlite(db) => {
                sqlx::query_as(query)
                    .bind(owner)
                    .bind(account.as_str())
                    .bind(machine)
                    .fetch_optional(&db.pool)
                    .await?
            }
        };
        let Some((generation, request_id, reason, observed_at_ms)) = row else {
            return Ok(None);
        };
        let Ok(generation) = u64::try_from(generation) else {
            return Ok(None);
        };
        Ok(Some(NativeLoginRenewal {
            generation,
            request_id,
            reason,
            observed_at_ms,
        }))
    }

    /// Transactionally record an advisory renewal observation for an admitted
    /// native login generation on `(owner, account, machine)`.
    ///
    /// Returns `Ok(true)` if the row was inserted or updated, `Ok(false)` if
    /// the observation was stale (superseded by a newer committed native login
    /// or an equal/newer observation already recorded).
    #[allow(clippy::too_many_arguments)]
    pub async fn record_native_login_renewal(
        &self,
        owner: &str,
        account: &ProviderAccountId,
        machine: &str,
        generation: u64,
        request_id: &str,
        reason: &str,
        observed_at_ms: i64,
    ) -> Result<bool> {
        ensure!(!account.is_default(), "named_account_required");
        ensure!(generation > 0, "invalid_native_generation");
        ensure!(
            !request_id.is_empty() && !reason.is_empty(),
            "invalid_renewal_observation"
        );
        let gen_i64 = i64::try_from(generation)?;
        macro_rules! record {
            ($db:expr) => {{
                let mut tx = $db.pool.begin().await?;
                let locked = sqlx::query(
                    "UPDATE provider_account_registries SET revision=revision WHERE owner_user_id=$1",
                )
                .bind(owner)
                .execute(&mut *tx)
                .await?;
                if locked.rows_affected() != 1 {
                    tx.rollback().await?;
                    return Ok(false);
                }
                let latest: Option<i64> = sqlx::query_scalar(
                    "SELECT generation FROM provider_native_generations WHERE owner_user_id=$1 AND account_id=$2 AND machine_id=$3",
                )
                .bind(owner)
                .bind(account.as_str())
                .bind(machine)
                .fetch_optional(&mut *tx)
                .await?;
                let Some(latest) = latest.and_then(|v| u64::try_from(v).ok()) else {
                    tx.rollback().await?;
                    return Ok(false);
                };
                if generation > latest {
                    tx.rollback().await?;
                    return Ok(false);
                }
                let values: Vec<String> = sqlx::query_scalar(
                    "SELECT value FROM provider_login_operations WHERE owner_user_id=$1",
                )
                .bind(owner)
                .fetch_all(&mut *tx)
                .await?;
                if !renewal_target_is_current(&values, account, machine, generation, request_id) {
                    tx.rollback().await?;
                    return Ok(false);
                }
                let existing: Option<(i64, i64)> = sqlx::query_as(
                    "SELECT generation, observed_at_ms FROM provider_native_login_renewals WHERE owner_user_id=$1 AND account_id=$2 AND machine_id=$3",
                )
                .bind(owner)
                .bind(account.as_str())
                .bind(machine)
                .fetch_optional(&mut *tx)
                .await?;
                if let Some((existing_gen, existing_ts)) = existing
                    && (existing_gen > gen_i64
                        || (existing_gen == gen_i64 && existing_ts >= observed_at_ms))
                {
                    tx.rollback().await?;
                    return Ok(false);
                }
                sqlx::query(
                    "INSERT INTO provider_native_login_renewals(owner_user_id, account_id, machine_id, generation, request_id, reason, observed_at_ms) \
                     VALUES ($1,$2,$3,$4,$5,$6,$7) \
                     ON CONFLICT(owner_user_id, account_id, machine_id) DO UPDATE SET \
                       generation=excluded.generation, \
                       request_id=excluded.request_id, \
                       reason=excluded.reason, \
                       observed_at_ms=excluded.observed_at_ms",
                )
                .bind(owner)
                .bind(account.as_str())
                .bind(machine)
                .bind(gen_i64)
                .bind(request_id)
                .bind(reason)
                .bind(observed_at_ms)
                .execute(&mut *tx)
                .await?;
                tx.commit().await?;
                Ok(true)
            }};
        }
        match &self.backend {
            StorageBackend::Postgres(db) => record!(db),
            StorageBackend::Sqlite(db) => record!(db),
        }
    }

    /// Clear a renewal observation when a verified usage/reset attempt succeeded
    /// on `generation` and started strictly after `observed_at_ms` (or on a
    /// strictly newer generation).
    pub async fn clear_native_login_renewal(
        &self,
        owner: &str,
        account: &ProviderAccountId,
        machine: &str,
        generation: u64,
        attempt_started_at_ms: i64,
    ) -> Result<bool> {
        if account.is_default() || generation == 0 {
            return Ok(false);
        }
        let gen_i64 = i64::try_from(generation)?;
        let query = "DELETE FROM provider_native_login_renewals WHERE owner_user_id=$1 AND account_id=$2 AND machine_id=$3 AND (generation < $4 OR (generation = $4 AND observed_at_ms < $5))";
        let affected = match &self.backend {
            StorageBackend::Postgres(db) => sqlx::query(query)
                .bind(owner)
                .bind(account.as_str())
                .bind(machine)
                .bind(gen_i64)
                .bind(attempt_started_at_ms)
                .execute(&db.pool)
                .await?
                .rows_affected(),
            StorageBackend::Sqlite(db) => sqlx::query(query)
                .bind(owner)
                .bind(account.as_str())
                .bind(machine)
                .bind(gen_i64)
                .bind(attempt_started_at_ms)
                .execute(&db.pool)
                .await?
                .rows_affected(),
        };
        Ok(affected > 0)
    }

    /// Clear any renewal observation strictly older than `new_generation` when
    /// a new native login commits on `(owner, account, machine)`.
    pub async fn supersede_native_login_renewals(
        &self,
        owner: &str,
        account: &ProviderAccountId,
        machine: &str,
        new_generation: u64,
    ) -> Result<bool> {
        if account.is_default() || new_generation == 0 {
            return Ok(false);
        }
        let gen_i64 = i64::try_from(new_generation)?;
        let query = "DELETE FROM provider_native_login_renewals WHERE owner_user_id=$1 AND account_id=$2 AND machine_id=$3 AND generation < $4";
        let affected = match &self.backend {
            StorageBackend::Postgres(db) => sqlx::query(query)
                .bind(owner)
                .bind(account.as_str())
                .bind(machine)
                .bind(gen_i64)
                .execute(&db.pool)
                .await?
                .rows_affected(),
            StorageBackend::Sqlite(db) => sqlx::query(query)
                .bind(owner)
                .bind(account.as_str())
                .bind(machine)
                .bind(gen_i64)
                .execute(&db.pool)
                .await?
                .rows_affected(),
        };
        Ok(affected > 0)
    }
}
