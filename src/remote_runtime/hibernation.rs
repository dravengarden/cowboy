//! Idle hibernation helpers and connection binding for [`super::RemoteRuntime`].

use std::sync::atomic::Ordering;

use super::RemoteRuntime;
use crate::machine_control::ConnectionToken;
use crate::runtime_wire::CoreCommand;

impl RemoteRuntime {
    /// Release an idle session's worker on its Machine without deleting the session.
    pub fn hibernate(&self, session_id: &str) {
        self.hibernate_epoch(session_id, None);
    }

    pub fn hibernate_epoch(&self, session_id: &str, expected_worker_epoch: Option<String>) {
        if self
            .shared
            .pending
            .lock()
            .has_pending_hibernation(session_id)
        {
            return;
        }
        let command_id = self.next_id("hibernate");
        let cmd = CoreCommand::HibernateSession {
            session_id: session_id.to_owned(),
            command_id: command_id.clone(),
            expected_worker_epoch,
        };
        self.queue(command_id, cmd);
    }

    /// Record whether this runtime's Machine host advertised epoch-bound
    /// `HibernateSession` enforcement on upgrade.
    pub fn set_hibernation_epoch_supported(&self, supported: bool) {
        self.shared
            .hibernation_epoch_supported
            .store(supported, Ordering::Release);
    }

    #[must_use]
    pub fn supports_hibernation_epoch(&self) -> bool {
        self.shared
            .hibernation_epoch_supported
            .load(Ordering::Acquire)
    }

    /// Bind this runtime 1-to-1 with its authenticated `MachineControl`
    /// connection registration before inserting it into `RuntimeRouter`.
    pub fn attach_connection(&self, token: ConnectionToken) {
        *self.shared.connection.lock() = Some(token);
    }

    #[must_use]
    pub fn connection_token(&self) -> Option<ConnectionToken> {
        self.shared.connection.lock().clone()
    }

    pub fn hibernation_pending(&self, session_id: &str) -> bool {
        self.shared
            .pending
            .lock()
            .has_pending_hibernation(session_id)
    }

    /// Hibernate idle native-only workers for `(owner, account_id)` whose
    /// effective credential generation is strictly older than `new_generation`
    /// without interrupting busy turns or eagerly relaunching them.
    pub fn hibernate_stale_native_workers(
        &self,
        owner: &str,
        account_id: &crate::provider_account::ProviderAccountId,
        new_generation: u64,
    ) -> usize {
        if account_id.is_default() || new_generation == 0 {
            return 0;
        }
        let targets: Vec<(String, String)> = {
            let workers = self.shared.workers.lock();
            workers
                .values()
                .filter_map(|worker| {
                    if worker.state != crate::runtime_wire::WorkerState::Running
                        || worker.current_turn_id.is_some()
                        || !worker.pending_permissions.is_empty()
                        || worker.has_worker_pins()
                        || worker.worker_epoch.is_empty()
                    {
                        return None;
                    }
                    let launch = worker.launch.as_ref()?;
                    if launch.provider_account_id != *account_id
                        || !crate::provider_account::native_only(&launch.provider)
                    {
                        return None;
                    }
                    let effective = launch
                        .provider_credential_auth_generation
                        .or(launch.provider_auth_generation)?;
                    if effective >= new_generation {
                        return None;
                    }
                    let info = self.shared.hub.session_info(&worker.session_id)?;
                    if info.meta.owner_user_id.as_deref() != Some(owner) {
                        return None;
                    }
                    Some((worker.session_id.clone(), worker.worker_epoch.clone()))
                })
                .collect()
        };
        let count = targets.len();
        for (session_id, worker_epoch) in targets {
            self.hibernate_epoch(&session_id, Some(worker_epoch));
        }
        count
    }
}
