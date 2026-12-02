//! Durable pre-reload rollback state, atomic commit confirmation, stop-attempt
//! phase persistence, restart recovery, and uncertain-timeout reconciliation
//! for [`Hub`] Provider reloads.

use super::*;

/// Dispatch progress of a Provider reload, persisted inside the durable
/// rollback setting so restart recovery never rolls back a reset after its
/// `StopSession` may already have reached the Machine (R2-H1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ReloadDispatchPhase {
    /// Target pin + rollback intent committed; no `StopSession("reset-...")`
    /// has been written to the Machine yet.
    #[default]
    BeforeStopAttempt,
    /// A `StopSession("reset-...")` for `stop_command_id` was durably marked
    /// before socket write. Restart recovery must not roll back without an
    /// explicit pre-effect refusal from Machine for that exact command ID.
    StopAttempted,
}

/// Pre-reload release state captured by [`Hub::begin_provider_reload`] so a
/// reset cancelled before its stop leaves (or interrupted by a Controller
/// restart before the replacement runs) can restore the surviving worker's
/// exact binding.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct ProviderReloadRollback {
    pub(super) version: String,
    pub(super) digest: String,
    pub(super) behavior: Option<cowboy_provider_sdk::ProviderBehaviorContract>,
    pub(super) target_version: String,
    pub(super) target_digest: String,
    #[serde(default)]
    pub(super) phase: ReloadDispatchPhase,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) stop_command_id: Option<String>,
}

impl ProviderReloadRollback {
    pub(crate) fn target_version(&self) -> &str {
        &self.target_version
    }

    pub(crate) fn target_digest(&self) -> &str {
        &self.target_digest
    }

    /// Whether a rollback is safe for this dispatch phase. Once a stop was
    /// attempted, rollback requires an explicit pre-effect Machine refusal
    /// correlated to that exact `stop_command_id` (R2-H1, R2-M4).
    pub(crate) fn allows_rollback(&self, pre_effect_stop_id: Option<&str>) -> bool {
        match self.phase {
            ReloadDispatchPhase::BeforeStopAttempt => true,
            ReloadDispatchPhase::StopAttempted => {
                pre_effect_stop_id.is_some()
                    && self.stop_command_id.as_deref() == pre_effect_stop_id
            }
        }
    }
}

#[derive(Debug, Clone)]
pub(in crate::core) struct ProviderReloadRollbackSlot {
    pub(super) rollback: ProviderReloadRollback,
    pub(super) in_flight: bool,
    pub(super) uncertain: bool,
    pub(super) commit_ack: Option<Arc<tokio::sync::Mutex<Option<hub_managed_calls::StoreAckRx>>>>,
    pub(super) commit_confirmed: bool,
    pub(super) commit_failed: Option<String>,
    pub(super) stop_attempt_confirmed: Option<String>,
}

/// Outcome of waiting for the atomic `ReloadProviderWithRollback` store
/// transaction before dispatching reset frames to Machine (R2-H7).
pub(crate) enum ReloadCommitOutcome {
    Confirmed,
    PendingRetry,
    Failed(String),
}

/// Outcome of durably marking `ReloadDispatchPhase::StopAttempted` before
/// writing `StopSession("reset-...")` to Machine (R2-H1).
pub(crate) enum StopAttemptOutcome {
    Confirmed,
    Rejected(String),
}

/// Result of reconciling an uncertain timed-out rollback against the
/// authoritative durable SQL row (R2-H2).
pub(crate) enum UncertainRollbackReconcile {
    RestoredHub,
    StillPendingInStore,
    Superseded,
}

/// Prepared two-phase rollback awaiting FIFO store confirmation before Hub
/// restores the pre-reload release pin.
#[derive(Debug, Clone)]
pub(crate) struct PreparedProviderReloadRollback {
    session_id: String,
    rollback: ProviderReloadRollback,
}

/// Result of preparing a Provider reload rollback through the FIFO store writer.
pub(crate) enum PrepareProviderReloadRollback {
    /// No rollback applies (cleared, no matching rollback, or kept worker does
    /// not match the exact pre-reload identity).
    NotApplicable,
    /// No store writer attached (in-memory test mode); Hub already restored.
    AppliedWithoutStore,
    /// Acknowledged `StoreWrite::RollbackProvider` was enqueued in FIFO order.
    /// Await `StoreAckRx`; call [`Hub::commit_provider_reload_rollback`] only
    /// when `Ok(Ok(true))` confirms the DB binding.
    Pending(
        Box<PreparedProviderReloadRollback>,
        hub_managed_calls::StoreAckRx,
    ),
    /// Store queue was full or closed; Hub memory was not mutated.
    StoreRejected(&'static str),
}

type CancelledUpdateRecord = (ProviderUpdate, String, String, String);

pub(super) fn rollback_setting_key(session_id: &str) -> String {
    format!(
        "{}{session_id}",
        settings_keys::SESSION_PROVIDER_RELOAD_ROLLBACK_PREFIX
    )
}

fn worker_matches_rollback(
    session: &Session,
    rollback: &ProviderReloadRollback,
    worker: &WorkerSnapshot,
) -> bool {
    if !worker.has_connected_owner()
        || matches!(worker.state, WorkerState::Exited | WorkerState::Crashed)
        || worker.agent_session_id != session.meta.agent_session_id
    {
        return false;
    }
    let Some(launch) = worker.launch.as_ref() else {
        return false;
    };
    launch.session_id == session.meta.id
        && launch.provider == session.meta.provider
        && launch.provider_account_id == session.meta.provider_account_id
        && launch.provider_auth_generation == session.meta.provider_auth_generation
        && launch.cwd == session.meta.cwd
        && launch.execution_binding == session.meta.execution_binding
        && launch.system == session.meta.system
        && launch.provider_behavior == rollback.behavior
        && launch.provider_version == rollback.version
        && launch.provider_generation_digest == rollback.digest
        && session.meta.provider_version == rollback.target_version
        && session.meta.provider_generation_digest == rollback.target_digest
}

fn restore_session_meta_from_rollback(
    session: &mut Session,
    rollback: &ProviderReloadRollback,
) -> Option<CancelledUpdateRecord> {
    session.meta.provider_version.clone_from(&rollback.version);
    session
        .meta
        .provider_generation_digest
        .clone_from(&rollback.digest);
    session
        .meta
        .provider_behavior
        .clone_from(&rollback.behavior);
    session.config_previews.initial = None;
    session.lifecycle_epoch = session.lifecycle_epoch.wrapping_add(1);
    take_cancelled_update_record(session, &rollback.target_version, &rollback.target_digest)
}

fn take_cancelled_update_record(
    session: &mut Session,
    target_version: &str,
    target_digest: &str,
) -> Option<CancelledUpdateRecord> {
    session
        .meta
        .provider_update
        .take_if(|update| update.to == target_version)
        .map(|update| {
            (
                update,
                session.meta.machine_id.clone(),
                session.meta.provider.clone(),
                target_digest.to_owned(),
            )
        })
}

enum RollbackPreparePlan {
    NotApplicable {
        cancelled_update: Option<CancelledUpdateRecord>,
        clear_rollback: bool,
    },
    AppliedWithoutStore {
        cancelled_update: Option<CancelledUpdateRecord>,
    },
    Enqueued(
        Box<PreparedProviderReloadRollback>,
        hub_managed_calls::StoreAckRx,
    ),
    StoreRejected(&'static str),
}

impl Hub {
    pub(crate) fn clear_provider_reload_rollback(&self, session_id: &str) {
        self.inner
            .provider_reload_rollbacks
            .lock()
            .remove(session_id);
        let key = rollback_setting_key(session_id);
        if self.setting(&key).is_some() {
            self.set_setting(key, serde_json::Value::Null);
        }
    }

    pub(crate) fn has_active_or_uncertain_provider_reload_rollback(
        &self,
        session_id: &str,
    ) -> bool {
        self.inner
            .provider_reload_rollbacks
            .lock()
            .get(session_id)
            .is_some_and(|slot| slot.in_flight || slot.uncertain)
    }

    /// Wait until the atomic `ReloadProviderWithRollback` transaction for
    /// `expected_target` has durably committed before dispatching reset frames
    /// to Machine (R2-H7). On timeout the ack receiver is retained so a later
    /// send pass continues waiting without duplicating the transaction.
    pub(crate) async fn confirm_provider_reload_committed(
        &self,
        session_id: &str,
        expected_target: (&str, &str),
        timeout: std::time::Duration,
    ) -> ReloadCommitOutcome {
        let (target_version, target_digest) = expected_target;
        let commit_ack = {
            let rollbacks = self.inner.provider_reload_rollbacks.lock();
            let Some(slot) = rollbacks.get(session_id).filter(|slot| {
                slot.rollback.target_version == target_version
                    && slot.rollback.target_digest == target_digest
            }) else {
                return ReloadCommitOutcome::Confirmed;
            };
            if slot.commit_confirmed {
                return ReloadCommitOutcome::Confirmed;
            }
            if let Some(reason) = &slot.commit_failed {
                return ReloadCommitOutcome::Failed(reason.clone());
            }
            slot.commit_ack.clone()
        };
        let Some(commit_ack) = commit_ack else {
            return ReloadCommitOutcome::Confirmed;
        };
        let mut rx_guard = commit_ack.lock().await;
        {
            let rollbacks = self.inner.provider_reload_rollbacks.lock();
            let Some(slot) = rollbacks.get(session_id).filter(|slot| {
                slot.rollback.target_version == target_version
                    && slot.rollback.target_digest == target_digest
            }) else {
                return ReloadCommitOutcome::Confirmed;
            };
            if slot.commit_confirmed {
                return ReloadCommitOutcome::Confirmed;
            }
            if let Some(reason) = &slot.commit_failed {
                return ReloadCommitOutcome::Failed(reason.clone());
            }
        }
        let Some(mut rx) = rx_guard.take() else {
            return ReloadCommitOutcome::Confirmed;
        };
        match tokio::time::timeout(timeout, &mut rx).await {
            Ok(Ok(Ok(true))) => {
                if let Some(slot) = self
                    .inner
                    .provider_reload_rollbacks
                    .lock()
                    .get_mut(session_id)
                    && slot.rollback.target_version == target_version
                    && slot.rollback.target_digest == target_digest
                {
                    slot.commit_confirmed = true;
                }
                ReloadCommitOutcome::Confirmed
            }
            Err(_) => {
                *rx_guard = Some(rx);
                ReloadCommitOutcome::PendingRetry
            }
            Ok(outcome) => {
                let reason = match outcome {
                    Ok(Ok(false)) => "atomic Provider reload transaction did not apply".to_owned(),
                    Ok(Err(error)) => error,
                    Err(_) => "store writer dropped Provider reload acknowledgment".to_owned(),
                    Ok(Ok(true)) => unreachable!(),
                };
                if let Some(slot) = self
                    .inner
                    .provider_reload_rollbacks
                    .lock()
                    .get_mut(session_id)
                    && slot.rollback.target_version == target_version
                    && slot.rollback.target_digest == target_digest
                {
                    slot.commit_failed = Some(reason.clone());
                }
                ReloadCommitOutcome::Failed(reason)
            }
        }
    }

    /// Durably persist `ReloadDispatchPhase::StopAttempted` together with
    /// `stop_command_id` BEFORE writing `StopSession("reset-...")` to Machine
    /// so a Controller restart after the stop leaves can never roll back a
    /// reset already underway (R2-H1).
    pub(crate) async fn persist_reload_stop_attempted(
        &self,
        session_id: &str,
        stop_command_id: &str,
        timeout: std::time::Duration,
    ) -> StopAttemptOutcome {
        let Some((rollback, in_flight, _uncertain)) =
            self.load_provider_reload_rollback(session_id)
        else {
            return StopAttemptOutcome::Confirmed;
        };
        if in_flight {
            return StopAttemptOutcome::Rejected(
                "Provider reload rollback is already in flight".to_owned(),
            );
        }
        if let Some(slot) = self.inner.provider_reload_rollbacks.lock().get(session_id)
            && slot.rollback.target_version == rollback.target_version
            && slot.rollback.target_digest == rollback.target_digest
            && slot.stop_attempt_confirmed.as_deref() == Some(stop_command_id)
        {
            return StopAttemptOutcome::Confirmed;
        }
        match self
            .confirm_provider_reload_committed(
                session_id,
                (&rollback.target_version, &rollback.target_digest),
                timeout,
            )
            .await
        {
            ReloadCommitOutcome::Confirmed => {}
            ReloadCommitOutcome::PendingRetry => {
                return StopAttemptOutcome::Rejected(
                    "Provider reload persistence commit still pending".to_owned(),
                );
            }
            ReloadCommitOutcome::Failed(error) => {
                return StopAttemptOutcome::Rejected(error);
            }
        }
        let mut updated = rollback;
        updated.phase = ReloadDispatchPhase::StopAttempted;
        updated.stop_command_id = Some(stop_command_id.to_owned());
        let key = rollback_setting_key(session_id);
        let value = match serde_json::to_value(&updated) {
            Ok(value) => value,
            Err(error) => {
                return StopAttemptOutcome::Rejected(format!(
                    "serializing reload stop phase: {error}"
                ));
            }
        };
        let Some(tx) = self.inner.store_tx.as_ref() else {
            self.inner.settings.lock().insert(key, value);
            self.inner.provider_reload_rollbacks.lock().insert(
                session_id.to_owned(),
                ProviderReloadRollbackSlot {
                    rollback: updated,
                    in_flight: false,
                    uncertain: false,
                    commit_ack: None,
                    commit_confirmed: true,
                    commit_failed: None,
                    stop_attempt_confirmed: Some(stop_command_id.to_owned()),
                },
            );
            return StopAttemptOutcome::Confirmed;
        };
        let (ack_id, rx) = self.inner.store_acks.allocate();
        if !tx.send(StoreWrite::PutSetting {
            key: key.clone(),
            value: value.clone(),
        }) {
            self.inner.store_acks.cancel(ack_id);
            return StopAttemptOutcome::Rejected(
                "store queue full before persisting reload stop phase".to_owned(),
            );
        }
        if !tx.send(StoreWrite::Barrier {
            ack_id: Some(ack_id),
        }) {
            self.inner.store_acks.cancel(ack_id);
            return StopAttemptOutcome::Rejected(
                "store queue full before reload stop phase barrier".to_owned(),
            );
        }
        self.inner.settings.lock().insert(key, value);
        {
            let mut rollbacks = self.inner.provider_reload_rollbacks.lock();
            if let Some(slot) = rollbacks.get_mut(session_id)
                && slot.rollback.target_version == updated.target_version
                && slot.rollback.target_digest == updated.target_digest
            {
                slot.rollback = updated.clone();
            } else {
                rollbacks.insert(
                    session_id.to_owned(),
                    ProviderReloadRollbackSlot {
                        rollback: updated.clone(),
                        in_flight: false,
                        uncertain: false,
                        commit_ack: None,
                        commit_confirmed: true,
                        commit_failed: None,
                        stop_attempt_confirmed: None,
                    },
                );
            }
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Ok(true))) => {
                if let Some(slot) = self
                    .inner
                    .provider_reload_rollbacks
                    .lock()
                    .get_mut(session_id)
                    && slot.rollback.target_version == updated.target_version
                    && slot.rollback.target_digest == updated.target_digest
                {
                    slot.stop_attempt_confirmed = Some(stop_command_id.to_owned());
                }
                StopAttemptOutcome::Confirmed
            }
            Ok(Ok(Ok(false))) => {
                StopAttemptOutcome::Rejected("reload stop phase barrier did not confirm".to_owned())
            }
            Ok(Ok(Err(error))) => StopAttemptOutcome::Rejected(error),
            Ok(Err(_)) => StopAttemptOutcome::Rejected(
                "store writer dropped reload stop phase barrier".to_owned(),
            ),
            Err(_) => StopAttemptOutcome::Rejected(
                "timed out waiting for durable reload stop phase barrier".to_owned(),
            ),
        }
    }

    fn load_provider_reload_rollback(
        &self,
        session_id: &str,
    ) -> Option<(ProviderReloadRollback, bool, bool)> {
        if let Some(slot) = self
            .inner
            .provider_reload_rollbacks
            .lock()
            .get(session_id)
            .cloned()
        {
            return Some((slot.rollback, slot.in_flight, slot.uncertain));
        }
        let value = self.setting(&rollback_setting_key(session_id))?;
        serde_json::from_value::<ProviderReloadRollback>(value)
            .ok()
            .map(|rollback| (rollback, false, false))
    }

    /// True while a cancelled Provider reload is actively awaiting FIFO store
    /// confirmation (or reconciling an uncertain timeout) for `worker`'s exact
    /// pre-reload binding.
    pub(crate) fn is_provider_reload_rollback_in_flight_for_worker(
        &self,
        worker: &WorkerSnapshot,
    ) -> bool {
        let Some(slot) = self
            .inner
            .provider_reload_rollbacks
            .lock()
            .get(&worker.session_id)
            .filter(|slot| slot.in_flight || slot.uncertain)
            .cloned()
        else {
            return false;
        };
        self.inner
            .sessions
            .lock()
            .get(&worker.session_id)
            .is_some_and(|session| worker_matches_rollback(session, &slot.rollback, worker))
    }

    pub(crate) fn has_uncertain_provider_reload_rollback_for_worker(
        &self,
        worker: &WorkerSnapshot,
    ) -> Option<ProviderReloadRollback> {
        let slot = self
            .inner
            .provider_reload_rollbacks
            .lock()
            .get(&worker.session_id)
            .filter(|slot| slot.uncertain)
            .cloned()?;
        self.inner
            .sessions
            .lock()
            .get(&worker.session_id)
            .filter(|session| worker_matches_rollback(session, &slot.rollback, worker))
            .map(|_| slot.rollback)
    }

    pub(crate) fn mark_provider_reload_rollback_uncertain(
        &self,
        prepared: &PreparedProviderReloadRollback,
    ) {
        let mut rollbacks = self.inner.provider_reload_rollbacks.lock();
        if let Some(slot) = rollbacks.get_mut(&prepared.session_id)
            && slot.rollback.target_version == prepared.rollback.target_version
            && slot.rollback.target_digest == prepared.rollback.target_digest
        {
            slot.in_flight = true;
            slot.uncertain = true;
        }
    }

    /// Reconcile a timed-out uncertain rollback against the authoritative SQL
    /// row read directly from `Store::session_provider_release` (R2-H2).
    pub(crate) fn reconcile_uncertain_provider_reload_rollback_from_store(
        &self,
        worker: &WorkerSnapshot,
        durable_version: &str,
        durable_digest: &str,
        durable_auth_generation: Option<u64>,
    ) -> UncertainRollbackReconcile {
        let Some(rollback) = self.has_uncertain_provider_reload_rollback_for_worker(worker) else {
            return UncertainRollbackReconcile::Superseded;
        };
        if durable_version == rollback.target_version && durable_digest == rollback.target_digest {
            return UncertainRollbackReconcile::StillPendingInStore;
        }
        let outcome = {
            let mut sessions = self.inner.sessions.lock();
            let Some(session) = sessions.get_mut(&worker.session_id) else {
                return UncertainRollbackReconcile::Superseded;
            };
            let auth_matches = session.meta.provider_account_id.is_default()
                || session.meta.provider_auth_generation == durable_auth_generation;
            if auth_matches
                && durable_version == rollback.version
                && durable_digest == rollback.digest
                && worker_matches_rollback(session, &rollback, worker)
            {
                Some(restore_session_meta_from_rollback(session, &rollback))
            } else {
                None
            }
        };
        if let Some(cancelled_update) = outcome {
            self.clear_provider_reload_rollback(&worker.session_id);
            self.finish_cancelled_provider_update(&worker.session_id, cancelled_update, true);
            UncertainRollbackReconcile::RestoredHub
        } else {
            self.clear_slot_in_flight_flags(&worker.session_id, &rollback);
            UncertainRollbackReconcile::Superseded
        }
    }

    /// Restore Hub in-memory to the pre-reload binding ONLY when the atomic
    /// `ReloadProviderWithRollback` transaction definitively failed before
    /// committing to SQL (so SQL still holds the pre-reload binding and no
    /// reset frame ever reached Machine; R2-H7).
    pub(crate) fn rollback_uncommitted_provider_reload(
        &self,
        session_id: &str,
        expected_target: (&str, &str),
    ) -> bool {
        let (target_version, target_digest) = expected_target;
        let Some((rollback, _, _)) = self.load_provider_reload_rollback(session_id) else {
            return false;
        };
        if rollback.target_version != target_version || rollback.target_digest != target_digest {
            return false;
        }
        let cancelled_update = {
            let mut sessions = self.inner.sessions.lock();
            let Some(session) = sessions.get_mut(session_id) else {
                return false;
            };
            if session.meta.provider_version != target_version
                || session.meta.provider_generation_digest != target_digest
            {
                return false;
            }
            restore_session_meta_from_rollback(session, &rollback)
        };
        self.inner
            .provider_reload_rollbacks
            .lock()
            .remove(session_id);
        self.inner
            .settings
            .lock()
            .remove(&rollback_setting_key(session_id));
        self.finish_cancelled_provider_update(session_id, cancelled_update, true);
        true
    }

    /// Look up a durable pre-reload rollback that matches a live connected
    /// worker after a Controller restart, returning the rollback record and the
    /// candidate restored `SessionMeta` to confirm against SQL before mutating
    /// Hub. Only applies while `phase == BeforeStopAttempt` (R2-H1).
    pub(crate) fn restarted_provider_reload_rollback(
        &self,
        worker: &WorkerSnapshot,
    ) -> Option<(ProviderReloadRollback, SessionMeta)> {
        let (rollback, in_flight, uncertain) =
            self.load_provider_reload_rollback(&worker.session_id)?;
        if in_flight || uncertain || rollback.phase != ReloadDispatchPhase::BeforeStopAttempt {
            return None;
        }
        let sessions = self.inner.sessions.lock();
        let session = sessions.get(&worker.session_id)?;
        if !worker_matches_rollback(session, &rollback, worker) {
            return None;
        }
        let mut restored = session.meta.clone();
        restored.provider_version.clone_from(&rollback.version);
        restored
            .provider_generation_digest
            .clone_from(&rollback.digest);
        restored.provider_behavior.clone_from(&rollback.behavior);
        Some((rollback, restored))
    }

    /// Commit a restart-recovered rollback into Hub ONLY after SQL confirmed
    /// `rollback_provider_reload` for `(rollback.target_version, rollback.target_digest)`.
    pub(crate) fn commit_restarted_provider_reload_rollback(
        &self,
        worker: &WorkerSnapshot,
        rollback: &ProviderReloadRollback,
    ) -> bool {
        let outcome = {
            let mut sessions = self.inner.sessions.lock();
            let Some(session) = sessions.get_mut(&worker.session_id) else {
                return false;
            };
            if !worker_matches_rollback(session, rollback, worker) {
                return false;
            }
            let abandoned = restore_session_meta_from_rollback(session, rollback);
            (session.meta.machine_id.clone(), abandoned)
        };
        let (machine, abandoned) = outcome;
        self.clear_provider_reload_rollback(&worker.session_id);
        tracing::warn!(
            session = %worker.session_id,
            %machine,
            version = %rollback.version,
            digest = %rollback.digest,
            abandoned_target = %rollback.target_version,
            had_active_update = abandoned.is_some(),
            "recovered interrupted Provider reload rollback for surviving worker after restart"
        );
        self.broadcast_session(&worker.session_id);
        true
    }

    /// Phase 1 of cancelling an in-progress Provider reload whose reset
    /// declaration was denied before its stop reached the Machine (or refused
    /// by Machine before any effect for `pre_effect_stop_id`).
    pub(crate) fn prepare_provider_reload_rollback(
        &self,
        session_id: &str,
        kept_worker: Option<&WorkerSnapshot>,
        expected_target: (&str, &str),
        cleared: bool,
        pre_effect_stop_id: Option<&str>,
    ) -> PrepareProviderReloadRollback {
        let (target_version, target_digest) = expected_target;
        let matching_rollback = self
            .load_provider_reload_rollback(session_id)
            .map(|(rollback, _, _)| rollback)
            .filter(|rollback| {
                rollback.target_version == target_version
                    && rollback.target_digest == target_digest
                    && rollback.allows_rollback(pre_effect_stop_id)
            });
        let plan = self.build_rollback_prepare_plan(
            session_id,
            kept_worker,
            expected_target,
            cleared,
            matching_rollback,
        );
        match plan {
            RollbackPreparePlan::NotApplicable {
                cancelled_update,
                clear_rollback,
            } => {
                if clear_rollback {
                    self.clear_provider_reload_rollback(session_id);
                }
                self.finish_cancelled_provider_update(session_id, cancelled_update, false);
                PrepareProviderReloadRollback::NotApplicable
            }
            RollbackPreparePlan::AppliedWithoutStore { cancelled_update } => {
                self.clear_provider_reload_rollback(session_id);
                self.finish_cancelled_provider_update(session_id, cancelled_update, true);
                PrepareProviderReloadRollback::AppliedWithoutStore
            }
            RollbackPreparePlan::Enqueued(prepared, rx) => {
                PrepareProviderReloadRollback::Pending(prepared, rx)
            }
            RollbackPreparePlan::StoreRejected(reason) => {
                PrepareProviderReloadRollback::StoreRejected(reason)
            }
        }
    }

    fn build_rollback_prepare_plan(
        &self,
        session_id: &str,
        kept_worker: Option<&WorkerSnapshot>,
        expected_target: (&str, &str),
        cleared: bool,
        matching_rollback: Option<ProviderReloadRollback>,
    ) -> RollbackPreparePlan {
        let (target_version, target_digest) = expected_target;
        let mut sessions = self.inner.sessions.lock();
        let Some(session) = sessions.get_mut(session_id) else {
            return RollbackPreparePlan::NotApplicable {
                cancelled_update: None,
                clear_rollback: false,
            };
        };
        let target_still_active = session.meta.provider_version == target_version
            && session.meta.provider_generation_digest == target_digest;
        let can_rollback = !cleared
            && target_still_active
            && matching_rollback
                .as_ref()
                .zip(kept_worker)
                .is_some_and(|(rollback, worker)| {
                    worker_matches_rollback(session, rollback, worker)
                });
        if !can_rollback {
            let cancelled_update = target_still_active
                .then(|| take_cancelled_update_record(session, target_version, target_digest))
                .flatten();
            return RollbackPreparePlan::NotApplicable {
                cancelled_update,
                clear_rollback: matching_rollback.is_some() && target_still_active,
            };
        }
        let rollback = matching_rollback.expect("checked Some above");
        let Some(tx) = self.inner.store_tx.as_ref() else {
            let cancelled_update = restore_session_meta_from_rollback(session, &rollback);
            return RollbackPreparePlan::AppliedWithoutStore { cancelled_update };
        };
        let mut restored = session.meta.clone();
        restored.provider_version.clone_from(&rollback.version);
        restored
            .provider_generation_digest
            .clone_from(&rollback.digest);
        restored.provider_behavior.clone_from(&rollback.behavior);
        let (ack_id, rx) = self.inner.store_acks.allocate();
        let sent = tx.send(StoreWrite::RollbackProvider {
            meta: Box::new(restored),
            expected_target_version: rollback.target_version.clone(),
            expected_target_digest: rollback.target_digest.clone(),
            ack_id: Some(ack_id),
        });
        if !sent {
            self.inner.store_acks.cancel(ack_id);
            return RollbackPreparePlan::StoreRejected("store write queue full or closed");
        }
        self.inner.provider_reload_rollbacks.lock().insert(
            session_id.to_owned(),
            ProviderReloadRollbackSlot {
                rollback: rollback.clone(),
                in_flight: true,
                uncertain: false,
                commit_ack: None,
                commit_confirmed: true,
                commit_failed: None,
                stop_attempt_confirmed: rollback.stop_command_id.clone(),
            },
        );
        RollbackPreparePlan::Enqueued(
            Box::new(PreparedProviderReloadRollback {
                session_id: session_id.to_owned(),
                rollback,
            }),
            rx,
        )
    }

    fn clear_slot_in_flight_flags(&self, session_id: &str, rollback: &ProviderReloadRollback) {
        if let Some(slot) = self
            .inner
            .provider_reload_rollbacks
            .lock()
            .get_mut(session_id)
            && slot.rollback.target_version == rollback.target_version
            && slot.rollback.target_digest == rollback.target_digest
        {
            slot.in_flight = false;
            slot.uncertain = false;
        }
    }

    /// Phase 2a: commit a prepared rollback into Hub ONLY after SQL confirmed
    /// `Ok(true)` for the target-checked `RollbackProvider` write.
    pub(crate) fn commit_provider_reload_rollback(
        &self,
        prepared: PreparedProviderReloadRollback,
        kept_worker: &WorkerSnapshot,
    ) -> bool {
        let session_id = prepared.session_id;
        let rollback = prepared.rollback;
        let cancelled_update = {
            let mut sessions = self.inner.sessions.lock();
            let Some(session) = sessions.get_mut(&session_id) else {
                self.clear_slot_in_flight_flags(&session_id, &rollback);
                return false;
            };
            if !worker_matches_rollback(session, &rollback, kept_worker) {
                self.clear_slot_in_flight_flags(&session_id, &rollback);
                return false;
            }
            restore_session_meta_from_rollback(session, &rollback)
        };
        self.clear_provider_reload_rollback(&session_id);
        self.finish_cancelled_provider_update(&session_id, cancelled_update, true);
        true
    }

    /// Phase 2b: release an in-flight rollback that did not receive positive
    /// SQL confirmation (`Ok(false)`, error, timeout, or supersede).
    pub(crate) fn abort_provider_reload_rollback(
        &self,
        prepared: PreparedProviderReloadRollback,
        clear_persisted: bool,
        settle_failed_update: bool,
    ) {
        let session_id = prepared.session_id;
        let rollback = prepared.rollback;
        if clear_persisted {
            self.clear_provider_reload_rollback(&session_id);
        } else {
            self.clear_slot_in_flight_flags(&session_id, &rollback);
        }
        if !settle_failed_update {
            return;
        }
        let cancelled_update = {
            let mut sessions = self.inner.sessions.lock();
            sessions.get_mut(&session_id).and_then(|session| {
                (session.meta.provider_version == rollback.target_version
                    && session.meta.provider_generation_digest == rollback.target_digest)
                    .then(|| {
                        take_cancelled_update_record(
                            session,
                            &rollback.target_version,
                            &rollback.target_digest,
                        )
                    })
                    .flatten()
            })
        };
        self.finish_cancelled_provider_update(&session_id, cancelled_update, false);
    }

    fn finish_cancelled_provider_update(
        &self,
        session_id: &str,
        cancelled_update: Option<CancelledUpdateRecord>,
        did_rollback: bool,
    ) {
        if let Some((update, machine, provider, failed_digest)) = cancelled_update {
            let elapsed_ms = now_ms().saturating_sub(update.started_at_ms);
            tracing::warn!(
                session = %session_id,
                %machine,
                from = %update.from,
                to = %update.to,
                automatic = update.automatic,
                elapsed_ms,
                rolled_back = did_rollback,
                "Provider update cancelled; keeping surviving worker"
            );
            if update.automatic && !failed_digest.is_empty() {
                self.record_automatic_update_failure(
                    session_id,
                    &machine,
                    &provider,
                    &failed_digest,
                );
            }
            self.broadcast_session(session_id);
        } else if did_rollback {
            self.broadcast_session(session_id);
        }
    }
}
