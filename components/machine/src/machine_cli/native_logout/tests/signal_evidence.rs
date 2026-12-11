use super::*;
use std::collections::BTreeMap;
use std::sync::Arc;
use tracing::{
    Event, Metadata, Subscriber,
    field::{Field, Visit},
    span::{Attributes, Id, Record},
};

#[derive(Clone, Default)]
struct Causes(Arc<parking_lot::Mutex<Vec<BTreeMap<String, String>>>>);
#[derive(Default)]
struct Fields(BTreeMap<String, String>);
impl Visit for Fields {
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        self.0.insert(field.name().into(), format!("{value:?}"));
    }
    fn record_str(&mut self, field: &Field, value: &str) {
        self.0.insert(field.name().into(), value.into());
    }
}
impl Subscriber for Causes {
    fn enabled(&self, _: &Metadata<'_>) -> bool {
        true
    }
    fn new_span(&self, _: &Attributes<'_>) -> Id {
        Id::from_u64(1)
    }
    fn record(&self, _: &Id, _: &Record<'_>) {}
    fn record_follows_from(&self, _: &Id, _: &Id) {}
    fn event(&self, event: &Event<'_>) {
        let mut fields = Fields::default();
        event.record(&mut fields);
        self.0.lock().push(fields.0);
    }
    fn enter(&self, _: &Id) {}
    fn exit(&self, _: &Id) {}
}

#[tokio::test]
async fn native_logout_records_original_persistence_failure_before_absence() {
    let temp = tempfile::tempdir().unwrap();
    let root = MachinePluginStore::new_for_account_fence_test(temp.path());
    let account = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let store = root.for_account(&account).unwrap();
    let path = store.seed_unstarted_native_auth_for_test(true);
    std::fs::remove_file(path).unwrap();
    let causes = Causes::default();
    let _guard = tracing::subscriber::set_default(causes.clone());
    let result = observe(
        &store,
        crate::provider_account::NativeLogoutRequest {
            account_id: account,
            provider_id: "claude-code".into(),
            generation: 1,
            login_request_id: "login-1".into(),
            operation_id: "logout-1".into(),
        },
    )
    .await;
    assert!(result.is_none());
    let rows = causes.0.lock();
    assert!(
        rows.iter()
            .any(|row| row.get("event_name").map(String::as_str)
                == Some(SignalCode::CowboyNativeProfileRecordFailed.as_str())
                && row.get("phase").map(String::as_str) == Some("logout_recover")
                && row.get("error_kind").map(String::as_str) == Some("io_NotFound")),
        "missing original persistence cause: {rows:?}"
    );
}
