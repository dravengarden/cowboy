//! Session-local advance reservation and installation of the store's already
//! committed marker. No user entry point initiates this reservation in S1.
use super::*;

#[derive(Default)]
pub(super) struct LifecycleReservations {
    advances: HashMap<String, String>,
    maintenance: std::collections::HashSet<String>,
}

pub struct ExecutionMaintenanceGuard {
    hub: Hub,
    session: String,
}

impl Drop for ExecutionMaintenanceGuard {
    fn drop(&mut self) {
        self.hub
            .inner
            .agent_advance_reservations
            .lock()
            .maintenance
            .remove(&self.session);
    }
}

impl Hub {
    /// A deletion or recovery owns the same reservation boundary as advance.
    pub fn reserve_execution_maintenance(
        &self,
        session: &str,
    ) -> Result<ExecutionMaintenanceGuard, String> {
        let mut state = self.inner.agent_advance_reservations.lock();
        if state.advances.contains_key(session) || !state.maintenance.insert(session.into()) {
            return Err("session lifecycle maintenance is in progress".into());
        }
        Ok(ExecutionMaintenanceGuard {
            hub: self.clone(),
            session: session.into(),
        })
    }

    pub fn agent_advance_gate(&self, session: &str) -> Arc<tokio::sync::Mutex<()>> {
        self.inner
            .agent_advance_gates
            .lock()
            .entry(session.into())
            .or_default()
            .clone()
    }

    pub fn agent_advance_reserved(&self, session: &str) -> bool {
        self.inner
            .agent_advance_reservations
            .lock()
            .advances
            .contains_key(session)
    }

    /// Called under Supervisor's synchronous lifecycle lock; the reservation,
    /// not that lock, survives the subsequent store and Machine awaits.
    pub fn reserve_agent_advance(&self, session: &str, op: &str) -> Result<(), String> {
        let _projection = self.runtime_projection_exclusive();
        let sessions = self.inner.sessions.lock();
        let state = sessions.get(session).ok_or("session unavailable")?;
        if state.meta.status != Status::Exited
            || !state.queue.is_empty()
            || state.in_flight
            || state.dispatch_pending.is_some()
            || state.delivery_hold.is_some()
            || state.active_turn_id.is_some()
            || state
                .meta
                .execution_binding
                .as_ref()
                .is_some_and(|binding| binding.decode().is_err() && binding.colocated().is_none())
            || state.meta.closing
            || state.clear_pending
            || state.trash_pending
            || state.meta.trashed_at_ms.is_some()
            || state.lineage_pins > 0
            || self.inner.context_edits.lock().contains(session)
        {
            return Err("session is not dormant for agent advance".into());
        }
        let mut reservations = self.inner.agent_advance_reservations.lock();
        if reservations.maintenance.contains(session)
            || reservations
                .advances
                .get(session)
                .is_some_and(|old| old != op)
        {
            return Err("another session agent advance is pending".into());
        }
        reservations.advances.insert(session.into(), op.into());
        Ok(())
    }

    /// Startup loads the complete nonterminal set before admitting ingress.
    /// Recovery must retain this fence even if the old runtime looks active.
    pub fn restore_agent_advance_reservations(
        &self,
        pending: Vec<(String, String)>,
    ) -> anyhow::Result<()> {
        let mut reservations = self.inner.agent_advance_reservations.lock();
        for (session, operation) in pending {
            anyhow::ensure!(
                !reservations.maintenance.contains(&session)
                    && reservations
                        .advances
                        .get(&session)
                        .is_none_or(|old| old == &operation),
                "multiple nonterminal advances"
            );
            reservations.advances.insert(session, operation);
        }
        Ok(())
    }

    /// The installed startup fence also retains locally committed but not yet
    /// projected operations, so a failed projection read is retried.
    pub fn reserved_agent_advances(&self) -> Vec<(String, String)> {
        self.inner
            .agent_advance_reservations
            .lock()
            .advances
            .iter()
            .map(|(session, operation)| (session.clone(), operation.clone()))
            .collect()
    }

    pub fn release_agent_advance(&self, session: &str, op: &str) {
        let mut reservations = self.inner.agent_advance_reservations.lock();
        if reservations
            .advances
            .get(session)
            .is_some_and(|old| old == op)
        {
            reservations.advances.remove(session);
        }
    }

    pub fn apply_committed_agent_advance(
        &self,
        from: u32,
        row: crate::store::RestoreIndexRow,
        marker: Envelope,
    ) -> anyhow::Result<()> {
        let session = row.meta.id.clone();
        let guard = self.runtime_projection_exclusive();
        {
            let mut sessions = self.inner.sessions.lock();
            let current = sessions
                .get_mut(&session)
                .ok_or_else(|| anyhow::anyhow!("session unavailable"))?;
            if current.meta.active_agent_no == row.meta.active_agent_no {
                return Ok(());
            }
            anyhow::ensure!(
                current.meta.active_agent_no == from
                    && marker.session_id == session
                    && marker.seq >= current.next_seq,
                "Hub advance projection changed"
            );
            current.meta.active_agent_no = row.meta.active_agent_no;
            current.meta.agent_count = row.meta.agent_count;
            current.meta.provider = row.meta.provider;
            current.meta.provider_account_id = row.meta.provider_account_id;
            current.meta.provider_version = row.meta.provider_version;
            current.meta.provider_generation_digest = row.meta.provider_generation_digest;
            current.meta.provider_auth_generation = row.meta.provider_auth_generation;
            current.meta.provider_behavior = row.meta.provider_behavior;
            current.meta.execution_binding = row.meta.execution_binding;
            current.meta.agent_session_id = row.meta.agent_session_id;
            current.config_preferences = row.config_preferences;
            // An advance is not a Clear: preserve every old event and native
            // root, but fence the old runtime context before the next launch.
            current.runtime_epochs.advance();
            current.next_seq = row.next_seq;
            if let Some(boundary) = context_rollover::HistoryBoundary::from_event(&marker.event) {
                current.history_boundary = boundary;
            }
            if let Event::Update { update } = &marker.event {
                current.restored_context_has_user_message =
                    Some(crate::context_rollover::resumes_native(update));
            }
            if let Some(canonical) = self.inner.history_reducer.lock().reduce(marker.clone()) {
                Self::apply_canonical_hot_log(current, marker.seq, canonical);
            }
            current.last_activity = std::time::Instant::now();
        }
        drop(guard);
        self.finish_pushed_event(&session, marker, true, false);
        Ok(())
    }
}
