//! The resolved launch inputs of one Provider package for a worker.
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{Context as _, Result};

use super::{
    MachinePluginStore, ProviderPackage, account_sandbox, ensure_within,
    set_directory_chain_permissions,
};

#[derive(Debug, Clone)]
pub struct ProviderLaunchContext {
    pub package_path: PathBuf,
    pub command: String,
    pub version: String,
    pub behavior: cowboy_provider_sdk::ProviderBehaviorContract,
    pub environment: BTreeMap<String, String>,
    pub remove_environment: BTreeSet<String>,
    pub remove_environment_prefixes: BTreeSet<String>,
    pub home: Option<PathBuf>,
    pub execution_jsonrpc: bool,
    pub mcp_bindings: bool,
    pub network: Option<cowboy_provider_sdk::RuntimeNetworkPolicy>,
    /// Managed profiles in this signed package that require the worker to bind
    /// `managed_session_id` in the sandbox execution descriptor.
    pub managed_continue_profiles: BTreeSet<cowboy_provider_sdk::ManagedRuntimeProfile>,
    /// Exact portable Service-vault replica evidence that supplied the
    /// credentials projected into this launch's environment/home.
    pub portable_auth_evidence: Option<super::account_stop::PortableReplicaCarryEvidence>,
}

pub(super) type LaunchAccountEnv = (
    Option<PathBuf>,
    Option<super::account_stop::PortableReplicaCarryEvidence>,
    BTreeMap<String, String>,
);

impl MachinePluginStore {
    /// The account a launch runs on: the daemon launch of an account-sandboxed
    /// Provider, or else the authenticated home of a Provider that requires one.
    #[cfg(test)]
    pub(super) fn prepare_launch_auth_home(
        &self,
        provider_id: &str,
        package: &ProviderPackage,
        generation: u64,
        generation_digest: &str,
    ) -> Result<PathBuf> {
        self.prepare_launch_auth_home_admitted(
            provider_id,
            package,
            generation,
            generation_digest,
            None,
        )
        .map(|(home, _)| home)
    }

    pub(super) fn launch_account_with_environment(
        &self,
        package: &ProviderPackage,
        auth_generation: Option<u64>,
        generation_digest: &str,
        admission: Option<&super::native_usage::HostAdmission>,
    ) -> Result<LaunchAccountEnv> {
        // Serialize portable replica reads + environment.json projection against
        // concurrent `apply_scoped_auth_blocking` so the captured evidence
        // matches the exact credentials read into the launch environment.
        let _auth_guard = self.auth_candidates.lock();
        let (home, portable_evidence) =
            self.launch_account(package, auth_generation, generation_digest, admission)?;
        let mut environment = BTreeMap::new();
        if let Some(current) = home.as_ref().and_then(|home| home.parent()) {
            let env_path = current.join("environment.json");
            if env_path.is_file() {
                let projected: BTreeMap<String, String> =
                    serde_json::from_slice(&fs::read(&env_path)?)?;
                environment.extend(projected);
            }
        }
        Ok((home, portable_evidence, environment))
    }

    pub(super) fn launch_account(
        &self,
        package: &ProviderPackage,
        auth_generation: Option<u64>,
        generation_digest: &str,
        admission: Option<&super::native_usage::HostAdmission>,
    ) -> Result<(
        Option<PathBuf>,
        Option<super::account_stop::PortableReplicaCarryEvidence>,
    )> {
        if let Some(detail) = Self::account_sandbox_unavailable(package) {
            anyhow::bail!("{detail}");
        }
        self.ensure_account_not_fenced(&package.manifest.id)?;
        if !package.manifest.authentication.required {
            return Ok((None, None));
        }
        let generation = auth_generation.context("session has no Provider auth generation")?;
        let (home, portable_evidence) = self.prepare_launch_auth_home_admitted(
            &package.manifest.id,
            package,
            generation,
            generation_digest,
            admission,
        )?;
        Ok((Some(home), portable_evidence))
    }

    pub(super) fn apply_credential_directory_environment(
        &self,
        package: &ProviderPackage,
        auth_generation: Option<u64>,
        home: Option<&Path>,
        admission: Option<&super::native_usage::HostAdmission>,
        environment: &mut BTreeMap<String, String>,
    ) -> Result<()> {
        // One credential source is shared by every auth-generation runtime
        // home. Bind its directory so a Provider CLI locks and re-reads
        // rotations there instead of inside its private generation home.
        let native =
            auth_generation.is_some_and(|generation| self.native_session(package, generation));
        let credential_directories =
            self.credential_directories(package, native.then_some(home).flatten(), admission)?;
        if !credential_directories.is_empty() {
            environment.insert(
                crate::provider_behavior::CREDENTIAL_DIRECTORIES_ENV.to_owned(),
                serde_json::to_string(&credential_directories)?,
            );
            // Plugin hosts (usage collectors) run the same authenticated CLI
            // without the Provider runtime's value resolution, so resolve the
            // Plugin's declared variables for them here too.
            for (name, value) in &package.manifest.runtime.environment {
                let cowboy_provider_sdk::RuntimeValue::Binding(
                    cowboy_provider_sdk::RuntimeBinding::CredentialDirectory {
                        bundle_key,
                        prefix,
                        suffix,
                    },
                ) = value
                else {
                    continue;
                };
                let directory = credential_directories
                    .get(bundle_key)
                    .context("Provider credential directory binding is unavailable")?;
                environment.insert(name.clone(), format!("{prefix}{directory}{suffix}"));
            }
        }
        Ok(())
    }

    /// Directory of each projected credential file in the one runtime
    /// projection that owns the credential bytes. Historical generations link
    /// their copies to it, so this is the single directory a Provider CLI may
    /// use to serialize its own token refresh across live sessions.
    pub(super) fn credential_directories(
        &self,
        package: &ProviderPackage,
        native_home: Option<&Path>,
        admission: Option<&super::native_usage::HostAdmission>,
    ) -> Result<BTreeMap<String, String>> {
        let auth = &package.manifest.authentication;
        // A sandboxed Provider's credentials live only in the daemon.
        if !auth.required || auth.credential_files.is_empty() || account_sandbox::sandboxed(package)
        {
            return Ok(BTreeMap::new());
        }
        if let Some(native_home) = native_home {
            return Self::native_credential_directories(package, native_home);
        }
        let Some(canonical) = self.canonical_runtime_projection(package)? else {
            return Ok(BTreeMap::new());
        };
        let home = canonical.join("home");
        let mut directories = BTreeMap::new();
        for credential in &auth.credential_files {
            let path = home.join(&credential.relative_path);
            ensure_within(&home, &path)?;
            let directory = path
                .parent()
                .context("projected credential has no directory")?;
            if let Some(admission) = admission {
                admission.remaining()?;
            }
            fs::create_dir_all(directory)?;
            set_directory_chain_permissions(&home, directory)?;
            directories.insert(
                credential.bundle_key.clone(),
                directory.to_string_lossy().into_owned(),
            );
        }
        Ok(directories)
    }
}

/// Managed profiles in `runtime` whose signed launch arguments declare
/// `--cowboy-managed-continue=v1`, requiring the worker to bind
/// `managed_session_id` in the account-sandbox execution descriptor.
pub(super) fn managed_continue_profiles(
    package: &ProviderPackage,
) -> BTreeSet<cowboy_provider_sdk::ManagedRuntimeProfile> {
    [
        cowboy_provider_sdk::ManagedRuntimeProfile::ReadOnlyV1,
        cowboy_provider_sdk::ManagedRuntimeProfile::ImageV1,
    ]
    .into_iter()
    .filter(|profile| {
        package
            .manifest
            .runtime
            .launch_arguments(Some(*profile))
            .is_ok_and(|args| {
                args.iter().any(|arg| {
                    matches!(
                        arg,
                        cowboy_provider_sdk::RuntimeValue::Literal(flag)
                            if flag == "--cowboy-managed-continue=v1"
                    )
                })
            })
    })
    .collect()
}
