//! Only the existing main-pool marker carries these bounded measurements.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlite_observe::{ArtifactCaller, ArtifactPhase, ArtifactTiming, RuntimeDelta};

pub(super) const ATTRIBUTE: &str = "sqlite.observation.execution";

/// Artifact phases, synchronous drain count/max ns, main-runtime delta.
/// A compact value avoids multiplying the evidence volume by phase/label.
#[derive(Clone, Copy, Deserialize, Serialize)]
pub(super) struct ExecutionMarker(
    pub Option<ArtifactTiming>,
    pub [u64; 2],
    pub Option<RuntimeDelta>,
);

impl ExecutionMarker {
    pub(super) fn decode(value: &str) -> Option<Self> {
        if value.is_empty() || value.len() > 512 {
            return None;
        }
        serde_json::from_str(value).ok()
    }

    pub(super) fn report(self) -> Value {
        let artifacts = self.0.map(|timing| {
            ArtifactPhase::NAMES.into_iter().zip(timing.0).map(|(phase, row)| {
                (phase.to_owned(), json!({
                    "count": row.0,
                    "max_ns": (row.0 > 0).then_some(row.1),
                    "peak_caller": (row.0 > 0).then(|| ArtifactCaller::label(row.2)).flatten(),
                }))
            }).collect::<serde_json::Map<_, _>>()
        });
        json!({
            "artifacts": artifacts,
            "metrics_drain": {"count": self.1[0], "max_ns": self.1[1]},
            "main_runtime": self.2.map(|r| json!({
                "workers": r.0, "busy_ns": r.1, "parks": r.2, "covered_ns": r.3,
            })),
        })
    }
}
