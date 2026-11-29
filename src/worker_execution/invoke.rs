//! Native target invocation with dynamic foreground-slot reservation,
//! observe-first reuse of a stable `operation_id`, and keeper dedup-window bounds.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use anyhow::Result;
use serde_json::Value;

use super::{Client, Command, Invocation, Outcome, Response, ledger, new_operation_id, wire};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum InvokeError {
    LocalUnadmitted,
    LocalAfterPriorDispatch,
    DefiniteRefusal,
    Unknown,
}

impl InvokeError {
    fn maybe_admitted(self) -> bool {
        matches!(self, Self::LocalAfterPriorDispatch | Self::Unknown)
    }

    pub(super) fn is_local_refusal(self) -> bool {
        matches!(self, Self::LocalUnadmitted | Self::LocalAfterPriorDispatch)
    }
}

impl Client {
    pub async fn invoke(&self, method: String, params: Value) -> Result<Value> {
        self.invoke_classified(method, params).await.map_err(|_| {
            anyhow::anyhow!(
                "execution operation refused or its final result is unknown; do not replay"
            )
        })
    }

    pub(super) async fn invoke_bounded_with_reserve(
        &self,
        method: String,
        params: Value,
        effective_reserve: Option<&AtomicUsize>,
        timeout: Duration,
    ) -> Result<Value> {
        tokio::time::timeout(
            timeout,
            self.invoke_classified_with_opts(None, method, params, effective_reserve, false, true),
        )
        .await
        .map_err(|_| anyhow::anyhow!("bounded execution invocation timed out"))?
        .map_err(|_| anyhow::anyhow!("bounded execution invocation failed"))
    }

    pub(super) async fn invoke_operation_with_reserve(
        &self,
        operation_id: String,
        method: String,
        params: Value,
        effective_reserve: &AtomicUsize,
        observe_first: bool,
        allow_missing_fallback: bool,
    ) -> std::result::Result<Value, InvokeError> {
        self.invoke_classified_with_opts(
            Some(operation_id),
            method,
            params,
            Some(effective_reserve),
            observe_first,
            allow_missing_fallback,
        )
        .await
    }

    pub(super) async fn invoke_classified(
        &self,
        method: String,
        params: Value,
    ) -> Result<Value, bool> {
        self.invoke_classified_with_opts(None, method, params, None, false, true)
            .await
            .map_err(InvokeError::maybe_admitted)
    }

    async fn invoke_classified_with_opts(
        &self,
        fixed_operation_id: Option<String>,
        method: String,
        params: Value,
        effective_reserve: Option<&AtomicUsize>,
        observe_first: bool,
        allow_missing_fallback: bool,
    ) -> Result<Value, InvokeError> {
        let started = std::time::Instant::now();
        let operation_id = fixed_operation_id.unwrap_or_else(new_operation_id);
        let invocation = Invocation {
            operation_id: operation_id.clone(),
            method,
            params,
        };
        let method = invocation.method.clone();
        if !invocation.validate() {
            return Err(InvokeError::DefiniteRefusal);
        }
        let mut fallback_invoke =
            (observe_first && allow_missing_fallback).then(|| invocation.clone());
        let mut command = if observe_first {
            Command::Observe {
                operation_id: operation_id.clone(),
                wait_ms: wire::MAX_WAIT_MS,
            }
        } else {
            Command::Invoke {
                invocation,
                wait_ms: wire::MAX_WAIT_MS,
            }
        };
        let mut admitted = observe_first;
        loop {
            let reserve = effective_reserve.map_or(0, |r| r.load(Ordering::Acquire));
            let queued = self.call_counted_with_reserve(command, reserve).await;
            let response = match queued {
                Ok(Ok((response, sends))) => {
                    admitted |= sends > 1;
                    response
                }
                Ok(Err(_)) => return Err(InvokeError::Unknown),
                Err(_) => {
                    return Err(if admitted {
                        InvokeError::LocalAfterPriorDispatch
                    } else {
                        InvokeError::LocalUnadmitted
                    });
                }
            };
            match response {
                Response::Operation {
                    outcome: Outcome::Completed { mut reply },
                } => {
                    self.observe_tool_call(&method, &operation_id, started, &mut reply);
                    return Ok(reply);
                }
                Response::Operation {
                    outcome: Outcome::Pending,
                } => {
                    admitted = true;
                    command = Command::Observe {
                        operation_id: operation_id.clone(),
                        wait_ms: wire::MAX_WAIT_MS,
                    };
                }
                Response::Operation {
                    outcome: Outcome::Missing,
                } if fallback_invoke.is_some() => {
                    let Some(invoke) = fallback_invoke.take() else {
                        return Err(InvokeError::Unknown);
                    };
                    // `Observe` can overtake an earlier `Invoke` still in the
                    // forwarding pipeline, so `Missing` does not prove the
                    // earlier dispatch was never admitted; keep `admitted`
                    // sticky so fallback local capacity refusal preserves the
                    // original operation ID.
                    command = Command::Invoke {
                        invocation: invoke,
                        wait_ms: wire::MAX_WAIT_MS,
                    };
                }
                Response::Refused { .. } => {
                    return Err(if admitted || ledger::effectful(&method) {
                        InvokeError::Unknown
                    } else {
                        InvokeError::DefiniteRefusal
                    });
                }
                _ => return Err(InvokeError::Unknown),
            }
        }
    }
}
