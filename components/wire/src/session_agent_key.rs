//! Stable session-agent identity, shared by the Controller and Machine.
//! A bare session identifier never selects an agent implicitly.

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct SessionAgentKey {
    session_id: String,
    agent_no: u32,
}

/// Read-only view of a session's durable current agent.
pub trait CurrentAgentJournal {
    fn session_id(&self) -> &str;
    fn current_agent_no(&self) -> u32;
}

impl SessionAgentKey {
    #[must_use]
    pub fn new(session: impl Into<String>, agent_no: u32) -> Self {
        assert!(agent_no > 0, "session agent number must be positive");
        Self {
            session_id: session.into(),
            agent_no,
        }
    }

    #[must_use]
    pub fn current(session: impl Into<String>, journal: &impl CurrentAgentJournal) -> Self {
        let session = session.into();
        assert_eq!(
            session,
            journal.session_id(),
            "agent journal scope mismatch"
        );
        Self::new(session, journal.current_agent_no())
    }

    #[must_use]
    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    #[must_use]
    pub const fn agent_no(&self) -> u32 {
        self.agent_no
    }
}

/// Agent one is represented by omission on the legacy wire.
pub fn is_legacy_agent(value: &Option<u32>) -> bool {
    matches!(value, None | Some(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_identity_is_not_a_session_identity() {
        assert_ne!(
            SessionAgentKey::new("sess", 1),
            SessionAgentKey::new("sess", 2)
        );
        assert!(is_legacy_agent(&None));
        assert!(is_legacy_agent(&Some(1)));
        assert!(!is_legacy_agent(&Some(0)));
        assert!(!is_legacy_agent(&Some(2)));
    }
}

#[cfg(test)]
#[test]
fn agent_distinguishing_interfaces_take_no_bare_session_id() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    for (path, names) in [
        (
            "components/machine/src/account_admission.rs",
            &["worker_holder", "check_worker"][..],
        ),
        (
            "components/machine/src/machine_plugins/account_stop/worker_exit.rs",
            &[
                "account_worker_exit",
                "persist_worker_exit",
                "account_worker_donor_sidecar",
                "persist_worker_donor_sidecar",
                "durable_active_worker_binding",
                "verify_previous_worker_exit_locked",
                "record_account_worker_exit",
            ][..],
        ),
        (
            "components/machine/src/machine_broker/account_unit/serialized.rs",
            &["claim_account_stop", "lock_worker_stop"][..],
        ),
        (
            "components/machine/src/machine_plugins/account_sandbox.rs",
            &[
                "confirm_session_account_units_gone",
                "confirm_session_account_units_gone_for_launch",
            ][..],
        ),
        (
            "components/machine/src/machine_broker/account_worker.rs",
            &["reconcile_dormant_account_worker_exit"][..],
        ),
        (
            "components/machine/src/machine_plugins/session_agents.rs",
            &["session_agent_journal", "persist_session_agent_journal"][..],
        ),
        (
            "components/wire/src/provider_account.rs",
            &["account_stop_command_id"][..],
        ),
    ] {
        let source = std::fs::read_to_string(root.join(path)).unwrap();
        for name in names {
            let signature = source
                .split_once(&format!("fn {name}("))
                .or_else(|| source.split_once(&format!("fn {name}<'")))
                .unwrap_or_else(|| panic!("missing {path}::{name}"))
                .1
                .split("->")
                .next()
                .unwrap();
            assert!(
                signature.contains("SessionAgentKey"),
                "{path}::{name} must take SessionAgentKey"
            );
            assert!(
                !signature.contains("session: &str") && !signature.contains("session_id: &str"),
                "{path}::{name} must not select a bare session"
            );
        }
    }
}
