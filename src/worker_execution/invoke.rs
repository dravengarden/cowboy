//! Native target invocation with optional foreground-slot reservation and
//! observe-first reuse of a stable `operation_id`.

use std::time::Duration;

use anyhow::Result;
use serde_json::Value;

use super::{Client, Command, Invocation, Outcome, Response, ledger, new_operation_id, wire};

impl Client {
    pub async fn invoke(&self, method: String, params: Value) -> Result<Value> {
        self.invoke_classified(method, params).await.map_err(|_| {
            anyhow::anyhow!(
                "execution operation refused or its final result is unknown; do not replay"
            )
        })
    }

    /// Run a bounded invocation enforcing `foreground_reserve` atomically under
    /// the transport queue lock, releasing its slot immediately if `timeout`
    /// expires.
    pub(super) async fn invoke_bounded_with_reserve(
        &self,
        method: String,
        params: Value,
        foreground_reserve: usize,
        timeout: Duration,
    ) -> Result<Value> {
        tokio::time::timeout(
            timeout,
            self.invoke_classified_with_opts(None, method, params, foreground_reserve, false),
        )
        .await
        .map_err(|_| anyhow::anyhow!("bounded execution invocation timed out"))?
        .map_err(|_| anyhow::anyhow!("bounded execution invocation failed"))
    }

    /// Invoke or observe a stable `operation_id` (enforcing `foreground_reserve`
    /// atomically inside transport admission). When `observe_first` is true,
    /// polls `Command::Observe` first so an already-admitted remote termination
    /// is never reissued under a fresh operation ID.
    pub(super) async fn invoke_operation_with_reserve(
        &self,
        operation_id: String,
        method: String,
        params: Value,
        foreground_reserve: usize,
        observe_first: bool,
    ) -> std::result::Result<Value, bool> {
        self.invoke_classified_with_opts(
            Some(operation_id),
            method,
            params,
            foreground_reserve,
            observe_first,
        )
        .await
    }

    /// One invocation; its error says whether the target may have admitted
    /// the effect (`true`: lost reply or unknown outcome) or certainly did
    /// not (`false`: refused before admission, or never sent).
    pub(super) async fn invoke_classified(
        &self,
        method: String,
        params: Value,
    ) -> Result<Value, bool> {
        self.invoke_classified_with_opts(None, method, params, 0, false)
            .await
    }

    async fn invoke_classified_with_opts(
        &self,
        fixed_operation_id: Option<String>,
        method: String,
        params: Value,
        foreground_reserve: usize,
        observe_first: bool,
    ) -> Result<Value, bool> {
        let started = std::time::Instant::now();
        let operation_id = fixed_operation_id.unwrap_or_else(new_operation_id);
        let invocation = Invocation {
            operation_id: operation_id.clone(),
            method,
            params,
        };
        let method = invocation.method.clone();
        if !invocation.validate() {
            return Err(false);
        }
        let mut fallback_invoke = observe_first.then(|| invocation.clone());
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
            // A request the transport refused to queue was never sent; any
            // later loss may follow admission.
            let queued = self
                .call_counted_with_reserve(command, foreground_reserve)
                .await;
            let response = match queued {
                Ok(Ok((response, sends))) => {
                    // Sent more than once: an earlier send's reply was lost
                    // after the keeper may have admitted it, so a refusal of
                    // a later send proves nothing about the effect (F7).
                    admitted |= sends > 1;
                    response
                }
                Ok(Err(_)) => return Err(true),
                Err(_) => return Err(admitted),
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
                        return Err(admitted);
                    };
                    command = Command::Invoke {
                        invocation: invoke,
                        wait_ms: wire::MAX_WAIT_MS,
                    };
                }
                // The Machine resends a request itself when a bulk lane
                // fails, below this count: a refusal of an effectful request
                // may answer such a resend while an earlier send was admitted.
                // Fail closed: any refusal of an effectful request may answer
                // a copy the worker cannot see (a Machine resend) while
                // another copy was admitted.
                Response::Refused { .. } => {
                    return Err(admitted || ledger::effectful(&method));
                }
                _ => return Err(true),
            }
        }
    }
}

impl Client {}
