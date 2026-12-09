use parking_lot::Mutex;
use std::collections::HashMap;

/// Session metadata boundary. Until P2-T1's persistence lands, the service
/// owns pins in memory. The planner need only replace these two methods with
/// Store's session-active-spec reader/writer (keeping the no-Store fallback).
#[derive(Default)]
pub(super) struct SpecPinStore {
    memory: Mutex<HashMap<String, String>>,
}

impl SpecPinStore {
    pub(super) async fn get(
        &self,
        _store: Option<&crate::store::Store>,
        session: &str,
    ) -> anyhow::Result<Option<String>> {
        Ok(self.memory.lock().get(session).cloned())
    }

    pub(super) async fn set(
        &self,
        _store: Option<&crate::store::Store>,
        session: &str,
        pin: Option<String>,
    ) -> anyhow::Result<()> {
        let mut memory = self.memory.lock();
        match pin {
            Some(pin) => memory.insert(session.to_owned(), pin),
            None => memory.remove(session),
        };
        Ok(())
    }
}
