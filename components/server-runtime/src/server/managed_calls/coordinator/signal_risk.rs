//! Fail closed while the Controller's signal evaluator launch boundary is
//! contained. No process, filesystem read, or agent-owned configuration is
//! involved in review admission. Exact evidence remains unavailable until a
//! separately verified trusted evaluator is installed.
use super::error;
use crate::managed_calls::{Purpose, Request, review};
use serde_json::{Value, json};

pub(super) fn admit_review_risk(request: &Request) -> Result<(), Value> {
    super::super::selection::require_risk_reason(request)?;
    if request.purpose != Purpose::Review
        || request
            .labels
            .get(review::RISK)
            .is_some_and(|risk| risk == "high")
    {
        return Ok(());
    }
    let mut value = error("signal_review_high_required", "not_submitted");
    value["error"]["hint"] = json!(
        "Exact signal diff unavailable (checker_contained); use the high review tier. Resubmit with risk:'high' and a concrete reason."
    );
    value["error"]["required_risk"] = json!("high");
    value["error"]["signal_reduction_count"] = Value::Null;
    Err(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(risk: &str) -> Request {
        Request::parse(serde_json::to_string(&json!({
            "schema":1,"request_id":"signal-floor-test","purpose":"review","instruction":"review the diff",
            "context":{"scope":"current-worktree"},"access":"read-only","conversation":{"mode":"fresh"},
            "labels":{"review_risk":risk,"selection_reason":"signal reduction evidence unavailable"}
        })).unwrap().as_bytes()).unwrap()
    }

    #[test]
    fn contained_signal_checker_requires_high_even_without_a_review_base() {
        let refused = admit_review_risk(&request("routine")).unwrap_err();
        assert_eq!(refused["error"]["code"], "signal_review_high_required");
        assert_eq!(refused["error"]["required_risk"], "high");
        assert!(admit_review_risk(&request("high")).is_ok());
    }

    #[test]
    fn signal_reductions_and_unavailable_remote_evidence_require_high() {
        // Even when a base is supplied, the contained admission path cannot
        // obtain a process or a workspace. Unknown evidence is not clear.
        let mut routine = request("routine");
        routine.labels.insert(review::BASE.into(), "a".repeat(40));
        let refused = admit_review_risk(&routine).unwrap_err();
        assert_eq!(refused["error"]["required_risk"], "high");
        assert_eq!(refused["error"]["signal_reduction_count"], Value::Null);
        assert!(
            refused["error"]["hint"]
                .as_str()
                .unwrap()
                .contains("checker_contained")
        );
        let mut high = request("high");
        high.labels.remove("selection_reason");
        assert_eq!(
            admit_review_risk(&high).unwrap_err()["error"]["code"],
            "risk_reason_required"
        );
    }
}
