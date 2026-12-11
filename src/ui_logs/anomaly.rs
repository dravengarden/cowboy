use super::*;

pub(super) fn project_anomaly(row: &Value, at: i64, line_hash: u64) -> Option<UiAnomaly> {
    let fields = &row["fields"];
    let mut code = row["code"].as_str()?;
    let domain = UiDomain::from_code(code)?;
    // The currently shipped client also reports offset fallback as a field
    // on the ordinary viewport restore event.
    if code == "transcript.scroll.viewport_restore" {
        if fields["timed_out"] == true {
            code = "transcript.viewport_restore.timeout";
        } else if fields["offset_fallback"] == true {
            code = "transcript.viewport_restore.offset_fallback";
        }
    }
    let level = match row["level"].as_str() {
        Some("critical") => UiAnomalyLevel::Critical,
        Some("error") => UiAnomalyLevel::Error,
        Some("warning") => UiAnomalyLevel::Warning,
        _ if code.contains(".anomaly.")
            || matches!(
                code,
                "transcript.viewport_restore.timeout"
                    | "transcript.viewport_restore.offset_fallback"
            ) =>
        {
            UiAnomalyLevel::Warning
        }
        _ => return None,
    };
    let build = fields["build"]
        .as_str()
        .filter(|label| valid_token(label, 64))
        .unwrap_or("unknown");
    let trace_id = row["trace_id"]
        .as_str()
        .filter(|trace| valid_token(trace, 64))
        .map(str::to_owned);
    Some(UiAnomaly {
        key: AnomalyKey {
            ts_ms: at,
            id: row["id"]
                .as_str()
                .filter(|id| valid_record_id(id, at))
                .unwrap_or_default()
                .into(),
            line_hash,
        },
        ts_ms: at,
        level,
        domain,
        code: code.into(),
        surface: normalize_surface(fields["surface"].as_str()),
        build: build.into(),
        trace_id,
        summary: if code == SignalCode::SignalsUnknownCode.as_str() {
            signal_codes::bounded_submitted_code(
                fields["submitted_code"].as_str().unwrap_or("unknown"),
            )
        } else {
            truncate_utf8(&redact_message(row["msg"].as_str().unwrap_or(code)), 128).into()
        },
    })
}
