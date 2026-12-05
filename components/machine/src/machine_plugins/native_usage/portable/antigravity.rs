//! Use Antigravity's existing direct, IPv4-only usage execution and cleanup
//! for a portable account. Reads never launch agy; explicit idle renewal
//! alone runs the native collector in the writable runtime projection.
use super::*;
use crate::machine_protocol::portable_usage::antigravity_portable_host;
use serde_json::Value;

struct Admission<'a> {
    request: &'a PortableUsageRequest,
    host: &'a HostAdmission,
}

impl DirectUsageAdmission for Admission<'_> {
    fn account_id(&self) -> &ProviderAccountId {
        &self.request.account_id
    }
    fn provider_id(&self) -> &str {
        &self.request.plugin_id
    }
    fn remaining(&self) -> Result<Duration> {
        self.host.remaining()
    }
}

struct Prepared {
    command: PathBuf,
    args: Vec<String>,
    home: PathBuf,
    private: Option<PrivateHome>,
    revision: Option<crate::machine_protocol::installation_revision::InstallationRevision>,
    network: Option<cowboy_provider_sdk::RuntimeNetworkPolicy>,
}

impl MachinePluginStore {
    fn prepare_antigravity_portable(
        &self,
        request: &PortableUsageRequest,
        admission: &HostAdmission,
        renew: bool,
    ) -> Result<Prepared> {
        let provider = &request.plugin_id;
        ensure!(
            provider == "antigravity"
                && self.account_id == request.account_id
                && request.sidecars.is_empty(),
            "portable_usage_account_required"
        );
        self.ensure_account_not_fenced(provider)?;
        self.operations.ensure_unfenced(provider)?;
        let (package, digest) = self
            .active_package(provider)?
            .context("portable_usage_collector_unavailable")?;
        ensure!(
            package.manifest.version == request.plugin_version
                && digest == request.generation_digest
                && package.manifest.runtime.network
                    == Some(cowboy_provider_sdk::RuntimeNetworkPolicy::Ipv4OnlyV1)
                && self
                    .latest_auth_envelope(provider)?
                    .is_some_and(
                        |envelope| envelope.auth_generation == request.auth_generation
                            && envelope.action == ProviderAuthAction::Apply
                    ),
            "portable_usage_replica_pending"
        );
        let (plugin, release, content) = self.verified_plugin_generation(provider, &digest)?;
        let host = verified_plugin_host_bundle(&plugin, &release, &content)?
            .context("portable_usage_collector_unavailable")?;
        let spec = PluginHostSpec::from_json(host.files["host.json"].as_bytes())?;
        ensure!(
            antigravity_portable_host(provider, &spec),
            "portable_usage_refresh_unsupported"
        );
        let (_, package_path) = self.package_for_generation(provider, &digest)?;
        let revision = self.operations.installations.revision(provider, &digest)?;
        admission.remaining()?;
        let (command, args, home, private) = if renew {
            let (home, evidence) = self.prepare_launch_auth_home_admitted(
                provider,
                &package,
                request.auth_generation,
                &digest,
                Some(admission),
            )?;
            ensure!(evidence.is_some(), "portable_usage_replica_pending");
            let command = runtime_command(&package_path, "agy-proxy")?;
            (command, vec!["--cowboy-usage".into()], home, None)
        } else {
            let (node, script) =
                crate::machine_plugins::auth_refresh::antigravity_probe_command(&package_path)?;
            let version = package
                .manifest
                .runtime
                .dependencies
                .iter()
                .find(|d| d.id == "google-antigravity-cli")
                .context("portable_usage_collector_unavailable")?
                .version
                .clone();
            let (private, _) = self
                .private_credential_home_admitted(
                    provider,
                    request.auth_generation,
                    Some(admission),
                )?
                .context("portable_usage_replica_pending")?;
            let home = private.path().join("home");
            (
                node,
                vec![
                    script.to_string_lossy().into_owned(),
                    "--cowboy-portable-usage".into(),
                    version,
                ],
                home,
                Some(private),
            )
        };
        Ok(Prepared {
            command,
            args,
            home,
            private,
            revision,
            network: package.manifest.runtime.network,
        })
    }

    pub(super) async fn collect_antigravity_portable(
        &self,
        request: &PortableUsageRequest,
        admission: &HostAdmission,
        guard: &tokio::sync::OwnedMutexGuard<()>,
        renew: bool,
    ) -> Result<Value> {
        let invocation = Admission {
            request,
            host: admission,
        };
        let cancel_tx = self.native_observations.cancel_channel(&request.account_id);
        let cancel_rx = cancel_tx.subscribe();
        let mut lifecycle = Some(
            tokio::time::timeout(admission.remaining()?, self.lock_lifecycle_owned())
                .await
                .context("portable_usage_busy")?,
        );
        let store = self.clone();
        let input = request.clone();
        let admitted = admission.clone();
        let prepared = Self::run_with_lifecycle(
            &mut lifecycle,
            "portable_usage_collector_unavailable",
            move || store.prepare_antigravity_portable(&input, &admitted, renew),
        )
        .await?;
        // Keep the account guard and the installation lock through the
        // complete bounded operation. This also fences native logout and
        // avoids a new install or replica apply overlapping a renewal.
        let result = self
            .collect_named_native_usage(
                &invocation,
                &prepared.command,
                &prepared.args,
                &prepared.home,
                prepared.network,
                guard,
                &mut lifecycle,
                false,
                cancel_tx,
                cancel_rx,
            )
            .await;
        if let Some(private) = prepared.private {
            private
                .remove()
                .context("portable_usage_collector_failed")?;
        }
        admission.remaining()?;
        self.validate_host_observation(
            &request.plugin_id,
            &request.generation_digest,
            Some(request.auth_generation),
            prepared.revision.as_ref(),
        )?;
        result.map_err(|error| {
            if error.to_string() == "native_usage_authentication_required" {
                anyhow::anyhow!("portable_usage_authentication_required")
            } else {
                error
            }
        })
    }
}
