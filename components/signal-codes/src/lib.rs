//! Content-free diagnostic vocabulary, independent of Matrix wire and SDKs.

mod codes;
pub use codes::{DEFINITIONS, SignalCode, UI_DOMAINS, UiDomain, tracing_field};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FieldKind {
    /// Bounded union of the existing scalar wire types for imported fields.
    Scalar,
    String,
    Integer,
    Number,
    Boolean,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    Debug,
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Disposition {
    Fix,
    Budget,
    Info,
    Wontfix,
}

#[derive(Debug)]
pub struct Definition {
    pub code: SignalCode,
    pub name: &'static str,
    pub level: Level,
    pub channel: &'static str,
    pub owner: &'static str,
    pub disposition: Disposition,
    pub description: &'static str,
    pub fields: &'static [(&'static str, FieldKind)],
    pub fingerprint: &'static [&'static str],
    pub legacy_name: Option<&'static str>,
    pub budget: Option<f64>,
    pub locked_by: &'static [&'static str],
    pub retired: bool,
}

impl Definition {
    pub fn field(&self, name: &str) -> Option<FieldKind> {
        self.fields
            .iter()
            .find_map(|(key, kind)| (*key == name).then_some(*kind))
    }

    pub fn ui(&self) -> bool {
        matches!(self.channel, "ui" | "shared")
    }

    pub fn otlp(&self) -> bool {
        matches!(self.channel, "otlp" | "shared")
    }
}

/// Preserve bounded token evidence, not arbitrary untrusted contents.
pub fn bounded_submitted_code(name: &str) -> String {
    // Only bounded code-shaped tokens are evidence. Never copy arbitrary
    // user-controlled strings containing whitespace, URLs or credential blobs.
    if name.is_empty()
        || name.len() > 96
        || name.starts_with("sk-")
        || name.starts_with("ghp_")
        || !name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
        || name
            .split('.')
            .any(|segment| segment.is_empty() || segment.len() > 48)
    {
        return "invalid_syntax".into();
    }
    name.into()
}

/// Deliberately closed vocabulary. An ignored failure needs a reviewed reason,
/// not a free-text comment, and the helper consumes the fallible value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiscardReason {
    ChannelClosed,
    BestEffortCleanup,
    Cancelled,
    Shutdown,
    AlreadyReported,
    Infallible,
    IdempotentInit,
    ExpectedAbsence,
}

pub fn discard<T, E>(result: Result<T, E>, _reason: DiscardReason) {
    drop(result);
}

/// Emit a classified failure through the same registry-backed tracing path
/// on every host. Callers supply the cause class, never an error's Display
/// text (which can contain request bodies or local filenames).
pub fn record_failure(code: SignalCode, phase: &'static str, cause: &str) {
    let cause = if !cause.is_empty()
        && cause.len() <= 96
        && cause
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
    {
        cause
    } else {
        "unclassified_error"
    };
    match code.definition().level {
        Level::Debug => {
            tracing::debug!(target: "cowboy::signals", event_name = code.as_str(), phase, reason = cause, error_kind = cause)
        }
        Level::Info => {
            tracing::info!(target: "cowboy::signals", event_name = code.as_str(), phase, reason = cause, error_kind = cause)
        }
        Level::Warning => {
            tracing::warn!(target: "cowboy::signals", event_name = code.as_str(), phase, reason = cause, error_kind = cause)
        }
        Level::Error => {
            tracing::error!(target: "cowboy::signals", event_name = code.as_str(), phase, reason = cause, error_kind = cause)
        }
    }
}

pub fn io_cause(error: &std::io::Error) -> String {
    format!("io_{:?}", error.kind())
}
