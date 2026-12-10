//! Async driver admission under the synchronous lifecycle lock.
use super::Supervisor;

impl crate::remote_runtime::session_agent_advance::AgentAdvanceAdmission for Supervisor {
    fn reserve_session_agent_advance(
        &self,
        session: &str,
        op: &str,
    ) -> Result<crate::model::SessionMeta, String> {
        let _lifecycle = self.lifecycle.lock();
        if !self.is_dormant_locked(session, None) {
            return Err("session is not dormant for agent advance".into());
        }
        if let Ok(runtime) = self.runtime_for_session(session)
            && runtime.worker_snapshot(session).is_some_and(|worker| {
                worker.uncertain_effect.is_some()
                    || worker.current_turn_id.is_some()
                    || worker.pending_prompt_count != 0
            })
        {
            return Err("session has unsettled runtime effects".into());
        }
        self.hub.reserve_agent_advance(session, op)?;
        self.hub
            .session_info(session)
            .map(|info| info.meta)
            .ok_or_else(|| "session unavailable".into())
    }
}
