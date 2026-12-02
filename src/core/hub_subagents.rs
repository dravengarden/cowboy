//! Durable Tier B subagent child identity & trusted launch policy on `Hub`.

use super::Hub;
use crate::model::settings_keys::{SESSION_SUBAGENT_PARENT_PREFIX, SESSION_SUBAGENT_POLICY_PREFIX};
use crate::runtime_wire::SubagentLaunchPolicy;

impl Hub {
    #[must_use]
    pub fn is_subagent_child(&self, session_id: &str) -> bool {
        self.inner
            .sessions
            .lock()
            .get(session_id)
            .is_some_and(|s| s.meta.subagent_parent_id.is_some())
    }

    /// Persist and project Tier B durable subagent parent & trusted launch policy
    /// onto `session_id` (must be called before launching the child worker).
    pub fn set_subagent_identity(
        &self,
        session_id: &str,
        parent_session_id: String,
        policy: SubagentLaunchPolicy,
    ) {
        self.set_setting(
            format!("{SESSION_SUBAGENT_PARENT_PREFIX}{session_id}"),
            serde_json::json!(&parent_session_id),
        );
        self.set_setting(
            format!("{SESSION_SUBAGENT_POLICY_PREFIX}{session_id}"),
            serde_json::to_value(&policy).unwrap_or(serde_json::Value::Null),
        );
        let updated = {
            let mut sessions = self.inner.sessions.lock();
            sessions.get_mut(session_id).map(|s| {
                s.meta.subagent_parent_id = Some(parent_session_id);
                s.meta.subagent_policy = Some(policy);
            })
        };
        if updated.is_some() {
            self.broadcast_session(session_id);
        }
    }

    /// Restore persisted `session_subagent_parent:` and `session_subagent_policy:`
    /// onto live sessions at Controller boot so fail-closed launch checks and
    /// external prompt gates survive restarts.
    pub fn restore_subagent_identities(&self) {
        let sessions = self.session_list();
        for meta in &sessions {
            let parent_key = format!("{SESSION_SUBAGENT_PARENT_PREFIX}{}", meta.id);
            let Some(parent_id) = self
                .setting(&parent_key)
                .and_then(|value| value.as_str().map(str::to_owned))
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let policy_key = format!("{SESSION_SUBAGENT_POLICY_PREFIX}{}", meta.id);
            let policy = self
                .setting(&policy_key)
                .and_then(|value| serde_json::from_value::<SubagentLaunchPolicy>(value).ok());
            let mut guard = self.inner.sessions.lock();
            if let Some(s) = guard.get_mut(&meta.id) {
                s.meta.subagent_parent_id = Some(parent_id);
                s.meta.subagent_policy = policy;
            }
        }
    }
}
