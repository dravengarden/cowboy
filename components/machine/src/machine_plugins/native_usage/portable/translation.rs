//! Document translation on a named portable account (protocol 75).
//!
//! The exact selected release's collector runs one ephemeral, read-only
//! Provider turn (`"operation": "translate"`) on a private copy of the
//! account's sealed credential at exactly the Controller-admitted vault
//! generation. It never runs in the account's shared session home, so a live
//! session's rotation cannot race it and nothing it writes reaches the vault.
//!
//! - The release must declare refresh-free usage and `"translation":
//!   "ephemeral_turn"`; the input always carries `"token_refresh": false`.
//! - The account's credential guard is held only while the copy is staged and
//!   while the replica generation is rechecked after the run (each wait at
//!   most [`GUARD_WAIT`], then `account_busy`), never across the model turn.
//! - Exclusion and quiescence come from the per-(account, Machine)
//!   translation slot: acquired without waiting (occupied: `account_busy`)
//!   and held until the collector's process group is gone and the copy is
//!   removed. A wipe, fence or removal cancels it and drains the slot
//!   ([`MachinePluginStore::cancel_and_drain_translation`]).
//! - Only the bounded reply or a closed code leaves the Machine.
use super::*;
use crate::machine_protocol::portable_usage::{
    PortableTranslationRequest, project_translation_reply,
};

/// The translation command's own bound (usage and resets keep 12 s).
pub(in crate::machine_plugins) const TRANSLATION_COMMAND_TIMEOUT: Duration =
    Duration::from_secs(90);
/// The longest a translation waits for the account's credential guard.
pub(in crate::machine_plugins) const GUARD_WAIT: Duration = Duration::from_secs(2);
/// The longest a wipe, fence or removal waits for a cancelled translation.
pub(in crate::machine_plugins) const DRAIN_TIMEOUT: Duration = Duration::from_secs(15);
/// How often an unconfirmed teardown is retried while its slot stays held.
const SETTLE_RETRY: Duration = Duration::from_secs(1);
/// How long a translation command settles its process group itself (after
/// finishing, timing out or being cancelled) before handing it to the slot.
pub(in crate::machine_plugins) const RUN_SETTLE_TIMEOUT: Duration = Duration::from_secs(10);
/// How long each later settlement attempt of a handed-over group takes.
const RETRY_SETTLE_TIMEOUT: Duration = Duration::from_secs(3);

/// One translation run: its cancellation and what it left to confirm gone.
///
/// The run's process group is never tracked by a bare ID: the settled runner
/// pins it with its unreaped leader and settles it before reaping; only a
/// group it could not settle in time is handed here, still pinned
/// ([`crate::plugin_process::GroupPin`]). Once settled the pin is consumed,
/// so no later step (such as retrying the private copy's removal) can signal
/// or probe that group ID again.
pub struct RunTracker {
    cancel: tokio::sync::watch::Receiver<u64>,
    unsettled: parking_lot::Mutex<Option<crate::plugin_process::GroupPin>>,
    private: parking_lot::Mutex<Option<PathBuf>>,
}

impl RunTracker {
    fn new(cancel: tokio::sync::watch::Receiver<u64>) -> Self {
        Self {
            cancel,
            unsettled: parking_lot::Mutex::new(None),
            private: parking_lot::Mutex::new(None),
        }
    }

    /// Whether the run's owner asked it to stop.
    pub(in crate::machine_plugins) fn is_cancelled(&self) -> bool {
        self.cancel.has_changed().unwrap_or(false)
    }

    /// Resolves once the owner asks the run to stop (never otherwise).
    pub(in crate::machine_plugins) async fn cancelled(&self) {
        let mut cancel = self.cancel.clone();
        if cancel.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }

    /// The cancellation the settled runner observes.
    pub(in crate::machine_plugins) fn cancel_receiver(&self) -> tokio::sync::watch::Receiver<u64> {
        self.cancel.clone()
    }

    /// Keep a group the runner could not settle, still pinned.
    pub(in crate::machine_plugins) fn keep_unsettled(&self, pin: crate::plugin_process::GroupPin) {
        *self.unsettled.lock() = Some(pin);
    }

    /// Whether a pinned, unsettled process group remains.
    #[cfg(test)]
    pub(in crate::machine_plugins) fn has_unsettled_group(&self) -> bool {
        self.unsettled.lock().is_some()
    }

    pub(in crate::machine_plugins) fn record_private(&self, path: &Path) {
        *self.private.lock() = Some(path.to_path_buf());
    }

    fn private(&self) -> Option<PathBuf> {
        self.private.lock().clone()
    }
}

/// One document translation batch; see
/// [`MachinePluginStore::translate_portable_blocks`].
pub struct PortableTranslationInvocation {
    request: PortableTranslationRequest,
    connected: Arc<AtomicBool>,
    protocol: u16,
    command_timeout: Duration,
}

impl PortableTranslationInvocation {
    pub fn new(request: PortableTranslationRequest, connected: Arc<AtomicBool>) -> Self {
        Self {
            request,
            connected,
            protocol: crate::machine_protocol::MACHINE_PROTOCOL_VERSION,
            command_timeout: TRANSLATION_COMMAND_TIMEOUT,
        }
    }
    #[must_use]
    pub fn with_protocol(mut self, protocol: u16) -> Self {
        self.protocol = protocol;
        self
    }
    #[cfg(test)]
    #[must_use]
    pub(in crate::machine_plugins) fn with_command_timeout(mut self, timeout: Duration) -> Self {
        self.command_timeout = timeout;
        self
    }
}

/// An admission error's closed code: its outermost context when that is
/// already one (`portable_usage_collector_unavailable` over a verification
/// failure), else the classified chain.
fn closed_code(error: &anyhow::Error) -> &'static str {
    match portable_usage_error_code(&error.to_string()) {
        "portable_usage_collector_failed" => portable_usage_error_code(&format!("{error:#}")),
        code => code,
    }
}

fn refused(code: &'static str) -> PluginHostInvocationFailure {
    PluginHostInvocationFailure {
        started: false,
        error: anyhow::anyhow!(code),
    }
}

fn after_start(code: &'static str) -> PluginHostInvocationFailure {
    PluginHostInvocationFailure {
        started: true,
        error: anyhow::anyhow!(code),
    }
}

impl MachinePluginStore {
    /// Translate one batch of document blocks with a named portable account.
    /// Errors are closed codes; collector output never leaves except as the
    /// bounded reply.
    pub async fn translate_portable_blocks(
        &self,
        invocation: PortableTranslationInvocation,
    ) -> std::result::Result<serde_json::Value, PluginHostInvocationFailure> {
        let request = &invocation.request;
        if request
            .expires_at_ms
            .saturating_sub(super::super::unix_ms())
            <= 0
        {
            return Err(refused("portable_usage_busy"));
        }
        if !request.valid() {
            return Err(refused("portable_translation_failed"));
        }
        portable_account(
            &request.account_id,
            &request.plugin_id,
            request.auth_generation,
        )
        .map_err(|error| refused(closed_code(&error)))?;
        // A fenced (stopped) account never translates.
        if self.translation_fenced(&request.account_id, &request.plugin_id) {
            return Err(refused("portable_usage_account_required"));
        }
        // Only a concurrently admitted account translates: a serialized
        // (contained) account's runs belong to its account unit.
        if !matches!(
            self.admissions
                .policy(&request.plugin_id, &request.account_id),
            Ok(crate::account_admission::AdmissionPolicy::Concurrent)
        ) {
            return Err(refused("portable_translation_unsupported"));
        }
        let account = request.account_id.clone();
        // One translation per account on this Machine, never queued.
        let Ok(slot) = self.translation_slots.account(&account).try_lock_owned() else {
            // Another translation of this account runs on this Machine.
            return Err(refused("account_busy"));
        };
        let cancel = self.translation_slots.cancel_channel(&account);
        // Only a cancel signalled after this subscription counts. The run
        // observes it itself (it is never abandoned by dropping a future):
        // it stops waiting, starts nothing more and settles its process group.
        let tracker = Arc::new(RunTracker::new(cancel.subscribe()));
        #[cfg(test)]
        {
            *self.last_translation.lock() = Some(Arc::clone(&tracker));
        }
        let result = self
            .translate_in_slot(invocation, Arc::clone(&tracker))
            .await;
        // The slot is released only once nothing of the run remains: an
        // unsettled process group is settled and the private copy removed.
        // Until then a wipe, fence or removal waiting for it fails closed.
        match self.settle_translation(&tracker).await {
            Ok(()) => {
                drop(cancel);
                drop(slot);
                result
            }
            Err(error) => {
                tracing::error!(account = account.as_str(), error = %format!("{error:#}"),
                    "a document translation left processes or its private copy behind; holding its slot");
                let store = self.clone();
                let cancelled = tracker.is_cancelled();
                tokio::spawn(async move {
                    let _slot = slot;
                    let _cancel = cancel;
                    loop {
                        tokio::time::sleep(SETTLE_RETRY).await;
                        match store.settle_translation(&tracker).await {
                            Ok(()) => break,
                            Err(error) => tracing::warn!(error = %format!("{error:#}"),
                                "document translation teardown still unconfirmed"),
                        }
                    }
                });
                Err(match result {
                    Err(failure) if cancelled => failure,
                    _ => after_start("portable_translation_failed"),
                })
            }
        }
    }

    /// Whether an account-controlled Provider's account is fenced (or its
    /// fence state unreadable) on this Machine.
    fn translation_fenced(&self, account: &ProviderAccountId, plugin: &str) -> bool {
        self.for_account_readonly(account)
            .ensure_account_not_fenced(plugin)
            .is_err()
    }

    /// Confirm a translation run left nothing behind: a process group its
    /// runner handed over (still pinned by its unreaped leader) is settled,
    /// which consumes the pin, and its private copy is removed. A settled
    /// group is never touched again.
    ///
    /// # Errors
    /// What could not be confirmed; the caller keeps the slot.
    async fn settle_translation(&self, tracker: &RunTracker) -> Result<()> {
        let pin = tracker.unsettled.lock().take();
        if let Some(mut pin) = pin
            && let Err(error) = pin.settle(RETRY_SETTLE_TIMEOUT).await
        {
            if pin.is_pinned() {
                tracker.keep_unsettled(pin);
                return Err(error);
            }
            // The leader is no longer ours to wait for, so no retry could
            // confirm the group; it is never signalled again. The private
            // copy is still confirmed below.
            tracing::error!(error = %format!("{error:#}"),
                "a translation process group lost its leader; it is not retried");
        }
        if let Some(private) = tracker.private() {
            match fs::remove_dir_all(&private) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => {
                    return Err(error).with_context(|| {
                        format!("removing translation private copy {}", private.display())
                    });
                }
            }
        }
        Ok(())
    }

    async fn translate_in_slot(
        &self,
        invocation: PortableTranslationInvocation,
        tracker: Arc<RunTracker>,
    ) -> std::result::Result<serde_json::Value, PluginHostInvocationFailure> {
        let PortableTranslationInvocation {
            request,
            connected,
            protocol,
            command_timeout,
        } = invocation;
        let remaining = request
            .expires_at_ms
            .saturating_sub(super::super::unix_ms());
        let mut admission = HostAdmission::new(connected);
        // From the first wait on: a cancel ends every wait and starts nothing.
        admission.tracker = Some(Arc::clone(&tracker));
        admission.deadline = admission
            .deadline
            .min(Instant::now() + Duration::from_millis(u64::try_from(remaining).unwrap_or(0)));
        admission.expires_at_unix_ms = Some(request.expires_at_ms);
        let usage = PortableUsageRequest {
            account_id: request.account_id.clone(),
            plugin_id: request.plugin_id.clone(),
            plugin_version: request.plugin_version.clone(),
            generation_digest: request.generation_digest.clone(),
            auth_generation: request.auth_generation,
            payload: serde_json::Value::Null,
            sidecars: Vec::new(),
        };
        let (scoped, guard, refresh_free) = self
            .admit_portable_waiting(&usage, &admission, Some(GUARD_WAIT))
            .await
            .map_err(|error| refused(closed_code(&error)))?;
        if !(refresh_free.usage && refresh_free.translation) {
            return Err(refused("portable_translation_unsupported"));
        }
        admission
            .remaining()
            .map_err(|error| refused(portable_usage_error_code(&format!("{error:#}"))))?;
        // No sidecar; always a private copy of exactly the admitted sealed
        // generation (a release without one cannot translate).
        admission.sidecars = Some(BTreeMap::new());
        admission.private_home = Some((request.auth_generation, true));
        admission.command_timeout = Some(command_timeout);
        let (ran, _) = scoped
            .invoke_executable_host_with_admission(
                PluginHostRequest {
                    plugin_id: request.plugin_id.clone(),
                    plugin_version: request.plugin_version.clone(),
                    generation_digest: request.generation_digest.clone(),
                    auth_generation: Some(request.auth_generation),
                    operation: PluginHostOperation::TranslateBlocks,
                    payload: request.collector_input(),
                },
                Some(&admission),
                Some(guard),
                protocol,
            )
            .await;
        let reply = ran.map_err(|failure| PluginHostInvocationFailure {
            started: failure.started,
            error: anyhow::anyhow!(if tracker.is_cancelled() {
                "portable_translation_cancelled"
            } else {
                match portable_usage_error_code(&format!("{:#}", failure.error)) {
                    // A private home that does not apply to this Provider.
                    "native_reset_unsupported" => "portable_translation_unsupported",
                    code => code,
                }
            }),
        })?;
        // The replica must still be exactly the admitted generation: a reply
        // produced across a wipe or a newer sign-in is never returned.
        let waited = tokio::select! {
            waited = tokio::time::timeout(GUARD_WAIT, scoped.native_observation_guard()) => waited,
            () = tracker.cancelled() => return Err(after_start("portable_translation_cancelled")),
        };
        let Ok(guard) = waited else {
            // The wait elapsed: an apply or wipe holds the guard.
            return Err(after_start("account_busy"));
        };
        let checker = scoped.clone();
        let plugin = request.plugin_id.clone();
        let generation = request.auth_generation;
        let current = tokio::task::spawn_blocking(move || {
            checker.latest_auth_envelope(&plugin).is_ok_and(|replica| {
                replica.is_some_and(|replica| {
                    replica.auth_generation == generation
                        && replica.action == ProviderAuthAction::Apply
                })
            })
        })
        .await
        .unwrap_or(false);
        drop(guard);
        if !current {
            return Err(after_start("portable_usage_replica_pending"));
        }
        project_translation_reply(&request, &reply)
            .ok_or_else(|| after_start("portable_translation_failed"))
    }

    /// Cancel this account's document translation on this Machine and wait
    /// (at most [`DRAIN_TIMEOUT`]) until its slot is free: the collector's
    /// process group has been killed and its private copy removed. The
    /// returned slot keeps a new translation from starting while the caller
    /// wipes, fences or removes the account.
    ///
    /// # Errors
    /// If the translation did not exit in time: the caller fails closed.
    pub async fn cancel_and_drain_translation(
        &self,
        account_id: &ProviderAccountId,
    ) -> Result<tokio::sync::OwnedMutexGuard<()>> {
        self.cancel_and_drain_translation_within(account_id, DRAIN_TIMEOUT)
            .await
    }

    pub(in crate::machine_plugins) async fn cancel_and_drain_translation_within(
        &self,
        account_id: &ProviderAccountId,
        timeout: Duration,
    ) -> Result<tokio::sync::OwnedMutexGuard<()>> {
        let slot = self.translation_slots.account(account_id);
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            // Repeated, so a translation that took the slot just after an
            // earlier signal is cancelled too.
            self.translation_slots.trigger_cancel(account_id);
            let wait = deadline
                .saturating_duration_since(tokio::time::Instant::now())
                .min(Duration::from_millis(100));
            if wait.is_zero() {
                anyhow::bail!("document translation for account did not exit");
            }
            if let Ok(guard) = tokio::time::timeout(wait, Arc::clone(&slot).lock_owned()).await {
                return Ok(guard);
            }
        }
    }
}

#[cfg(test)]
mod tests;
