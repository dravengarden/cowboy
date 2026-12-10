//! Controller-local identity until the protocol-73 release supplies the wire
//! contract. No string-only conversion can accidentally select agent 1.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct SessionAgentKey {
    session_id: String,
    agent_no: u32,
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
    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    #[must_use]
    pub const fn agent_no(&self) -> u32 {
        self.agent_no
    }
}

#[must_use]
pub fn account_stop_command_id(
    operation: &str,
    key: &SessionAgentKey,
    account: &crate::provider_account::ProviderAccountId,
) -> String {
    if key.agent_no() == 1 {
        return crate::provider_account::account_stop_command_id(
            operation,
            key.session_id(),
            account,
        );
    }
    let bytes = serde_json::to_vec(&(operation, key.session_id(), account, key.agent_no()))
        .expect("string tuple serializes");
    format!("account-stop-{}", crate::digest::hex_sha256(&bytes))
}

#[cfg(test)]
#[test]
fn legacy_stop_hash_and_agent_key_are_unambiguous() {
    let account = crate::provider_account::ProviderAccountId::default();
    let one = SessionAgentKey::new("fixture", 1);
    let two = SessionAgentKey::new("fixture", 2);
    assert_eq!(
        account_stop_command_id("operation", &one, &account),
        crate::provider_account::account_stop_command_id("operation", "fixture", &account)
    );
    assert_ne!(
        account_stop_command_id("operation", &one, &account),
        account_stop_command_id("operation", &two, &account)
    );
}

#[cfg(test)]
#[test]
fn agent_distinguishing_controller_interfaces_take_no_bare_session_id() {
    let store = include_str!("store/session_agents/advance.rs");
    let stops = include_str!("store/provider_accounts/revocation/agent_stops.rs");
    assert!(store.contains("key: &SessionAgentKey") || store.contains("key:&SessionAgentKey"));
    assert!(stops.contains("key: &SessionAgentKey"));
    // The only direct legacy hash call is the protocol-72 compatibility adapter.
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    for file in [
        "src/remote_runtime/account_stop.rs",
        "components/store/src/store/provider_accounts/revocation/stops.rs",
        "components/server-accounts/src/server/provider_accounts/transitions.rs",
    ] {
        let source = std::fs::read_to_string(root.join(file)).unwrap();
        assert!(
            !source
                .split("#[cfg(test)]")
                .next()
                .unwrap()
                .contains("crate::provider_account::account_stop_command_id("),
            "{file}"
        );
    }
}
