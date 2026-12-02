//! Provider release pin reload and target-checked rollback persistence.

use super::{
    PostgresStorage, Result, SessionMeta, StorageBackend, Store, Utc, sqlite::SqliteStorage,
    status_to_str,
};

impl Store {
    pub async fn reload_provider(&self, meta: &SessionMeta) -> Result<()> {
        match &self.backend {
            StorageBackend::Postgres(db) => db.reload_provider(meta).await,
            StorageBackend::Sqlite(db) => db.reload_provider(meta).await,
        }
    }

    pub async fn rollback_provider_reload(
        &self,
        meta: &SessionMeta,
        expected_target_version: &str,
        expected_target_digest: &str,
    ) -> Result<bool> {
        match &self.backend {
            StorageBackend::Postgres(db) => {
                db.rollback_provider_reload(meta, expected_target_version, expected_target_digest)
                    .await
            }
            StorageBackend::Sqlite(db) => {
                db.rollback_provider_reload(meta, expected_target_version, expected_target_digest)
                    .await
            }
        }
    }
}

impl PostgresStorage {
    pub(super) async fn reload_provider(&self, meta: &SessionMeta) -> Result<()> {
        // A named session's write applies only while the row keeps the login
        // generation the Hub admitted it with, so a committed transition is
        // never overwritten. Other fields of the input are never persisted.
        let result = sqlx::query(
            "UPDATE sessions SET provider_version = $1, provider_generation_digest = $2, provider_behavior = $3, status = $5, updated_at = now() WHERE id = $4 \
             AND ($7 OR provider_auth_generation IS NOT DISTINCT FROM $6)",
        )
        .bind(&meta.provider_version)
        .bind(&meta.provider_generation_digest)
        .bind(meta.provider_behavior.as_ref().map(serde_json::to_value).transpose()?)
        .bind(&meta.id)
        .bind(status_to_str(meta.status))
        .bind(meta.provider_auth_generation.map(i64::try_from).transpose()?)
        .bind(meta.provider_account_id.is_default())
        .execute(&self.pool)
        .await?;
        anyhow::ensure!(
            result.rows_affected() == 1 || meta.provider_account_id.is_default(),
            "session {} login changed; Provider release not persisted",
            meta.id
        );
        Ok(())
    }

    pub(super) async fn rollback_provider_reload(
        &self,
        meta: &SessionMeta,
        expected_target_version: &str,
        expected_target_digest: &str,
    ) -> Result<bool> {
        // Restore the pre-reload release pin only when the row still belongs
        // to the same Provider/account/login generation AND still holds either
        // the attempted target release or (idempotently) the pre-reload release.
        let result = sqlx::query(
            "UPDATE sessions SET provider_version = $1, provider_generation_digest = $2, provider_behavior = $3, updated_at = now() \
             WHERE id = $4 AND provider = $5 AND provider_account_id = $6 \
             AND ($7 OR provider_auth_generation IS NOT DISTINCT FROM $8) \
             AND ((provider_version = $9 AND provider_generation_digest = $10) \
                  OR (provider_version = $1 AND provider_generation_digest = $2))",
        )
        .bind(&meta.provider_version)
        .bind(&meta.provider_generation_digest)
        .bind(meta.provider_behavior.as_ref().map(serde_json::to_value).transpose()?)
        .bind(&meta.id)
        .bind(&meta.provider)
        .bind(meta.provider_account_id.as_str())
        .bind(meta.provider_account_id.is_default())
        .bind(meta.provider_auth_generation.map(i64::try_from).transpose()?)
        .bind(expected_target_version)
        .bind(expected_target_digest)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() == 1)
    }
}

impl SqliteStorage {
    pub(super) async fn reload_provider(&self, meta: &SessionMeta) -> Result<()> {
        // A named session's write applies only while the row keeps the login
        // generation the Hub admitted it with, so a committed transition is
        // never overwritten. Other fields of the input are never persisted.
        let result = sqlx::query(
            "UPDATE sessions SET provider_version = ?1, provider_generation_digest = ?2, provider_behavior = ?3, status = ?6, updated_at_ms = ?4 WHERE id = ?5 \
             AND (?8 OR provider_auth_generation IS ?7)",
        )
        .bind(&meta.provider_version)
        .bind(&meta.provider_generation_digest)
        .bind(meta.provider_behavior.as_ref().map(serde_json::to_value).transpose()?)
        .bind(Utc::now().timestamp_millis())
        .bind(&meta.id)
        .bind(status_to_str(meta.status))
        .bind(meta.provider_auth_generation.map(i64::try_from).transpose()?)
        .bind(meta.provider_account_id.is_default())
        .execute(&self.pool)
        .await?;
        anyhow::ensure!(
            result.rows_affected() == 1 || meta.provider_account_id.is_default(),
            "session {} login changed; Provider release not persisted",
            meta.id
        );
        Ok(())
    }

    pub(super) async fn rollback_provider_reload(
        &self,
        meta: &SessionMeta,
        expected_target_version: &str,
        expected_target_digest: &str,
    ) -> Result<bool> {
        let result = sqlx::query(
            "UPDATE sessions SET provider_version = ?1, provider_generation_digest = ?2, provider_behavior = ?3, updated_at_ms = ?4 \
             WHERE id = ?5 AND provider = ?6 AND provider_account_id = ?7 \
             AND (?8 OR provider_auth_generation IS ?9) \
             AND ((provider_version = ?10 AND provider_generation_digest = ?11) \
                  OR (provider_version = ?1 AND provider_generation_digest = ?2))",
        )
        .bind(&meta.provider_version)
        .bind(&meta.provider_generation_digest)
        .bind(meta.provider_behavior.as_ref().map(serde_json::to_value).transpose()?)
        .bind(Utc::now().timestamp_millis())
        .bind(&meta.id)
        .bind(&meta.provider)
        .bind(meta.provider_account_id.as_str())
        .bind(meta.provider_account_id.is_default())
        .bind(meta.provider_auth_generation.map(i64::try_from).transpose()?)
        .bind(expected_target_version)
        .bind(expected_target_digest)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() == 1)
    }
}
