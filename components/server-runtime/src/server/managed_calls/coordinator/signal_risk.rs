//! A reviewed, immutable evaluator sets a high floor before ordinary review
//! admission. The caller must explicitly request high when evidence shows a
//! reduction or is unavailable. This preserves the original request digest
//! and the durable replay contract; no request is silently rewritten.
use super::{AppState, error};
use crate::managed_calls::{Purpose, Request, review, service::Ledger};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::io::AsyncReadExt as _;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Report {
    reduction_count: usize,
    kinds: Vec<String>,
}

enum Assessment {
    Clear,
    Reduced(Report),
    Unavailable(&'static str),
}

impl Assessment {
    fn enforce(self, request: &Request) -> Result<(), Value> {
        if request
            .labels
            .get(review::RISK)
            .is_some_and(|risk| risk == "high")
        {
            return super::super::selection::require_risk_reason(request);
        }
        let (reason, count) = match self {
            Self::Clear => return Ok(()),
            Self::Reduced(report) => (
                format!(
                    "The trusted signal diff found {} reductions ({})",
                    report.reduction_count,
                    report.kinds.join(", ")
                ),
                Some(report.reduction_count),
            ),
            Self::Unavailable(why) => (
                format!("Exact signal diff unavailable ({why}); use the high review tier"),
                None,
            ),
        };
        let mut value = error("signal_review_high_required", "not_submitted");
        value["error"]["hint"] = json!(format!(
            "{reason}. Resubmit with risk:'high' and this concrete reason."
        ));
        value["error"]["required_risk"] = json!("high");
        value["error"]["signal_reduction_count"] = json!(count);
        Err(value)
    }
}

async fn read_report(checker: &Path, root: &Path, base: &str) -> Option<Report> {
    let mut child = tokio::process::Command::new(checker)
        .arg(base)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .ok()?;
    let mut output = Vec::new();
    child
        .stdout
        .take()?
        .take(16 * 1024 + 1)
        .read_to_end(&mut output)
        .await
        .ok()?;
    if output.len() > 16 * 1024 || !child.wait().await.ok()?.success() {
        return None;
    }
    let report: Report = serde_json::from_slice(&output).ok()?;
    if report.kinds.len() > 32
        || report.kinds.iter().any(|kind| {
            kind.len() > 64 || !kind.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
        })
    {
        return None;
    }
    Some(report)
}

async fn inspect(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    ledger: &Ledger,
    request: &Request,
    base: &str,
) -> Assessment {
    let placement = ledger.placement();
    let root = request.context.root.as_deref().unwrap_or(&placement.cwd);
    // Only an already-observed co-located Session root may enter this local
    // reader. Remote or alternate roots have an explicit high fallback.
    if root != placement.cwd || placement.machine_id != meta.machine_id {
        return Assessment::Unavailable("alternate_root");
    }
    let Some(session) = state.hub.session_code_scope(&meta.id) else {
        return Assessment::Unavailable("session_read_scope");
    };
    if session.cwd() != root || session.machine_id() != placement.machine_id {
        return Assessment::Unavailable("alternate_root");
    }
    let Some(scope) = state
        .machine_control
        .session_read_scope(&state.service_id, session)
    else {
        return Assessment::Unavailable("session_read_scope");
    };
    if !matches!(
        state.machine_control.session_read_is_colocated(&scope),
        Ok(true)
    ) {
        return Assessment::Unavailable("remote_or_unavailable_root");
    }
    let Ok(exe) = std::env::current_exe() else {
        return Assessment::Unavailable("checker_unavailable");
    };
    let Some(bin) = exe.parent() else {
        return Assessment::Unavailable("checker_unavailable");
    };
    let checker = bin.join("cowboy-review-signal-risk");
    // The installed package owns the checker, never the target worktree.
    if !checker.starts_with("/nix/store") || !checker.is_file() {
        return Assessment::Unavailable("checker_unavailable");
    }
    let result = tokio::time::timeout(
        Duration::from_secs(3),
        read_report(&checker, Path::new(root), base),
    )
    .await;
    if !state.machine_control.session_read_scope_is_current(&scope)
        || !matches!(
            state.machine_control.session_read_is_colocated(&scope),
            Ok(true)
        )
        || state.hub.session_code_scope(&meta.id).as_ref() != Some(scope.session())
    {
        return Assessment::Unavailable("scope_changed");
    }
    match result {
        Ok(Some(report)) if report.reduction_count == 0 => Assessment::Clear,
        Ok(Some(report)) => Assessment::Reduced(report),
        _ => Assessment::Unavailable("bounded_check_failed"),
    }
}

pub(super) async fn admit_review_risk(
    state: &AppState,
    meta: &crate::core::SessionMeta,
    ledger: &Ledger,
    request: &Request,
) -> Result<(), Value> {
    super::super::selection::require_risk_reason(request)?;
    if request.purpose != Purpose::Review
        || request
            .labels
            .get(review::RISK)
            .is_some_and(|risk| risk == "high")
    {
        return Ok(());
    }
    let Some(base) = request.labels.get(review::BASE) else {
        return Ok(());
    };
    inspect(state, meta, ledger, request, base)
        .await
        .enforce(request)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(risk: &str) -> Request {
        Request::parse(serde_json::to_string(&json!({
            "schema":1,"request_id":"signal-floor-test","purpose":"review","instruction":"review the diff",
            "context":{"scope":"current-worktree"},"access":"read-only","conversation":{"mode":"fresh"},
            "labels":{"review_risk":risk,"selection_reason":"signal reduction"}
        })).unwrap().as_bytes()).unwrap()
    }
    #[test]
    fn signal_reductions_and_unavailable_remote_evidence_require_high() {
        let routine = request("routine");
        let high = request("high");
        assert!(Assessment::Clear.enforce(&routine).is_ok());
        let reduced = Assessment::Reduced(Report {
            reduction_count: 2,
            kinds: vec!["level_lowered".into()],
        });
        assert_eq!(
            reduced.enforce(&routine).unwrap_err()["error"]["required_risk"],
            "high"
        );
        let unknown = Assessment::Unavailable("remote_or_unavailable_root");
        assert_eq!(
            unknown.enforce(&routine).unwrap_err()["error"]["code"],
            "signal_review_high_required"
        );
        assert!(
            Assessment::Unavailable("remote_or_unavailable_root")
                .enforce(&high)
                .is_ok()
        );
    }
}
