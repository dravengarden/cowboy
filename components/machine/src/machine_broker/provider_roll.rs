//! Provider-generation roll selection and dispatch.
use super::*;

impl Broker {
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
            let snapshot = if let Some(worker) = self.workers.lock().get_mut(&session_id) {
                worker.snapshot.drain_requested = true;
                Some(worker.snapshot.clone())
            } else {
                None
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
