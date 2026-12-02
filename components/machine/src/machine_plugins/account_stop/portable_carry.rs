//! Portable Service-vault release carry verification for named accounts.
//!
//! A named account whose credentials live in the Service vault (no native login
//! profile for that generation) carries a session across Provider releases when
//! its verified sealed replica and signed portable contract admit the target
//! release without changing account identity or credential generation.

use super::MachinePluginStore;
use super::worker_exit::WorkerBinding;
use crate::machine_protocol::{PortableCredentialBundle, ProviderAuthAction, SealedProviderAuth};
use crate::provider_account::portable_contract;
use anyhow::{Context, Result, ensure};
use cowboy_provider_sdk::ProviderPackage;
use serde::{Deserialize, Serialize};
use std::fs;

/// Snapshot of a named account's live Service-vault replica evidence collected
/// off the broker's Tokio threads and rechecked under `auth_candidates` right
/// before persisting a replacement worker reservation and releasing its launch
/// gate. Binds cryptographically to the exact sealed Service envelope whose
/// credentials were projected into the worker launch environment.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PortableReplicaCarryEvidence {
    pub(super) auth_generation: u64,
    pub(super) auth_contract_fingerprint: String,
    pub(super) projection_schema: String,
    pub(super) method_id: String,
    pub(super) portable_schema: String,
    pub(super) envelope_signature: String,
}

impl PortableReplicaCarryEvidence {
    pub(crate) fn from_envelope(
        envelope: &SealedProviderAuth,
        bundle: &PortableCredentialBundle,
    ) -> Self {
        Self {
            auth_generation: envelope.auth_generation,
            auth_contract_fingerprint: envelope.auth_contract_fingerprint.clone(),
            projection_schema: envelope.projection_schema.clone(),
            method_id: bundle.method_id.clone(),
            portable_schema: bundle.portable_schema.clone(),
            envelope_signature: envelope.signature.clone(),
        }
    }
}

impl MachinePluginStore {
    /// Whether `generation` has an on-disk native profile directory (live,
    /// logged out, or revoked). A native login generation must never carry via
    /// a Service-vault portable replica.
    fn has_native_profile_generation(&self, provider: &str, generation: u64) -> Result<bool> {
        let dir = self
            .native_profile_root(provider)
            .join("generations")
            .join(generation.to_string());
        match fs::symlink_metadata(&dir) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error).context("checking native profile generation directory"),
            Ok(_) => Ok(true),
        }
    }

    /// Verify that a named Service-vault session at `generation` may carry in
    /// place from `previous` to the signed `package` release.
    pub(super) fn portable_replica_carry_evidence_with(
        &self,
        package: &ProviderPackage,
        previous: &WorkerBinding,
        generation: u64,
        retained: &dyn Fn(&str, &str) -> Result<ProviderPackage>,
    ) -> Result<PortableReplicaCarryEvidence> {
        let provider_id = &package.manifest.id;
        ensure!(
            !self.account_id.is_default() && generation > 0,
            "named portable session required"
        );
        ensure!(
            !self.native_session(package, generation)
                && !self.has_native_profile_generation(provider_id, generation)?,
            "native login generation cannot carry via portable replica"
        );
        crate::provider_account::portable_credentials_allowed(&self.account_id, provider_id)
            .map_err(anyhow::Error::msg)?;
        let envelope = self
            .latest_auth_envelope(provider_id)?
            .context("session Provider auth replica is missing")?;
        ensure!(
            envelope.auth_generation >= generation,
            "session Provider auth generation is ahead of the Machine replica"
        );
        ensure!(
            envelope.action == ProviderAuthAction::Apply,
            "session Provider auth replica has no credentials"
        );
        let fingerprint = portable_contract::fingerprint(package)?;
        let projection_schema = package.manifest.authentication.projection_schema.clone();
        ensure!(
            envelope.auth_contract_fingerprint == fingerprint
                && envelope.projection_schema == projection_schema,
            "session Provider auth replica uses a different contract"
        );
        let plaintext = self.encryption.open(&envelope)?;
        let bundle: PortableCredentialBundle = serde_json::from_slice(&plaintext)
            .context("decoding Provider runtime credential bundle")?;
        super::super::validate_portable_bundle(&portable_contract::contract(package), &bundle)?;
        if envelope.auth_generation > generation {
            let materialized = self
                .auth_provider_root(provider_id)
                .join("materialized/generations")
                .join(generation.to_string());
            super::super::validate_materialization_metadata(&materialized, package, generation)
                .context("validating historical Provider auth materialization")?;
        }
        if let Ok(prev_pkg) = retained(&previous.provider, &previous.digest) {
            ensure!(
                prev_pkg.manifest.id == previous.provider
                    && prev_pkg.manifest.version == previous.version
                    && portable_contract::fingerprint(&prev_pkg)? == fingerprint
                    && prev_pkg.manifest.authentication.projection_schema == projection_schema,
                "previous release portable contract does not match incoming release"
            );
        }
        Ok(PortableReplicaCarryEvidence::from_envelope(
            &envelope, &bundle,
        ))
    }

    /// Synchronous local replica evidence rechecked under `auth_candidates`
    /// right before persisting a worker reservation. Avoids hashing retained
    /// Provider packages inline while still proving the sealed replica remains
    /// active, undecayed, unrevoked, and bound to the same contract and method.
    pub(super) fn portable_replica_local_carry_evidence(
        &self,
        provider_id: &str,
        generation: u64,
    ) -> Result<PortableReplicaCarryEvidence> {
        ensure!(
            !self.account_id.is_default() && generation > 0,
            "named portable session required"
        );
        ensure!(
            !crate::provider_account::native_only(provider_id)
                && !self.has_native_profile_generation(provider_id, generation)?,
            "native login generation cannot carry via portable replica"
        );
        crate::provider_account::portable_credentials_allowed(&self.account_id, provider_id)
            .map_err(anyhow::Error::msg)?;
        let envelope = self
            .latest_auth_envelope(provider_id)?
            .context("session Provider auth replica is missing")?;
        ensure!(
            envelope.auth_generation >= generation,
            "session Provider auth generation is ahead of the Machine replica"
        );
        ensure!(
            envelope.action == ProviderAuthAction::Apply,
            "session Provider auth replica has no credentials"
        );
        let plaintext = self.encryption.open(&envelope)?;
        let bundle: PortableCredentialBundle = serde_json::from_slice(&plaintext)
            .context("decoding Provider runtime credential bundle")?;
        if envelope.auth_generation > generation {
            let materialized = self
                .auth_provider_root(provider_id)
                .join("materialized/generations")
                .join(generation.to_string());
            let metadata = super::super::read_materialization_metadata(&materialized)
                .context("validating historical Provider auth materialization")?;
            ensure!(
                metadata.auth_generation == generation
                    && metadata.auth_contract_fingerprint == envelope.auth_contract_fingerprint,
                "Provider runtime projection has conflicting identity"
            );
        }
        Ok(PortableReplicaCarryEvidence::from_envelope(
            &envelope, &bundle,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::machine_protocol::{Platform, SealedProviderAuth};
    use crate::provider_account::ProviderAccountId;
    use base64::Engine as _;
    use chacha20poly1305::{
        Key, XChaCha20Poly1305, XNonce,
        aead::{Aead as _, KeyInit as _, Payload},
    };
    use std::collections::BTreeMap;
    use x25519_dalek::{PublicKey, StaticSecret};

    fn build_deepseek_package(version: &str) -> ProviderPackage {
        let mut source: cowboy_provider_sdk::StandardProviderSource = serde_json::from_str(
            include_str!("../../../../../plugins/claude-deepseek/provider.json"),
        )
        .unwrap();
        source.version = version.to_owned();
        cowboy_provider_sdk::build_package(source.compile().unwrap()).unwrap()
    }

    fn seal_envelope(
        scoped: &MachinePluginStore,
        package: &ProviderPackage,
        signer: &crate::machine_auth::MachineIdentity,
        auth_generation: u64,
        action: ProviderAuthAction,
        bundle: &PortableCredentialBundle,
    ) -> SealedProviderAuth {
        let recipient_bytes = base64::engine::general_purpose::STANDARD
            .decode(scoped.encryption_public_key())
            .unwrap();
        let recipient: [u8; 32] = recipient_bytes.try_into().unwrap();
        let ephemeral = StaticSecret::from([11_u8; 32]);
        let ephemeral_public = PublicKey::from(&ephemeral);
        let shared = ephemeral.diffie_hellman(&PublicKey::from(recipient));
        let key = super::super::super::derive_seal_key(shared.as_bytes());
        let nonce = [13_u8; 24];
        let mut envelope = SealedProviderAuth {
            envelope_schema: 2,
            account_id: scoped.account_id().clone(),
            provider_id: package.manifest.id.clone(),
            auth_generation,
            auth_contract_fingerprint: portable_contract::fingerprint(package).unwrap(),
            projection_schema: package.manifest.authentication.projection_schema.clone(),
            action,
            ephemeral_public_key: base64::engine::general_purpose::STANDARD
                .encode(ephemeral_public.as_bytes()),
            nonce: base64::engine::general_purpose::STANDARD.encode(nonce),
            ciphertext: String::new(),
            service_public_key: signer.public_key().to_owned(),
            signature: String::new(),
        };
        if envelope.action == ProviderAuthAction::Apply {
            let plaintext = serde_json::to_vec(bundle).unwrap();
            let ciphertext = XChaCha20Poly1305::new(Key::from_slice(&key))
                .encrypt(
                    XNonce::from_slice(&nonce),
                    Payload {
                        msg: &plaintext,
                        aad: &super::super::super::provider_auth_aad(&envelope),
                    },
                )
                .unwrap();
            envelope.ciphertext = base64::engine::general_purpose::STANDARD.encode(ciphertext);
        }
        envelope.signature = signer
            .sign_namespaced(
                crate::machine_auth::PROVIDER_AUTH_SIGNATURE_NAMESPACE,
                &envelope.proof(),
            )
            .unwrap();
        envelope
    }

    #[tokio::test]
    async fn portable_service_vault_account_carries_across_compatible_releases_and_rejects_mismatches()
     {
        let temp = tempfile::tempdir().unwrap();
        let store =
            MachinePluginStore::new(temp.path(), Platform::Linux, "x86_64".to_owned()).unwrap();
        let signer =
            crate::machine_auth::MachineIdentity::load_or_create(&temp.path().join("signer"))
                .unwrap();
        let account: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let scoped = store.for_account(&account).unwrap();

        let prev_pkg = build_deepseek_package("3.6.56");
        let next_pkg = build_deepseek_package("3.6.58");
        let mut changed_contract = build_deepseek_package("3.6.59");
        changed_contract.manifest.authentication.projection_schema = "changed-schema-v2".into();

        let bundle = PortableCredentialBundle {
            portable_schema: prev_pkg.manifest.authentication.portable_schema.clone(),
            method_id: "api-key".into(),
            values: BTreeMap::from([(
                "api_key".into(),
                base64::engine::general_purpose::STANDARD.encode("sk-portable"),
            )]),
        };
        let envelope = seal_envelope(
            &scoped,
            &prev_pkg,
            &signer,
            2,
            ProviderAuthAction::Apply,
            &bundle,
        );
        store.apply_auth(&envelope).await.unwrap();

        let retained = |_: &str, digest: &str| -> Result<ProviderPackage> {
            match digest {
                "sha256:old" => Ok(prev_pkg.clone()),
                "sha256:new" => Ok(next_pkg.clone()),
                "sha256:changed" => Ok(changed_contract.clone()),
                _ => anyhow::bail!("not installed"),
            }
        };
        let old = WorkerBinding {
            provider: "claude-deepseek".into(),
            version: "3.6.56".into(),
            digest: "sha256:old".into(),
            generation: 2,
        };
        let next = WorkerBinding {
            provider: "claude-deepseek".into(),
            version: "3.6.58".into(),
            digest: "sha256:new".into(),
            generation: 2,
        };
        let changed = WorkerBinding {
            provider: "claude-deepseek".into(),
            version: "3.6.59".into(),
            digest: "sha256:changed".into(),
            generation: 2,
        };

        // Compatible portable release carries cleanly.
        assert!(store.release_carries_with(&account, &old, &next, &retained));
        let local_before = scoped
            .portable_replica_local_carry_evidence("claude-deepseek", 2)
            .unwrap();
        let full_evidence = scoped
            .portable_replica_carry_evidence_with(&next_pkg, &old, 2, &retained)
            .unwrap();
        assert_eq!(local_before, full_evidence);

        // Changed contract/schema, mismatched auth generation, mismatched version,
        // or missing package MUST be rejected.
        assert!(!store.release_carries_with(&account, &old, &changed, &retained));
        let mut wrong_gen = next.clone();
        wrong_gen.generation = 3;
        assert!(!store.release_carries_with(&account, &old, &wrong_gen, &retained));
        let mut wrong_ver = next.clone();
        wrong_ver.version = "3.6.99".into();
        assert!(!store.release_carries_with(&account, &old, &wrong_ver, &retained));

        // A revoked/on-disk native profile generation directory at generation 2
        // MUST prevent carrying via a portable vault replica.
        let native_gen_dir = scoped
            .native_profile_root("claude-deepseek")
            .join("generations/2");
        fs::create_dir_all(&native_gen_dir).unwrap();
        assert!(!store.release_carries_with(&account, &old, &next, &retained));
        assert!(
            scoped
                .portable_replica_local_carry_evidence("claude-deepseek", 2)
                .is_err()
        );
        fs::remove_dir_all(&native_gen_dir).unwrap();
        assert!(store.release_carries_with(&account, &old, &next, &retained));

        // Revoking the portable Service-vault replica rejects both carry and
        // synchronous local recheck under auth_candidates.
        let revoke = seal_envelope(
            &scoped,
            &prev_pkg,
            &signer,
            3,
            ProviderAuthAction::Wipe,
            &bundle,
        );
        store.apply_auth(&revoke).await.unwrap();
        assert!(!store.release_carries_with(&account, &old, &next, &retained));
        assert!(
            scoped
                .portable_replica_local_carry_evidence("claude-deepseek", 2)
                .is_err()
        );
    }

    #[tokio::test]
    async fn portable_launch_rejects_carry_and_spawn_after_key_rotation() {
        // R2-H4: if portable credentials rotate after launch_context projected
        // the worker environment, carry verification and final atomic spawn
        // under auth_candidates MUST fail closed before invoking spawn_fn.
        let temp = tempfile::tempdir().unwrap();
        let store =
            MachinePluginStore::new(temp.path(), Platform::Linux, "x86_64".to_owned()).unwrap();
        let signer =
            crate::machine_auth::MachineIdentity::load_or_create(&temp.path().join("signer"))
                .unwrap();
        let account: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let scoped = store.for_account(&account).unwrap();

        let prev_pkg = build_deepseek_package("3.6.56");
        let next_pkg = build_deepseek_package("3.6.58");

        let bundle_1 = PortableCredentialBundle {
            portable_schema: prev_pkg.manifest.authentication.portable_schema.clone(),
            method_id: "api-key".into(),
            values: BTreeMap::from([(
                "api_key".into(),
                base64::engine::general_purpose::STANDARD.encode("sk-key-1"),
            )]),
        };
        let env_1 = seal_envelope(
            &scoped,
            &prev_pkg,
            &signer,
            2,
            ProviderAuthAction::Apply,
            &bundle_1,
        );
        store.apply_auth(&env_1).await.unwrap();
        let launch_ev_1 = PortableReplicaCarryEvidence::from_envelope(&env_1, &bundle_1);

        // Rotate credentials to sk-key-2 at generation 2 (new sealed envelope
        // signature while session auth_generation remains 2).
        let bundle_2 = PortableCredentialBundle {
            portable_schema: prev_pkg.manifest.authentication.portable_schema.clone(),
            method_id: "api-key".into(),
            values: BTreeMap::from([(
                "api_key".into(),
                base64::engine::general_purpose::STANDARD.encode("sk-key-2"),
            )]),
        };
        let env_2 = seal_envelope(
            &scoped,
            &next_pkg,
            &signer,
            2,
            ProviderAuthAction::Apply,
            &bundle_2,
        );
        assert_ne!(env_1.signature, env_2.signature);
        store.apply_auth(&env_2).await.unwrap();
        let launch_ev_2 = PortableReplicaCarryEvidence::from_envelope(&env_2, &bundle_2);

        let launch: crate::runtime_wire::StartSession = serde_json::from_value(serde_json::json!({
            "session_id": "sess-r2-h4",
            "provider": "claude-deepseek",
            "provider_account_id": account.as_str(),
            "provider_version": "3.6.58",
            "provider_generation_digest": "sha256:new",
            "provider_auth_generation": 2,
            "cwd": "/tmp",
            "generation": "worker"
        }))
        .unwrap();

        // Stale launch evidence (from env_1 before rotation) MUST fail closed
        // inside begin_and_spawn_contained_account_worker BEFORE spawn_fn runs.
        let mut spawn_called = false;
        let err = store
            .begin_and_spawn_contained_account_worker(
                &launch,
                None,
                None,
                Some(&launch_ev_1),
                |_| {
                    spawn_called = true;
                    Ok(())
                },
            )
            .unwrap_err();
        assert!(
            !spawn_called,
            "spawn_fn must never run on stale credentials"
        );
        assert!(
            err.to_string().contains("credentials changed"),
            "unexpected error: {err:#}"
        );

        // Matching launch evidence (env_2) succeeds and records portable_carry
        // on the durable WorkerExit receipt.
        let ((), launch_id) = store
            .begin_and_spawn_contained_account_worker(
                &launch,
                None,
                None,
                Some(&launch_ev_2),
                |_| {
                    spawn_called = true;
                    Ok(())
                },
            )
            .unwrap();
        assert!(spawn_called);
        let receipt = store.account_worker_exit("sess-r2-h4").unwrap().unwrap();
        assert_eq!(receipt.launch, launch_id);
        assert_eq!(receipt.portable_carry.as_ref(), Some(&launch_ev_2));
    }
}
