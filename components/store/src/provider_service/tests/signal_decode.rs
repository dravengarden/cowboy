use super::*;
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

#[test]
fn malformed_vault_encoding_records_bounded_cause_before_quarantine() {
    let (root, service) = service();
    let package = package("codex-deepseek");
    service
        .commit(&package, &bundle(&package), None, None)
        .unwrap();
    let stored = service
        .providers
        .read()
        .get("codex-deepseek")
        .unwrap()
        .clone();
    let causes = Causes::default();
    tracing::subscriber::with_default(causes.clone(), || {
        let mut malformed = stored.clone();
        malformed.nonce = "!!!!".into();
        assert!(validate_stored(&malformed).is_err());
        assert!(service.open_vault(&malformed).is_err());
        malformed.nonce = base64::engine::general_purpose::STANDARD.encode([1, 2]);
        assert!(validate_stored(&malformed).is_err());
        assert!(service.open_vault(&malformed).is_err());
        malformed = stored;
        malformed.ciphertext = "!!!!".into();
        assert!(validate_stored(&malformed).is_err());
        assert!(service.open_vault(&malformed).is_err());
    });
    let rows = causes.0.lock();
    for (phase, cause) in [
        ("decode_nonce", "base64_invalid_byte"),
        ("decode_nonce", "invalid_length"),
        ("decode_ciphertext", "base64_invalid_byte"),
    ] {
        assert!(
            rows.iter()
                .any(|row| row.get("event_name").map(String::as_str)
                    == Some(SignalCode::CowboyProviderVaultFailed.as_str())
                    && row.get("phase").map(String::as_str) == Some(phase)
                    && row.get("error_kind").map(String::as_str) == Some(cause)),
            "missing {phase}/{cause}: {rows:?}"
        );
    }
    assert!(!format!("{rows:?}").contains("!!!!"));
    drop(rows);
    drop(service);
    fs::remove_dir_all(root).unwrap();
}
