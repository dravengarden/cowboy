use super::{metrics, text, value_text};
use anyhow::{Result, ensure};
use opentelemetry_proto::tonic::common::v1::{AnyValue, KeyValue, any_value};
use sha2::{Digest as _, Sha256};

pub(crate) const BOUNDS: [f64; 21] = [
    0.005, 0.01, 0.016, 0.033, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1.0, 2.5,
    5.0, 10.0, 30.0, 60.0, 120.0,
];

const COUNTERS: &[(&str, i64)] = &[
    ("sequence", 1_000_000),
    ("begun", 1_000_000),
    ("begun_before", 1_000_000),
    ("ended", 1_000_000),
    ("dropped_active", 1_000_000),
    ("dropped_active_before", 1_000_000),
    ("dropped_buffer", 1_000_000),
    ("dropped_buffer_before", 1_000_000),
    ("pending", 64),
    ("pending_before", 64),
];

fn integer(attrs: &[KeyValue], key: &str) -> Option<i64> {
    match attrs
        .iter()
        .find(|attribute| attribute.key == key)?
        .value
        .as_ref()?
        .value
    {
        Some(any_value::Value::IntValue(number)) => Some(number),
        _ => None,
    }
}

fn int_attribute(key: &str, value: i64) -> KeyValue {
    KeyValue {
        key: key.to_owned(),
        value: Some(AnyValue {
            value: Some(any_value::Value::IntValue(value)),
        }),
        ..Default::default()
    }
}

fn build(attrs: &[KeyValue]) -> &str {
    value_text(attrs, "build")
        .filter(|label| {
            label.strip_prefix("cowboy-v").is_some_and(|digits| {
                (1..=16).contains(&digits.len())
                    && digits.bytes().all(|character| character.is_ascii_digit())
            })
        })
        .unwrap_or("unknown")
}

pub(super) fn sanitize(
    point: &mut metrics::HistogramDataPoint,
    platform: &str,
    surface: &str,
    owner: &str,
    milestones: &[&str],
    session_switch: bool,
) -> Result<()> {
    let attrs = &point.attributes;
    let mut result = vec![text("platform", platform), text("surface", surface)];
    let milestone = value_text(attrs, "milestone").unwrap_or("");
    let outcome = value_text(attrs, "outcome").unwrap_or("");
    ensure!(
        milestones.contains(&milestone) || (milestone == "coverage" && point.count == 0),
        "invalid frontend performance milestone"
    );
    ensure!(
        ["completed", "superseded", "failed", "cancelled", "timeout"].contains(&outcome),
        "invalid frontend performance outcome"
    );
    result.extend([text("milestone", milestone), text("outcome", outcome)]);
    if let Some(engine) = value_text(attrs, "engine") {
        ensure!(
            ["blink", "webkit", "gecko", "other"].contains(&engine),
            "invalid frontend performance engine"
        );
        ensure!(
            point.explicit_bounds == BOUNDS && point.count <= 16,
            "invalid frontend performance histogram"
        );
        let page = value_text(attrs, "page")
            .filter(|value| value.len() == 36)
            .and_then(|value| uuid::Uuid::try_parse(value).ok())
            .ok_or_else(|| anyhow::anyhow!("invalid frontend performance page"))?;
        let page_hash = format!("{:x}", Sha256::digest(format!("{owner}:{page}")));
        result.extend([
            text("engine", engine),
            text("build", build(attrs)),
            text("page", &page_hash[..32]),
        ]);
        for (key, ceiling) in COUNTERS {
            let value = integer(attrs, key)
                .filter(|number| (0..=*ceiling).contains(number))
                .ok_or_else(|| anyhow::anyhow!("invalid frontend performance counter"))?;
            result.push(int_attribute(key, value));
        }
        ensure!(
            integer(attrs, "sequence").is_some_and(|n| n > 0),
            "invalid frontend performance sequence"
        );
        for (value, previous) in [
            ("begun", "begun_before"),
            ("dropped_active", "dropped_active_before"),
            ("dropped_buffer", "dropped_buffer_before"),
        ] {
            ensure!(
                integer(attrs, value) >= integer(attrs, previous),
                "nonmonotonic frontend performance counter"
            );
        }
        let begun = integer(attrs, "begun").unwrap_or_default();
        let ended = integer(attrs, "ended").unwrap_or_default();
        ensure!(
            ended + integer(attrs, "dropped_active").unwrap_or_default() <= begun
                && integer(attrs, "dropped_buffer").unwrap_or_default() <= ended,
            "inconsistent frontend performance delivery counts"
        );
        if session_switch && milestone != "coverage" {
            let source = value_text(attrs, "source").unwrap_or("unknown");
            ensure!(
                ["memory", "replica", "network", "unknown"].contains(&source),
                "invalid frontend performance source"
            );
            result.push(text("source", source));
        }
    }
    point.attributes = result;
    Ok(())
}

pub(super) fn allows_desktop_blink(point: &metrics::HistogramDataPoint) -> bool {
    let attrs = &point.attributes;
    value_text(attrs, "surface") == Some("desktop")
        && value_text(attrs, "engine") == Some("blink")
        && matches!(value_text(attrs, "platform"), Some("web" | "macos"))
}
