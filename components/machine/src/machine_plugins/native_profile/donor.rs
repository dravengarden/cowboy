//! Same-account native credential donor resolution and monotonic generation fencing.
//!
//! When an established named native session (for example Claude Code on login
//! generation 12) outlives its OAuth refresh token and the owner signs in again
//! with the same verified native account (generation 13), the Controller admits
//! generation 13 as the session's credential donor while keeping the session's
//! own `HOME` (`generations/12/home`) and conversation history intact.
//!
//! Credential files are never opened or copied here: every parent directory is
//! traversed with `O_NOFOLLOW`, every credential file is inspected via
//! `statat(..., SYMLINK_NOFOLLOW)`, and live donor identity is verified against
//! `identity.json` before binding `CredentialDirectory` environment variables.

use super::*;
use rustix::fs::{Mode, OFlags, fstat, open, openat};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

/// Verified snapshot of a Controller-admitted native credential donor collected
/// under `auth_candidates` and rechecked synchronously right before spawning
/// the worker and releasing its systemd launch gate.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeDonorCarryEvidence {
    pub(in crate::machine_plugins) provider: String,
    pub(in crate::machine_plugins) session_generation: u64,
    pub(in crate::machine_plugins) donor_generation: u64,
    pub(in crate::machine_plugins) contract: String,
    pub(in crate::machine_plugins) version: String,
    pub(in crate::machine_plugins) digest: String,
    pub(in crate::machine_plugins) method: String,
    pub(in crate::machine_plugins) identity: NativeIdentity,
    pub(in crate::machine_plugins) live_identity_recipe: cowboy_provider_sdk::NativeIdentityRecipe,
    pub(in crate::machine_plugins) credential_relative_paths: Vec<String>,
}

/// In-process native launch evidence held between worker spawn and systemd
/// launch-gate release so both exact-generation and donor-backed native workers
/// enforce the monotonic effective-generation fence without mutating schema-1
/// `WorkerExit` receipts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(in crate::machine_plugins) enum LaunchNativeEvidence {
    Exact { provider: String, generation: u64 },
    Donor(Box<NativeDonorCarryEvidence>),
}

fn verify_existing_private_parent_dir(
    home: &Path,
    relative_path: &str,
) -> Result<(PathBuf, rustix::fd::OwnedFd, std::ffi::OsString)> {
    let relative = Path::new(relative_path);
    let parts: Vec<_> = relative.components().collect();
    ensure!(
        parts.len() >= 2
            && parts
                .iter()
                .all(|part| matches!(part, Component::Normal(_))),
        "invalid native credential path"
    );
    let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let uid = rustix::process::geteuid().as_raw();
    let mut dir = open(home, flags, Mode::empty())
        .map_err(std::io::Error::from)
        .context("opening native donor home")?;
    let home_meta = fstat(&dir).context("inspecting native donor home")?;
    ensure!(
        home_meta.st_uid == uid && home_meta.st_mode.trailing_zeros() >= 6,
        "native donor home is not a private directory"
    );
    let mut parent_path = home.to_path_buf();
    for part in &parts[..parts.len() - 1] {
        parent_path.push(part);
        dir = match openat(&dir, part.as_os_str(), flags, Mode::empty()) {
            Ok(next) => next,
            Err(error) if error == rustix::io::Errno::NOENT => {
                anyhow::bail!(
                    "{}: native credential donor directory is missing",
                    crate::provider_behavior::PROVIDER_AUTH_REQUIRED_PREFIX
                );
            }
            Err(error) => {
                return Err(std::io::Error::from(error))
                    .context("opening native credential donor directory");
            }
        };
        let meta = fstat(&dir).context("inspecting native credential donor directory")?;
        ensure!(
            meta.st_uid == uid,
            "native credential donor directory owner mismatch"
        );
        if meta.st_mode.trailing_zeros() < 6 {
            rustix::fs::fchmod(&dir, Mode::RWXU)
                .map_err(std::io::Error::from)
                .context("tightening native credential donor directory permissions")?;
        }
    }
    let file_name = parts.last().unwrap().as_os_str().to_os_string();
    Ok((parent_path, dir, file_name))
}

fn verify_donor_credential_in_dir(
    dir: &rustix::fd::OwnedFd,
    file_name: &std::ffi::OsStr,
) -> Result<()> {
    let metadata = match rustix::fs::statat(dir, file_name, rustix::fs::AtFlags::SYMLINK_NOFOLLOW) {
        Ok(metadata) => metadata,
        Err(error) if error == rustix::io::Errno::NOENT => {
            anyhow::bail!(
                "{}: native credential donor is missing its credential file",
                crate::provider_behavior::PROVIDER_AUTH_REQUIRED_PREFIX
            );
        }
        Err(error) => {
            return Err(std::io::Error::from(error)).context("inspecting native credential file");
        }
    };
    ensure!(
        rustix::fs::FileType::from_raw_mode(metadata.st_mode) == rustix::fs::FileType::RegularFile
            && metadata.st_nlink == 1
            && metadata.st_uid == rustix::process::geteuid().as_raw(),
        "native credential is not a private regular file"
    );
    Ok(())
}

fn verify_donor_credential_files(
    donor_home: &Path,
    credential_relative_paths: &[String],
) -> Result<()> {
    for relative_path in credential_relative_paths {
        let (_, dir, file_name) = verify_existing_private_parent_dir(donor_home, relative_path)?;
        verify_donor_credential_in_dir(&dir, &file_name)?;
    }
    Ok(())
}

pub(in crate::machine_plugins) fn package_supports_native_donor(package: &ProviderPackage) -> bool {
    !uses_persistent_account_home(&package.manifest.id, false)
        && ensure_package_supports_native_donor(package).is_ok()
}

fn ensure_package_supports_native_donor(package: &ProviderPackage) -> Result<()> {
    ensure!(
        !account_sandbox::sandboxed(package),
        "account-sandbox Providers do not use native credential donors"
    );
    let auth = &package.manifest.authentication;
    ensure!(
        auth.required && !auth.credential_files.is_empty(),
        "Provider does not declare native credential files for donor binding"
    );
    for credential in &auth.credential_files {
        let bound = package.manifest.runtime.environment.values().any(|value| {
            matches!(
                value,
                cowboy_provider_sdk::RuntimeValue::Binding(
                    cowboy_provider_sdk::RuntimeBinding::CredentialDirectory {
                        bundle_key,
                        ..
                    }
                ) if bundle_key == &credential.bundle_key
            )
        });
        ensure!(
            bound,
            "Provider runtime does not bind every credential file via CredentialDirectory"
        );
    }
    Ok(())
}

fn collect_donor_credential_directories(
    donor_home: &Path,
    credential_files: &[cowboy_provider_sdk::CredentialFile],
) -> Result<(BTreeMap<String, String>, Vec<String>)> {
    let mut directories = BTreeMap::new();
    let mut credential_relative_paths = Vec::with_capacity(credential_files.len());
    for credential in credential_files {
        let (parent_dir, dir, file_name) =
            verify_existing_private_parent_dir(donor_home, &credential.relative_path)?;
        verify_donor_credential_in_dir(&dir, &file_name)?;
        directories.insert(
            credential.bundle_key.clone(),
            parent_dir.to_string_lossy().into_owned(),
        );
        credential_relative_paths.push(credential.relative_path.clone());
    }
    credential_relative_paths.sort();
    credential_relative_paths.dedup();
    Ok((directories, credential_relative_paths))
}

impl MachinePluginStore {
    /// Return `true` when any strictly newer completed, identity-verified,
    /// same-account, non-revoked, non-logged-out native login generation exists
    /// on disk for this named account and Provider. Caller holds
    /// `self.auth_candidates.lock()`.
    pub(in crate::machine_plugins) fn has_newer_active_native_generation_locked(
        &self,
        provider: &str,
        effective_generation: u64,
    ) -> Result<bool> {
        if self.account_id.is_default() {
            return Ok(false);
        }
        validate_plugin_id(provider)?;
        let root = self.native_profile_root(provider);
        ensure_no_revocation(&root)?;
        let bound: Option<NativeIdentity> =
            match native_identity::read_login_file(&root, "identity.json", 4096) {
                Ok(bytes) => Some(serde_json::from_slice(&bytes)?),
                Err(error)
                    if error.chain().any(|cause| {
                        cause
                            .downcast_ref::<std::io::Error>()
                            .is_some_and(|io| io.kind() == std::io::ErrorKind::NotFound)
                    }) =>
                {
                    None
                }
                Err(error) => return Err(error),
            };
        let generations = root.join("generations");
        match fs::symlink_metadata(&generations) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            result => ensure!(result?.is_dir(), "invalid native generations"),
        }
        for entry in fs::read_dir(&generations)? {
            let name = entry?.file_name().to_string_lossy().into_owned();
            let id = name.parse::<u64>().context("invalid native generation")?;
            ensure!(
                id > 0 && id.to_string() == name,
                "invalid native generation"
            );
            if id <= effective_generation {
                continue;
            }
            let (_, profile) = self.read_native_profile_for_cleanup(provider, id)?;
            let identity_verified = profile.identity.is_some()
                && bound
                    .as_ref()
                    .is_none_or(|expected| profile.identity.as_ref() == Some(expected));
            if profile.leader_exited
                && profile.process_tree_exited
                && profile.login_succeeded
                && identity_verified
                && !profile.revoked
                && profile.logout.is_none()
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Resolve and verify a Controller-admitted native credential donor
    /// (`donor_generation > session_generation`) for an older session home.
    /// Caller holds `self.auth_candidates.lock()`.
    pub(in crate::machine_plugins) fn resolve_native_donor_credentials_locked(
        &self,
        package: &ProviderPackage,
        session_generation: u64,
        donor_generation: u64,
    ) -> Result<(BTreeMap<String, String>, NativeDonorCarryEvidence)> {
        self.resolve_native_donor_credentials_with_locked(
            package,
            session_generation,
            donor_generation,
            &|provider, digest| {
                self.package_for_generation(provider, digest)
                    .map(|(package, _)| package)
            },
        )
    }

    pub(in crate::machine_plugins) fn resolve_native_donor_credentials_with_locked(
        &self,
        package: &ProviderPackage,
        session_generation: u64,
        donor_generation: u64,
        retained: &dyn Fn(&str, &str) -> Result<ProviderPackage>,
    ) -> Result<(BTreeMap<String, String>, NativeDonorCarryEvidence)> {
        ensure!(
            donor_generation > session_generation,
            "native credential donor generation must be newer than session generation"
        );
        ensure_package_supports_native_donor(package)?;
        let auth = &package.manifest.authentication;
        let provider = &package.manifest.id;
        let (_, session_profile) =
            self.read_native_profile_with(package, session_generation, retained)?;
        ensure!(
            !session_profile.account_sandbox
                && !uses_persistent_account_home(provider, session_profile.account_sandbox),
            "session native profile does not support credential donor binding"
        );
        ensure!(
            session_profile.leader_exited
                && session_profile.process_tree_exited
                && session_profile.login_succeeded,
            "session native login success is unconfirmed"
        );
        ensure!(
            !self.has_newer_active_native_generation_locked(provider, donor_generation)?,
            "a newer native sign-in supersedes this credential donor"
        );
        let (donor_directory, donor_profile) =
            self.read_native_profile_with(package, donor_generation, retained)?;
        ensure!(
            !donor_profile.account_sandbox
                && !uses_persistent_account_home(provider, donor_profile.account_sandbox),
            "donor native profile does not support credential donor binding"
        );
        ensure!(
            donor_profile.leader_exited
                && donor_profile.process_tree_exited
                && donor_profile.login_succeeded,
            "native credential donor login success is unconfirmed"
        );
        ensure!(
            donor_profile.method == session_profile.method,
            "native credential donor login method mismatch"
        );
        let root = self.native_profile_root(provider);
        let bound: NativeIdentity = serde_json::from_slice(&native_identity::read_login_file(
            &root,
            "identity.json",
            4096,
        )?)?;
        ensure!(
            session_profile.identity.as_ref() == Some(&bound)
                && donor_profile.identity.as_ref() == Some(&bound),
            "native credential donor identity mismatch"
        );
        let donor_home = profile_home_path(
            &root,
            &donor_directory,
            provider,
            donor_profile.account_sandbox,
        );
        Self::native_home_evidence(donor_profile.account_sandbox, &donor_home)?;
        let auth_method = auth
            .methods
            .iter()
            .find(|candidate| candidate.id == donor_profile.method)
            .context("native credential donor login method unavailable")?;
        let live_identity_recipe = auth_method
            .native_identity
            .clone()
            .context("native identity verification unavailable")?;
        let live_identity =
            native_identity::read_live(&donor_home, &live_identity_recipe, &self.account_id)?;
        ensure!(
            live_identity == bound,
            "native credential donor live identity mismatch"
        );
        let (directories, credential_relative_paths) =
            collect_donor_credential_directories(&donor_home, &auth.credential_files)?;
        Ok((
            directories,
            NativeDonorCarryEvidence {
                provider: provider.clone(),
                session_generation,
                donor_generation,
                contract: donor_profile.contract,
                version: donor_profile.version,
                digest: donor_profile.digest,
                method: donor_profile.method,
                identity: bound,
                live_identity_recipe,
                credential_relative_paths,
            },
        ))
    }

    /// Revalidate a captured native credential donor synchronously under
    /// `self.auth_candidates.lock()` right before worker spawn and systemd
    /// launch-gate token release, without re-hashing retained Provider packages.
    pub(in crate::machine_plugins) fn verify_native_donor_local_carry_evidence(
        &self,
        expected: &NativeDonorCarryEvidence,
    ) -> Result<()> {
        self.ensure_account_not_fenced(&expected.provider)?;
        ensure!(
            !self.has_newer_active_native_generation_locked(
                &expected.provider,
                expected.donor_generation,
            )?,
            "a newer native sign-in supersedes this credential donor"
        );
        let (donor_directory, donor_profile) =
            self.read_native_profile_metadata(&expected.provider, expected.donor_generation)?;
        ensure!(
            donor_profile.leader_exited
                && donor_profile.process_tree_exited
                && donor_profile.login_succeeded
                && !donor_profile.account_sandbox
                && donor_profile.contract == expected.contract
                && donor_profile.version == expected.version
                && donor_profile.digest == expected.digest
                && donor_profile.method == expected.method
                && donor_profile.identity.as_ref() == Some(&expected.identity),
            "native credential donor changed before worker launch"
        );
        let root = self.native_profile_root(&expected.provider);
        let bound: NativeIdentity = serde_json::from_slice(&native_identity::read_login_file(
            &root,
            "identity.json",
            4096,
        )?)?;
        ensure!(
            bound == expected.identity,
            "native credential donor identity changed before worker launch"
        );
        let donor_home = profile_home_path(&root, &donor_directory, &expected.provider, false);
        Self::native_home_evidence(false, &donor_home)?;
        let live_identity = native_identity::read_live(
            &donor_home,
            &expected.live_identity_recipe,
            &self.account_id,
        )?;
        ensure!(
            live_identity == expected.identity,
            "native credential donor live identity changed before worker launch"
        );
        verify_donor_credential_files(&donor_home, &expected.credential_relative_paths)?;
        Ok(())
    }

    pub(in crate::machine_plugins) fn verify_native_donor_admitted_with(
        &self,
        package: &ProviderPackage,
        session_generation: u64,
        donor_generation: u64,
        retained: &dyn Fn(&str, &str) -> Result<ProviderPackage>,
    ) -> Result<()> {
        let _guard = self.auth_candidates.lock();
        self.ensure_account_not_fenced(&package.manifest.id)?;
        let _ = self.resolve_native_donor_credentials_with_locked(
            package,
            session_generation,
            donor_generation,
            retained,
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::machine_plugins::launch_context::CredentialHomePolicy;
    use std::os::unix::fs::{PermissionsExt as _, symlink};

    fn seed_claude_generation(
        store: &MachinePluginStore,
        package: &ProviderPackage,
        generation: u64,
        account_uuid: &str,
        org_uuid: &str,
        write_credential: bool,
    ) -> PathBuf {
        let method = package
            .manifest
            .authentication
            .methods
            .iter()
            .find(|m| m.native_identity.is_some())
            .expect("claude-code method with native_identity");
        let authority = match method.native_identity.as_ref().unwrap() {
            cowboy_provider_sdk::NativeIdentityRecipe::FreshLoginJsonV1 { authority, .. }
            | cowboy_provider_sdk::NativeIdentityRecipe::OwnerDeclaredV1 { authority } => {
                authority.clone()
            }
        };
        let identity = NativeIdentity {
            authority,
            subject: account_uuid.into(),
            tenant: Some(org_uuid.into()),
        };
        let root = store.native_profile_root("claude-code");
        let directory = root.join("generations").join(generation.to_string());
        let home = directory.join("home");
        fs::create_dir_all(home.join(".claude")).unwrap();
        fs::set_permissions(&home, fs::Permissions::from_mode(0o700)).unwrap();
        fs::set_permissions(home.join(".claude"), fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(
            home.join(".claude.json"),
            serde_json::json!({
                "oauthAccount": {
                    "accountUuid": account_uuid,
                    "organizationUuid": org_uuid,
                }
            })
            .to_string(),
        )
        .unwrap();
        if write_credential {
            fs::write(home.join(".claude/.credentials.json"), b"{}").unwrap();
        }
        if !root.join("identity.json").exists() {
            fs::write(
                root.join("identity.json"),
                serde_json::to_vec(&identity).unwrap(),
            )
            .unwrap();
        }
        let profile = Profile {
            schema: 1,
            account: store.account_id.clone(),
            provider: "claude-code".into(),
            generation,
            request: format!("login-{generation}"),
            contract: package
                .manifest
                .compatibility
                .auth_contract_fingerprint
                .clone(),
            method: method.id.clone(),
            version: package.manifest.version.clone(),
            digest: "fixture".into(),
            identity: Some(identity),
            revoked: false,
            leader_exited: true,
            process_tree_exited: true,
            login_succeeded: true,
            logout: None,
            process: None,
            account_sandbox: false,
        };
        fs::write(
            directory.join("profile.json"),
            serde_json::to_vec(&profile).unwrap(),
        )
        .unwrap();
        home
    }

    fn assert_sidecar_and_monotonic_fence(
        store: &MachinePluginStore,
        scoped: &MachinePluginStore,
        account: &crate::provider_account::ProviderAccountId,
        package: &ProviderPackage,
        donor_ev: &NativeDonorCarryEvidence,
    ) {
        let launch: crate::runtime_wire::StartSession = serde_json::from_value(serde_json::json!({
            "session_id": "sess-donor-1",
            "provider": "claude-code",
            "provider_account_id": account.as_str(),
            "provider_version": package.manifest.version,
            "provider_generation_digest": "fixture",
            "provider_auth_generation": 12,
            "provider_credential_auth_generation": 13,
            "cwd": "/tmp",
            "generation": "worker"
        }))
        .unwrap();
        let ((), launch_id) = store
            .begin_and_spawn_contained_account_worker(
                &launch,
                None,
                None,
                None,
                Some(donor_ev),
                |_| Ok(()),
            )
            .unwrap();
        let raw_exit = fs::read_to_string(store.worker_exit_root().join(
            crate::machine_plugins::account_stop::marker_name_for_test("sess-donor-1"),
        ))
        .unwrap();
        assert!(
            !raw_exit.contains("credential_generation"),
            "schema-1 WorkerExit must remain predecessor-compatible: {raw_exit}"
        );
        let _home_14 = seed_claude_generation(scoped, package, 14, "acct-1", "org-1", true);
        let stale_err = {
            let _guard = scoped.auth_candidates.lock();
            scoped
                .verify_native_donor_local_carry_evidence(donor_ev)
                .unwrap_err()
        };
        assert!(
            stale_err.to_string().contains("supersedes"),
            "unexpected error: {stale_err:#}"
        );
        store
            .record_account_worker_exit_current("sess-donor-1", account, launch_id)
            .unwrap();
    }

    #[test]
    fn donor_launch_binds_newer_credentials_keeps_session_home_and_fences_superseded_exact_worker()
    {
        let temp = tempfile::tempdir().unwrap();
        let store = MachinePluginStore::new(
            temp.path(),
            crate::machine_protocol::Platform::Linux,
            "x86_64".into(),
        )
        .unwrap();
        let account: crate::provider_account::ProviderAccountId =
            uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let scoped = store.for_account(&account).unwrap();
        let package = super::super::tests::package();
        let home_12 = seed_claude_generation(&scoped, &package, 12, "acct-1", "org-1", true);
        let home_13 = seed_claude_generation(&scoped, &package, 13, "acct-1", "org-1", true);

        let err = scoped
            .launch_account_with_environment(
                &package,
                Some(12),
                "fixture",
                None,
                CredentialHomePolicy::ExactGenerationWorker,
            )
            .unwrap_err();
        assert!(err.to_string().contains("supersedes"), "{err:#}");

        let (host_home, _, host_donor, host_env) = scoped
            .launch_account_with_environment(
                &package,
                Some(12),
                "fixture",
                None,
                CredentialHomePolicy::ExactGenerationHost,
            )
            .unwrap();
        assert_eq!(host_home.as_deref(), Some(home_12.as_path()));
        assert!(host_donor.is_none());
        assert_eq!(
            host_env
                .get("CLAUDE_SECURESTORAGE_CONFIG_DIR")
                .map(String::as_str),
            Some(home_12.join(".claude").to_string_lossy().as_ref())
        );

        let (worker_home, _, donor_ev, worker_env) = scoped
            .launch_account_with_environment(
                &package,
                Some(12),
                "fixture",
                None,
                CredentialHomePolicy::AdmittedNativeDonor(13),
            )
            .unwrap();
        assert_eq!(worker_home.as_deref(), Some(home_12.as_path()));
        let donor_ev = donor_ev.expect("donor evidence captured");
        assert_eq!(donor_ev.session_generation, 12);
        assert_eq!(donor_ev.donor_generation, 13);
        assert_eq!(
            worker_env
                .get("CLAUDE_SECURESTORAGE_CONFIG_DIR")
                .map(String::as_str),
            Some(home_13.join(".claude").to_string_lossy().as_ref())
        );
        assert_sidecar_and_monotonic_fence(&store, &scoped, &account, &package, &donor_ev);
    }

    #[test]
    fn donor_fails_closed_on_missing_fifo_symlink_or_live_identity_mismatch_without_fallback() {
        let temp = tempfile::tempdir().unwrap();
        let store = MachinePluginStore::new(
            temp.path(),
            crate::machine_protocol::Platform::Linux,
            "x86_64".into(),
        )
        .unwrap();
        let account: crate::provider_account::ProviderAccountId =
            uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let scoped = store.for_account(&account).unwrap();
        let package = super::super::tests::package();
        let _home_12 = seed_claude_generation(&scoped, &package, 12, "acct-1", "org-1", true);
        let home_13 = seed_claude_generation(&scoped, &package, 13, "acct-1", "org-1", false);

        // 1. Missing credential file -> classified as PROVIDER_AUTH_REQUIRED_PREFIX, never falls back to gen 12.
        let missing_err = scoped
            .launch_account_with_environment(
                &package,
                Some(12),
                "fixture",
                None,
                CredentialHomePolicy::AdmittedNativeDonor(13),
            )
            .unwrap_err();
        assert!(
            missing_err
                .to_string()
                .contains(crate::provider_behavior::PROVIDER_AUTH_REQUIRED_PREFIX),
            "expected auth-required classification, got: {missing_err:#}"
        );

        // 2. Symlinked credential file -> hard failure (NOT auth-required).
        let decoy = temp.path().join("decoy.json");
        fs::write(&decoy, b"{}").unwrap();
        symlink(&decoy, home_13.join(".claude/.credentials.json")).unwrap();
        let link_err = scoped
            .launch_account_with_environment(
                &package,
                Some(12),
                "fixture",
                None,
                CredentialHomePolicy::AdmittedNativeDonor(13),
            )
            .unwrap_err();
        assert!(
            !link_err
                .to_string()
                .contains(crate::provider_behavior::PROVIDER_AUTH_REQUIRED_PREFIX),
            "symlink must fail closed, not auth-required: {link_err:#}"
        );
        fs::remove_file(home_13.join(".claude/.credentials.json")).unwrap();

        // 3. FIFO credential file -> rejected via statat without blocking/opening!
        let fifo_path = home_13.join(".claude/.credentials.json");
        let status = std::process::Command::new("mkfifo")
            .arg(&fifo_path)
            .status()
            .unwrap();
        assert!(status.success());
        let fifo_err = scoped
            .launch_account_with_environment(
                &package,
                Some(12),
                "fixture",
                None,
                CredentialHomePolicy::AdmittedNativeDonor(13),
            )
            .unwrap_err();
        assert!(
            fifo_err.to_string().contains("regular file"),
            "FIFO must fail closed without blocking: {fifo_err:#}"
        );
        fs::remove_file(&fifo_path).unwrap();

        // 4. Live identity mismatch in donor .claude.json -> fails closed.
        fs::write(&fifo_path, b"{}").unwrap();
        fs::write(
            home_13.join(".claude.json"),
            serde_json::json!({
                "oauthAccount": {
                    "accountUuid": "other-account",
                    "organizationUuid": "org-1",
                }
            })
            .to_string(),
        )
        .unwrap();
        let identity_err = scoped
            .launch_account_with_environment(
                &package,
                Some(12),
                "fixture",
                None,
                CredentialHomePolicy::AdmittedNativeDonor(13),
            )
            .unwrap_err();
        assert!(
            identity_err.to_string().contains("live identity mismatch"),
            "unexpected error: {identity_err:#}"
        );
    }
}
