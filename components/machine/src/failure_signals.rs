//! Failure observation for already-decided Machine outcomes. These helpers
//! neither retry an effect nor turn an uncertain result into success.
use signal_codes::{DiscardReason, SignalCode, io_cause, record_failure};

fn cause(error: &anyhow::Error) -> String {
    if let Some(io) = error.downcast_ref::<std::io::Error>() {
        io_cause(io)
    } else if let Some(json) = error.downcast_ref::<serde_json::Error>() {
        format!("json_{:?}", json.classify())
    } else {
        // anyhow context and Display may contain paths, identities or content.
        crate::logs::failure_reason(error).into()
    }
}

pub(crate) fn observe<T>(result: anyhow::Result<T>, code: SignalCode, phase: &'static str) {
    if let Err(error) = result {
        record_failure(code, phase, &cause(&error));
    }
}

pub(crate) fn observed<T>(
    result: anyhow::Result<T>,
    code: SignalCode,
    phase: &'static str,
) -> anyhow::Result<T> {
    result.inspect_err(|error| record_failure(code, phase, &cause(error)))
}

pub(crate) fn observe_io<T>(result: std::io::Result<T>, code: SignalCode, phase: &'static str) {
    if let Err(error) = result {
        if error.kind() == std::io::ErrorKind::NotFound {
            signal_codes::discard(Err::<(), _>(error), DiscardReason::ExpectedAbsence);
        } else {
            record_failure(code, phase, &io_cause(&error));
        }
    }
}

/// Standalone background init/runner can execute before logging is installed.
/// Also put the bounded cause into their existing stderr evidence channel.
pub(crate) fn observe_standalone<T>(
    result: anyhow::Result<T>,
    code: SignalCode,
    phase: &'static str,
) {
    if let Err(error) = result {
        use std::io::Write as _;
        let cause = cause(&error);
        record_failure(code, phase, &cause);
        if let Err(error) = writeln!(
            std::io::stderr(),
            "event_name={} phase={phase} error_kind={cause}",
            code.as_str(),
        ) {
            record_failure(code, "stderr_report", &io_cause(&error));
        }
    }
}
