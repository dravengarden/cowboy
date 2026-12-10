//! Session-local advance reservation and installation of the store's already
//! committed marker. No user entry point initiates this reservation in S1.
use super::*;

impl Hub {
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
            .contains_key(session)
    }

    /// Called under Supervisor's synchronous lifecycle lock; the reservation,
    /// not that lock, survives the subsequent store and Machine awaits.
    pub fn reserve_agent_advance(&self, session: &str, op: &str) -> Result<(), String> {
        let sessions = self.inner.sessions.lock();
        let state = sessions.get(session).ok_or("session unavailable")?;
        if state.meta.status != Status::Exited
            || !state.queue.is_empty()
            || state.in_flight
            || state.dispatch_pending.is_some()
            || state.delivery_hold.is_some()
            || state.active_turn_id.is_some()
            || state.clear_pending
            || state.trash_pending
            || state.meta.trashed_at_ms.is_some()
            || state.lineage_pins > 0
            || self.inner.context_edits.lock().contains(session)
        {
            return Err("session is not dormant for agent advance".into());
        }
        let mut reservations = self.inner.agent_advance_reservations.lock();
        if reservations.get(session).is_some_and(|old| old != op) {
            return Err("another session agent advance is pending".into());
        }
        reservations.insert(session.into(), op.into());
        Ok(())
    }

    pub fn release_agent_advance(&self, session: &str, op: &str) {
        let mut reservations = self.inner.agent_advance_reservations.lock();
        if reservations.get(session).is_some_and(|old| old == op) {
            reservations.remove(session);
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
