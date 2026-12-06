//! Exact connection-scoped observations of retained native profiles.
use super::{ConnectionToken, MachineCommand, MachineControl, Reply, ReplyKind, RequestBinding};

impl MachineControl {
    /// Enqueue while the native binding is locked. The waiter is scoped to
    /// this authenticated connection and never retains credential payloads.
    pub fn begin_native_login_export<'a>(
        &'a self,
        connection: &'a ConnectionToken,
        request: crate::machine_protocol::native_promotion::Request,
    ) -> Result<
        impl std::future::Future<
            Output = Result<crate::machine_protocol::PortableCredentialBundle, String>,
        > + Send
        + 'a,
        String,
    > {
        let request_id = format!("native-export-{}", uuid::Uuid::new_v4());
        let (rx, pending) = self.begin_request(
            &connection.0.machine_id,
            &request_id,
            MachineCommand::ExportNativeLogin {
                request_id: request_id.clone(),
                request: Box::new(request),
            },
            ReplyKind::NativeLoginExport,
            Some(RequestBinding::Connection(connection)),
        )?;
        Ok(async move {
            let _pending = pending;
            let result = tokio::time::timeout(std::time::Duration::from_secs(30), rx).await;
            if !self.is_current(connection) {
                return Err("authentication_connection_changed".into());
            }
            match result {
                Ok(Ok(Reply::NativeLoginExport(Some(bundle)))) => Ok(bundle.credential),
                _ => Err("native_login_export_unavailable".into()),
            }
        })
    }

    pub async fn query_native_profile(
        &self,
        connection: &ConnectionToken,
        login: &crate::store::provider_accounts::logins::Receipt,
    ) -> Result<Option<crate::provider_account::NativeProfileReceipt>, String> {
        let generation = login
            .native_generation
            .ok_or("native_generation_required")?;
        let request_id = format!("native-observe-{}", uuid::Uuid::new_v4());
        let command = MachineCommand::QueryNativeProfile {
            request_id: request_id.clone(),
            provider: login.provider_id.clone(),
            account_id: login.input.account_id.clone(),
            generation,
            login_request_id: login.request_id.clone(),
        };
        let (rx, _pending) = self.begin_request(
            &login.input.machine_id,
            &request_id,
            command,
            ReplyKind::NativeProfile,
            Some(RequestBinding::Connection(connection)),
        )?;
        let result = tokio::time::timeout(std::time::Duration::from_secs(5), rx).await;
        if !self.is_current(connection) {
            return Err("authentication_connection_changed".into());
        }
        match result {
            Ok(Ok(Reply::NativeProfile(profile))) => Ok(profile.map(|profile| *profile)),
            _ => Err("native_observation_unavailable".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::machine_protocol::MachineEvent;
    use crate::machine_protocol::native_promotion::{Bundle, Request};
    use tokio::sync::mpsc;

    #[tokio::test]
    async fn antigravity_native_export_is_protocol_gated_private_and_connection_scoped() {
        let control = MachineControl::default();
        let account: crate::provider_account::ProviderAccountId =
            uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let request = Request {
            profile: crate::provider_account::NativeProfileReceipt {
                account_id: account.clone(),
                provider_id: "antigravity".into(),
                request_id: "legacy".into(),
                generation: 3,
                method: "google-subscription".into(),
                provider_version: "1".into(),
                generation_digest: "old".into(),
                auth_contract_fingerprint: "contract".into(),
                identity: crate::provider_account::NativeIdentity {
                    authority: "google".into(),
                    subject: account.as_str().into(),
                    tenant: None,
                },
            },
            provider_version: "2".into(),
            generation_digest: "new".into(),
        };
        let (old_tx, mut old_rx) = mpsc::unbounded_channel();
        let old = control.install(
            "ovh".into(),
            "old".into(),
            false,
            crate::machine_protocol::ANTIGRAVITY_PORTABLE_PROTOCOL_VERSION - 1,
            old_tx,
        );
        assert!(
            control
                .begin_native_login_export(&old, request.clone())
                .is_err()
        );
        assert!(old_rx.try_recv().is_err());
        let (tx, mut rx) = mpsc::unbounded_channel();
        let current = control.install(
            "ovh".into(),
            "new".into(),
            false,
            crate::machine_protocol::MACHINE_PROTOCOL_VERSION,
            tx,
        );
        let (other_tx, _) = mpsc::unbounded_channel();
        let other = control.install(
            "hawk".into(),
            "other".into(),
            false,
            crate::machine_protocol::MACHINE_PROTOCOL_VERSION,
            other_tx,
        );
        let pending = control
            .begin_native_login_export(&current, request.clone())
            .unwrap();
        let MachineCommand::ExportNativeLogin {
            request_id,
            request: exported,
        } = rx.recv().await.unwrap()
        else {
            panic!("export command")
        };
        assert_eq!(*exported, request);
        let credential = crate::machine_protocol::PortableCredentialBundle {
            portable_schema: "antigravity-auth-v1".into(),
            method_id: "google-account".into(),
            values: std::collections::BTreeMap::from([(
                "oauth_token".into(),
                "synthetic-value".into(),
            )]),
        };
        let response = MachineEvent::NativeLoginExported {
            request_id,
            bundle: Some(Box::new(Bundle {
                credential: credential.clone(),
            })),
        };
        assert!(!format!("{response:?}").contains("synthetic-value"));
        let mut pending = std::pin::pin!(pending);
        control.record_remote(&other, response.clone());
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(20), &mut pending)
                .await
                .is_err()
        );
        control.record_remote(&current, response);
        assert_eq!(pending.await.unwrap(), credential);
        assert!(control.events("ovh").is_empty() && control.events("hawk").is_empty());
    }
}
