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
        let account = request.account_id.clone();
        // One translation per account on this Machine, never queued.
        let Ok(slot) = self.translation_slots.account(&account).try_lock_owned() else {
            // Another translation of this account runs on this Machine.
            return Err(refused("account_busy"));
        };
        let cancel = self.translation_slots.cancel_channel(&account);
        // Only a cancel signalled after this subscription counts.
        let mut cancelled = cancel.subscribe();
        let result = tokio::select! {
            result = self.translate_in_slot(invocation) => result,
            // Dropping the run kills the collector's process group (its
            // owned group and cgroup) and removes the private copy.
            _ = cancelled.changed() => Err(after_start("portable_translation_cancelled")),
        };
        drop(cancel);
        drop(slot);
        result
    }

    async fn translate_in_slot(
        &self,
        invocation: PortableTranslationInvocation,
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
            error: anyhow::anyhow!(
                match portable_usage_error_code(&format!("{:#}", failure.error)) {
                    // A private home that does not apply to this Provider.
                    "native_reset_unsupported" => "portable_translation_unsupported",
                    code => code,
                }
            ),
        })?;
        // The replica must still be exactly the admitted generation: a reply
        // produced across a wipe or a newer sign-in is never returned.
        let Ok(guard) = tokio::time::timeout(GUARD_WAIT, scoped.native_observation_guard()).await
        else {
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
        let slot = self.translation_slots.account(account_id);
        let deadline = tokio::time::Instant::now() + DRAIN_TIMEOUT;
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
