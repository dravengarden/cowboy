//! Exact-launch containment settlement for adopted named-account Direct
//! workers (req-dx7e2b). An adopted worker has no reaper in this broker; its
//! exit observer settles the worker-exit receipt only for the exact launch it
//! was bound to at adoption, and only through passive containment-empty
//! confirmation. Process-group absence alone is never subtree proof.

use super::super::Broker;
use crate::{
    machine_plugins::session_agents::LaunchOwner,
    provider_account::{ProviderAccountId, SessionAgentKey},
};
use anyhow::Result;
use parking_lot::Mutex;
use std::sync::{Arc, Weak};

/// The adopted launch whose receipt the observer may settle.
#[derive(Clone, Debug)]
pub(in crate::machine_broker) struct Settlement {
    key: SessionAgentKey,
    account: ProviderAccountId,
    launch: uuid::Uuid,
    identity: crate::cgroup::ContainmentIdentity,
    epoch: String,
    pid: u32,
}

/// The observed PID and its settlement slot, which starts empty and is
/// filled at most once.
pub(in crate::machine_broker) type Slot = (u32, Arc<Mutex<Option<Settlement>>>);

/// Provider accounts named by declarations this broker holds for a session.
pub(in crate::machine_broker) fn declared_accounts(
    broker: &Broker,
    session: &str,
) -> Vec<ProviderAccountId> {
    let declared = broker
        .sessions
        .lock()
        .get(session)
        .map(|launch| launch.provider_account_id.clone());
    let staged = broker
        .staged_reset_declarations
        .lock()
        .get(session)
        .map(|staged| staged.session.provider_account_id.clone());
    declared.into_iter().chain(staged).collect()
}

/// The leader is a member of exactly this containment incarnation.
#[cfg(target_os = "linux")]
fn containment_member(pid: u32, identity: &crate::cgroup::ContainmentIdentity) -> Result<bool> {
    use std::os::unix::fs::MetadataExt as _;
    if crate::boot_identity::current()? != Some(identity.boot()) {
        return Ok(false);
    }
    let membership = std::fs::read_to_string(format!("/proc/{pid}/cgroup"))?;
    let Some(relative) = membership.lines().find_map(|line| line.strip_prefix("0::")) else {
        return Ok(false);
    };
    let directory =
        std::path::Path::new(crate::cgroup::CGROUP_ROOT).join(relative.trim_start_matches('/'));
    if directory != identity.directory {
        return Ok(false);
    }
    let root = std::fs::metadata(crate::cgroup::CGROUP_ROOT)?;
    let group = std::fs::symlink_metadata(&identity.directory)?;
    Ok(root.dev() == identity.device
        && identity.root_inode == Some(root.ino())
        && group.dev() == identity.device
        && group.ino() == identity.inode)
}

#[cfg(not(target_os = "linux"))]
fn containment_member(_: u32, _: &crate::cgroup::ContainmentIdentity) -> Result<bool> {
    Ok(false)
}

impl Broker {
    /// Caller holds `direct_worker_pids`. A binding needs the current agent's
    /// unsettled named, contained receipt, a consistent account and exact
    /// group membership; anything else adopts without settlement.
    fn adopted_settlement(
        &self,
        key: &SessionAgentKey,
        epoch: &str,
        pid: u32,
        declared: &[ProviderAccountId],
    ) -> Result<Option<Settlement>> {
        let store = &self.args.provider_store;
        let Some(receipt) = store.account_worker_exit(key)? else {
            return Ok(None);
        };
        let Some(identity) = receipt.containment.clone() else {
            return Ok(None);
        };
        if receipt.tree_exited || receipt.account.is_default() {
            return Ok(None);
        }
        let consistent = match store.session_agent_journal(key)?.current {
            Some(agent) => agent.provider_account_id == receipt.account,
            None => declared.iter().all(|account| *account == receipt.account),
        };
        if !consistent || !containment_member(pid, &identity)? {
            return Ok(None);
        }
        Ok(Some(Settlement {
            key: key.clone(),
            account: receipt.account,
            launch: receipt.launch,
            identity,
            epoch: epoch.into(),
            pid,
        }))
    }

    /// Caller holds `direct_worker_pids` and has just recorded `pid`. The
    /// first registration of an adopted PID returns its new observer slot; a
    /// later registration of that PID only fills a still empty slot.
    pub(in crate::machine_broker) fn bind_adopted_settlement(
        &self,
        key: &SessionAgentKey,
        epoch: &str,
        pid: u32,
        declared: &[ProviderAccountId],
        first: bool,
    ) -> Option<Arc<Mutex<Option<Settlement>>>> {
        let session = key.session_id();
        let mut slots = self.direct_eras.settlements.lock();
        let existing = slots
            .get(session)
            .filter(|(slot_pid, _)| *slot_pid == pid)
            .map(|(_, slot)| Arc::clone(slot));
        if !first && existing.as_ref().is_none_or(|slot| slot.lock().is_some()) {
            return None;
        }
        let settlement = self
            .adopted_settlement(key, epoch, pid, declared)
            .inspect_err(|error| {
                tracing::warn!(session, %error, "adopted Direct worker binds no exit settlement");
            })
            .ok()
            .flatten();
        if first {
            let slot = Arc::new(Mutex::new(settlement));
            slots.insert(session.into(), (pid, Arc::clone(&slot)));
            return Some(slot);
        }
        if let Some(slot) = existing {
            let mut slot = slot.lock();
            if slot.is_none() {
                *slot = settlement;
            }
        }
        None
    }

    fn release_settlement_slot(&self, session: &str, slot: &Arc<Mutex<Option<Settlement>>>) {
        let mut slots = self.direct_eras.settlements.lock();
        if slots
            .get(session)
            .is_some_and(|(_, current)| Arc::ptr_eq(current, slot))
        {
            slots.remove(session);
        }
    }

    /// Passive confirmation only: never signals. `record_account_worker_exit`
    /// rechecks account and exact launch under `auth_candidates`.
    fn settle_adopted_exit(&self, binding: &Settlement) -> Result<()> {
        #[cfg(test)]
        anyhow::ensure!(
            !self
                .direct_eras
                .fail_confirm
                .lock()
                .contains(binding.key.session_id()),
            "injected containment confirmation failure"
        );
        binding.identity.confirm_empty()?;
        self.args.provider_store.record_account_worker_exit(
            &binding.key,
            &binding.account,
            binding.launch,
        )
    }

    /// Caller holds `direct_worker_pids`, as every launch-owner writer does.
    /// `true` once the owner is settled or no longer this adoption's.
    fn mark_adopted_owner_exited(&self, session: &str, epoch: &str, pid: u32) -> bool {
        let store = &self.args.provider_store;
        match store.agent_launch_owner(session) {
            Ok(Some(owner)) if owner.exited => true,
            Ok(Some(mut owner)) if owner.epoch == epoch && owner.pid == Some(pid) => {
                owner.exited = true;
                store.persist_agent_launch_owner(&owner).is_ok()
            }
            Ok(_) => true,
            Err(error) => {
                tracing::warn!(session, %error, "retrying adopted Direct owner exit observation");
                false
            }
        }
    }

    /// One passive poll after a failed confirmation; `true` when finished.
    fn poll_unsettled_adoption(&self, binding: &Settlement) -> bool {
        let session = binding.key.session_id();
        let _workers = self.direct_worker_pids.lock();
        let receipt = match self.args.provider_store.account_worker_exit(&binding.key) {
            Ok(receipt) => receipt,
            Err(error) => {
                tracing::warn!(session, %error, "adopted Direct exit receipt unreadable");
                return false;
            }
        };
        // A receipt for another launch is not this observer's to write.
        let Some(receipt) = receipt.filter(|receipt| receipt.launch == binding.launch) else {
            return true;
        };
        if !receipt.tree_exited && self.settle_adopted_exit(binding).is_err() {
            return false;
        }
        self.mark_adopted_owner_exited(session, &binding.epoch, binding.pid)
    }
}

/// Exit observer for an adopted Direct worker, which has no Child reaper in
/// this broker. It is installed before the live PID is published to stop and
/// replacement paths.
pub(in crate::machine_broker) async fn observe_adopted_direct_exit(
    broker: Weak<Broker>,
    owner: LaunchOwner,
    pid: u32,
    slot: Arc<Mutex<Option<Settlement>>>,
) {
    let session = owner.session_id.as_str();
    let mut settled = false;
    let unsettled = loop {
        let Some(live) = broker.upgrade() else {
            return;
        };
        {
            let mut workers = live.direct_worker_pids.lock();
            if workers.get(session) != Some(&pid) {
                live.release_settlement_slot(session, &slot);
                return;
            }
            if !super::super::direct_worker_group_exists(pid) {
                let binding = slot.lock().clone();
                if let Some(binding) = binding.filter(|_| !settled) {
                    if let Err(error) = live.settle_adopted_exit(&binding) {
                        // Release the gone leader so stop and recycle are not
                        // deadlocked; the unsettled receipt stays the fence.
                        tracing::warn!(session, %error, "adopted Direct worker tree exit unconfirmed");
                        workers.remove(session);
                        break binding;
                    }
                    settled = true;
                }
                // A missing or different durable record is not ours to
                // overwrite; this exact in-memory group is gone either way.
                if live.mark_adopted_owner_exited(session, &owner.epoch, pid) {
                    workers.remove(session);
                    drop(workers);
                    live.release_settlement_slot(session, &slot);
                    return;
                }
            }
        }
        drop(live);
        tokio::time::sleep(super::super::DIRECT_WORKER_EXIT_POLL_INTERVAL).await;
    };
    loop {
        tokio::time::sleep(super::super::DIRECT_WORKER_EXIT_POLL_INTERVAL).await;
        let Some(live) = broker.upgrade() else {
            return;
        };
        if live.poll_unsettled_adoption(&unsettled) {
            live.release_settlement_slot(session, &slot);
            return;
        }
    }
}
