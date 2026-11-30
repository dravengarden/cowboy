//! `widgets.html_stage` (docs/widget-html.md §9.2): the agent uploads an HTML
//! source itself, through its own session's authenticated gateway, so the
//! Controller never reads a file with more privilege than the agent has. The
//! `cowboy widget html-upload` CLI reads the file in the agent's process and
//! drives these steps; no model tokens carry the bytes.
//!
//! - `begin` → `{staged, bytes, sealed, expires_at_ms, chunk_bytes,
//!   max_bytes, max_chunks}`; the id is random and never reused. A retried
//!   begin of the same operation answers the upload it began, or
//!   `staged_gone` once that upload is gone; it never begins a second one.
//! - `append {staged, offset, base64}`: chunks (≤ 128 KiB each, at most
//!   `max_chunks`) in order. A chunk the upload already holds at that offset
//!   (a retried append) is answered without storing or charging it again;
//!   any other offset is refused with the upload's length.
//! - `seal {staged, bytes, sha256}`: the upload must hold exactly that and
//!   be an HTML source; it then becomes publishable as
//!   `source: {staged, sha256}` for 15 minutes from `begin`. Bytes that are
//!   not a source are deleted in the seal's own transaction.
//! - `abort {staged}`.
//!
//! An upload is bound to the session, the worker grant that began it and the
//! transcript generation it began under. Every step is admitted like a
//! widget write: the generation it was admitted under is checked in its
//! transaction, and the Clear epoch the gateway captured is checked under
//! the session's widget write order, so a step admitted before a Clear never
//! acts on the cleared transcript. Clear deletes uploads. A chunk is charged
//! to the session's HTML byte bucket only when it is stored (a retried chunk
//! is detected first) and refunded when its upload is aborted, refused at
//! seal or expires; expiry is one background job ([`run_expiry`]). While the
//! Service setting `widgets.html_apps` is off, every step is refused.
use super::widget_html::{CurrentBudget, charge_stage, current_budget, refund_stage};
use super::*;
use crate::store::session_widgets::html_stages::{
    HTML_STAGE_BYTES, HTML_STAGE_CHUNK_BYTES, HTML_STAGE_CHUNKS, HTML_STAGE_TTL_MS, StageAppend,
    StageBegin, StageBound, StageClock, StageOwner, StageSeal, wall_clock_ms,
};
use crate::widgets::html as rules;

/// How often expired uploads are deleted and refunded: well inside the
/// 15-minute lifetime, so an expired upload holds its bytes for at most
/// about a minute longer.
const EXPIRY_INTERVAL: std::time::Duration = std::time::Duration::from_secs(60);

fn ok(value: Value) -> Value {
    json!({"schema":1,"state":"ok","value":value})
}

fn refused(code: &str, extra: Value) -> Value {
    let mut value = json!({"schema":1,"state":"error","error":{"code":code}});
    if let (Some(map), Value::Object(extra)) = (value.as_object_mut(), extra) {
        map.extend(extra);
    }
    value
}

fn unknown_staged() -> Value {
    refused(
        "unknown_staged",
        json!({"message":"no such upload for this worker: never begun, expired, aborted, published or cleared"}),
    )
}

fn cleared() -> Value {
    refused(
        "cleared",
        json!({"message":"a Clear of this transcript interrupted the upload and nothing was staged; upload again"}),
    )
}

/// The refusal of every step while `widgets.html_apps` is off.
fn refused_while_disabled(config: &crate::config::Handle) -> Option<Value> {
    (!rules::enabled(config))
        .then(|| refused("html_apps_disabled", json!({"message":rules::DISABLED})))
}

fn staged_arg(args: &Value) -> Result<&str, &'static str> {
    args.get("staged")
        .and_then(Value::as_str)
        .filter(|id| rules::valid_staged_id(id))
        .ok_or("invalid_argument")
}

fn i64_arg(args: &Value, key: &str) -> Result<i64, &'static str> {
    args.get(key)
        .and_then(Value::as_i64)
        .filter(|value| *value >= 0)
        .ok_or("invalid_argument")
}

fn limits() -> Value {
    json!({"chunk_bytes":HTML_STAGE_CHUNK_BYTES,"max_bytes":HTML_STAGE_BYTES,"max_chunks":HTML_STAGE_CHUNKS})
}

fn with_limits(mut value: Value) -> Value {
    if let (Some(map), Value::Object(limits)) = (value.as_object_mut(), limits()) {
        map.extend(limits);
    }
    ok(value)
}

/// One `widgets.html_stage` step for the calling session.
pub(super) async fn execute(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
    invocation: &super::super::agent_api_bridge::Invocation,
) -> Result<Value, &'static str> {
    if let Some(refusal) = refused_while_disabled(&state.service_config) {
        return Ok(refusal);
    }
    let store = state.store.as_ref().ok_or("unavailable")?;
    // Admitted like a widget write: the generation now, before any wait,
    // checked again in the step's transaction ...
    let admission = store
        .admit_widget_write(&meta.id)
        .await
        .map_err(|_| "unavailable")?;
    // ... and, under the session's widget write order, no Clear begun since
    // the gateway admitted the step (Clear holds the same order).
    let _order = store.order_widget_write(&admission).await;
    if invocation.clear_epoch.is_none() || state.hub.clear_epoch(&meta.id) != invocation.clear_epoch
    {
        return Ok(cleared());
    }
    let owner = StageOwner {
        session_id: &meta.id,
        grant_id: &invocation.grant_id,
        generation: admission.generation(),
    };
    let budget = current_budget(&state.service_config);
    let controller_bytes = i64::try_from(
        state
            .service_config
            .get(&crate::config::schema::WIDGETS_HTML_BYTES_TOTAL),
    )
    .unwrap_or(i64::MAX);
    step(
        store,
        owner,
        &budget,
        &args,
        operation,
        controller_bytes,
        &wall_clock_ms,
    )
    .await
}

/// One step against `store` (separate from [`execute`] for tests).
#[allow(clippy::too_many_lines)]
async fn step(
    store: &crate::store::Store,
    owner: StageOwner<'_>,
    budget: &CurrentBudget,
    args: &Value,
    operation: &str,
    controller_bytes: i64,
    clock: StageClock<'_>,
) -> Result<Value, &'static str> {
    match args.get("step").and_then(Value::as_str) {
        Some("begin") => {
            only_keys(args, &["step"]).map_err(|_| "invalid_argument")?;
            Ok(
                match store
                    .begin_html_stage(owner, operation, clock)
                    .await
                    .map_err(|_| "unavailable")?
                {
                    StageBegin::Begun {
                        staged_id,
                        expires_at_ms,
                    } => with_limits(json!({"staged":staged_id,"bytes":0,"sealed":false,
                        "expires_at_ms":expires_at_ms})),
                    StageBegin::Existing {
                        staged_id,
                        bytes,
                        sealed,
                        expires_at_ms,
                    } => with_limits(json!({"staged":staged_id,"bytes":bytes,"sealed":sealed,
                        "expires_at_ms":expires_at_ms})),
                    StageBegin::Gone { staged_id } => refused(
                        "staged_gone",
                        json!({"staged":staged_id,"message":"this operation's upload is gone (published, aborted, refused at seal, cleared or expired); begin again with a new operation"}),
                    ),
                    StageBegin::Limit => refused(
                        "staging_limit",
                        json!({"message":format!("at most 4 uploads staged per session; publish or abort one, or wait for it to expire ({} min)", HTML_STAGE_TTL_MS / 60_000)}),
                    ),
                    StageBegin::Cleared => cleared(),
                },
            )
        }
        Some("append") => {
            only_keys(args, &["step", "staged", "offset", "base64"])
                .map_err(|_| "invalid_argument")?;
            let staged = staged_arg(args)?;
            let offset = i64_arg(args, "offset")?;
            let chunk = args
                .get("base64")
                .and_then(Value::as_str)
                .and_then(|text| {
                    use base64::Engine as _;
                    base64::engine::general_purpose::STANDARD.decode(text).ok()
                })
                .filter(|chunk| !chunk.is_empty() && chunk.len() <= HTML_STAGE_CHUNK_BYTES)
                .ok_or("invalid_argument")?;
            // Charged in the store, under the upload's lock, only when the
            // chunk is stored: a retried chunk is answered before it.
            let session = owner.session_id;
            let charge = |length: i64| {
                charge_stage(session, budget, usize::try_from(length).unwrap_or(usize::MAX))
            };
            let outcome = store
                .append_html_stage(
                    owner,
                    staged,
                    offset,
                    &chunk,
                    controller_bytes,
                    clock,
                    charge,
                )
                .await
                // The chunk may have been stored: it stays charged.
                .map_err(|_| "outcome_unknown")?;
            Ok(match outcome {
                StageAppend::Appended { bytes } | StageAppend::Repeated { bytes } => {
                    ok(json!({"staged":staged,"bytes":bytes}))
                }
                StageAppend::Charge(refusal) => refusal,
                StageAppend::Offset { bytes } => refused(
                    "offset_mismatch",
                    json!({"bytes":bytes,"message":"chunks are appended in order: send the chunk that starts at `bytes`"}),
                ),
                StageAppend::Sealed => refused(
                    "sealed",
                    json!({"message":"the upload is sealed; publish it or begin another"}),
                ),
                StageAppend::Limit(bound) => refused(
                    "html_limit",
                    json!({"message": match bound {
                        StageBound::Upload => "an upload holds at most 4 MiB, one HTML source",
                        StageBound::Chunks => "an upload holds at most 512 chunks; send chunks of at least 8 KiB",
                        StageBound::Session => "a session stages at most 8 MiB at once; publish or abort an upload",
                        StageBound::Controller => "the Controller holds as much widget HTML as widgets.html_bytes_total allows",
                    }}),
                ),
                StageAppend::Unknown => unknown_staged(),
                StageAppend::Cleared => cleared(),
            })
        }
        Some("seal") => {
            only_keys(args, &["step", "staged", "bytes", "sha256"])
                .map_err(|_| "invalid_argument")?;
            let staged = staged_arg(args)?;
            let bytes = i64_arg(args, "bytes")?;
            let sha256 = args
                .get("sha256")
                .and_then(Value::as_str)
                .filter(|sha| {
                    sha.len() == 64 && sha.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
                })
                .ok_or("invalid_argument")?;
            // Checked before the seal marker is set; bytes that are not a
            // source are deleted in the same transaction.
            let validate = |content: &[u8]| {
                rules::check_document(content)
                    .map(|_| ())
                    .map_err(str::to_owned)
            };
            Ok(
                match store
                    .seal_html_stage(owner, staged, bytes, sha256, clock, validate)
                    .await
                    .map_err(|_| "unavailable")?
                {
                    StageSeal::Sealed { content } => {
                        let remote_refs = rules::check_document(&content)
                            .map_or(0, |check| check.remote_refs);
                        ok(json!({"staged":staged,"sha256":sha256,"bytes":bytes,
                            "remote_refs":remote_refs,
                            "source":{"staged":staged,"sha256":sha256}}))
                    }
                    StageSeal::Invalid { message, bytes } => {
                        // Never publishable: its bytes go back now.
                        refund_stage(owner.session_id, budget, bytes);
                        refused("invalid_html", json!({"message":message,"aborted":true}))
                    }
                    StageSeal::Mismatch { bytes, sealed } => refused(
                        "staged_mismatch",
                        json!({"bytes":bytes,"sealed":sealed,
                            "message":"the upload does not hold exactly these bytes and sha256"}),
                    ),
                    StageSeal::Unknown => unknown_staged(),
                    StageSeal::Cleared => cleared(),
                },
            )
        }
        Some("abort") => {
            only_keys(args, &["step", "staged"]).map_err(|_| "invalid_argument")?;
            let staged = staged_arg(args)?;
            Ok(
                match store
                    .abort_html_stage(owner, staged)
                    .await
                    .map_err(|_| "unavailable")?
                {
                    Some(bytes) => {
                        refund_stage(owner.session_id, budget, bytes);
                        ok(json!({"staged":staged,"status":"aborted","bytes":bytes}))
                    }
                    None => unknown_staged(),
                },
            )
        }
        _ => Err("invalid_argument"),
    }
}

/// Delete the uploads expired at `now_ms` and give each session its bytes
/// back: the one expiry path.
async fn expire(store: &crate::store::Store, budget: &CurrentBudget, now_ms: i64) {
    match store.expire_html_stages(now_ms).await {
        Ok(freed) => {
            for (session, bytes) in freed {
                refund_stage(&session, budget, bytes);
            }
        }
        Err(error) => tracing::warn!(%error, "expiring staged widget HTML failed"),
    }
}

/// Expire staged uploads every [`EXPIRY_INTERVAL`] until shutdown,
/// whatever `widgets.html_apps` says, independent of artifact collection.
pub async fn run_expiry(state: Arc<AppState>) {
    let Some(store) = state.store.clone() else {
        return;
    };
    let budget = current_budget(&state.service_config);
    let mut shutdown = state.shutdown.clone();
    let mut tick = tokio::time::interval(EXPIRY_INTERVAL);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _ = shutdown.changed() => break,
            _ = tick.tick() => {},
        }
        expire(&store, &budget, wall_clock_ms()).await;
    }
}

#[cfg(test)]
mod tests;
