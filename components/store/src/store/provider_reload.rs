//! Provider release pin reload and target-checked rollback persistence.

use anyhow::Context as _;

use super::{
    PostgresStorage, Result, SessionMeta, StorageBackend, Store, UnsupportedSettingKeyError, Utc,
    sqlite::SqliteStorage, status_to_str, strip_nul,
};

impl Store {
    pub async fn reload_provider(&self, meta: &SessionMeta) -> Result<()> {
        self.reload_provider_with_rollback(meta, None).await
    }

    /// Atomically persist `meta`'s target Provider release pin together with an
    /// optional durable pre-reload rollback setting in a single database
    /// transaction so the target release can never commit without its recovery
    /// intent (R2-H7).
    pub async fn reload_provider_with_rollback(
        &self,
        meta: &SessionMeta,
        rollback_setting: Option<(&str, &serde_json::Value)>,
    ) -> Result<()> {
        match &self.backend {
            StorageBackend::Postgres(db) => {
                db.reload_provider_with_rollback(meta, rollback_setting)
                    .await
            }
            StorageBackend::Sqlite(db) => {
                db.reload_provider_with_rollback(meta, rollback_setting)
                    .await
            }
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

    /// Read the authoritative durable `(provider_version,
    /// provider_generation_digest, provider_auth_generation)` tuple for a
    /// session, used to settle uncertain timed-out rollback writes without
    /// diverging Hub from SQL (R2-H2).
    pub async fn session_provider_release(
        &self,
        session_id: &str,
    ) -> Result<Option<(String, String, Option<u64>)>> {
        match &self.backend {
            StorageBackend::Postgres(db) => db.session_provider_release(session_id).await,
            StorageBackend::Sqlite(db) => db.session_provider_release(session_id).await,
        }
    }
}

impl PostgresStorage {
    pub(super) async fn reload_provider_with_rollback(
        &self,
        meta: &SessionMeta,
        rollback_setting: Option<(&str, &serde_json::Value)>,
    ) -> Result<()> {
        let prepared_setting = if let Some((key, value)) = rollback_setting {
            if !crate::model::settings_keys::is_persisted_setting_key(key) {
                return Err(anyhow::Error::new(UnsupportedSettingKeyError(
                    key.to_owned(),
                )));
            }
            let mut value = value.clone();
            strip_nul(&mut value);
            Some((key, value))
        } else {
            None
        };
        let mut tx = self.pool.begin().await?;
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
        .execute(&mut *tx)
        .await?;
        anyhow::ensure!(
            result.rows_affected() == 1 || meta.provider_account_id.is_default(),
            "session {} login changed; Provider release not persisted",
            meta.id
        );
        if let Some((key, value)) = prepared_setting {
            sqlx::query(
                "INSERT INTO settings(key, value, updated_at) VALUES ($1, $2, now()) \
                 ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()",
            )
            .bind(key)
            .bind(&value)
            .execute(&mut *tx)
            .await
            .with_context(|| format!("UPSERT Hub setting {key}"))?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub(super) async fn session_provider_release(
        &self,
        session_id: &str,
    ) -> Result<Option<(String, String, Option<u64>)>> {
        let row: Option<(String, String, Option<i64>)> = sqlx::query_as(
            "SELECT COALESCE(provider_version, ''), COALESCE(provider_generation_digest, ''), \
             provider_auth_generation FROM sessions WHERE id = $1",
        )
        .bind(session_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|(version, digest, auth_gen)| {
            (
                version,
                digest,
                auth_gen.and_then(|g| u64::try_from(g).ok()),
            )
        }))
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
    pub(super) async fn reload_provider_with_rollback(
        &self,
        meta: &SessionMeta,
        rollback_setting: Option<(&str, &serde_json::Value)>,
    ) -> Result<()> {
        let prepared_setting = if let Some((key, value)) = rollback_setting {
            if !crate::model::settings_keys::is_persisted_setting_key(key) {
                return Err(anyhow::Error::new(UnsupportedSettingKeyError(
                    key.to_owned(),
                )));
            }
            let mut value = value.clone();
            strip_nul(&mut value);
            Some((key, value))
        } else {
            None
        };
        let now_ms = Utc::now().timestamp_millis();
        let mut tx = self.pool.begin().await?;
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
        .bind(now_ms)
        .bind(&meta.id)
        .bind(status_to_str(meta.status))
        .bind(meta.provider_auth_generation.map(i64::try_from).transpose()?)
        .bind(meta.provider_account_id.is_default())
        .execute(&mut *tx)
        .await?;
        anyhow::ensure!(
            result.rows_affected() == 1 || meta.provider_account_id.is_default(),
            "session {} login changed; Provider release not persisted",
            meta.id
        );
        if let Some((key, value)) = prepared_setting {
            sqlx::query(
                "INSERT INTO settings(key, value, updated_at_ms) VALUES (?1, ?2, ?3) \
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value, \
                 updated_at_ms = excluded.updated_at_ms",
            )
            .bind(key)
            .bind(&value)
            .bind(now_ms)
            .execute(&mut *tx)
            .await
            .with_context(|| format!("UPSERT SQLite Hub setting {key}"))?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub(super) async fn session_provider_release(
        &self,
        session_id: &str,
    ) -> Result<Option<(String, String, Option<u64>)>> {
        let row: Option<(String, String, Option<i64>)> = sqlx::query_as(
            "SELECT COALESCE(provider_version, ''), COALESCE(provider_generation_digest, ''), \
             provider_auth_generation FROM sessions WHERE id = ?1",
        )
        .bind(session_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|(version, digest, auth_gen)| {
            (
                version,
                digest,
                auth_gen.and_then(|g| u64::try_from(g).ok()),
            )
        }))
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
