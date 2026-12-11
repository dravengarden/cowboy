use super::*;

pub(super) fn context_only(row: &Value) -> bool {
    row["fields"]["context_only"] == true || row["fields"]["breadcrumb"] == true
}

fn projected_ui_code(code: SignalCode) -> (&'static str, bool) {
    (code.as_str(), true)
}

/// One projection for historical UI anomaly records and daily signal counts.
pub(super) fn projected_signal_code(row: &Value) -> Option<(&str, bool)> {
    let fields = &row["fields"];
    let code = row["code"].as_str()?;
    // The currently shipped client also reports offset fallback as a field
    // on the ordinary viewport restore event.
    if code == SignalCode::TranscriptScrollViewportRestore.as_str() {
        if fields["timed_out"] == true {
            return Some(projected_ui_code(
                SignalCode::TranscriptViewportRestoreTimeout,
            ));
        } else if fields["offset_fallback"] == true {
            return Some(projected_ui_code(
                SignalCode::TranscriptViewportRestoreOffsetFallback,
            ));
        }
    }
    Some((code, false))
}

pub(super) fn project_anomaly(row: &Value, at: i64, line_hash: u64) -> Option<UiAnomaly> {
    if context_only(row) {
        return None;
    }
    let fields = &row["fields"];
    let (code, projected) = projected_signal_code(row)?;
    let domain = UiDomain::from_code(code)?;
    let level = projected_level(row, code, projected)?;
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

pub(super) fn projected_level(row: &Value, code: &str, projected: bool) -> Option<UiAnomalyLevel> {
    Some(match row["level"].as_str() {
        Some("critical") => UiAnomalyLevel::Critical,
        Some("error") => UiAnomalyLevel::Error,
        Some("warning") => UiAnomalyLevel::Warning,
        _ if projected
            || code.contains(".anomaly.")
            || matches!(
                code,
                "transcript.viewport_restore.timeout"
                    | "transcript.viewport_restore.offset_fallback"
            ) =>
        {
            UiAnomalyLevel::Warning
        }
        _ => return None,
    })
}
