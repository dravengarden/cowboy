//! Post-RPC prompt settlement helpers extracted from `src/acp.rs` to keep
//! `run_session` focused on command routing and turn serialization.

use super::{
    ActivePrompt, AgentSink, Arc, ClientState, Error, Event, Ordering, Result, Status,
    finish_prompt_state, mpsc, oneshot, projected_auth_error,
};
use agent_client_protocol::schema::v1::PromptResponse;

pub(super) struct PromptSettlementContext<'a> {
    pub(super) state: &'a ClientState,
    pub(super) prompt: &'a Arc<ActivePrompt>,
    pub(super) sink: &'a dyn AgentSink,
    pub(super) sid: &'a str,
    pub(super) provider: &'a str,
    pub(super) service_auth_projected: bool,
    pub(super) prompt_turn_id: Option<&'a str>,
    pub(super) cmid: Option<&'a str>,
    pub(super) completion: Option<oneshot::Sender<Result<String, String>>>,
    pub(super) retries: usize,
    pub(super) cancelled_during_retry: bool,
    pub(super) recycled_by_watchdog: bool,
    pub(super) backoff_failure: Option<String>,
    pub(super) usage_refresh: Option<&'a mpsc::UnboundedSender<()>>,
}

pub(super) fn settle_prompt_response(
    mut ctx: PromptSettlementContext<'_>,
    response: Result<PromptResponse, Error>,
) {
    finish_prompt_state(
        ctx.state,
        ctx.prompt,
        ctx.sink,
        ctx.sid,
        &response,
        ctx.recycled_by_watchdog,
        ctx.backoff_failure.is_none(),
    );
    if let Some(reason) = ctx.backoff_failure.take()
        && !ctx.recycled_by_watchdog
    {
        settle_backoff_failure(&mut ctx, &reason);
        return;
    }
    if ctx.cancelled_during_retry
        && !ctx.recycled_by_watchdog
        && !response
            .as_ref()
            .is_err_and(|e| crate::provider::governed_terminal_error(ctx.provider, e))
    {
        settle_cancelled_during_retry(&mut ctx, &response);
        return;
    }
    if ctx.recycled_by_watchdog {
        settle_watchdog_recycle(&mut ctx, response);
        return;
    }
    match response {
        Ok(r) => settle_ok_response(&mut ctx, &r),
        Err(e) => settle_error_response(&mut ctx, e),
    }
}

fn settle_backoff_failure(ctx: &mut PromptSettlementContext<'_>, reason: &str) {
    ctx.prompt.pending_empty_stream_update.lock().take();
    if let Some(tx) = ctx.completion.take() {
        ctx.prompt.capture.lock().take();
        let _ = tx.send(Err(reason.to_owned()));
    }
    let err_stop = format!("error: {reason}");
    ctx.sink.prompt_completed(ctx.sid, ctx.cmid, "Error");
    ctx.sink
        .record_prompt_observation(ctx.sid, &err_stop, None, None);
    ctx.sink
        .end_turn(ctx.sid, ctx.prompt_turn_id, None, err_stop);
    ctx.state.set_status(Status::Running, None);
}

fn settle_cancelled_during_retry(
    ctx: &mut PromptSettlementContext<'_>,
    response: &Result<PromptResponse, Error>,
) {
    let (obs_usage, obs_meta) = match response {
        Ok(r) => (
            r.usage.as_ref().and_then(|u| {
                crate::agent_model::TurnUsage::from_acp_for_provider(ctx.provider, u)
            }),
            r.meta.as_ref(),
        ),
        Err(e) => (
            crate::acp_wrap_up::turn_usage_from_error_data(ctx.provider, e.data.as_ref()),
            e.data.as_ref().and_then(serde_json::Value::as_object),
        ),
    };
    let recycle = crate::acp_wrap_up::latch_recycle_meta(obs_meta, &ctx.state.recycle_requested);
    ctx.sink.prompt_completed(ctx.sid, ctx.cmid, "Cancelled");
    ctx.sink
        .record_prompt_observation(ctx.sid, "Cancelled", obs_usage, obs_meta);
    ctx.prompt.pending_empty_stream_update.lock().take();
    if let Some(tx) = ctx.completion.take() {
        let _ = tx.send(Err("prompt cancelled".to_owned()));
    }
    ctx.sink.end_turn(
        ctx.sid,
        ctx.prompt_turn_id,
        obs_usage,
        "Cancelled".to_owned(),
    );
    crate::acp_wrap_up::finish_or_recycle(recycle, &ctx.state.recycle_notify, || {
        ctx.state.set_status(Status::Running, None);
    });
}

fn settle_watchdog_recycle(
    ctx: &mut PromptSettlementContext<'_>,
    response: Result<PromptResponse, Error>,
) {
    let detail = match response {
        Ok(r) => format!("watchdog recycled after {:?}", r.stop_reason),
        Err(e) => {
            projected_auth_error(ctx.provider, ctx.service_auth_projected, false, e).to_string()
        }
    };
    ctx.prompt.pending_empty_stream_update.lock().take();
    if let Some(tx) = ctx.completion.take() {
        ctx.prompt.capture.lock().take();
        let _ = tx.send(Err(detail.clone()));
    }
    let err_stop = format!("error: {detail}");
    ctx.sink.prompt_completed(ctx.sid, ctx.cmid, "Error");
    ctx.sink
        .record_prompt_observation(ctx.sid, &err_stop, None, None);
    ctx.sink
        .end_turn(ctx.sid, ctx.prompt_turn_id, None, err_stop);
    ctx.state.set_status(Status::Crashed, Some(detail));
}

fn settle_ok_response(ctx: &mut PromptSettlementContext<'_>, r: &PromptResponse) {
    let pending_update = ctx.prompt.pending_empty_stream_update.lock().take();
    if ctx.retries == 0
        && let Some(update) = pending_update
    {
        ctx.sink.push(ctx.sid, Event::Update { update });
    }
    if let Some(tx) = ctx.completion.take() {
        let text = ctx.prompt.capture.lock().take().unwrap_or_default();
        let _ = tx.send(Ok(text));
    }
    let stop_reason = format!("{:?}", r.stop_reason);
    let usage = r
        .usage
        .as_ref()
        .and_then(|u| crate::agent_model::TurnUsage::from_acp_for_provider(ctx.provider, u));
    let recycle =
        crate::acp_wrap_up::latch_recycle_meta(r.meta.as_ref(), &ctx.state.recycle_requested);
    if recycle && stop_reason.eq_ignore_ascii_case("refusal") {
        *ctx.state.recycle_error_detail.lock() = Some("model refusal".to_owned());
    }
    ctx.sink.prompt_completed(ctx.sid, ctx.cmid, &stop_reason);
    ctx.sink
        .record_prompt_observation(ctx.sid, &stop_reason, usage, r.meta.as_ref());
    ctx.sink
        .end_turn(ctx.sid, ctx.prompt_turn_id, usage, stop_reason);
    crate::acp_wrap_up::finish_or_recycle(recycle, &ctx.state.recycle_notify, || {
        ctx.state.set_status(Status::Running, None);
    });
    if ctx
        .usage_refresh
        .is_some_and(|refresh| refresh.send(()).is_err())
    {
        tracing::debug!(
            session = %ctx.sid,
            "Grok usage refresh queue closed after prompt"
        );
    }
}

fn settle_error_response(ctx: &mut PromptSettlementContext<'_>, e: Error) {
    let e = projected_auth_error(ctx.provider, ctx.service_auth_projected, false, e);
    let detail = e.to_string();
    let pending_update = ctx.prompt.pending_empty_stream_update.lock().take();
    if let Some(update) = pending_update {
        ctx.sink.push(ctx.sid, Event::Update { update });
    }
    if let Some(tx) = ctx.completion.take() {
        ctx.prompt.capture.lock().take();
        let _ = tx.send(Err(detail.clone()));
    }
    let err_meta = e.data.as_ref().and_then(serde_json::Value::as_object);
    let recycle = crate::acp_wrap_up::meta_requests_worker_recycle(err_meta);
    if recycle {
        *ctx.state.recycle_error_detail.lock() = Some(detail.clone());
        ctx.state.recycle_requested.store(true, Ordering::Release);
    }
    let behavior = crate::provider::behavior(ctx.provider);
    let worker_alive =
        !recycle && crate::provider::keeps_worker_alive_for_behavior(&behavior, &detail);
    if worker_alive {
        tracing::warn!(
            session = %ctx.sid,
            provider = %ctx.provider,
            "provider rejected a recoverable turn; keeping ACP worker alive"
        );
    }
    let err_stop = format!("error: {detail}");
    let err_usage = crate::acp_wrap_up::turn_usage_from_error_data(ctx.provider, e.data.as_ref());
    ctx.sink.prompt_completed(ctx.sid, ctx.cmid, "Error");
    ctx.sink
        .record_prompt_observation(ctx.sid, &err_stop, err_usage, err_meta);
    ctx.sink
        .end_turn(ctx.sid, ctx.prompt_turn_id, err_usage, err_stop);
    ctx.state.set_status(
        if worker_alive {
            Status::Running
        } else {
            Status::Crashed
        },
        Some(detail),
    );
    if recycle {
        ctx.state.recycle_notify.notify_waiters();
    }
}
