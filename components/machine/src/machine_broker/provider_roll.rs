//! Provider-generation roll selection and dispatch.
use super::*;

impl Broker {
    /// A drain can hold prompts only while a replacement can actually launch.
    pub(super) fn rollout_cutover_unavailable(&self, session_id: &str) -> bool {
        let generation_missing = self.desired_generation.lock().is_empty();
        generation_missing
            || self
                .sessions
                .lock()
                .get(session_id)
                .is_some_and(|session| !mcp_launch::relaunchable(session))
    }

    // Try admission before routing an idle drain. Admission and prompt handoff
    // serialize on the worker and dispatch maps; replacing records a sent Stop.
    pub(super) fn attempt_prompt_cutover(&self, session_id: &str) {
        let ready = self.workers.lock().get(session_id).is_some_and(|worker| {
            worker.welcomed
                && account_unit::idle_draining(worker)
                && !worker.snapshot.has_worker_pins()
        });
        if ready
            && !self.rollout_cutover_unavailable(session_id)
            && let Some(pid) = self.try_admit_rollout_cutover(session_id)
        {
            self.arm_direct_worker_stop_pid(session_id, pid);
        }
    }

    pub(super) fn hold_prompt_for_rollout(
        &self,
        session_id: &str,
        worker: &WorkerPeer,
        cannot_cutover: bool,
    ) -> bool {
        self.replacing.lock().contains_key(session_id)
            || (worker.snapshot.drain_requested
                && worker.snapshot.current_turn_id.is_some()
                && !cannot_cutover
                && !worker.snapshot.has_worker_pins())
    }

    pub(super) fn maybe_cutover(&self, session_id: &str) {
        self.attempt_prompt_cutover(session_id);
        let unavailable = self.rollout_cutover_unavailable(session_id);
        let deferred = self.workers.lock().get(session_id).is_some_and(|worker| {
            worker.snapshot.drain_requested
                && (unavailable
                    || worker.snapshot.has_worker_pins()
                    || account_unit::idle_draining(worker))
        });
        if deferred && !self.replacing.lock().contains_key(session_id) {
            self.flush_pending(session_id);
        }
    }

    // Called under the worker-map lock so a generation rollout that missed
    // this registration must already have updated the desired generation.
    pub(super) fn registration_drain_requested(&self, session: &str, generation: &str) -> bool {
        let desired = self.desired_generation.lock().clone();
        let pinned = self
            .fallback_pins
            .lock()
            .get(session)
            .is_some_and(|pin| pin == generation);
        let stale = !desired.is_empty() && generation != desired && !pinned;
        if stale {
            self.previous_generation
                .lock()
                .get_or_insert_with(|| generation.to_owned());
        }
        stale || self.preconnect_rolls.lock().contains(session)
    }

    pub(super) fn roll_provider(
        &self,
        provider: &str,
        account_id: Option<&crate::provider_account::ProviderAccountId>,
        vault_only: bool,
    ) {
        let mut sessions: Vec<(String, StartSession)> = self
            .sessions
            .lock()
            .iter()
            .filter(|(_, session)| {
                session.provider == provider
                    && account_id.is_none_or(|id| &session.provider_account_id == id)
            })
            .map(|(session_id, session)| (session_id.clone(), session.clone()))
            .collect();
        // Credential lineage reads need no broker session-map lock.
        if vault_only {
            sessions.retain(|(_, session)| self.args.provider_store.vault_roll_affects(session));
        }
        tracing::info!(
            provider,
            sessions = sessions.len(),
            "rolling Provider workers"
        );
        for (session_id, session) in sessions {
            self.revoke_cache_protection(&session, &session_id, "provider_roll");
            let snapshot = {
                let mut workers = self.workers.lock();
                if let Some(worker) = workers.get_mut(&session_id) {
                    worker.snapshot.drain_requested = true;
                    Some(worker.snapshot.clone())
                } else {
                    if self.launching.lock().contains(&session_id) {
                        self.preconnect_rolls.lock().insert(session_id.clone());
                    }
                    None
                }
            };
            if let Some(snapshot) = snapshot {
                self.send_controller(Frame::Snapshot {
                    worker: Box::new(snapshot),
                });
                self.route_worker(&session_id, WorkerCommand::Drain);
                self.maybe_cutover(&session_id);
            }
        }
    }
}
