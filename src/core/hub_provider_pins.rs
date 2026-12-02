//! Provider generation pins on sessions: auth recovery, dormant and workerless repins, missing generations, native bindings, reloads and release reconciliation.

use super::*;

/// Pre-reload release state captured by [`Hub::begin_provider_reload`] so a
/// reset cancelled before its stop leaves (or interrupted by a Controller
/// restart before the replacement runs) can restore the surviving worker's
/// exact binding.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct ProviderReloadRollback {
    version: String,
    digest: String,
    behavior: Option<cowboy_provider_sdk::ProviderBehaviorContract>,
    target_version: String,
    target_digest: String,
}

impl ProviderReloadRollback {
    pub(crate) fn target_version(&self) -> &str {
        &self.target_version
    }

    pub(crate) fn target_digest(&self) -> &str {
        &self.target_digest
    }
}

#[derive(Debug, Clone)]
pub(super) struct ProviderReloadRollbackSlot {
    rollback: ProviderReloadRollback,
    in_flight: bool,
}

/// Prepared two-phase rollback awaiting FIFO store confirmation before Hub
/// restores the pre-reload release pin.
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

fn rollback_setting_key(session_id: &str) -> String {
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

/// The release-transition guard needs the Hub-owned [`NamedReleaseCarry`],
/// so it stays beside the Hub rather than on the session record in `model`.
pub(crate) trait ProviderReleaseTransition {
    fn require_provider_release_transition(
        &self,
        version: &str,
        digest: &str,
        carry: Option<&NamedReleaseCarry>,
    ) -> Result<(), String>;
}

impl ProviderReleaseTransition for SessionMeta {
    fn require_provider_release_transition(
        &self,
        version: &str,
        digest: &str,
        carry: Option<&NamedReleaseCarry>,
    ) -> Result<(), String> {
        if !self.provider_account_id.is_default()
            && (self.provider_version != version || self.provider_generation_digest != digest)
            && !carry.is_some_and(|carry| {
                carry.session_id == self.id
                    && self.provider_auth_generation == Some(carry.auth_generation)
                    && carry.version == version
                    && carry.digest == digest
            })
        {
            return Err("named account release change requires a verified login transition".into());
        }
        Ok(())
    }
}

fn update_failure_key(machine_id: &str, provider: &str, digest: &str) -> String {
    format!(
        "{}{machine_id}:{provider}:{digest}",
        settings_keys::PROVIDER_UPDATE_FAILURE_PREFIX
    )
}

impl Hub {
    /// Remember an unattended update that left a session crashed. The release
    /// hold is durable: a Controller restart must not let one bad release crash
    /// the next idle session.
    pub(super) fn record_automatic_update_failure(
        &self,
        session_id: &str,
        machine_id: &str,
        provider: &str,
        digest: &str,
    ) {
        self.set_setting(
            update_failure_key(machine_id, provider, digest),
            serde_json::json!(now_ms()),
        );
        self.inner
            .automatic_update_failed_sessions
            .lock()
            .insert(session_id.to_owned(), std::time::Instant::now());
    }

    /// Whether an unattended update to this exact release left a session on
    /// the Machine crashed within `window`. The update pass holds further
    /// unattended updates to it meanwhile, so one bad release cannot crash
    /// every idle session in turn.
    #[must_use]
    pub fn automatic_update_failed_within(
        &self,
        machine_id: &str,
        provider: &str,
        digest: &str,
        window: std::time::Duration,
    ) -> bool {
        let window = i64::try_from(window.as_millis()).unwrap_or(i64::MAX);
        self.setting(&update_failure_key(machine_id, provider, digest))
            .and_then(|at| at.as_i64())
            .is_some_and(|at| now_ms().saturating_sub(at) < window)
    }

    /// Whether this session's last unattended Provider update left it crashed
    /// and nothing has happened in it since. The idle policy leaves such a
    /// session alone until it is used or opened, instead of retrying the same
    /// resume on every release while nobody is there to see it fail.
    #[must_use]
    pub fn automatic_update_failed_since_activity(&self, session_id: &str) -> bool {
        let failed_at = self
            .inner
            .automatic_update_failed_sessions
            .lock()
            .get(session_id)
            .copied();
        failed_at.is_some_and(|failed_at| {
            // Compare the recorded instants. Two elapsed() calls observe
            // different "now"s; a scheduling pause between them could lift
            // this hold even though no session activity occurred.
            self.inner
                .sessions
                .lock()
                .get(session_id)
                .is_some_and(|session| session.last_activity <= failed_at)
        })
    }

    /// Return the native id only when Codex has had a user turn in the current
    /// context generation. An id allocated by `session/new` alone has no rollout
    /// and must not be handed to `session/load` after a restart.
    #[must_use]
    /// See `provider_version_portable`.
    pub fn provider_version_changeable(&self, session_id: &str) -> bool {
        let sessions = self.inner.sessions.lock();
        sessions
            .get(session_id)
            .is_some_and(provider_version_portable)
    }

    pub fn agent_session_id_for_resume(&self, session_id: &str) -> Option<String> {
        let forked = self.native_fork_settled(session_id);
        let sessions = self.inner.sessions.lock();
        let session = sessions.get(session_id)?;
        (forked || current_context_has_user_message(session))
            .then(|| session.meta.agent_session_id.clone())
            .flatten()
    }

    /// Reserve an idle session with an unresolved authentication failure for
    /// recovery after a newer compatible Service-auth generation reaches its
    /// Machine. The session deliberately retains its original auth generation:
    /// that generation owns the Provider runtime home containing the native
    /// session database and rollout. Machine credential reconciliation updates
    /// only the declared credential files in that home.
    pub fn begin_provider_auth_recovery(
        &self,
        session_id: &str,
        expected_status_revision: (Status, u64),
        expected_crash_detail: &str,
        expected_generation: u64,
        next_generation: u64,
    ) -> Result<bool, String> {
        if next_generation <= expected_generation {
            return Err("Provider auth generation must advance".to_owned());
        }
        let reserved = {
            let mut sessions = self.inner.sessions.lock();
            let session = sessions
                .get_mut(session_id)
                .ok_or_else(|| format!("unknown session {session_id:?}"))?;
            if (session.meta.status, session.lifecycle_epoch) != expected_status_revision
                || unresolved_crash_detail_for_session(session) != Some(expected_crash_detail)
                || session.meta.provider_auth_generation != Some(expected_generation)
                || session.in_flight
                || !matches!(session.meta.status, Status::Crashed | Status::Running)
            {
                false
            } else {
                session.meta.status = Status::Starting;
                session.lifecycle_epoch = session.lifecycle_epoch.wrapping_add(1);
                true
            }
        };
        if !reserved {
            return Ok(false);
        }
        if let Some(tx) = self.inner.store_tx.as_ref() {
            let _ = tx.send(StoreWrite::UpdateStatus {
                session_id: session_id.to_owned(),
                status: Status::Starting,
            });
        }
        self.push(
            session_id,
            Event::Lifecycle {
                status: Status::Starting,
                detail: Some("reloading synchronized Provider credentials".to_owned()),
            },
        );
        self.broadcast_session(session_id);
        Ok(true)
    }

    /// Move a dormant (exited, workerless) session's binding to another
    /// installed Provider generation without starting anything. The next open
    /// launches that generation with the same native resume as an explicit
    /// reload. Refuses unless the session is still exactly `expected` and
    /// still exited, so a racing open or prompt always wins.
    pub fn repin_dormant_provider(
        &self,
        expected: &SessionMeta,
        version: &str,
        digest: &str,
        behavior: &cowboy_provider_sdk::ProviderBehaviorContract,
        carry: Option<&NamedReleaseCarry>,
    ) -> Result<(), String> {
        self.repin_workerless_provider(expected, version, digest, behavior, false, carry)
    }

    /// A Machine rejected this session's launch because its pinned Provider
    /// generation is not installed there any more. Recorded for the Provider
    /// update pass, which moves the session to the installed release through
    /// [`Self::repin_missing_provider`]; an open or prompt cannot help it.
    pub fn note_provider_generation_missing(&self, session_id: &str) {
        let mut sessions = self.inner.sessions.lock();
        if let Some(session) = sessions.get_mut(session_id) {
            session.provider_generation_missing = true;
        }
    }

    /// Sessions whose last launch was rejected for a missing Provider generation.
    #[must_use]
    pub fn provider_generation_missing_sessions(&self) -> Vec<String> {
        self.inner
            .sessions
            .lock()
            .iter()
            .filter(|(_, session)| session.provider_generation_missing)
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// Forget a missing-generation note nothing can act on, so the pass stops
    /// resolving it; the next rejected launch records it again.
    pub fn clear_provider_generation_missing(&self, session_id: &str) {
        let mut sessions = self.inner.sessions.lock();
        if let Some(session) = sessions.get_mut(session_id) {
            session.provider_generation_missing = false;
        }
    }

    /// Move a session noted by [`Self::note_provider_generation_missing`] to
    /// an installed Provider generation. Like a dormant re-pin, except that a
    /// crashed session qualifies: its launch failed and nothing of it runs.
    /// Clears the note and records the move in the transcript, leaving the
    /// session exited so the next open launches the new generation.
    pub fn repin_missing_provider(
        &self,
        expected: &SessionMeta,
        version: &str,
        digest: &str,
        behavior: &cowboy_provider_sdk::ProviderBehaviorContract,
    ) -> Result<(), String> {
        self.repin_workerless_provider(expected, version, digest, behavior, true, None)?;
        self.set_status(
            &expected.id,
            Status::Exited,
            Some(format!(
                "Provider {} is no longer installed on {}; the session now opens on {version}",
                expected.provider_version, expected.machine_id
            )),
        );
        Ok(())
    }

    /// Project a binding already committed by the guarded Store writer. This
    /// deliberately enqueues no persistence write and never starts a worker.
    pub fn project_native_binding(
        &self,
        expected: &SessionMeta,
        target: &crate::provider_account::NativeProfileReceipt,
        behavior: &cowboy_provider_sdk::ProviderBehaviorContract,
    ) -> Result<(), String> {
        {
            let mut sessions = self.inner.sessions.lock();
            let session = sessions
                .get_mut(&expected.id)
                .ok_or_else(|| "session no longer exists".to_owned())?;
            let meta = &mut session.meta;
            if expected.provider_account_id.is_default()
                || target.account_id != expected.provider_account_id
                || target.provider_id != expected.provider
                || expected
                    .provider_auth_generation
                    .is_none_or(|old| old >= target.generation)
                || meta.closing
                || session.in_flight
                || meta.status != Status::Exited
                || meta.owner_user_id != expected.owner_user_id
                || meta.provider_account_id != expected.provider_account_id
                || meta.provider != expected.provider
                || meta.machine_id != expected.machine_id
            {
                return Err("native binding projection scope changed".into());
            }
            // The account and Provider are verified equal above. As in the
            // durable transition, only a persistent home of the same signed
            // Provider generation keeps the conversation.
            let keeps =
                crate::account_controls::keeps_conversation_across_sign_ins(&target.provider_id)
                    && meta.provider_generation_digest == target.generation_digest;
            if meta.provider_auth_generation == Some(target.generation)
                && meta.provider_version == target.provider_version
                && meta.provider_generation_digest == target.generation_digest
                && meta.provider_behavior.as_ref() == Some(behavior)
                && (keeps || meta.agent_session_id.is_none())
            {
                return Ok(());
            }
            if meta.provider_auth_generation != expected.provider_auth_generation
                || meta.provider_version != expected.provider_version
                || meta.provider_generation_digest != expected.provider_generation_digest
            {
                return Err("native binding projection conflicts with current binding".into());
            }
            meta.provider_version.clone_from(&target.provider_version);
            meta.provider_generation_digest
                .clone_from(&target.generation_digest);
            meta.provider_auth_generation = Some(target.generation);
            meta.provider_behavior = Some(behavior.clone());
            if !keeps {
                meta.agent_session_id = None;
            }
            session.config_previews.initial = None;
            session.provider_generation_missing = false;
            session.lifecycle_epoch = session.lifecycle_epoch.wrapping_add(1);
        }
        self.clear_provider_reload_rollback(&expected.id);
        self.broadcast_session(&expected.id);
        Ok(())
    }

    pub(super) fn repin_workerless_provider(
        &self,
        expected: &SessionMeta,
        version: &str,
        digest: &str,
        behavior: &cowboy_provider_sdk::ProviderBehaviorContract,
        after_rejected_launch: bool,
        carry: Option<&NamedReleaseCarry>,
    ) -> Result<(), String> {
        let meta = {
            let mut sessions = self.inner.sessions.lock();
            let session = sessions
                .get_mut(&expected.id)
                .ok_or_else(|| "session no longer exists".to_owned())?;
            let workerless = if after_rejected_launch {
                session.provider_generation_missing
                    && matches!(session.meta.status, Status::Exited | Status::Crashed)
            } else {
                session.meta.status == Status::Exited
            };
            if session.in_flight || !workerless {
                return Err("session is no longer dormant".to_owned());
            }
            // A managed child runs every round on the generation its call
            // claimed; the call resolves presets against exactly that one.
            if session
                .meta
                .execution_binding
                .as_ref()
                .is_some_and(|binding| binding.managed().is_some())
            {
                return Err(
                    "managed child sessions keep their Provider release until they are retired"
                        .to_owned(),
                );
            }
            if session.meta.provider != expected.provider
                || session.meta.provider_account_id != expected.provider_account_id
                || session.meta.provider_version != expected.provider_version
                || session.meta.provider_generation_digest != expected.provider_generation_digest
                || session.meta.provider_auth_generation != expected.provider_auth_generation
                || session.meta.agent_session_id != expected.agent_session_id
                || session.meta.machine_id != expected.machine_id
                || session.meta.cwd != expected.cwd
                || session.meta.execution_binding != expected.execution_binding
            {
                return Err("session changed while preparing to re-pin; try again".to_owned());
            }
            if !provider_version_portable(session) {
                return Err(
                    "a saved native session is required to change Provider version".to_owned(),
                );
            }
            session
                .meta
                .require_provider_release_transition(version, digest, carry)?;
            if session.meta.execution_binding.is_some() {
                let mut candidate = session.meta.clone();
                candidate.provider_version = version.to_owned();
                candidate.provider_generation_digest = digest.to_owned();
                candidate.provider_behavior = Some(behavior.clone());
                candidate.require_runtime_launch()?;
            }
            session.meta.provider_version = version.to_owned();
            session.meta.provider_generation_digest = digest.to_owned();
            session.meta.provider_behavior = Some(behavior.clone());
            session.provider_generation_missing = false;
            session.config_previews.initial = None;
            session.lifecycle_epoch = session.lifecycle_epoch.wrapping_add(1);
            session.meta.clone()
        };
        self.clear_provider_reload_rollback(&expected.id);
        if let Some(tx) = self.inner.store_tx.as_ref() {
            let _ = tx.send(StoreWrite::ReloadProvider(Box::new(meta)));
        }
        self.broadcast_session(&expected.id);
        Ok(())
    }

    /// Reserve an idle session for an explicit Provider reload. The lock also
    /// fences prompt submission: a racing prompt either wins and rejects the
    /// reload, or stays queued until the replacement runtime is ready.
    pub fn begin_provider_reload(
        &self,
        expected: &SessionMeta,
        version: &str,
        digest: &str,
        behavior: &cowboy_provider_sdk::ProviderBehaviorContract,
        automatic: bool,
        carry: Option<&NamedReleaseCarry>,
    ) -> Result<(), String> {
        let meta = {
            let mut sessions = self.inner.sessions.lock();
            let session = sessions
                .get_mut(&expected.id)
                .ok_or_else(|| "session no longer exists".to_owned())?;
            // Every live Provider reload (Web Reload, local Operator, automatic
            // pass) starts a replacement worker here. A managed child serves one
            // call on its parent's binding and has no execution recovery, so a
            // replacement only crashes once its execution lifetime is gone.
            if session
                .meta
                .execution_binding
                .as_ref()
                .is_some_and(|binding| binding.managed().is_some())
            {
                return Err(
                    "managed child sessions keep their Provider release until they are retired"
                        .to_owned(),
                );
            }
            if session.in_flight || matches!(session.meta.status, Status::Busy | Status::Starting) {
                return Err(
                    "wait for the current turn to finish before loading a new Provider version"
                        .to_owned(),
                );
            }
            if session.meta.provider != expected.provider
                || session.meta.provider_account_id != expected.provider_account_id
                || session.meta.status != expected.status
                || session.meta.provider_version != expected.provider_version
                || session.meta.provider_generation_digest != expected.provider_generation_digest
                || session.meta.provider_auth_generation != expected.provider_auth_generation
                || session.meta.agent_session_id != expected.agent_session_id
                || session.meta.machine_id != expected.machine_id
                || session.meta.cwd != expected.cwd
                || session.meta.execution_binding != expected.execution_binding
            {
                return Err("session changed while preparing reload; try again".to_owned());
            }
            if !provider_version_portable(session) {
                return Err(
                    "a saved native session is required to reload a new Provider version"
                        .to_owned(),
                );
            }
            // Background work lives in the worker an unattended update would
            // replace; an explicit Reload is the user's own decision.
            if automatic && session.meta.background_tasks > 0 {
                return Err("session has background work in progress".to_owned());
            }
            session
                .meta
                .require_provider_release_transition(version, digest, carry)?;
            if session.meta.execution_binding.is_some() {
                let mut candidate = session.meta.clone();
                candidate.provider_version = version.to_owned();
                candidate.provider_generation_digest = digest.to_owned();
                candidate.provider_behavior = Some(behavior.clone());
                candidate.require_runtime_launch()?;
            }
            let rollback = ProviderReloadRollback {
                version: session.meta.provider_version.clone(),
                digest: session.meta.provider_generation_digest.clone(),
                behavior: session.meta.provider_behavior.clone(),
                target_version: version.to_owned(),
                target_digest: digest.to_owned(),
            };
            session.meta.provider_update = Some(ProviderUpdate {
                from: session.meta.provider_version.clone(),
                to: version.to_owned(),
                automatic,
                started_at_ms: now_ms(),
            });
            session.meta.provider_version = version.to_owned();
            session.meta.provider_generation_digest = digest.to_owned();
            session.meta.provider_behavior = Some(behavior.clone());
            session.config_previews.initial = None;
            // Auth generation owns the native runtime home. Never replace it
            // with the active installation's credential generation here.
            session.meta.status = Status::Starting;
            session.lifecycle_epoch = session.lifecycle_epoch.wrapping_add(1);
            self.inner.provider_reload_rollbacks.lock().insert(
                expected.id.clone(),
                ProviderReloadRollbackSlot {
                    rollback: rollback.clone(),
                    in_flight: false,
                },
            );
            (
                session.meta.clone(),
                rollback,
                current_context_has_user_message(session),
            )
        };
        let (meta, rollback, resumes) = meta;
        // Persist the rollback intent BEFORE the target release write in the
        // FIFO store writer so a crash after `ReloadProvider` commits still
        // retains the exact pre-reload pin for reconnect recovery.
        if let Ok(value) = serde_json::to_value(&rollback) {
            self.set_setting(rollback_setting_key(&expected.id), value);
        }
        if let Some(tx) = self.inner.store_tx.as_ref() {
            let _ = tx.send(StoreWrite::ReloadProvider(Box::new(meta)));
        }
        self.push(
            &expected.id,
            Event::Lifecycle {
                status: Status::Starting,
                detail: Some(format!(
                    "reloading Provider {} -> {version}; {}",
                    expected.provider_version,
                    if resumes {
                        "preserving native session"
                    } else {
                        "the next turn starts a fresh native session"
                    }
                )),
            },
        );
        self.broadcast_session(&expected.id);
        Ok(())
    }

    /// Settle an interrupted Provider reload against the surviving native
    /// worker. The reset and write-behind persistence travel independently;
    /// after reconnect the actual owner, not an unacknowledged intent, defines
    /// the running release. Never use this to migrate native identity or home.
    /// Runs before the snapshot acceptance fence, so it applies its own
    /// placement check: a different execution binding is never adopted.
    /// Returns false when a known session with an execution binding or named
    /// provider account receives a snapshot whose launch spec does not match
    /// the session's bound execution/provider tuple.
    pub fn matches_runtime_snapshot_binding(&self, worker: &WorkerSnapshot) -> bool {
        !self.session_info(&worker.session_id).is_some_and(|info| {
            (info.meta.execution_binding.is_some() || !info.meta.provider_account_id.is_default())
                && !worker.launch.as_ref().is_some_and(|launch| {
                    launch.execution_binding == info.meta.execution_binding
                        && launch.provider == info.meta.provider
                        && launch.provider_account_id == info.meta.provider_account_id
                        && launch.provider_version == info.meta.provider_version
                        && launch.provider_generation_digest == info.meta.provider_generation_digest
                        && launch.provider_auth_generation == info.meta.provider_auth_generation
                        && launch.cwd == info.meta.cwd
                })
        })
    }

    /// True when `worker` is a broker-only placeholder for a session still
    /// awaiting its real connected owner during startup reconciliation.
    pub fn is_reconciling_runtime_placeholder(&self, worker: &WorkerSnapshot) -> bool {
        !worker.has_connected_owner()
            && self
                .inner
                .runtime_reconciliation
                .lock()
                .contains(&worker.session_id)
    }

    pub fn reconcile_provider_release(&self, worker: &WorkerSnapshot) {
        // Only a worker that still runs defines the release. An exited worker's
        // stale launch would undo a dormant re-pin, which the next open then
        // re-pins again, every time the Machine restates its snapshots.
        let Some(launch) = worker.launch.as_ref().filter(|launch| {
            worker.has_connected_owner()
                && !matches!(worker.state, WorkerState::Exited | WorkerState::Crashed)
                && !launch.provider_generation_digest.is_empty()
        }) else {
            return;
        };
        let reconciled = {
            let mut sessions = self.inner.sessions.lock();
            let Some(session) = sessions.get_mut(&worker.session_id) else {
                return;
            };
            if session.meta.provider != launch.provider
                || session.meta.provider_account_id != launch.provider_account_id
                || session
                    .meta
                    .require_provider_release_transition(
                        &launch.provider_version,
                        &launch.provider_generation_digest,
                        None,
                    )
                    .is_err()
                || session.meta.require_runtime_launch().is_err()
                || session.meta.cwd != launch.cwd
                || session.meta.execution_binding != launch.execution_binding
                || session.meta.provider_auth_generation != launch.provider_auth_generation
                || session.meta.agent_session_id.is_none()
                || session.meta.agent_session_id != worker.agent_session_id
                || session.meta.provider_generation_digest.is_empty()
                || (session.meta.provider_generation_digest == launch.provider_generation_digest
                    && session.meta.provider_version == launch.provider_version)
            {
                return;
            }
            session
                .meta
                .provider_version
                .clone_from(&launch.provider_version);
            session
                .meta
                .provider_generation_digest
                .clone_from(&launch.provider_generation_digest);
            session
                .meta
                .provider_behavior
                .clone_from(&launch.provider_behavior);
            let abandoned_update = session.meta.provider_update.take();
            (session.meta.clone(), abandoned_update)
        };
        let (reconciled, abandoned_update) = reconciled;
        self.clear_provider_reload_rollback(&worker.session_id);
        if let Some(update) = abandoned_update {
            let elapsed_ms = now_ms().saturating_sub(update.started_at_ms);
            tracing::warn!(
                session = %worker.session_id,
                machine = %reconciled.machine_id,
                from = %update.from,
                to = %update.to,
                automatic = update.automatic,
                elapsed_ms,
                reconciled_version = %reconciled.provider_version,
                "Provider update abandoned after reconciling surviving worker"
            );
        }
        tracing::warn!(session = %worker.session_id, version = %reconciled.provider_version,
            digest = %reconciled.provider_generation_digest,
            "reconciled interrupted Provider reload with surviving native worker");
        if let Some(tx) = self.inner.store_tx.as_ref() {
            let _ = tx.send(StoreWrite::ReloadProvider(Box::new(reconciled)));
        }
        self.broadcast_session(&worker.session_id);
    }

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

    fn load_provider_reload_rollback(
        &self,
        session_id: &str,
    ) -> Option<(ProviderReloadRollback, bool)> {
        if let Some(slot) = self
            .inner
            .provider_reload_rollbacks
            .lock()
            .get(session_id)
            .cloned()
        {
            return Some((slot.rollback, slot.in_flight));
        }
        let value = self.setting(&rollback_setting_key(session_id))?;
        serde_json::from_value::<ProviderReloadRollback>(value)
            .ok()
            .map(|rollback| (rollback, false))
    }

    /// True while a cancelled Provider reload is actively awaiting FIFO store
    /// confirmation for `worker`'s exact pre-reload binding.
    pub(crate) fn is_provider_reload_rollback_in_flight_for_worker(
        &self,
        worker: &WorkerSnapshot,
    ) -> bool {
        let Some(slot) = self
            .inner
            .provider_reload_rollbacks
            .lock()
            .get(&worker.session_id)
            .filter(|slot| slot.in_flight)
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

    /// Look up a durable pre-reload rollback that matches a live connected
    /// worker after a Controller restart, returning the rollback record and the
    /// candidate restored `SessionMeta` to confirm against SQL before mutating
    /// Hub.
    pub(crate) fn restarted_provider_reload_rollback(
        &self,
        worker: &WorkerSnapshot,
    ) -> Option<(ProviderReloadRollback, SessionMeta)> {
        let (rollback, in_flight) = self.load_provider_reload_rollback(&worker.session_id)?;
        if in_flight {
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
            let abandoned = session
                .meta
                .provider_update
                .take_if(|update| update.to == rollback.target_version);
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
    /// declaration was denied before its stop reached the Machine.
    ///
    /// When a store writer is attached, enqueues an acknowledged, target-checked
    /// FIFO `StoreWrite::RollbackProvider` WITHOUT mutating Hub until the store
    /// confirms the pre-reload binding (avoiding Hub/SQL split-brain and
    /// unprojected event drops).
    #[allow(clippy::too_many_lines)]
    pub(crate) fn prepare_provider_reload_rollback(
        &self,
        session_id: &str,
        kept_worker: Option<&WorkerSnapshot>,
        expected_target: (&str, &str),
        cleared: bool,
    ) -> PrepareProviderReloadRollback {
        let (target_version, target_digest) = expected_target;
        let matching_rollback = self
            .load_provider_reload_rollback(session_id)
            .map(|(rollback, _)| rollback)
            .filter(|rollback| {
                rollback.target_version == target_version && rollback.target_digest == target_digest
            });
        enum Plan {
            NotApplicable {
                cancelled_update: Option<(ProviderUpdate, String, String, String)>,
                clear_rollback: bool,
            },
            AppliedWithoutStore {
                cancelled_update: Option<(ProviderUpdate, String, String, String)>,
            },
            Enqueued(
                Box<PreparedProviderReloadRollback>,
                hub_managed_calls::StoreAckRx,
            ),
            StoreRejected(&'static str),
        }
        let plan = {
            let mut sessions = self.inner.sessions.lock();
            let Some(session) = sessions.get_mut(session_id) else {
                return PrepareProviderReloadRollback::NotApplicable;
            };
            let target_still_active = session.meta.provider_version == target_version
                && session.meta.provider_generation_digest == target_digest;
            let can_rollback =
                !cleared
                    && target_still_active
                    && matching_rollback.as_ref().zip(kept_worker).is_some_and(
                        |(rollback, worker)| worker_matches_rollback(session, rollback, worker),
                    );
            if !can_rollback {
                let cancelled_update = target_still_active
                    .then(|| {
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
                    })
                    .flatten();
                Plan::NotApplicable {
                    cancelled_update,
                    clear_rollback: matching_rollback.is_some() && target_still_active,
                }
            } else {
                let rollback = matching_rollback.expect("checked Some above");
                if let Some(tx) = self.inner.store_tx.as_ref() {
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
                        Plan::StoreRejected("store write queue full or closed")
                    } else {
                        self.inner.provider_reload_rollbacks.lock().insert(
                            session_id.to_owned(),
                            ProviderReloadRollbackSlot {
                                rollback: rollback.clone(),
                                in_flight: true,
                            },
                        );
                        Plan::Enqueued(
                            Box::new(PreparedProviderReloadRollback {
                                session_id: session_id.to_owned(),
                                rollback,
                            }),
                            rx,
                        )
                    }
                } else {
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
                    let cancelled_update = session
                        .meta
                        .provider_update
                        .take_if(|update| update.to == rollback.target_version)
                        .map(|update| {
                            (
                                update,
                                session.meta.machine_id.clone(),
                                session.meta.provider.clone(),
                                rollback.target_digest.clone(),
                            )
                        });
                    Plan::AppliedWithoutStore { cancelled_update }
                }
            }
        };
        match plan {
            Plan::NotApplicable {
                cancelled_update,
                clear_rollback,
            } => {
                if clear_rollback {
                    self.clear_provider_reload_rollback(session_id);
                }
                self.finish_cancelled_provider_update(session_id, cancelled_update, false);
                PrepareProviderReloadRollback::NotApplicable
            }
            Plan::AppliedWithoutStore { cancelled_update } => {
                self.clear_provider_reload_rollback(session_id);
                self.finish_cancelled_provider_update(session_id, cancelled_update, true);
                PrepareProviderReloadRollback::AppliedWithoutStore
            }
            Plan::Enqueued(prepared, rx) => PrepareProviderReloadRollback::Pending(prepared, rx),
            Plan::StoreRejected(reason) => PrepareProviderReloadRollback::StoreRejected(reason),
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
                if let Some(slot) = self
                    .inner
                    .provider_reload_rollbacks
                    .lock()
                    .get_mut(&session_id)
                    && slot.rollback == rollback
                {
                    slot.in_flight = false;
                }
                return false;
            };
            if !worker_matches_rollback(session, &rollback, kept_worker) {
                if let Some(slot) = self
                    .inner
                    .provider_reload_rollbacks
                    .lock()
                    .get_mut(&session_id)
                    && slot.rollback == rollback
                {
                    slot.in_flight = false;
                }
                return false;
            }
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
            session
                .meta
                .provider_update
                .take_if(|update| update.to == rollback.target_version)
                .map(|update| {
                    (
                        update,
                        session.meta.machine_id.clone(),
                        session.meta.provider.clone(),
                        rollback.target_digest.clone(),
                    )
                })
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
        } else if let Some(slot) = self
            .inner
            .provider_reload_rollbacks
            .lock()
            .get_mut(&session_id)
            && slot.rollback == rollback
        {
            slot.in_flight = false;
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
                        session
                            .meta
                            .provider_update
                            .take_if(|update| update.to == rollback.target_version)
                            .map(|update| {
                                (
                                    update,
                                    session.meta.machine_id.clone(),
                                    session.meta.provider.clone(),
                                    rollback.target_digest.clone(),
                                )
                            })
                    })
                    .flatten()
            })
        };
        self.finish_cancelled_provider_update(&session_id, cancelled_update, false);
    }

    fn finish_cancelled_provider_update(
        &self,
        session_id: &str,
        cancelled_update: Option<(ProviderUpdate, String, String, String)>,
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
