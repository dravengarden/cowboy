//! Machine-side session agent identity and handle-bound observations.

use super::Broker;

fn verify_registration_owner(
    owner: &crate::machine_plugins::session_agents::LaunchOwner,
    peer_pid: Option<u32>,
) -> Result<()> {
    ensure!(
        owner
            .boot
            .zip(crate::boot_identity::current()?)
            .is_none_or(|(old, now)| old == now),
        "worker belongs to a previous boot"
    );
    ensure!(
        owner
            .pid
            .zip(peer_pid)
            .is_none_or(|(expected, actual)| expected == actual),
        "worker process owner changed"
    );
    Ok(())
}

async fn observe_adopted_direct_exit(
    broker: std::sync::Weak<Broker>,
    mut owner: crate::machine_plugins::session_agents::LaunchOwner,
    pid: u32,
) {
    loop {
        let Some(broker) = broker.upgrade() else {
            return;
        };
        {
            let mut workers = broker.direct_worker_pids.lock();
            if workers.get(&owner.session_id) != Some(&pid) {
                return;
            }
            if !super::direct_worker_group_exists(pid) {
                let store = &broker.args.provider_store;
                match store.agent_launch_owner(&owner.session_id) {
                    Ok(Some(current))
                        if current.epoch == owner.epoch && current.pid == Some(pid) =>
                    {
                        owner.exited = true;
                        if store.persist_agent_launch_owner(&owner).is_ok() {
                            workers.remove(&owner.session_id);
                            return;
                        }
                    }
                    Ok(_) => {
                        // This exact in-memory group is gone; a missing or
                        // different durable record is not ours to overwrite.
                        workers.remove(&owner.session_id);
                        return;
                    }
                    Err(error) => {
                        tracing::warn!(session = %owner.session_id, %error, "retrying adopted Direct owner exit observation")
                    }
                }
            }
        }
        drop(broker);
        tokio::time::sleep(super::DIRECT_WORKER_EXIT_POLL_INTERVAL).await;
    }
}

impl Broker {
    pub(super) fn admitted_snapshot_for_peer(
        &self,
        session: &str,
        connection_id: u64,
        epoch: &str,
    ) -> Option<crate::runtime_wire::WorkerSnapshot> {
        self.workers
            .lock()
            .get(session)
            .filter(|peer| peer.connection_id == connection_id && peer.epoch == epoch)
            .map(|peer| peer.snapshot.clone())
    }

    /// Read the agent number only from the handle that owns this connection.
    /// The nested option distinguishes an absent handle from legacy agent one.
    pub(super) fn worker_agent_no(
        &self,
        session: &str,
        connection_id: u64,
        epoch: &str,
    ) -> Option<Option<u32>> {
        self.workers
            .lock()
            .get(session)
            .filter(|worker| worker.connection_id == connection_id && worker.epoch == epoch)
            .map(|worker| worker.agent_no)
    }
}

use std::sync::Arc;

use crate::{
    machine_protocol::session_agents::{AdvanceReceipt, AgentRef, ExitProof, Journal, Outcome},
    provider_account::SessionAgentKey,
    runtime_wire::StartSession,
};
use anyhow::{Context as _, Result, ensure};

use super::{DurableStateView, SpawnMode, worker_unit_name};

fn conflict(journal: Journal) -> Outcome {
    Outcome::Conflict {
        current: journal.current,
        last: journal.last,
    }
}

fn refused(reason: impl Into<String>) -> Outcome {
    Outcome::Refused {
        pre_effect: true,
        reason: reason.into(),
    }
}

impl Broker {
    pub(super) fn verify_agent_declaration(&self, session: &mut StartSession) -> Result<()> {
        let journal = self
            .args
            .provider_store
            .session_agent_journal(&SessionAgentKey::new(&session.session_id, 1))?;
        let current = journal.current_key().agent_no();
        let outer = self
            .controller
            .lock()
            .as_ref()
            .and_then(|controller| controller.outer_machine_protocol);
        ensure!(
            current == 1
                || outer
                    .is_none_or(|protocol| protocol
                        >= crate::machine_protocol::SESSION_AGENTS_PROTOCOL_VERSION),
            "machine_runtime_upgrade_required"
        );
        if let Some(recorded) = journal.current {
            ensure!(
                session.agent_no.unwrap_or(1) == current
                    && session.provider == recorded.provider
                    && session.provider_account_id == recorded.provider_account_id,
                "agent_identity_changed"
            );
        } else {
            ensure!(session.agent_no.unwrap_or(1) == 1, "agent_identity_changed");
        }
        session.agent_no = (current != 1).then_some(current);
        Ok(())
    }

    pub(super) fn current_agent_account_matches(
        &self,
        session: &str,
        provider: &str,
        account: &crate::provider_account::ProviderAccountId,
    ) -> Result<bool> {
        let store = &self.args.provider_store;
        let key = store.current_agent_key(session)?;
        let journal = store.session_agent_journal(&key)?;
        Ok(journal.current.is_none_or(|agent| {
            agent.provider == provider && &agent.provider_account_id == account
        }))
    }

    pub(super) fn begin_agent_launch_owner(
        &self,
        session: &StartSession,
        command: &mut tokio::process::Command,
    ) -> Result<crate::machine_plugins::session_agents::LaunchOwner> {
        self.confirm_direct_launch_absence(&session.session_id)?;
        let owner = crate::machine_plugins::session_agents::LaunchOwner {
            session_id: session.session_id.clone(),
            agent_no: session.agent_key().agent_no(),
            epoch: uuid::Uuid::new_v4().to_string(),
            direct: self.args.spawn_mode == SpawnMode::Direct,
            boot: crate::boot_identity::current()?,
            pid: None,
            exited: false,
        };
        command.arg("--worker-epoch").arg(&owner.epoch);
        self.args
            .provider_store
            .persist_agent_launch_owner(&owner)?;
        Ok(owner)
    }

    pub(super) fn settle_nonstart_agent_launch(
        &self,
        mut owner: crate::machine_plugins::session_agents::LaunchOwner,
        failed: bool,
    ) -> Result<crate::machine_plugins::session_agents::LaunchOwner> {
        if failed {
            // spawn_bound returns Err only before spawning or when spawn itself
            // fails. Preserve unresolved proof if this write cannot persist.
            owner.exited = true;
            self.args
                .provider_store
                .persist_agent_launch_owner(&owner)?;
        }
        Ok(owner)
    }

    pub(super) fn note_agent_launch_pid(
        &self,
        owner: &mut crate::machine_plugins::session_agents::LaunchOwner,
        pid: Option<u32>,
    ) {
        if let Some(pid) = pid {
            self.direct_agent_observations
                .lock()
                .insert(owner.session_id.clone());
            owner.pid = Some(pid);
            if let Err(error) = self.args.provider_store.persist_agent_launch_owner(owner) {
                tracing::error!(%error, "Direct launch PID receipt unconfirmed");
            }
        }
    }

    pub(super) fn verify_reset_agent(&self, session: &mut StartSession, command_id: &str) -> bool {
        match self.verify_agent_declaration(session) {
            Ok(()) => true,
            Err(error) => {
                self.command_rejected(
                    &session.session_id,
                    command_id.to_owned(),
                    error.to_string(),
                );
                false
            }
        }
    }

    /// Caller holds the session lifecycle gate. An old operation cannot replay
    /// an accepted reset receipt for a successor or claim its account admission.
    pub(super) fn validate_reset_admission(
        &self,
        session: &StartSession,
        command: &str,
        use_staged: bool,
    ) -> bool {
        self.verify_reset_agent(&mut session.clone(), command)
            && self.reset_admission_ready(&session.session_id, command, use_staged)
    }

    pub(super) async fn claim_current_reset_worker(
        &self,
        session: &StartSession,
        command: &str,
        use_staged: bool,
        required: bool,
    ) -> Option<Option<crate::account_admission::Lease>> {
        let gate = self.session_lifecycle_gate(&session.session_id);
        let _guard = gate.lock().await;
        let mut validated = session.clone();
        if !self.verify_reset_agent(&mut validated, command)
            || (required && !self.reset_admission_ready(&session.session_id, command, use_staged))
        {
            return None;
        }
        match self.claim_worker_replacement(&validated) {
            Ok(lease) => Some(lease),
            Err(error) => {
                self.reject_admission_command(&session.session_id, command.to_owned(), &error);
                None
            }
        }
    }

    pub(super) async fn verify_reset_agent_preflight(
        &self,
        session: &mut StartSession,
        command_id: &str,
    ) -> bool {
        let gate = self.session_lifecycle_gate(&session.session_id);
        let _guard = gate.lock().await;
        self.verify_reset_agent(session, command_id)
    }

    /// Before registering a predecessor peer, bind its authenticated socket
    /// PID to the actual process-group or unit owner under the lifecycle gate.
    pub(super) async fn adopt_agent_registration(
        self: &Arc<Self>,
        session: &str,
        epoch: &str,
        peer_pid: Option<u32>,
    ) -> Result<()> {
        ensure!(
            !self.cancelled_sessions.lock().contains(session) && !self.permanently_deleted(session),
            "session was deleted"
        );
        let store = &self.args.provider_store;
        let key = store.current_agent_key(session)?;
        if self.args.spawn_mode == SpawnMode::Direct {
            // No await while the PID lock is held. If crossing from systemd,
            // prove that exact old record's unit gone and recheck on entry.
            let previous = store.agent_launch_owner(session)?;
            let inactive = if let Some(owner) = previous.filter(|owner| !owner.direct) {
                let unit = format!("{}.service", worker_unit_name(&self.args.socket, session));
                ensure!(
                    super::systemd_exit::unit_inactive(&unit).await?,
                    "previous worker unit exit unconfirmed"
                );
                Some(owner.epoch)
            } else {
                None
            };
            return self.adopt_direct_registration(
                &key,
                epoch,
                peer_pid,
                inactive.as_deref(),
                || {},
            );
        }
        let owner = store.agent_launch_owner(session)?;
        if let Some(owner) = owner.as_ref().filter(|owner| {
            !owner.exited && owner.agent_no == key.agent_no() && owner.epoch == epoch
        }) {
            verify_registration_owner(owner, peer_pid)?;
            return Ok(());
        }
        ensure!(
            key.agent_no() == 1 && store.session_agent_journal(&key)?.current.is_none(),
            "worker has no verified agent launch"
        );
        let pid = peer_pid.context("legacy worker process ownership unavailable")?;
        if owner.as_ref().is_some_and(|owner| owner.direct) {
            let _workers = self.direct_worker_pids.lock();
            self.confirm_direct_launch_absence(session)?;
        }
        let unit = format!("{}.service", worker_unit_name(&self.args.socket, session));
        ensure!(
            super::systemd_exit::unit_owns_worker(&unit, pid).await?,
            "legacy worker unit owner unconfirmed"
        );
        store.persist_agent_launch_owner(&crate::machine_plugins::session_agents::LaunchOwner {
            session_id: session.into(),
            agent_no: 1,
            epoch: epoch.into(),
            direct: false,
            boot: crate::boot_identity::current()?,
            pid: Some(pid),
            exited: false,
        })
    }

    fn adopt_direct_registration(
        self: &Arc<Self>,
        key: &SessionAgentKey,
        epoch: &str,
        peer_pid: Option<u32>,
        inactive_unit_epoch: Option<&str>,
        before_persist: impl FnOnce(),
    ) -> Result<()> {
        let session = key.session_id();
        let store = &self.args.provider_store;
        // Launch persistence + spawn and child reaping use this same lock.
        // Read the owner only after taking it; do not publish from a stale read.
        let mut workers = self.direct_worker_pids.lock();
        let previous = store.agent_launch_owner(session)?;
        let matching = previous.as_ref().filter(|owner| {
            owner.direct
                && !owner.exited
                && owner.agent_no == key.agent_no()
                && owner.epoch == epoch
        });
        let pid = peer_pid
            .or_else(|| matching.and_then(|owner| owner.pid))
            .context("Direct worker process ownership unavailable")?;
        ensure!(
            workers.get(session).is_none_or(|known| *known == pid),
            "Direct process owner changed"
        );
        let actual =
            rustix::process::Pid::from_raw(i32::try_from(pid)?).context("invalid worker pid")?;
        ensure!(
            rustix::process::getpgid(Some(actual))? == actual,
            "Direct worker is not its process group owner"
        );
        let changed = matching.is_none_or(|owner| owner.pid != Some(pid));
        let owner = if let Some(owner) = matching {
            verify_registration_owner(owner, peer_pid)?;
            let mut owner = owner.clone();
            owner.pid = Some(pid);
            owner
        } else {
            ensure!(
                !workers.contains_key(session),
                "replacement launch already owns Direct worker"
            );
            ensure!(
                key.agent_no() == 1 && store.session_agent_journal(key)?.current.is_none(),
                "worker has no verified agent launch"
            );
            if let Some(previous) = &previous {
                if previous.direct {
                    self.confirm_direct_launch_absence(session)?;
                } else {
                    ensure!(
                        inactive_unit_epoch == Some(previous.epoch.as_str()),
                        "previous unit ownership changed"
                    );
                }
            }
            crate::machine_plugins::session_agents::LaunchOwner {
                session_id: session.into(),
                agent_no: key.agent_no(),
                epoch: epoch.into(),
                direct: true,
                boot: crate::boot_identity::current()?,
                pid: Some(pid),
                exited: false,
            }
        };
        if changed {
            before_persist();
            store.persist_agent_launch_owner(&owner)?;
        }
        self.direct_agent_observations.lock().insert(session.into());
        if workers.insert(session.into(), pid).is_none() {
            // An adopted worker has no Child reaper in this broker. Install a
            // group-exit observer before returning its live PID to stop/replace.
            tokio::spawn(observe_adopted_direct_exit(
                Arc::downgrade(self),
                owner,
                pid,
            ));
        }
        Ok(())
    }

    pub(super) fn registration_agent_key(
        &self,
        session: &str,
        epoch: &str,
    ) -> Result<SessionAgentKey> {
        let store = &self.args.provider_store;
        let key = store.current_agent_key(session)?;
        if let Some(owner) = store.agent_launch_owner(session)? {
            ensure!(
                !owner.exited && owner.agent_no == key.agent_no() && owner.epoch == epoch,
                "worker registration does not match durable launch"
            );
        } else {
            // Only a never-advanced predecessor may adopt pre-protocol-73 workers.
            ensure!(
                store.session_agent_journal(&key)?.current.is_none(),
                "worker has no verified agent launch"
            );
        }
        Ok(key)
    }

    pub(super) fn confirm_direct_launch_absence(&self, session: &str) -> Result<()> {
        let store = &self.args.provider_store;
        if let Some(mut owner) = store.agent_launch_owner(session)?
            && owner.direct
            && !owner.exited
        {
            let rebooted = owner
                .boot
                .zip(crate::boot_identity::current()?)
                .is_some_and(|(old, now)| old != now);
            let group_absent = owner
                .pid
                .is_some_and(|pid| !super::direct_worker_group_exists(pid));
            ensure!(
                rebooted || group_absent,
                "durable Direct worker exit unconfirmed"
            );
            owner.exited = true;
            store.persist_agent_launch_owner(&owner)?;
        }
        Ok(())
    }

    async fn verify_advance_exit(
        &self,
        from: &AgentRef,
        key: &SessionAgentKey,
    ) -> Result<ExitProof> {
        let session = key.session_id();
        self.check_deletion_journal()?;
        ensure!(
            !self.permanently_deleted_sessions.lock().contains(session)
                && !self.launching.lock().contains(session)
                && !self.workers.lock().contains_key(session)
                && !self.direct_worker_pids.lock().contains_key(session)
                && !self.direct_worker_trees.lock().contains(session)
                && !self.awaiting_reconnect.lock().contains(session)
                && !self.replacing.lock().contains_key(session)
                && !self.resetting_sessions.lock().contains_key(session),
            "worker tree exit unconfirmed"
        );
        ensure!(
            !self.has_any_crashed_drain_fence_for_session(session),
            "crashed worker teardown unsettled"
        );
        // Accounted workers must have their durable exact launch exit; a
        // never-launched/default-account session instead has no live owner.
        let store = &self.args.provider_store;
        self.confirm_direct_launch_absence(session)?;
        let exit = store.account_worker_exit(key)?;
        if self.args.spawn_mode == SpawnMode::Direct {
            ensure!(
                (self.direct_agent_observations.lock().contains(session)
                    && store.agent_launch_owner(session)?.is_some())
                    || (!from.provider_account_id.is_default()
                        && exit.as_ref().is_some_and(|exit| exit.tree_exited)),
                "legacy Direct worker absence unconfirmed"
            );
        }
        if let Some(exit) = exit {
            ensure!(
                exit.account == from.provider_account_id && exit.tree_exited,
                "worker tree exit unconfirmed"
            );
        }
        if self.args.spawn_mode == SpawnMode::SystemdUser
            || store
                .agent_launch_owner(session)?
                .is_some_and(|owner| !owner.direct)
        {
            let unit = format!("{}.service", worker_unit_name(&self.args.socket, session));
            ensure!(
                super::systemd_exit::unit_inactive(&unit).await?,
                "worker unit exit unconfirmed"
            );
        }
        let stopped = store.account_session_stopped(session)?;
        let cancelled = self.cancelled_sessions.lock().contains(session);
        ensure!(
            !cancelled || (stopped && self.account_quiesced_sessions.lock().contains(session)),
            "session lifecycle cancellation unsettled"
        );
        ensure!(
            !stopped
                || store
                    .account_worker_exit_current(session)?
                    .is_some_and(
                        |exit| exit.account == from.provider_account_id && exit.tree_exited
                    ),
            "account stop unsettled"
        );
        ensure!(
            store.admissions.worker_holder(key)?.is_none(),
            "account admission held"
        );
        ensure!(
            self.pending_commands
                .lock()
                .get(session)
                .is_none_or(|commands| commands.is_empty())
                && self
                    .pending_core_commands
                    .lock()
                    .get(session)
                    .is_none_or(|count| *count == 0)
                && self.retained_receiptless_uncertain(session).is_none(),
            "session effects unsettled"
        );
        Ok(ExitProof {
            tree_exited: true,
            stops_settled: true,
            admission_released: true,
        })
    }

    async fn advance_session_agent(
        self: &Arc<Self>,
        session: String,
        operation: String,
        from: AgentRef,
        to: AgentRef,
    ) -> Result<Outcome> {
        if from.agent_no == 0
            || to.agent_no == 0
            || from.agent_no == to.agent_no
            || !crate::managed_calls::valid_id(&session)
            || !crate::managed_calls::valid_id(&operation)
        {
            return Ok(refused("invalid agent advance identity"));
        }
        let key = from.key(&session);
        let gate = self.session_lifecycle_gate(&session);
        let _guard = gate.lock().await;
        let store = &self.args.provider_store;
        let mut journal = store.session_agent_journal(&key)?;
        if let Some(last) = &journal.last
            && last.operation_id == operation
        {
            if last.from != from || last.to != to {
                return Ok(conflict(journal));
            }
            let receipt = last.clone();
            store.persist_session_agent_journal(&key, &journal)?;
            self.finish_agent_advance(&key);
            return Ok(Outcome::Advanced { receipt });
        }
        if journal.aborted.contains(&operation) {
            return Ok(refused("agent advance was aborted"));
        }
        if journal.superseded.contains(&operation) || !journal.matches_source(&from) {
            return Ok(conflict(journal));
        }
        if crate::machine_plugins::session_agents::agent_journal_exhausted(&journal) {
            return Ok(refused("session agent journal exhausted"));
        }
        let proof = match self.verify_advance_exit(&from, &key).await {
            Ok(proof) => proof,
            Err(error) => return Ok(refused(error.to_string())),
        };
        let receipt = AdvanceReceipt {
            operation_id: operation,
            from,
            to: to.clone(),
            from_exit: proof,
        };
        if let Some(old) = journal.last.replace(receipt.clone()) {
            journal.superseded.push(old.operation_id);
        }
        journal.current = Some(to);
        store.persist_session_agent_journal(&key, &journal)?;
        self.finish_agent_advance(&key);
        Ok(Outcome::Advanced { receipt })
    }

    fn finish_agent_advance(&self, from: &SessionAgentKey) {
        let session = from.session_id();
        let removed_old = {
            let mut sessions = self.sessions.lock();
            let old = sessions
                .get(session)
                .is_none_or(|launch| launch.agent_key() == *from);
            if old {
                sessions.remove(session);
            }
            old
        };
        // An exact replay received after the successor started cannot clear
        // the successor's own declaration or a later account stop.
        if removed_old {
            self.staged_reset_declarations.lock().remove(session);
            self.session_states.lock().remove(session);
            if !self
                .args
                .provider_store
                .account_session_stopped(session)
                .unwrap_or(true)
                && self.account_quiesced_sessions.lock().remove(session)
            {
                self.cancelled_sessions.lock().remove(session);
            }
        }
    }

    async fn abort_session_agent_advance(
        &self,
        session: String,
        operation: String,
    ) -> Result<Outcome> {
        if !crate::managed_calls::valid_id(&session) || !crate::managed_calls::valid_id(&operation)
        {
            return Ok(refused("invalid agent advance identity"));
        }
        let gate = self.session_lifecycle_gate(&session);
        let _guard = gate.lock().await;
        let store = &self.args.provider_store;
        let key = store.current_agent_key(&session)?;
        let mut journal = store.session_agent_journal(&key)?;
        if let Some(last) = &journal.last
            && last.operation_id == operation
        {
            let receipt = last.clone();
            store.persist_session_agent_journal(&key, &journal)?;
            self.finish_agent_advance(&receipt.from.key(&session));
            return Ok(Outcome::AlreadyAdvanced { receipt });
        }
        if journal.superseded.contains(&operation) {
            return Ok(conflict(journal));
        }
        if crate::machine_plugins::session_agents::agent_journal_exhausted(&journal) {
            store.persist_session_agent_journal(&key, &journal)?;
            return Ok(Outcome::Aborted);
        }
        if !journal.aborted.contains(&operation) {
            journal.aborted.push(operation);
        }
        store.persist_session_agent_journal(&key, &journal)?;
        Ok(Outcome::Aborted)
    }
}

impl DurableStateView {
    pub(crate) async fn advance_session_agent(
        &self,
        session: String,
        operation: String,
        from: AgentRef,
        to: AgentRef,
    ) -> Result<Outcome> {
        let broker = self
            .0
            .lock()
            .as_ref()
            .and_then(std::sync::Weak::upgrade)
            .ok_or_else(|| anyhow::anyhow!("Session broker unavailable"))?;
        broker
            .advance_session_agent(session, operation, from, to)
            .await
    }
    pub(crate) async fn abort_session_agent_advance(
        &self,
        session: String,
        operation: String,
    ) -> Result<Outcome> {
        let broker = self
            .0
            .lock()
            .as_ref()
            .and_then(std::sync::Weak::upgrade)
            .ok_or_else(|| anyhow::anyhow!("Session broker unavailable"))?;
        broker.abort_session_agent_advance(session, operation).await
    }
    pub(crate) async fn query_session_agent(&self, session: String) -> Result<Outcome> {
        let broker = self
            .0
            .lock()
            .as_ref()
            .and_then(std::sync::Weak::upgrade)
            .ok_or_else(|| anyhow::anyhow!("Session broker unavailable"))?;
        let gate = broker.session_lifecycle_gate(&session);
        let _guard = gate.lock().await;
        let key = broker.args.provider_store.current_agent_key(&session)?;
        let journal = broker.args.provider_store.session_agent_journal(&key)?;
        Ok(Outcome::Observed { journal })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::machine_broker::{
        MachineBrokerArgs, WorkerRegistration, recover_account_stops_with,
    };
    use crate::machine_plugins::MachinePluginStore;
    use crate::machine_protocol::Platform;
    use crate::provider_account::ProviderAccountId;
    use std::{collections::BTreeMap, path::Path, time::Duration};
    use tokio::sync::mpsc;

    fn broker(root: &Path) -> Arc<Broker> {
        Arc::new(Broker::new(MachineBrokerArgs {
            socket: root.join("broker.sock"),
            worker_command: "/bin/false".into(),
            desired_generation: "fixture".into(),
            spawn_mode: SpawnMode::Direct,
            worker_environment: BTreeMap::new(),
            provider_store: Arc::new(
                MachinePluginStore::new(root, Platform::Linux, "x86_64".into()).unwrap(),
            ),
            worktree_root: root.join("worktrees").into(),
            configured_workspaces: None,
            worker_ready_timeout: Duration::from_millis(10),
            call_context_root: None,
            memory_relay: None,
            host_ipv4_only_egress: None,
        }))
    }

    fn agent(agent_no: u32, account: ProviderAccountId) -> AgentRef {
        AgentRef {
            agent_no,
            provider: if agent_no == 1 {
                "codex"
            } else {
                "claude-code"
            }
            .into(),
            provider_account_id: account,
        }
    }

    async fn advance(broker: &Arc<Broker>, op: &str, from: AgentRef, to: AgentRef) -> Outcome {
        let store = &broker.args.provider_store;
        if store.agent_launch_owner("fixture").unwrap().is_none() {
            store
                .persist_agent_launch_owner(&crate::machine_plugins::session_agents::LaunchOwner {
                    session_id: "fixture".into(),
                    agent_no: from.agent_no,
                    epoch: "fixture-terminated".into(),
                    direct: true,
                    boot: crate::boot_identity::current().unwrap(),
                    pid: None,
                    exited: true,
                })
                .unwrap();
        }
        broker
            .direct_agent_observations
            .lock()
            .insert("fixture".into());
        broker
            .advance_session_agent("fixture".into(), op.into(), from, to)
            .await
            .unwrap()
    }

    fn named() -> ProviderAccountId {
        uuid::Uuid::new_v4().to_string().try_into().unwrap()
    }

    #[tokio::test]
    async fn durable_direct_launch_blocks_advance_and_stale_registration_after_restart() {
        let root = tempfile::tempdir().unwrap();
        let first = broker(root.path());
        let mut owner = crate::machine_plugins::session_agents::LaunchOwner {
            session_id: "fixture".into(),
            agent_no: 1,
            epoch: "old-worker".into(),
            direct: true,
            boot: crate::boot_identity::current().unwrap(),
            pid: None,
            exited: false,
        };
        first
            .args
            .provider_store
            .persist_agent_launch_owner(&owner)
            .unwrap();
        drop(first);
        let next = broker(root.path());
        let from = agent(1, Default::default());
        let to = agent(2, Default::default());
        assert!(matches!(
            advance(&next, "op", from.clone(), to.clone()).await,
            Outcome::Refused { .. }
        ));
        owner.exited = true;
        next.args
            .provider_store
            .persist_agent_launch_owner(&owner)
            .unwrap();
        assert!(matches!(
            advance(&next, "op", from, to).await,
            Outcome::Advanced { .. }
        ));
        assert!(
            next.registration_agent_key("fixture", "old-worker")
                .is_err()
        );
        owner.agent_no = 2;
        owner.epoch = "new-worker".into();
        owner.exited = false;
        next.args
            .provider_store
            .persist_agent_launch_owner(&owner)
            .unwrap();
        assert!(
            next.registration_agent_key("fixture", "old-worker")
                .is_err()
        );
        assert_eq!(
            next.registration_agent_key("fixture", "new-worker")
                .unwrap()
                .agent_no(),
            2
        );
    }

    #[tokio::test]
    async fn direct_legacy_adoption_survives_restart_and_rollback_epoch() {
        let root = tempfile::tempdir().unwrap();
        let first = broker(root.path());
        let from = agent(1, Default::default());
        let to = agent(2, Default::default());
        assert!(matches!(
            first
                .advance_session_agent("fixture".into(), "unknown".into(), from.clone(), to.clone())
                .await
                .unwrap(),
            Outcome::Refused { .. }
        ));
        let mut command = tokio::process::Command::new("sleep");
        command.arg("60").kill_on_drop(true);
        command.process_group(0);
        let mut legacy = command.spawn().unwrap();
        let pid = legacy.id().unwrap();
        first
            .adopt_agent_registration("fixture", "legacy", Some(pid))
            .await
            .unwrap();
        drop(first);
        let second = broker(root.path());
        assert!(matches!(
            second
                .advance_session_agent("fixture".into(), "live".into(), from.clone(), to.clone())
                .await
                .unwrap(),
            Outcome::Refused { .. }
        ));
        legacy.kill().await.unwrap();
        let mut replacement = command.spawn().unwrap();
        second
            .adopt_agent_registration("fixture", "rollback", replacement.id())
            .await
            .unwrap();
        assert_eq!(
            second
                .registration_agent_key("fixture", "rollback")
                .unwrap()
                .agent_no(),
            1
        );
        assert!(second.registration_agent_key("fixture", "legacy").is_err());
        let mut owner = second
            .args
            .provider_store
            .agent_launch_owner("fixture")
            .unwrap()
            .unwrap();
        owner.pid = None;
        second
            .args
            .provider_store
            .persist_agent_launch_owner(&owner)
            .unwrap();
        second
            .adopt_agent_registration("fixture", "rollback", replacement.id())
            .await
            .unwrap();
        assert_eq!(
            second
                .args
                .provider_store
                .agent_launch_owner("fixture")
                .unwrap()
                .unwrap()
                .pid,
            replacement.id()
        );
        let pid = replacement.id().unwrap();
        replacement.kill().await.unwrap();
        assert!(
            super::super::wait_for_direct_worker_exit(
                &second.direct_worker_pids,
                "fixture",
                pid,
                Duration::from_secs(2)
            )
            .await
        );
        assert!(matches!(
            second
                .advance_session_agent("fixture".into(), "after-exit".into(), from, to)
                .await
                .unwrap(),
            Outcome::Advanced { .. }
        ));
    }

    fn test_direct_child() -> tokio::process::Child {
        let mut command = tokio::process::Command::new("sleep");
        command.arg("60").kill_on_drop(true).process_group(0);
        command.spawn().unwrap()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn legacy_adoption_serializes_verify_and_publish_against_replacement_launch() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let mut legacy = test_direct_child();
        let pid = legacy.id().unwrap();
        let (verified_tx, verified_rx) = tokio::sync::oneshot::channel();
        let (resume_tx, resume_rx) = std::sync::mpsc::channel();
        let adopter = Arc::clone(&broker);
        let adoption = tokio::task::spawn_blocking(move || {
            adopter.adopt_direct_registration(
                &SessionAgentKey::new("fixture", 1),
                "legacy",
                Some(pid),
                None,
                || {
                    assert!(adopter.direct_worker_pids.try_lock().is_none());
                    verified_tx.send(()).unwrap();
                    resume_rx.recv().unwrap();
                },
            )
        });
        verified_rx.await.unwrap();
        let replacement_broker = Arc::clone(&broker);
        let replacement = tokio::spawn(async move {
            let session = declaration(&agent(1, Default::default()));
            replacement_broker
                .launch_worker_process(
                    &session,
                    tokio::process::Command::new("/bin/false"),
                    None,
                    None,
                    None,
                )
                .await
        });
        tokio::task::yield_now().await;
        assert!(!replacement.is_finished());
        resume_tx.send(()).unwrap();
        adoption.await.unwrap().unwrap();
        assert!(replacement.await.unwrap().is_err());
        assert_eq!(
            broker
                .args
                .provider_store
                .agent_launch_owner("fixture")
                .unwrap()
                .unwrap()
                .epoch,
            "legacy"
        );
        legacy.kill().await.unwrap();
    }

    #[tokio::test]
    async fn rollback_gap_refuses_advance_until_current_direct_owner_exits() {
        let root = tempfile::tempdir().unwrap();
        let first = broker(root.path());
        let mut old = test_direct_child();
        let old_pid = old.id().unwrap();
        first
            .adopt_agent_registration("fixture", "before-rollback", Some(old_pid))
            .await
            .unwrap();
        old.kill().await.unwrap();
        assert!(
            super::super::wait_for_direct_worker_exit(
                &first.direct_worker_pids,
                "fixture",
                old_pid,
                Duration::from_secs(2)
            )
            .await
        );
        drop(first);
        // A predecessor starts a fresh process without updating launch ownership.
        let mut legacy = test_direct_child();
        let next = broker(root.path());
        let from = agent(1, Default::default());
        let to = agent(2, Default::default());
        assert!(
            next.args
                .provider_store
                .agent_launch_owner("fixture")
                .unwrap()
                .unwrap()
                .exited
        );
        assert!(matches!(
            next.advance_session_agent("fixture".into(), "gap".into(), from.clone(), to.clone())
                .await
                .unwrap(),
            Outcome::Refused { .. }
        ));
        let pid = legacy.id().unwrap();
        next.adopt_agent_registration("fixture", "after-rollback", Some(pid))
            .await
            .unwrap();
        legacy.kill().await.unwrap();
        assert!(
            super::super::wait_for_direct_worker_exit(
                &next.direct_worker_pids,
                "fixture",
                pid,
                Duration::from_secs(2)
            )
            .await
        );
        assert!(matches!(
            next.advance_session_agent("fixture".into(), "safe".into(), from, to)
                .await
                .unwrap(),
            Outcome::Advanced { .. }
        ));
    }

    async fn attach_live_direct(
        broker: &Arc<Broker>,
        child: &tokio::process::Child,
    ) -> mpsc::UnboundedReceiver<crate::runtime_wire::Frame> {
        broker
            .adopt_agent_registration("fixture", "reconnected", child.id())
            .await
            .unwrap();
        let (tx, rx) = mpsc::unbounded_channel();
        broker
            .register_worker(WorkerRegistration {
                session_id: "fixture".into(),
                epoch: "reconnected".into(),
                generation: "fixture".into(),
                executable: None,
                fallback_for: None,
                connection_id: 1,
                tx,
            })
            .unwrap();
        broker
            .workers
            .lock()
            .get_mut("fixture")
            .unwrap()
            .snapshot
            .state = crate::runtime_wire::WorkerState::Running;
        rx
    }

    #[tokio::test]
    async fn racing_direct_ensure_accepts_reconnect_before_wait_and_at_spawn_boundary() {
        for late in [false, true] {
            let root = tempfile::tempdir().unwrap();
            let broker = broker(root.path());
            let session = declaration(&agent(1, Default::default()));
            let mut child = test_direct_child();
            let pid = child.id().unwrap();
            if late {
                // The Ensure has already observed no predecessor; the
                // reconnect registers before its final launch/spawn lock.
                broker.await_previous_direct_worker(&session).await.unwrap();
            }
            let _rx = attach_live_direct(&broker, &child).await;
            broker.launching.lock().insert("fixture".into());
            if late {
                let error = broker
                    .launch_worker_process(
                        &session,
                        tokio::process::Command::new("/bin/false"),
                        None,
                        None,
                        None,
                    )
                    .await
                    .unwrap_err();
                assert!(!super::super::worker_generation_failure_allows_fallback(
                    &error
                ));
                broker
                    .settle_direct_launch_result("fixture", Err(error))
                    .await
                    .unwrap();
            } else {
                // Exercise the actual Ensure launch pipeline with fallback
                // available, not just the predicate.
                *broker.previous_generation.lock() = Some("old".into());
                broker.spawn_with_fallback(session, None).await.unwrap();
            }
            broker.finish_launch("fixture", true);
            assert!(!broker.launching.lock().contains("fixture"));
            assert!(broker.unhealthy_generations.lock().is_empty());
            assert!(broker.startup_failures.lock().is_empty());
            assert_eq!(
                broker.workers.lock()["fixture"].snapshot.state,
                crate::runtime_wire::WorkerState::Running
            );
            assert!(super::super::direct_worker_group_exists(pid));
            child.kill().await.unwrap();
        }
    }

    #[tokio::test]
    async fn unchanged_direct_owner_reconnect_does_not_require_a_journal_write() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let mut child = test_direct_child();
        broker
            .adopt_agent_registration("fixture", "owner", child.id())
            .await
            .unwrap();
        let store = &broker.args.provider_store;
        store.fail_next_agent_owner_write("fixture");
        broker
            .adopt_agent_registration("fixture", "owner", child.id())
            .await
            .unwrap();
        // The failure is still armed: reconnect did not attempt a write.
        let owner = store.agent_launch_owner("fixture").unwrap().unwrap();
        assert!(store.persist_agent_launch_owner(&owner).is_err());
        child.kill().await.unwrap();
    }

    #[tokio::test]
    async fn adopted_direct_exit_retries_transient_read_and_releases_gone_group() {
        for changed in [false, true] {
            let root = tempfile::tempdir().unwrap();
            let broker = broker(root.path());
            let mut child = test_direct_child();
            let pid = child.id().unwrap();
            broker
                .adopt_agent_registration("fixture", "owner", Some(pid))
                .await
                .unwrap();
            let store = &broker.args.provider_store;
            if changed {
                let mut newer = store.agent_launch_owner("fixture").unwrap().unwrap();
                newer.epoch = "other-owner".into();
                store.persist_agent_launch_owner(&newer).unwrap();
            }
            store.fail_next_agent_owner_read("fixture");
            child.kill().await.unwrap();
            assert!(
                super::super::wait_for_direct_worker_exit(
                    &broker.direct_worker_pids,
                    "fixture",
                    pid,
                    Duration::from_secs(2)
                )
                .await
            );
            let owner = store.agent_launch_owner("fixture").unwrap().unwrap();
            if changed {
                assert_eq!(owner.epoch, "other-owner");
                assert!(!owner.exited);
            } else {
                assert!(owner.exited);
            }
        }
    }

    #[tokio::test]
    async fn adopted_direct_peer_disconnect_is_stopped_and_reconciled_before_replacement() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let child = test_direct_child();
        let pid = child.id().unwrap();
        broker
            .adopt_agent_registration("fixture", "adopted", Some(pid))
            .await
            .unwrap();
        let (tx, _rx) = mpsc::unbounded_channel();
        broker
            .register_worker(WorkerRegistration {
                session_id: "fixture".into(),
                epoch: "adopted".into(),
                generation: "fixture".into(),
                executable: None,
                fallback_for: None,
                connection_id: 1,
                tx,
            })
            .unwrap();
        broker.remove_worker("fixture", 1).unwrap();
        let mut child = child;
        let wait = tokio::spawn(async move { child.wait().await.unwrap() });
        let session = declaration(&agent(1, Default::default()));
        broker.await_previous_direct_worker(&session).await.unwrap();
        wait.await.unwrap();
        assert!(!broker.direct_worker_pids.lock().contains_key("fixture"));
        assert!(
            broker
                .args
                .provider_store
                .agent_launch_owner("fixture")
                .unwrap()
                .unwrap()
                .exited
        );
        assert!(!super::super::direct_worker_group_exists(pid));
    }

    #[tokio::test]
    async fn exhausted_abort_reconfirms_sync_after_rename_failure() {
        let root = tempfile::tempdir().unwrap();
        let first = broker(root.path());
        let key = SessionAgentKey::new("fixture", 1);
        let mut journal = Journal::empty("fixture".into());
        journal.aborted = (0..4096).map(|i| format!("op-{i}")).collect();
        first.args.provider_store.fail_next_agent_journal_sync();
        assert!(
            first
                .args
                .provider_store
                .persist_session_agent_journal(&key, &journal)
                .is_err()
        );
        drop(first);
        let second = broker(root.path());
        second.args.provider_store.fail_next_agent_journal_sync();
        assert!(
            second
                .abort_session_agent_advance("fixture".into(), "late".into())
                .await
                .is_err()
        );
        assert_eq!(
            second
                .abort_session_agent_advance("fixture".into(), "late".into())
                .await
                .unwrap(),
            Outcome::Aborted
        );
        assert_eq!(
            second
                .args
                .provider_store
                .session_agent_journal(&key)
                .unwrap(),
            journal
        );
    }

    #[tokio::test]
    async fn removed_worker_cannot_forward_snapshot_through_replacement() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let register = |epoch: &str, connection_id| {
            let (tx, _rx) = mpsc::unbounded_channel();
            broker
                .register_worker(WorkerRegistration {
                    session_id: "fixture".into(),
                    epoch: epoch.into(),
                    generation: "fixture".into(),
                    executable: None,
                    fallback_for: None,
                    connection_id,
                    tx,
                })
                .unwrap();
        };
        register("old", 1);
        assert!(
            broker
                .admitted_snapshot_for_peer("fixture", 1, "old")
                .is_some()
        );
        broker.remove_worker("fixture", 1).unwrap();
        register("new", 2);
        assert!(
            broker
                .admitted_snapshot_for_peer("fixture", 1, "old")
                .is_none()
        );
        assert!(
            broker
                .admitted_snapshot_for_peer("fixture", 2, "new")
                .is_some()
        );
    }

    #[tokio::test]
    async fn exhausted_agent_journal_is_a_durable_terminal_refusal_fence() {
        let root = tempfile::tempdir().unwrap();
        let first = broker(root.path());
        let key = SessionAgentKey::new("fixture", 1);
        let mut journal = Journal::empty("fixture".into());
        journal.aborted = (0..4096).map(|i| format!("op-{i}")).collect();
        first
            .args
            .provider_store
            .persist_session_agent_journal(&key, &journal)
            .unwrap();
        let from = agent(1, Default::default());
        let to = agent(2, Default::default());
        assert!(matches!(
            advance(&first, "late", from.clone(), to.clone()).await,
            Outcome::Refused {
                pre_effect: true,
                ..
            }
        ));
        assert_eq!(
            first
                .abort_session_agent_advance("fixture".into(), "late".into())
                .await
                .unwrap(),
            Outcome::Aborted
        );
        drop(first);
        let next = broker(root.path());
        assert!(matches!(
            advance(&next, "late", from, to).await,
            Outcome::Refused {
                pre_effect: true,
                ..
            }
        ));
        assert_eq!(
            next.args
                .provider_store
                .session_agent_journal(&key)
                .unwrap(),
            journal
        );
    }

    #[tokio::test]
    async fn recovery_rejects_retired_declaration_before_reset_or_ack() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let first = agent(1, Default::default());
        let mut second = first.clone();
        second.agent_no = 2;
        assert!(matches!(
            advance(&broker, "op", first.clone(), second).await,
            Outcome::Advanced { .. }
        ));
        assert!(
            broker
                .claim_current_reset_worker(&declaration(&first), "late-admission", false, false)
                .await
                .is_none()
        );
        // Exercise the reset entry point used by recovery, before it can claim
        // any admission, rotate incarnation or cancel the successor.
        broker
            .reset_session_inner(declaration(&first), None, "late-reset".into(), false)
            .await;
        assert!(!broker.cancelled_sessions.lock().contains("fixture"));
        assert!(!broker.resetting_sessions.lock().contains_key("fixture"));
        assert!(!broker.launching.lock().contains("fixture"));
    }

    #[tokio::test]
    async fn first_advance_creates_the_journal_and_abort_without_journal_writes_only_a_tombstone() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let store = &broker.args.provider_store;
        let key = SessionAgentKey::new("fixture", 1);
        assert!(!store.session_agents_root().exists());
        assert_eq!(
            broker
                .abort_session_agent_advance("fixture".into(), "aborted".into())
                .await
                .unwrap(),
            Outcome::Aborted
        );
        let journal = store.session_agent_journal(&key).unwrap();
        assert_eq!(journal.current, None);
        assert_eq!(journal.last, None);
        assert_eq!(journal.aborted, ["aborted"]);
        let from = agent(1, ProviderAccountId::default());
        let to = agent(2, ProviderAccountId::default());
        assert!(
            matches!(advance(&broker, "fresh", from.clone(), to.clone()).await, Outcome::Advanced { receipt } if receipt.from == from && receipt.to == to && receipt.from_exit.complete())
        );
        assert_eq!(store.session_agent_journal(&key).unwrap().current, Some(to));
    }

    #[tokio::test]
    async fn abort_tombstone_refuses_a_late_advance_from_an_old_connection() {
        let root = tempfile::tempdir().unwrap();
        let first = broker(root.path());
        assert_eq!(
            first
                .abort_session_agent_advance("fixture".into(), "late".into())
                .await
                .unwrap(),
            Outcome::Aborted
        );
        drop(first);
        let second = broker(root.path());
        assert!(matches!(
            advance(
                &second,
                "late",
                agent(1, Default::default()),
                agent(2, Default::default())
            )
            .await,
            Outcome::Refused {
                pre_effect: true,
                ..
            }
        ));
        assert_eq!(
            second
                .args
                .provider_store
                .current_agent_key("fixture")
                .unwrap()
                .agent_no(),
            1
        );
    }

    #[tokio::test]
    async fn advance_requires_exited_tree_is_idempotent_and_survives_restart() {
        let root = tempfile::tempdir().unwrap();
        let first = broker(root.path());
        let (tx, _rx) = mpsc::unbounded_channel();
        first
            .register_worker(WorkerRegistration {
                session_id: "fixture".into(),
                epoch: "worker".into(),
                generation: "fixture".into(),
                executable: None,
                fallback_for: None,
                connection_id: 1,
                tx,
            })
            .unwrap();
        let from = agent(1, Default::default());
        let to = agent(2, Default::default());
        assert!(matches!(
            advance(&first, "op", from.clone(), to.clone()).await,
            Outcome::Refused {
                pre_effect: true,
                ..
            }
        ));
        first.remove_worker("fixture", 1).unwrap();
        let advanced = advance(&first, "op", from.clone(), to.clone()).await;
        assert!(matches!(advanced, Outcome::Advanced { .. }));
        drop(first);
        let second = broker(root.path());
        assert_eq!(
            advance(&second, "op", from.clone(), to.clone()).await,
            advanced
        );
        assert!(matches!(
            second
                .abort_session_agent_advance("fixture".into(), "op".into())
                .await
                .unwrap(),
            Outcome::AlreadyAdvanced { .. }
        ));
        assert!(matches!(
            advance(&second, "back", to.clone(), from.clone()).await,
            Outcome::Advanced { .. }
        ));
        assert!(matches!(
            advance(&second, "op", from, to).await,
            Outcome::Conflict { .. }
        ));
    }

    #[tokio::test]
    async fn advance_refuses_an_unsettled_stop_and_records_exit_evidence() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let account = named();
        let store = &broker.args.provider_store;
        store.stop_account_session("fixture", &account).unwrap();
        let from = agent(1, account.clone());
        let to = agent(2, Default::default());
        assert!(matches!(
            advance(&broker, "op", from.clone(), to.clone()).await,
            Outcome::Refused {
                pre_effect: true,
                ..
            }
        ));
        store
            .fence_unlaunched_account_session("fixture", &account)
            .unwrap();
        assert!(
            matches!(advance(&broker, "op", from, to).await, Outcome::Advanced { receipt } if receipt.from_exit.complete())
        );
        assert!(
            store
                .session_agent_journal(&SessionAgentKey::new("fixture", 1))
                .unwrap()
                .last
                .unwrap()
                .from_exit
                .complete()
        );
    }

    async fn advanced_with_legacy_stop(broker: &Arc<Broker>) -> ProviderAccountId {
        let account = named();
        broker
            .args
            .provider_store
            .fence_unlaunched_account_session("fixture", &account)
            .unwrap();
        assert!(matches!(
            advance(
                broker,
                "op",
                agent(1, account.clone()),
                agent(2, Default::default())
            )
            .await,
            Outcome::Advanced { .. }
        ));
        account
    }

    #[tokio::test]
    async fn stop_naming_a_non_current_agent_is_refused_without_effect() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let old = advanced_with_legacy_stop(&broker).await;
        let before = broker.args.provider_store.account_stops().unwrap();
        broker
            .quiesce_account_session_for_agent("fixture".into(), "late-stop".into(), old, Some(1))
            .await;
        assert!(!broker.cancelled_sessions.lock().contains("fixture"));
        assert!(!broker.account_quiesced_sessions.lock().contains("fixture"));
        assert_eq!(broker.args.provider_store.account_stops().unwrap(), before);
    }

    #[tokio::test]
    async fn startup_recovery_ignores_a_retired_agents_legacy_stop_marker() {
        let root = tempfile::tempdir().unwrap();
        let first = broker(root.path());
        advanced_with_legacy_stop(&first).await;
        drop(first);
        let second = broker(root.path());
        let markers = second.args.provider_store.account_stops().unwrap();
        assert_eq!(markers.len(), 1);
        recover_account_stops_with(second.clone(), markers, |_| async {
            panic!("retired stop must never recycle the current agent")
        })
        .await;
        assert!(!second.cancelled_sessions.lock().contains("fixture"));
    }

    #[tokio::test]
    async fn agent_journals_survive_delete_session_during_revocation() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        advanced_with_legacy_stop(&broker).await;
        let store = &broker.args.provider_store;
        let key = SessionAgentKey::new("fixture", 1);
        let journal = store.session_agent_journal(&key).unwrap();
        let exits = store.account_worker_exit(&key).unwrap();
        let stops = store.account_stops().unwrap();
        broker
            .handle_owner_stop("fixture".into(), "delete".into())
            .await;
        assert_eq!(store.session_agent_journal(&key).unwrap(), journal);
        assert_eq!(store.account_worker_exit(&key).unwrap(), exits);
        assert_eq!(store.account_stops().unwrap(), stops);
    }

    fn declaration(agent: &AgentRef) -> StartSession {
        serde_json::from_value(serde_json::json!({
            "agent_no": agent.agent_no, "session_id": "fixture",
            "provider": agent.provider, "provider_account_id": agent.provider_account_id,
            "cwd": "/tmp", "generation": "fixture",
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn declare_refuses_agent_identity_change_without_advance() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let first = agent(1, Default::default());
        let second = agent(2, Default::default());
        assert!(
            broker
                .verify_agent_declaration(&mut declaration(&second))
                .is_err()
        );
        assert!(matches!(
            advance(&broker, "op", first.clone(), second.clone()).await,
            Outcome::Advanced { .. }
        ));
        assert!(
            broker
                .verify_agent_declaration(&mut declaration(&first))
                .is_err()
        );
        let mut legacy = declaration(&second);
        legacy.agent_no = None;
        assert!(broker.verify_agent_declaration(&mut legacy).is_err());
    }

    #[tokio::test]
    async fn advance_after_an_in_place_auth_transition_matches_the_current_agent() {
        let root = tempfile::tempdir().unwrap();
        let broker = broker(root.path());
        let first = agent(1, Default::default());
        let second = agent(2, named());
        assert!(matches!(
            advance(&broker, "op", first.clone(), second.clone()).await,
            Outcome::Advanced { .. }
        ));
        let mut declaration = declaration(&second);
        declaration.provider_auth_generation = Some(7);
        broker.verify_agent_declaration(&mut declaration).unwrap();
        declaration.provider_auth_generation = Some(8);
        broker.verify_agent_declaration(&mut declaration).unwrap();
        assert!(matches!(
            advance(&broker, "back", second, first).await,
            Outcome::Advanced { .. }
        ));
    }
}
