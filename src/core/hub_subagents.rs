//! Durable Tier B subagent child identity & trusted launch policy on `Hub`.

use super::{Hub, HubInner};
use crate::model::settings_keys::{SESSION_SUBAGENT_PARENT_PREFIX, SESSION_SUBAGENT_POLICY_PREFIX};
use crate::runtime_wire::SubagentLaunchPolicy;
use std::sync::{Arc, Weak};

/// RAII lease held across an in-flight Tier B `start_subagent` so cleanup,
/// kill, Clear, revocation, and reconciler sweeps cannot prematurely confirm
/// cleanup before the start driver finishes or aborts.
pub struct SubagentStartLease {
    hub: Weak<HubInner>,
    child_session_id: String,
}

impl Drop for SubagentStartLease {
    fn drop(&mut self) {
        if let Some(inner) = self.hub.upgrade() {
            let mut leases = inner.subagent_start_leases.lock();
            if let Some(count) = leases.get_mut(&self.child_session_id) {
                if *count <= 1 {
                    leases.remove(&self.child_session_id);
                } else {
                    *count -= 1;
                }
            }
        }
    }
}

impl Hub {
    #[must_use]
    pub fn acquire_subagent_start_lease(&self, child_session_id: &str) -> SubagentStartLease {
        let mut leases = self.inner.subagent_start_leases.lock();
        *leases.entry(child_session_id.to_owned()).or_insert(0) += 1;
        SubagentStartLease {
            hub: Arc::downgrade(&self.inner),
            child_session_id: child_session_id.to_owned(),
        }
    }

    #[must_use]
    pub fn has_subagent_start_in_flight(&self, child_session_id: &str) -> bool {
        self.inner
            .subagent_start_leases
            .lock()
            .get(child_session_id)
            .copied()
            .unwrap_or(0)
            > 0
    }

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subagent_start_lease_is_reference_counted_for_concurrent_callers() {
        let hub = Hub::new();
        assert!(!hub.has_subagent_start_in_flight("child-1"));
        let l1 = hub.acquire_subagent_start_lease("child-1");
        let l2 = hub.acquire_subagent_start_lease("child-1");
        assert!(hub.has_subagent_start_in_flight("child-1"));
        drop(l2);
        assert!(
            hub.has_subagent_start_in_flight("child-1"),
            "dropping concurrent loser lease must keep active winner lease held"
        );
        drop(l1);
        assert!(!hub.has_subagent_start_in_flight("child-1"));
    }
}
