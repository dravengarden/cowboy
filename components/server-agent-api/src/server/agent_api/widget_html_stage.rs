//! `widgets.html_stage` (docs/widget-html.md §9.2): the agent uploads an HTML
//! source itself, through its own session's authenticated gateway, so the
//! Controller never reads a file with more privilege than the agent has. The
//! `cowboy widget html-upload` CLI reads the file in the agent's process and
//! drives these steps; no model tokens carry the bytes.
//!
//! - `begin` → `{staged, bytes, sealed, expires_at_ms, chunk_bytes}`; the id
//!   is derived from the session and the operation, so a retried begin
//!   answers the same upload.
//! - `append {staged, offset, base64}`: chunks (≤ 128 KiB each) in order. A
//!   retried append whose bytes are the upload's tail is answered, not
//!   stored again; any other offset is refused with the upload's length.
//! - `seal {staged, bytes, sha256}`: the upload must hold exactly that; it
//!   is checked as an HTML source and becomes publishable as
//!   `source: {staged, sha256}` for 15 minutes from `begin`.
//! - `abort {staged}`.
//!
//! An upload is bound to the session, the worker grant that began it and the
//! transcript generation it began under; Clear deletes it. Its chunks are
//! charged to the session's HTML byte bucket as they are appended and
//! refunded when a chunk is refused, the upload is aborted or it expires
//! (expired uploads are swept whenever the session stages again, and by the
//! collector). Every step is idempotent, so the operation id only names the
//! attempt for the gateway.
use super::widget_html::{CurrentBudget, charge_stage, current_budget, refund_stage};
use super::*;
use crate::store::session_widgets::html_stages::{
    HTML_STAGE_BYTES, HTML_STAGE_CHUNK_BYTES, HTML_STAGE_TTL_MS, StageAppend, StageBegin,
    StageBound, StageOwner, StageSeal,
};
use crate::widgets::html as rules;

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

/// The upload id `begin` issues for `operation` in `session_id`.
fn staged_id(session_id: &str, operation: &str) -> String {
    use sha2::{Digest as _, Sha256};
    let digest = Sha256::digest(format!("{session_id}\0{operation}").as_bytes());
    format!("stg-{}", &format!("{digest:x}")[..32])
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

/// One `widgets.html_stage` step for the calling session.
pub(super) async fn execute(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: Value,
    operation: &str,
    invocation: &super::super::agent_api_bridge::Invocation,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    let owner = StageOwner {
        session_id: &meta.id,
        grant_id: &invocation.grant_id,
    };
    let budget = current_budget(&state.service_config);
    let now = chrono::Utc::now().timestamp_millis();
    // Expired uploads of this session give their bytes back first.
    let expired = store
        .expire_session_html_stages(&meta.id, now)
        .await
        .map_err(|_| "unavailable")?;
    refund_stage(&meta.id, &budget, expired);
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
        now,
    )
    .await
}

/// One step against `store` (separate from [`execute`] for tests).
async fn step(
    store: &crate::store::Store,
    owner: StageOwner<'_>,
    budget: &CurrentBudget,
    args: &Value,
    operation: &str,
    controller_bytes: i64,
    now: i64,
) -> Result<Value, &'static str> {
    match args.get("step").and_then(Value::as_str) {
        Some("begin") => {
            only_keys(args, &["step"]).map_err(|_| "invalid_argument")?;
            let staged = staged_id(owner.session_id, operation);
            Ok(
                match store
                    .begin_html_stage(owner, &staged, now)
                    .await
                    .map_err(|_| "unavailable")?
                {
                    StageBegin::Begun { expires_at_ms } => ok(json!({"staged":staged,"bytes":0,
                        "sealed":false,"expires_at_ms":expires_at_ms,
                        "chunk_bytes":HTML_STAGE_CHUNK_BYTES,"max_bytes":HTML_STAGE_BYTES})),
                    StageBegin::Existing {
                        bytes,
                        sealed,
                        expires_at_ms,
                    } => ok(json!({"staged":staged,"bytes":bytes,"sealed":sealed,
                        "expires_at_ms":expires_at_ms,"chunk_bytes":HTML_STAGE_CHUNK_BYTES,
                        "max_bytes":HTML_STAGE_BYTES})),
                    StageBegin::Limit => refused(
                        "staging_limit",
                        json!({"message":format!("at most 4 uploads staged per session; publish or abort one, or wait for it to expire ({} min)", HTML_STAGE_TTL_MS / 60_000)}),
                    ),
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
            if let Err(refusal) = charge_stage(owner.session_id, budget, chunk.len()) {
                return Ok(refusal);
            }
            let outcome = store
                .append_html_stage(owner, staged, offset, &chunk, controller_bytes, now)
                .await
                // The chunk may have been stored: it stays charged.
                .map_err(|_| "outcome_unknown")?;
            let length = i64::try_from(chunk.len()).unwrap_or(i64::MAX);
            if !matches!(outcome, StageAppend::Appended { .. }) {
                refund_stage(owner.session_id, budget, length);
            }
            Ok(match outcome {
                StageAppend::Appended { bytes } | StageAppend::Repeated { bytes } => {
                    ok(json!({"staged":staged,"bytes":bytes}))
                }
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
                        StageBound::Upload => "an upload holds at most 1 MiB, one HTML source",
                        StageBound::Session => "a session stages at most 2 MiB at once; publish or abort an upload",
                        StageBound::Controller => "the Controller holds as much widget HTML as widgets.html_bytes_total allows",
                    }}),
                ),
                StageAppend::Unknown => unknown_staged(),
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
            match store
                .seal_html_stage(owner, staged, bytes, sha256, now)
                .await
                .map_err(|_| "unavailable")?
            {
                StageSeal::Sealed { content } => match rules::check_document(&content) {
                    Ok(check) => Ok(ok(json!({"staged":staged,"sha256":sha256,"bytes":bytes,
                        "remote_refs":check.remote_refs,
                        "source":{"staged":staged,"sha256":sha256}}))),
                    Err(message) => {
                        // Never publishable: give its bytes back now.
                        let freed = store
                            .abort_html_stage(owner, staged)
                            .await
                            .map_err(|_| "unavailable")?;
                        refund_stage(owner.session_id, budget, freed.unwrap_or(0));
                        Ok(refused(
                            "invalid_html",
                            json!({"message":message,"aborted":true}),
                        ))
                    }
                },
                StageSeal::Mismatch { bytes, sealed } => Ok(refused(
                    "staged_mismatch",
                    json!({"bytes":bytes,"sealed":sealed,
                        "message":"the upload does not hold exactly these bytes and sha256"}),
                )),
                StageSeal::Unknown => Ok(unknown_staged()),
            }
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

#[cfg(test)]
mod tests;
