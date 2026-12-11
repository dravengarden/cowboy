//! Advisory input validation before the call ledger admits a worktree round.
//! Never rely on it as authority for the later snapshot.

use std::time::Duration;

use serde_json::{Value, json};

use super::{AppState, error, readiness};
use crate::machine_control::MachineControl;
use crate::machine_protocol::{MANAGED_PREFLIGHT_PROTOCOL_VERSION, execution};
use crate::managed_calls::lifecycle::{Placement, Record};
use crate::managed_calls::notice::input_hint;
use crate::managed_calls::service::{Choice, Ledger};
use crate::managed_calls::{Conversation, Request, review};

const DEADLINE: Duration = Duration::from_secs(3);

enum Outcome {
    Passed,
    Refused(String),
    Skipped(&'static str),
    Timeout,
}

impl Outcome {
    fn report(self) -> Result<(), Value> {
        let (outcome, detail) = match &self {
            Self::Passed => ("passed", ""),
            Self::Refused(detail) => ("refused", detail.as_str()),
            Self::Skipped(detail) => ("skipped", *detail),
            Self::Timeout => ("timeout", "deadline_exceeded"),
        };
        tracing::info!(
            event_name = signal_codes::SignalCode::CowboyCallPreflight.as_str(),
            outcome,
            detail
        );
        if let Self::Refused(detail) = self {
            let mut refusal = error("invalid_input", "not_submitted");
            refusal["error"]["hint"] = json!(input_hint(&detail));
            refusal["error"]["detail"] = json!(detail);
            return Err(refusal);
        }
        Ok(())
    }
}

async fn probe(control: &MachineControl, placement: &Placement, request: &Request) -> Outcome {
    if request.purpose.is_image() {
        return Outcome::Skipped("image");
    }
    if !request.context.sessions.is_empty() {
        return Outcome::Skipped("history");
    }
    let Some((connection, protocol)) = control.connection_protocol(&placement.machine_id) else {
        return Outcome::Skipped("machine_unavailable");
    };
    if protocol < MANAGED_PREFLIGHT_PROTOCOL_VERSION {
        return Outcome::Skipped("older_machine");
    }
    // Use the execution placement, not the parent's Provider runtime. The
    // bound request also fences the negotiated protocol against reconnects.
    let check = control.execution_request_bound(
        &connection,
        None,
        execution::Request {
            service_id: placement.service_id.clone(),
            machine_id: placement.machine_id.clone(),
            action: execution::Action::PreflightManagedRound {
                preflight: Box::new(execution::ManagedRoundPreflight {
                    cwd: placement.cwd.clone(),
                    root: request.context.root.clone(),
                    base: request.labels.get(review::BASE).cloned(),
                    files: request.context.files.clone(),
                    review: request.purpose.is_review(),
                }),
            },
        },
    );
    match tokio::time::timeout(DEADLINE, check).await {
        Ok(Ok(execution::Response::ManagedRoundPreflight { refused: None })) => Outcome::Passed,
        Ok(Ok(execution::Response::ManagedRoundPreflight {
            refused: Some(detail),
        })) => Outcome::Refused(detail),
        Ok(Ok(_)) => Outcome::Skipped("unexpected_response"),
        Ok(Err(_)) => Outcome::Skipped("transport_error"),
        Err(_) => Outcome::Timeout,
    }
}

#[derive(Debug)]
pub(super) enum AdmitError {
    Preflight(Value),
    Ledger(anyhow::Error),
}

/// Continuation admission holds the child lifecycle fence while it
/// rechecks the child and inserts, so retirement cannot interleave.
pub(super) async fn admission_fence<'a>(
    state: &'a AppState,
    conversation: &Conversation,
) -> Result<Option<tokio::sync::MutexGuard<'a, ()>>, Value> {
    match conversation {
        Conversation::Continue { child_session_id } => {
            let fence = state.managed_calls.child_lifecycle.lock().await;
            if !readiness::child_continuable_under_fence(state, child_session_id) {
                return Err(error("conversation_unavailable", "not_submitted"));
            }
            Ok(Some(fence))
        }
        Conversation::Fresh {} => Ok(None),
    }
}

/// The final admission boundary: only a confirmed input refusal prevents the
/// insert. Older, unavailable or slow Machines retain the original behavior.
pub(super) async fn admit(
    control: &MachineControl,
    ledger: &Ledger,
    provider: &str,
    request: &Request,
    (call_id, child_id): (&str, &str),
    choice: &Choice,
) -> Result<Record, AdmitError> {
    probe(control, ledger.placement(), request)
        .await
        .report()
        .map_err(AdmitError::Preflight)?;
    ledger
        .admit(provider, request, call_id, child_id, choice)
        .await
        .map_err(AdmitError::Ledger)
}

#[cfg(test)]
mod tests;
