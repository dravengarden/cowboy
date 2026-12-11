//! Crash recovery proves termination, never native command success. The owner
//! stamp also covers the interval between profile reservation and containment.
use super::*;
use crate::cgroup::{ContainmentIdentity, ProcessOwner};
use crate::failure_signals::observe;
use signal_codes::SignalCode;

#[cfg(all(test, target_os = "linux"))]
mod tests;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Reservation {
    owner: ProcessOwner,
    containment: Option<ContainmentIdentity>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    systemd_unit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    systemd_cgroup: Option<String>,
}

impl Reservation {
    pub(super) fn new() -> Result<Self> {
        Ok(Self {
            owner: ProcessOwner::current()?,
            containment: None,
            systemd_unit: None,
            systemd_cgroup: None,
        })
    }

    fn bind(
        &mut self,
        identity: &ContainmentIdentity,
        systemd_unit: Option<(&str, Option<&str>)>,
    ) -> Result<()> {
        ensure!(
            self.owner == ProcessOwner::current()? && identity.owner() == &self.owner,
            "native process owner mismatch"
        );
        ensure!(self.containment.is_none(), "native process already bound");
        self.containment = Some(identity.clone());
        if let Some((unit, cgroup)) = systemd_unit {
            self.systemd_unit = Some(unit.to_owned());
            self.systemd_cgroup = cgroup.map(str::to_owned);
        }
        Ok(())
    }

    fn clear_unbound(&mut self) {
        self.containment = None;
        self.systemd_unit = None;
        self.systemd_cgroup = None;
    }

    async fn recover(&self, store: &MachinePluginStore) -> Result<bool> {
        if let Some(identity) = &self.containment {
            ensure!(
                identity.owner() == &self.owner,
                "native containment owner mismatch"
            );
        }
        if !self.owner.exited()? {
            return Ok(false);
        }
        if let Some(identity) = &self.containment {
            identity.terminate().await?;
        }
        if let Some(unit) = &self.systemd_unit
            && ProcessOwner::current().map_or(true, |now| now.boot == self.owner.boot)
        {
            store
                .confirm_user_systemd_unit_exited(unit, self.systemd_cgroup.as_deref(), true)
                .await?;
        }
        // No containment means the old owner never reached spawn. Only new
        // records carry this reservation; a missing legacy record proves nothing.
        Ok(true)
    }
}

impl MachinePluginStore {
    pub fn bind_native_login_process(
        &self,
        provider: &str,
        generation: u64,
        request: &str,
        identity: &ContainmentIdentity,
    ) -> Result<()> {
        self.bind_native_login_process_with_unit(provider, generation, request, identity, None)
    }

    pub fn bind_native_login_process_with_unit(
        &self,
        provider: &str,
        generation: u64,
        request: &str,
        identity: &ContainmentIdentity,
        systemd_unit: Option<(&str, Option<&str>)>,
    ) -> Result<()> {
        let _guard = self.auth_candidates.lock();
        self.ensure_account_not_fenced(provider)?;
        let (directory, mut profile) = self.read_native_profile_metadata(provider, generation)?;
        ensure!(
            profile.request == request
                && !profile.revoked
                && !profile.process_tree_exited
                && profile.logout.is_none(),
            "native login process scope mismatch"
        );
        profile
            .process
            .as_mut()
            .context("native login reservation missing")?
            .bind(identity, systemd_unit)?;
        logout::persist(&directory, &profile)
    }

    /// Atomically serialize account fence verification, reservation binding
    /// (including transient `cowboy-auth-*` unit + cgroup), and synchronous
    /// child spawn under `auth_candidates`. On any pre-spawn or sync-spawn
    /// failure, durably settle the unstarted reservation so `Stop`/removal
    /// never wedge (R2-M2, R3-M2).
    pub fn bind_and_spawn_native_login_process<F>(
        &self,
        provider: &str,
        generation: u64,
        request: &str,
        identity: &ContainmentIdentity,
        systemd_unit: Option<(&str, Option<&str>)>,
        spawn: F,
    ) -> Result<tokio::process::Child>
    where
        F: FnOnce() -> std::io::Result<tokio::process::Child>,
    {
        let _guard = self.auth_candidates.lock();
        let (directory, mut profile) = self.read_native_profile_metadata(provider, generation)?;
        ensure!(
            profile.request == request
                && !profile.revoked
                && !profile.process_tree_exited
                && profile.logout.is_none(),
            "native login process scope mismatch"
        );
        if let Err(error) = self.ensure_account_not_fenced(provider) {
            profile.leader_exited = true;
            profile.process_tree_exited = true;
            profile.login_succeeded = false;
            observe(
                logout::persist(&directory, &profile),
                SignalCode::CowboyNativeProfileRecordFailed,
                "logout_persist",
            );
            return Err(error);
        }
        profile
            .process
            .as_mut()
            .context("native login reservation missing")?
            .bind(identity, systemd_unit)?;
        if let Err(error) = logout::persist(&directory, &profile) {
            if let Some(res) = profile.process.as_mut() {
                res.clear_unbound();
            }
            profile.leader_exited = true;
            profile.process_tree_exited = true;
            profile.login_succeeded = false;
            observe(
                logout::persist(&directory, &profile),
                SignalCode::CowboyNativeProfileRecordFailed,
                "logout_persist",
            );
            return Err(error);
        }
        match spawn() {
            Ok(child) => Ok(child),
            Err(error) => {
                profile.leader_exited = true;
                profile.process_tree_exited = true;
                profile.login_succeeded = false;
                observe(
                    logout::persist(&directory, &profile),
                    SignalCode::CowboyNativeProfileRecordFailed,
                    "logout_persist",
                );
                Err(error.into())
            }
        }
    }

    /// Settle a freshly prepared login reservation that failed before spawn
    /// (preflight, containment setup, or cancellation before bind).
    pub fn record_native_login_unstarted(
        &self,
        provider: &str,
        generation: u64,
        request: &str,
    ) -> Result<()> {
        let _guard = self.auth_candidates.lock();
        let (directory, mut profile) = self.read_native_profile_metadata(provider, generation)?;
        ensure!(
            profile.request == request && !profile.revoked && profile.logout.is_none(),
            "native login unstarted scope mismatch"
        );
        ensure!(
            profile
                .process
                .as_ref()
                .is_none_or(|p| p.containment.is_none()),
            "native login already bound a process"
        );
        if !profile.leader_exited {
            profile.leader_exited = true;
            profile.process_tree_exited = true;
            profile.login_succeeded = false;
            logout::persist(&directory, &profile)?;
        }
        Ok(())
    }

    pub fn bind_native_logout_process(
        &self,
        provider: &str,
        generation: u64,
        operation: &str,
        identity: &ContainmentIdentity,
    ) -> Result<()> {
        let _guard = self.auth_candidates.lock();
        let (directory, mut profile) =
            self.read_native_profile_for_cleanup(provider, generation)?;
        ensure!(
            !profile.revoked && profile.process_tree_exited,
            "native login stop unconfirmed"
        );
        let record = profile
            .logout
            .as_mut()
            .context("native logout reservation missing")?;
        ensure!(
            record.request == operation
                && record.succeeded.is_none()
                && !record.process_tree_exited,
            "native logout process scope mismatch"
        );
        record
            .process
            .as_mut()
            .context("native logout process reservation missing")?
            .bind(identity, None)?;
        logout::persist(&directory, &profile)
    }

    /// Persist logout containment + transient unit/cgroup identity and spawn
    /// under `auth_candidates`, settling `process_tree_exited = true` (with
    /// unknown `succeeded = None`) on any pre-spawn or sync-spawn failure.
    pub fn bind_and_spawn_native_logout_process<F>(
        &self,
        provider: &str,
        generation: u64,
        operation: &str,
        identity: &ContainmentIdentity,
        systemd_unit: Option<(&str, Option<&str>)>,
        spawn: F,
    ) -> Result<tokio::process::Child>
    where
        F: FnOnce() -> std::io::Result<tokio::process::Child>,
    {
        let _guard = self.auth_candidates.lock();
        let (directory, mut profile) =
            self.read_native_profile_for_cleanup(provider, generation)?;
        ensure!(
            !profile.revoked && profile.process_tree_exited,
            "native login stop unconfirmed"
        );
        let record = profile
            .logout
            .as_mut()
            .context("native logout reservation missing")?;
        ensure!(
            record.request == operation
                && record.succeeded.is_none()
                && !record.process_tree_exited,
            "native logout process scope mismatch"
        );
        record
            .process
            .as_mut()
            .context("native logout process reservation missing")?
            .bind(identity, systemd_unit)?;
        if let Err(error) = logout::persist(&directory, &profile) {
            if let Some(record) = profile.logout.as_mut() {
                if let Some(res) = record.process.as_mut() {
                    res.clear_unbound();
                }
                record.process_tree_exited = true;
            }
            observe(
                logout::persist(&directory, &profile),
                SignalCode::CowboyNativeProfileRecordFailed,
                "logout_persist",
            );
            return Err(error);
        }
        match spawn() {
            Ok(child) => Ok(child),
            Err(error) => {
                if let Some(record) = profile.logout.as_mut() {
                    record.process_tree_exited = true;
                }
                observe(
                    logout::persist(&directory, &profile),
                    SignalCode::CowboyNativeProfileRecordFailed,
                    "logout_persist",
                );
                Err(error.into())
            }
        }
    }

    /// Settle a freshly prepared logout reservation that failed before spawn.
    pub fn record_native_logout_unstarted(
        &self,
        provider: &str,
        generation: u64,
        operation: &str,
    ) -> Result<()> {
        let _guard = self.auth_candidates.lock();
        let (directory, mut profile) =
            self.read_native_profile_for_cleanup(provider, generation)?;
        let record = profile
            .logout
            .as_mut()
            .context("native logout reservation missing")?;
        ensure!(
            record.request == operation && record.succeeded.is_none(),
            "native logout unstarted scope mismatch"
        );
        ensure!(
            record
                .process
                .as_ref()
                .is_none_or(|p| p.containment.is_none()),
            "native logout already bound a process"
        );
        if !record.process_tree_exited {
            record.process_tree_exited = true;
            logout::persist(&directory, &profile)?;
        }
        Ok(())
    }

    /// Called while reconciling the original logout, never a new operation.
    /// An active owner (including another concurrent retry) is not an orphan.
    pub async fn recover_native_auth_processes(
        &self,
        provider: &str,
        generation: u64,
        login: &str,
        operation: &str,
    ) -> Result<()> {
        validate_auth_candidate_id(login)?;
        validate_auth_candidate_id(operation)?;
        let (snapshot, legacy_superseded) = {
            let _guard = self.auth_candidates.lock();
            let (_, profile) = self.read_native_profile_for_cleanup(provider, generation)?;
            ensure!(profile.request == login, "native recovery scope mismatch");
            let legacy_superseded = if profile.account_sandbox {
                ensure!(
                    self.legacy_generation_superseded_locked(provider, generation)?,
                    "legacy account_sandbox profile must be migrated before auth recovery"
                );
                true
            } else {
                false
            };
            ensure!(
                profile
                    .logout
                    .as_ref()
                    .is_none_or(|record| record.request == operation),
                "native logout recovery scope mismatch"
            );
            (profile, legacy_superseded)
        };
        if legacy_superseded {
            let store = self.clone();
            let account = self.account_id.clone();
            tokio::task::spawn_blocking(move || store.confirm_account_cga_units_gone(&account))
                .await
                .map_err(anyhow::Error::from)??;
            let _guard = self.auth_candidates.lock();
            let (directory, mut profile) =
                self.read_native_profile_for_cleanup(provider, generation)?;
            ensure!(
                profile.request == snapshot.request,
                "native recovery scope mismatch"
            );
            if !profile.process_tree_exited
                || profile
                    .logout
                    .as_ref()
                    .is_some_and(|record| !record.process_tree_exited)
            {
                profile.process_tree_exited = true;
                if let Some(record) = profile.logout.as_mut() {
                    record.process_tree_exited = true;
                }
                logout::persist(&directory, &profile)?;
            }
            return Ok(());
        }
        let login_stopped = !snapshot.process_tree_exited
            && match &snapshot.process {
                Some(process) => process.recover(self).await?,
                None => false,
            };
        let logout_stopped = match &snapshot.logout {
            Some(record) if !record.process_tree_exited => match &record.process {
                Some(process) => process.recover(self).await?,
                None => false,
            },
            _ => false,
        };
        if !login_stopped && !logout_stopped {
            return Ok(());
        }
        let _guard = self.auth_candidates.lock();
        let (directory, mut profile) =
            self.read_native_profile_for_cleanup(provider, generation)?;
        ensure!(
            profile.request == snapshot.request && profile.process == snapshot.process,
            "native recovery reservation changed"
        );
        if login_stopped {
            profile.process_tree_exited = true;
        }
        if logout_stopped {
            let record = profile
                .logout
                .as_mut()
                .context("native logout reservation disappeared")?;
            let original = snapshot
                .logout
                .as_ref()
                .context("native logout snapshot missing")?;
            ensure!(
                record.request == original.request && record.process == original.process,
                "native logout reservation changed"
            );
            record.process_tree_exited = true;
        }
        // Do not set leader_exited, login_succeeded, identity or logout.succeeded.
        logout::persist(&directory, &profile)
    }

    /// Before a new login, end logins abandoned by an exited owner (for
    /// example a Machine replaced mid-login). Termination of the contained
    /// tree is proved first; the abandoned generation never produced an
    /// identity, so it is recorded as failed and the next preparation retires
    /// it. A live owner, a completed identity or any logout is left untouched.
    ///
    /// Legacy `account_sandbox == true` profiles are never marked failed here:
    /// the retired daemon owned their credential image, so marking an
    /// interrupted legacy login failed would manufacture cleanup evidence
    /// while a legacy token could remain. Leave them unresolved until
    /// migration or privileged cleanup supplies generation-scoped evidence.
    pub async fn recover_abandoned_native_logins(
        &self,
        provider: &str,
        request: &str,
    ) -> Result<()> {
        validate_plugin_id(provider)?;
        validate_auth_candidate_id(request)?;
        let root = self.native_profile_root(provider);
        let generations = match fs::read_dir(root.join("generations")) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            result => result?,
        };
        let mut abandoned = Vec::new();
        {
            let _guard = self.auth_candidates.lock();
            for entry in generations {
                let name = entry?.file_name().to_string_lossy().into_owned();
                let Ok(generation) = name.parse::<u64>() else {
                    continue;
                };
                let (_, profile) = self.read_native_profile_for_cleanup(provider, generation)?;
                if !profile.account_sandbox
                    && profile.request != request
                    && !profile.revoked
                    && !profile.leader_exited
                    && !profile.process_tree_exited
                    && profile.identity.is_none()
                    && profile.logout.is_none()
                    && profile.process.is_some()
                {
                    abandoned.push((generation, profile));
                }
            }
        }
        for (generation, snapshot) in abandoned {
            let Some(process) = &snapshot.process else {
                continue;
            };
            if !process.recover(self).await? {
                continue;
            }
            let _guard = self.auth_candidates.lock();
            let (directory, mut profile) =
                self.read_native_profile_for_cleanup(provider, generation)?;
            ensure!(profile == snapshot, "native login reservation changed");
            profile.leader_exited = true;
            profile.process_tree_exited = true;
            profile.login_succeeded = false;
            logout::persist(&directory, &profile)?;
        }
        Ok(())
    }

    /// Reap any orphaned direct native login/logout process trees belonging to
    /// this fenced account (for example after a Machine restart) and fail
    /// closed if any direct native login/logout process tree remains unexited.
    pub async fn recover_fenced_native_auth_processes(&self, provider: &str) -> Result<()> {
        validate_plugin_id(provider)?;
        ensure!(
            !self.account_id.is_default(),
            "named native profile required"
        );
        let root = self.native_profile_root(provider);
        let generations = match fs::read_dir(root.join("generations")) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            result => result?,
        };
        let mut pending = Vec::new();
        {
            let _guard = self.auth_candidates.lock();
            for entry in generations {
                let name = entry?.file_name().to_string_lossy().into_owned();
                let Ok(generation) = name.parse::<u64>() else {
                    continue;
                };
                let (_, profile) = self.read_native_profile_for_cleanup(provider, generation)?;
                if profile.account_sandbox {
                    continue;
                }
                let login_live = !profile.process_tree_exited;
                let logout_live = profile
                    .logout
                    .as_ref()
                    .is_some_and(|record| !record.process_tree_exited);
                if login_live || logout_live {
                    pending.push((generation, profile));
                }
            }
        }
        for (generation, snapshot) in pending {
            let login_stopped = if snapshot.process_tree_exited {
                false
            } else {
                let Some(process) = &snapshot.process else {
                    anyhow::bail!(
                        "direct native login generation {generation} exit is unconfirmed"
                    );
                };
                ensure!(
                    process.recover(self).await?,
                    "direct native login generation {generation} process is still active"
                );
                true
            };
            let logout_stopped =
                if let Some(record) = snapshot.logout.as_ref().filter(|r| !r.process_tree_exited) {
                    let Some(process) = &record.process else {
                        anyhow::bail!(
                            "direct native logout generation {generation} exit is unconfirmed"
                        );
                    };
                    ensure!(
                        process.recover(self).await?,
                        "direct native logout generation {generation} process is still active"
                    );
                    true
                } else {
                    false
                };
            let _guard = self.auth_candidates.lock();
            let (directory, mut profile) =
                self.read_native_profile_for_cleanup(provider, generation)?;
            ensure!(profile == snapshot, "native profile reservation changed");
            if login_stopped {
                profile.process_tree_exited = true;
            }
            if logout_stopped && let Some(record) = profile.logout.as_mut() {
                record.process_tree_exited = true;
            }
            logout::persist(&directory, &profile)?;
        }
        Ok(())
    }

    /// Synchronous quiescence check (caller holds `auth_candidates`): every
    /// direct native profile generation of this account must have confirmed
    /// process-tree exit for both login and logout before home deletion.
    pub(in crate::machine_plugins) fn ensure_native_auth_trees_exited_locked(
        &self,
        provider: &str,
    ) -> Result<()> {
        validate_plugin_id(provider)?;
        ensure!(
            !self.account_id.is_default(),
            "named native profile required"
        );
        let root = self.native_profile_root(provider);
        let generations = match fs::symlink_metadata(root.join("generations")) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            result => {
                ensure!(result?.is_dir(), "invalid native generations directory");
                fs::read_dir(root.join("generations"))?
            }
        };
        for entry in generations {
            let name = entry?.file_name().to_string_lossy().into_owned();
            let generation = name.parse::<u64>().context("invalid native generation")?;
            let (_, profile) = self.read_native_profile_for_cleanup(provider, generation)?;
            if !profile.account_sandbox {
                ensure!(
                    profile.process_tree_exited,
                    "native login generation {generation} process exit is unconfirmed"
                );
                ensure!(
                    profile
                        .logout
                        .as_ref()
                        .is_none_or(|record| record.process_tree_exited),
                    "native logout generation {generation} process exit is unconfirmed"
                );
            }
        }
        Ok(())
    }
}
