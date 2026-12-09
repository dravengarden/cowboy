use parking_lot::Mutex;
use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

/// Session metadata boundary backed by `Store::session_active_spec`, with an
/// in-memory fallback for store-free unit tests.
#[derive(Default)]
pub(super) struct SpecPinStore {
    memory: Mutex<HashMap<String, String>>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|duration| i64::try_from(duration.as_millis()).ok())
        .unwrap_or(0)
}

impl SpecPinStore {
    pub(super) async fn get(
        &self,
        store: Option<&crate::store::Store>,
        session: &str,
    ) -> anyhow::Result<Option<String>> {
        if let Some(store) = store {
            return store.get_session_active_spec(session).await;
        }
        Ok(self.memory.lock().get(session).cloned())
    }

    pub(super) async fn set(
        &self,
        store: Option<&crate::store::Store>,
        session: &str,
        pin: Option<String>,
    ) -> anyhow::Result<()> {
        if let Some(store) = store {
            return store
                .set_session_active_spec(session, pin.as_deref(), now_ms())
                .await;
        }
        let mut memory = self.memory.lock();
        match pin {
            Some(pin) => memory.insert(session.to_owned(), pin),
            None => memory.remove(session),
        };
        Ok(())
    }
}
