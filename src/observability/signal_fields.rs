/// The old JSON-batch log route uses the same vocabulary as browser OTLP.
/// The separately owned Runtime Incident ledger is not changed.
pub(super) fn sanitize_client_log(entry: &mut super::ClientLog) {
    use signal_codes::{FieldKind, SignalCode};
    let known = SignalCode::parse(&entry.event_name).filter(|code| code.definition().otlp());
    let definition = known.unwrap_or(SignalCode::SignalsUnknownCode).definition();
    entry.message = definition.description.into();
    if known.is_none() {
        entry.attributes = serde_json::json!({"submitted_code": signal_codes::bounded_submitted_code(&entry.event_name)});
        entry.event_name = definition.name.into();
        entry.level = "warn".into();
    } else {
        entry.attributes = super::sanitize_attributes(&entry.attributes);
        if let Some(attributes) = entry.attributes.as_object_mut() {
            attributes.retain(|name, value| {
                definition.field(name).is_some_and(|kind| match kind {
                    FieldKind::Scalar => {
                        value.is_string()
                            || value.is_number()
                            || value.is_boolean()
                            || value.is_null()
                    }
                    FieldKind::String => value.is_string(),
                    FieldKind::Integer => value.is_i64() || value.is_u64(),
                    FieldKind::Number => value.is_number(),
                    FieldKind::Boolean => value.is_boolean(),
                })
            });
        }
    }
}
