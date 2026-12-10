use super::*;
use crate::store::observed_sql as sql;

impl SqliteStorage {
    pub(in crate::store) async fn machine_seen(
        &self,
        machine_id: &str,
        connection_epoch: &str,
        inventory: Option<&serde_json::Value>,
    ) -> Result<bool> {
        let result = sqlite_observe::query_origin("machines::machine_seen", sql::query(
            "UPDATE machines SET status = 'online', last_seen_at_ms = ?4, \
             inventory = COALESCE(?3, inventory), reconnect_deadline_at_ms = NULL, updated_at_ms = ?4 \
             WHERE id = ?1 AND connection_epoch = ?2 AND revoked_at_ms IS NULL",
        )
        .bind(machine_id)
        .bind(connection_epoch)
        .bind(inventory)
        .bind(now_ms())
        .execute(&self.pool))
        .await
        .context("refreshing Machine liveness")?;
        Ok(result.rows_affected() == 1)
    }

    pub(in crate::store) async fn machine_disconnected(
        &self,
        machine_id: &str,
        connection_epoch: &str,
        grace_seconds: i32,
    ) -> Result<()> {
        let timestamp = now_ms();
        let reconnect_deadline_at_ms = timestamp.saturating_add(i64::from(grace_seconds) * 1_000);
        sqlite_observe::query_origin(
            "machines::machine_disconnected",
            sql::query(
                "UPDATE machines SET status = 'reconnecting', connection_epoch = NULL, \
             reconnect_deadline_at_ms = ?3, updated_at_ms = ?4 \
             WHERE id = ?1 AND connection_epoch = ?2 AND revoked_at_ms IS NULL",
            )
            .bind(machine_id)
            .bind(connection_epoch)
            .bind(reconnect_deadline_at_ms)
            .bind(timestamp)
            .execute(&self.pool),
        )
        .await
        .context("recording Machine disconnect")?;
        Ok(())
    }

    pub(in crate::store) async fn expire_machine_reconnects(&self) -> Result<u64> {
        let result = sqlite_observe::query_origin(
            "machines::expire_machine_reconnects",
            sql::query(
                "UPDATE machines SET status = 'offline', reconnect_deadline_at_ms = NULL, \
             updated_at_ms = ?1 WHERE status = 'reconnecting' \
             AND reconnect_deadline_at_ms <= ?1 AND connection_epoch IS NULL \
             AND revoked_at_ms IS NULL",
            )
            .bind(now_ms())
            .execute(&self.pool),
        )
        .await
        .context("expiring Machine reconnect grace")?;
        Ok(result.rows_affected())
    }
    #[allow(clippy::too_many_arguments)]
    pub(in crate::store) async fn machine_connected(
        &self,
        machine_id: &str,
        signing_public_key: &str,
        connection_epoch: &str,
        platform: &str,
        architecture: &str,
        connection_mode: &str,
        inventory: &serde_json::Value,
    ) -> Result<()> {
        let result = sqlite_observe::query_origin(
            "machines::machine_connected",
            sql::query(
                "UPDATE machines SET connection_epoch = ?2, platform = ?3, architecture = ?4, \
             connection_mode = ?5, status = 'online', inventory = ?6, last_seen_at_ms = ?7, \
             reconnect_deadline_at_ms = NULL, updated_at_ms = ?7 \
             WHERE id = ?1 AND revoked_at_ms IS NULL AND public_key = ?8",
            )
            .bind(machine_id)
            .bind(connection_epoch)
            .bind(platform)
            .bind(architecture)
            .bind(connection_mode)
            .bind(inventory)
            .bind(now_ms())
            .bind(signing_public_key)
            .execute(&self.pool),
        )
        .await
        .context("recording Machine connection")?;
        anyhow::ensure!(
            result.rows_affected() == 1,
            "Machine was revoked during authentication"
        );
        Ok(())
    }
    pub(in crate::store) async fn consume_machine_enrollment(
        &self,
        token: &str,
        public_key: &str,
        encryption_public_key: &str,
    ) -> Result<EnrolledMachine> {
        validate_encryption_public_key(encryption_public_key)?;
        let mut transaction = sql::begin(&self.pool)
            .await
            .context("starting enrollment transaction")?;
        let timestamp = now_ms();
        let token_hash = hex_sha256(token.as_bytes());
        let row: Option<(String, String)> = sqlite_observe::query_origin(
            "machines::consume_machine_enrollment",
            sql::query_as(
                "UPDATE machine_enrollment_tokens SET used_at_ms = ?2 \
             WHERE token_hash = ?1 AND used_at_ms IS NULL AND expires_at_ms > ?2 \
             RETURNING machine_id, display_name",
            )
            .bind(token_hash)
            .bind(timestamp)
            .fetch_optional(&mut *transaction),
        )
        .await
        .context("consuming Machine enrollment")?;
        let (id, display_name) =
            row.context("invalid, expired, or already used enrollment token")?;
        let result = sql::query(
            "INSERT INTO machines \
             (id, display_name, connection_mode, platform, architecture, status, public_key, \
              encryption_public_key, enrolled_at_ms) \
             VALUES (?1, ?2, 'outbound_wss', 'unknown', 'unknown', 'offline', ?3, ?4, ?5) \
             ON CONFLICT (id) DO UPDATE SET display_name = excluded.display_name, \
             connection_mode = 'outbound_wss', public_key = excluded.public_key, \
             encryption_public_key = excluded.encryption_public_key, \
             enrolled_at_ms = ?5, revoked_at_ms = NULL, status = 'offline', \
             connection_epoch = NULL, reconnect_deadline_at_ms = NULL, updated_at_ms = ?5 \
             WHERE machines.public_key IS NULL OR \
             (machines.revoked_at_ms IS NOT NULL AND machines.public_key IS NOT excluded.public_key)",
        )
        .bind(&id)
        .bind(&display_name)
        .bind(public_key)
        .bind(encryption_public_key)
        .bind(timestamp)
        .execute(&mut *transaction)
        .await
        .context("binding enrolled Machine public key")?;
        anyhow::ensure!(
            result.rows_affected() == 1,
            "Machine already has this identity or an active identity"
        );
        sql::commit(transaction)
            .await
            .context("committing Machine enrollment")?;
        let fingerprint = crate::machine_auth::fingerprint(public_key)?;
        Ok(EnrolledMachine {
            id,
            display_name,
            fingerprint,
        })
    }

    pub(in crate::store) async fn revoke_machine(&self, machine_id: &str) -> Result<()> {
        anyhow::ensure!(machine_id != "local", "the local Machine cannot be revoked");
        let mut transaction = sql::begin(&self.pool)
            .await
            .context("starting Machine revocation")?;
        let timestamp = now_ms();
        let result = sqlite_observe::query_origin(
            "machines::revoke_machine",
            sql::query(
                "UPDATE machines SET revoked_at_ms = ?2, status = 'offline', \
             connection_epoch = NULL, reconnect_deadline_at_ms = NULL, updated_at_ms = ?2 \
             WHERE id = ?1 AND public_key IS NOT NULL AND revoked_at_ms IS NULL",
            )
            .bind(machine_id)
            .bind(timestamp)
            .execute(&mut *transaction),
        )
        .await
        .context("revoking Machine identity")?;
        anyhow::ensure!(
            result.rows_affected() == 1,
            "unknown or already revoked Machine"
        );
        sql::query("DELETE FROM machine_enrollment_tokens WHERE machine_id = ?1")
            .bind(machine_id)
            .execute(&mut *transaction)
            .await
            .context("discarding Machine enrollment tokens")?;
        sql::commit(transaction)
            .await
            .context("committing Machine revocation")?;
        Ok(())
    }
}
