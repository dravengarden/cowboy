use anyhow::Result;
use cowboy_wire::execution_environment::{
    ColocatedBindingV1, ColocatedPendingV1, ExecutionBinding,
};

use super::{PostgresStorage, SqliteStorage, StorageBackend, Store};

#[derive(Debug, PartialEq, Eq)]
pub enum ColocatedPreparation {
    Pending,
    Finalized(Box<ColocatedBindingV1>),
    Conflict,
    Unavailable,
}

#[derive(sqlx::FromRow)]
struct SessionBindingRow {
    provider: String,
    provider_account_id: String,
    provider_auth_generation: Option<i64>,
    provider_generation_digest: String,
    machine_id: String,
    workspace_id: Option<String>,
    workspace_source_path: Option<String>,
    cwd: String,
    execution_binding: Option<sqlx::types::Json<ExecutionBinding>>,
}

impl SessionBindingRow {
    fn preparation(&self, expected: &ColocatedPendingV1) -> ColocatedPreparation {
        if self.provider != "antigravity"
            || self.provider_account_id != expected.account_id.as_str()
            || self
                .provider_auth_generation
                .and_then(|value| u64::try_from(value).ok())
                != Some(expected.auth_generation)
            || self.provider_generation_digest != expected.provider_generation_digest
            || self.machine_id != expected.machine_id
            || self.workspace_id.as_deref() != Some(expected.workspace_id.as_str())
            || self.workspace_source_path.as_deref() != Some(expected.source_path.as_str())
        {
            return ColocatedPreparation::Conflict;
        }
        let Some(binding) = &self.execution_binding else {
            return ColocatedPreparation::Conflict;
        };
        if self.cwd == expected.source_path
            && binding.0.colocated_pending().as_ref() == Some(expected)
        {
            return ColocatedPreparation::Pending;
        }
        match binding.0.colocated() {
            Some(binding) if binding.pending == *expected && binding.workspace.cwd == self.cwd => {
                ColocatedPreparation::Finalized(Box::new(binding))
            }
            _ => ColocatedPreparation::Conflict,
        }
    }
}

impl Store {
    /// Inspect durable preparation with `None` before requesting Machine work.
    /// With a candidate, commit the exact pending intent and cwd together.
    /// A caller that loses the commit response can inspect the same intent again.
    pub async fn prepare_colocated_binding(
        &self,
        pending: &ColocatedPendingV1,
        candidate: Option<&ColocatedBindingV1>,
    ) -> Result<ColocatedPreparation> {
        pending.validate().map_err(anyhow::Error::msg)?;
        if let Some(candidate) = candidate {
            candidate.validate().map_err(anyhow::Error::msg)?;
            anyhow::ensure!(candidate.pending == *pending, "colocated intent differs");
        }
        match &self.backend {
            StorageBackend::Postgres(db) => db.prepare_colocated_binding(pending, candidate).await,
            StorageBackend::Sqlite(db) => db.prepare_colocated_binding(pending, candidate).await,
        }
    }
}

macro_rules! queries {
    ($backend:ty, $begin:literal, $lock:literal, $deleted:literal, $updated:literal) => {
        impl $backend {
            async fn prepare_colocated_binding(
                &self,
                pending: &ColocatedPendingV1,
                candidate: Option<&ColocatedBindingV1>,
            ) -> Result<ColocatedPreparation> {
                let mut tx = self.pool.begin_with($begin).await?;
                let row: Option<SessionBindingRow> = sqlx::query_as(concat!(
                    "SELECT provider, provider_account_id, provider_auth_generation, provider_generation_digest,
                            machine_id, workspace_id, workspace_source_path, cwd, execution_binding
                     FROM sessions WHERE id = $1 AND trashed_at_ms IS NULL AND ", $deleted, " IS NULL", $lock,
                ))
                .bind(&pending.session_id)
                .fetch_optional(&mut *tx)
                .await?;
                let current = row.map_or(ColocatedPreparation::Unavailable, |row| row.preparation(pending));
                let result = match (current, candidate) {
                    (ColocatedPreparation::Pending, Some(candidate)) => {
                        let cwd = &candidate.workspace.cwd;
                        // The selected row remains locked through this update.
                        // Compare decoded records under the lock so SQLite key order is irrelevant.
                        let (stored_cwd, stored): (String, sqlx::types::Json<ColocatedBindingV1>) =
                            sqlx::query_as(concat!(
                            "UPDATE sessions SET execution_binding = $2, cwd = $3,
                             title = CASE WHEN title = $4 THEN $5 ELSE title END, ", $updated,
                            " WHERE id = $1 RETURNING cwd, execution_binding",
                        ))
                        .bind(&pending.session_id)
                        .bind(sqlx::types::Json(candidate))
                        .bind(cwd)
                        .bind(format!("antigravity · {}", pending.source_path))
                        .bind(format!("antigravity · {cwd}"))
                        .fetch_one(&mut *tx)
                        .await?;
                        anyhow::ensure!(stored_cwd == *cwd && stored.0 == *candidate,
                            "stored colocated workspace differs from the candidate");
                        ColocatedPreparation::Finalized(Box::new(stored.0))
                    }
                    (ColocatedPreparation::Finalized(stored), Some(candidate))
                        if stored.as_ref() != candidate => ColocatedPreparation::Conflict,
                    (current, _) => current,
                };
                tx.commit().await?;
                Ok(result)
            }
        }
    };
}

queries!(
    PostgresStorage,
    "BEGIN",
    " FOR UPDATE",
    "deleted_at",
    "updated_at = now()"
);
queries!(
    SqliteStorage,
    "BEGIN IMMEDIATE",
    "",
    "deleted_at_ms",
    "updated_at_ms = CAST(unixepoch('subsec') * 1000 AS INTEGER)"
);

#[cfg(test)]
mod tests;
