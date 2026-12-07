//! `widgets.*` (docs/widgets.md §6): agent-published structured UI. The
//! Controller validates and stores the document, then projects it into the
//! parent transcript as one anchored notice row that later writes replace in
//! place.
//!
//! Every write is admitted once (a replay answers from its receipt), captures
//! the transcript generation it is admitted under, and commits through the
//! store's generation-checked write API under its session's widget write
//! order, pushing its notice before releasing that order.
use super::widget_images::ImageInstalls;
use super::*;
use crate::store::agent_api_operations::Admission;
use crate::store::session_widgets::order::WidgetAdmission;
use crate::store::session_widgets::{
    PublishOutcome, StoredWidget, UpdateOutcome, WidgetWrite, WriteExtras,
};
use crate::widgets;

/// A write whose commit state is unknown: log the cause, report it opaquely.
fn unknown(session: &str, error: impl std::fmt::Display) -> &'static str {
    tracing::warn!(%session, %error, "widget write outcome unknown");
    "outcome_unknown"
}

fn success(value: Value) -> Value {
    json!({"schema":1,"state":"ok","value":value})
}

fn operation_key(operation: &str) -> String {
    format!("widgets:{operation}")
}

fn meta_view(widget: &StoredWidget) -> Value {
    json!({
        "widget_id": widget.widget_id,
        "handle": widget.handle,
        "title": widget.document["title"],
        "summary": widget.document.get("summary").cloned().unwrap_or(Value::Null),
        "revision": widget.revision,
        "state_version": widget.state_version,
        "closed": widget.closed,
        "updated_at_ms": widget.updated_at_ms,
    })
}

pub(in crate::server) use super::super::agent_api_bridge::push_widget as push;

// Every result carries `schema`: the call gateway reports a reply without it as
// `outcome_unknown`, hiding a definite refusal the ledger already recorded.
fn invalid(error: &widgets::Invalid) -> Value {
    json!({"schema":1,"state":"error","error":{"code":"invalid_widget","path":error.path,"message":error.message}})
}

fn outcome(code: &str, extra: Value) -> Value {
    let message = extra["message"].as_str().map_or_else(
        || errors::action_hint("widgets.update", code),
        str::to_owned,
    );
    let mut value = json!({"schema":1,"state":"error","error":{"code":code,"message":message}});
    if let (Some(map), Value::Object(extra)) = (value.as_object_mut(), extra) {
        map.extend(extra);
    }
    value
}

/// An argument refusal that names the field and the rule, in fixed text
/// (the input is never echoed).
fn bad_argument(path: &str, message: &str) -> Value {
    outcome("invalid_argument", json!({"path":path,"message":message}))
}

const ID_RULE: &str = "expected an id of 1–64 characters [A-Za-z0-9_-]";

/// The first argument key outside `allowed`, as a refusal.
fn unknown_key(args: &Value, allowed: &[&str]) -> Option<Value> {
    let Value::Object(map) = args else {
        return Some(bad_argument("arguments", "expected an object"));
    };
    map.keys()
        .any(|key| !allowed.contains(&key.as_str()))
        .then(|| {
            bad_argument(
                "arguments",
                &format!("unknown key; accepted keys are {}", allowed.join(", ")),
            )
        })
}

fn generated_id(operation: &str) -> String {
    use sha2::{Digest as _, Sha256};
    format!(
        "w-{}",
        &format!("{:x}", Sha256::digest(operation.as_bytes()))[..16]
    )
}

fn unstored() -> Value {
    outcome(
        "unavailable",
        json!({"message":"an image the widget references could not be stored; nothing was written"}),
    )
}

/// Also the answer when a Clear began and then failed: the write was
/// interrupted either way, so nothing claims the transcript is gone.
fn cleared() -> Value {
    outcome(
        "cleared",
        json!({"message":"a Clear of this transcript interrupted the write and nothing was written; read the current widgets before retrying"}),
    )
}

/// What an admitted write holds until it commits: the user Clears begun
/// when the gateway admitted it (before its worker grant was checked) and
/// the transcript generation it was admitted under.
struct Admitted {
    clear_epoch: crate::core::ClearEpoch,
    generation: WidgetAdmission,
}

/// Under the session's widget write order, right before the commit: the
/// refusal when a user Clear began since the gateway admitted the write.
fn still_admitted(state: &AppState, meta: &SessionMeta, admitted: &Admitted) -> Option<Value> {
    (state.hub.clear_epoch(&meta.id) != Some(admitted.clear_epoch)).then(cleared)
}

async fn publish(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
    operation: &str,
    now: i64,
    admitted: &Admitted,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    if let Some(refusal) = unknown_key(args, &["widget_id", "document"]) {
        return Ok(refusal);
    }
    let widget_id = match args.get("widget_id") {
        None => generated_id(operation),
        Some(Value::String(id)) if widgets::valid_id(id) => id.clone(),
        Some(_) => {
            return Ok(bad_argument(
                "widget_id",
                &format!("{ID_RULE}, or omit it to generate one"),
            ));
        }
    };
    let mut document = match widgets::prepare_input(&args["document"]) {
        Ok(document) => document,
        Err(error) => return Ok(invalid(&error)),
    };
    // Resolution validates the resolved document as a whole and stores
    // nothing: its images are installed in the transaction below.
    let mut images: ImageInstalls =
        match super::widget_images::resolve(state, meta, &mut document).await? {
            Ok(images) => images,
            Err(refusal) => return Ok(refusal),
        };
    let mut install = || images.install();
    let write = store.order_widget_write(&admitted.generation).await;
    if let Some(refusal) = still_admitted(state, meta, admitted) {
        return Ok(refusal);
    }
    let result = store
        .publish_session_widget(
            &write,
            &widget_id,
            &document,
            now,
            WriteExtras {
                before_commit: Some(&mut install),
            },
        )
        .await
        .map_err(|error| unknown(&meta.id, error))?;
    Ok(match result {
        PublishOutcome::Committed(widget) => {
            push(state, &write, &widget, operation, Map::new());
            success(json!({
                "status":"committed",
                "widget_id":widget.widget_id,
                "handle":widget.handle,
                "revision":widget.revision,
                "state_version":widget.state_version,
            }))
        }
        PublishOutcome::Exists(widget) => outcome("exists", json!({"widget":meta_view(&widget)})),
        PublishOutcome::Limit => outcome(
            "widget_limit",
            json!({"message":"at most 200 open and 500 total widgets per session"}),
        ),
        PublishOutcome::Cleared => cleared(),
        PublishOutcome::Unstored => unstored(),
    })
}

/// The document a `replace` or `patch` change writes over `current`.
fn changed_document(current: Option<&Value>, change: &Map<String, Value>) -> Result<Value, Value> {
    match change.get("type").and_then(Value::as_str) {
        Some("replace") => widgets::prepare_input(change.get("document").unwrap_or(&Value::Null))
            .map_err(|error| invalid(&error)),
        Some("patch") => {
            let current = current.ok_or_else(|| outcome("unknown_widget", json!({})))?;
            let ops = change
                .get("ops")
                .and_then(Value::as_array)
                .ok_or_else(|| bad_argument("change.ops", "expected an array of patch ops"))?;
            widgets::apply_patch(current, ops).map_err(|error| invalid(&error))
        }
        _ => Err(bad_argument(
            "change.type",
            "expected replace, patch or close",
        )),
    }
}

/// The write a `close` change makes, its summary validated in place.
fn close_write(
    change: &Map<String, Value>,
    current: Option<&StoredWidget>,
) -> Result<Result<WidgetWrite, Value>, &'static str> {
    let summary = match change.get("summary") {
        None => None,
        Some(Value::String(summary)) => Some(summary.clone()),
        Some(_) => return Ok(Err(bad_argument("change.summary", "expected text"))),
    };
    if let (Some(summary), Some(current)) = (&summary, current) {
        let mut probe = current.document.clone();
        probe["summary"] = json!(summary);
        if let Err(error) = widgets::validate(&probe) {
            return Ok(Err(invalid(&error)));
        }
    }
    Ok(Ok(WidgetWrite::Close(summary)))
}

async fn update(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
    operation: &str,
    now: i64,
    admitted: &Admitted,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    if let Some(refusal) = unknown_key(args, &["widget_id", "expected_revision", "change"]) {
        return Ok(refusal);
    }
    let Some(widget_id) = args
        .get("widget_id")
        .and_then(Value::as_str)
        .filter(|id| widgets::valid_id(id))
    else {
        return Ok(bad_argument("widget_id", ID_RULE));
    };
    let Some(expected) = args.get("expected_revision").and_then(Value::as_i64) else {
        return Ok(bad_argument(
            "expected_revision",
            "expected the integer revision last read or committed",
        ));
    };
    let Some(change) = args.get("change").and_then(Value::as_object) else {
        return Ok(bad_argument(
            "change",
            "expected {type:\"replace\",document} | {type:\"patch\",ops} | {type:\"close\",summary?}",
        ));
    };
    let closing = change.get("type").and_then(Value::as_str) == Some("close");
    let write = store.order_widget_write(&admitted.generation).await;
    if let Some(refusal) = still_admitted(state, meta, admitted) {
        return Ok(refusal);
    }
    let current = store
        .session_widget(&meta.id, widget_id)
        .await
        .map_err(|_| "unavailable")?;
    let mut change_write = if closing {
        match close_write(change, current.as_ref())? {
            Ok(change_write) => change_write,
            Err(refusal) => return Ok(refusal),
        }
    } else {
        if change.get("type").and_then(Value::as_str) == Some("patch")
            && let Some(current) = &current
            && current.revision != expected
        {
            return Ok(outcome(
                "revision_conflict",
                json!({"current":current.revision}),
            ));
        }
        let document =
            match changed_document(current.as_ref().map(|widget| &widget.document), change) {
                Ok(document) => document,
                Err(refusal) => return Ok(refusal),
            };
        WidgetWrite::Document(document)
    };
    let mut images = None;
    if let WidgetWrite::Document(document) = &mut change_write {
        match super::widget_images::resolve(state, meta, document).await? {
            Ok(resolved) => images = Some(resolved),
            Err(refusal) => return Ok(refusal),
        }
    }
    let mut install = || images.as_mut().map_or(Ok(()), ImageInstalls::install);
    let result = store
        .update_session_widget(
            &write,
            widget_id,
            expected,
            change_write,
            now,
            WriteExtras {
                before_commit: Some(&mut install),
            },
        )
        .await
        .map_err(|error| unknown(&meta.id, error))?;
    Ok(match result {
        UpdateOutcome::Committed(widget) => {
            let decided = super::widget_interactions::refresh(store, &write, &widget).await;
            push(state, &write, &widget, operation, decided);
            success(json!({
                "status":"committed",
                "widget_id":widget.widget_id,
                "revision":widget.revision,
                "state_version":widget.state_version,
                "closed":widget.closed,
            }))
        }
        UpdateOutcome::Conflict(current) => {
            outcome("revision_conflict", json!({"current":current}))
        }
        UpdateOutcome::Unknown => outcome("unknown_widget", json!({})),
        UpdateOutcome::Closed => outcome("closed", json!({})),
        UpdateOutcome::Cleared => cleared(),
        UpdateOutcome::Unstored => unstored(),
    })
}

async fn effect(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    action: &str,
    args: &Value,
    operation: &str,
    admitted: &Admitted,
) -> Result<Value, &'static str> {
    let now = chrono::Utc::now().timestamp_millis();
    match action {
        "widgets.publish" => publish(state, meta, args, operation, now, admitted).await,
        "widgets.update" => update(state, meta, args, operation, now, admitted).await,
        _ => Err("unknown_operation"),
    }
}

/// Orders admission across concurrent requests of this Controller.
static ADMISSIONS: std::sync::LazyLock<tokio::sync::Mutex<()>> =
    std::sync::LazyLock::new(Default::default);

fn replayed(admission: Admission) -> Result<Value, &'static str> {
    match admission {
        Admission::Existing(Some(result)) => Ok(result),
        Admission::Existing(None) => Ok(outcome(
            "outcome_unknown",
            json!({"message":"read the widget to learn whether this write applied"}),
        )),
        Admission::Conflict => Err("operation_conflict"),
        Admission::New => Err("unavailable"),
    }
}

/// `widgets.publish` / `widgets.update`: admitted once per operation; a replay
/// returns the recorded result and never writes twice.
pub(super) async fn invoke(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    action: &str,
    args: Value,
    operation: &str,
    invocation: &super::super::agent_api_bridge::Invocation,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    let owner = meta.owner_user_id.clone().unwrap_or_default();
    let key = operation_key(operation);
    let hash = crate::managed_calls::canonical_digest(&json!({"action":action,"arguments":args}));
    let admitted = {
        let _admission = ADMISSIONS.lock().await;
        if let Some(existing) = store
            .lookup_agent_operation(&owner, &meta.id, &key, &hash)
            .await
            .map_err(|_| "unavailable")?
        {
            return replayed(existing);
        }
        let generation = store
            .admit_widget_write(&meta.id)
            .await
            .map_err(|_| "unavailable")?;
        match store
            .admit_agent_operation(&owner, &meta.id, &key, &hash)
            .await
            .map_err(|_| "unavailable")?
        {
            Admission::New => match invocation.clear_epoch {
                Some(clear_epoch) => Admitted {
                    clear_epoch,
                    generation,
                },
                None => {
                    let result = cleared();
                    store
                        .finish_agent_operation(&owner, &meta.id, &key, &result)
                        .await
                        .map_err(|error| unknown(&meta.id, error))?;
                    return Ok(result);
                }
            },
            existing => return replayed(existing),
        }
    };
    let result = effect(state, meta, action, &args, operation, &admitted).await?;
    store
        .finish_agent_operation(&owner, &meta.id, &key, &result)
        .await
        .map_err(|error| unknown(&meta.id, error))?;
    Ok(result)
}

pub(super) async fn receipt(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    operation: &str,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    let owner = meta.owner_user_id.clone().unwrap_or_default();
    Ok(
        match store
            .agent_operation_receipt(&owner, &meta.id, &operation_key(operation))
            .await
            .map_err(|_| "unavailable")?
        {
            Some(Some(result)) => success(json!({"status":"finished","result":result})),
            Some(None) => success(json!({"status":"pending","outcome":"unknown"})),
            None => success(json!({"status":"unknown"})),
        },
    )
}

/// `widgets.list` / `widgets.read` for the calling session.
pub(super) async fn read(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    op: &str,
    args: &Value,
) -> Result<Value, String> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    if op == "widgets.list" {
        only_keys(args, &["after", "limit", "include_closed"])?;
        let limit = page_limit(args, 50, 200)?;
        let include_closed = optional_bool(args, "include_closed")?;
        let after = after_id(args)?;
        let widgets = store
            .session_widgets(
                &meta.id,
                after,
                include_closed,
                i64::try_from(limit + 1).unwrap_or(i64::MAX),
            )
            .await
            .map_err(|_| "unavailable")?;
        let more = widgets.len() > limit;
        let next = more.then(|| widgets[limit - 1].widget_id.clone());
        let items: Vec<Value> = widgets.iter().take(limit).map(meta_view).collect();
        return Ok(json!({"widgets":items,"next":next}));
    }
    only_keys(args, &["widget_id", "offset", "chars"])?;
    let id = arg_str(args, "widget_id")?;
    let widget = store
        .session_widget(&meta.id, id)
        .await
        .map_err(|_| "unavailable")?
        .ok_or("unknown_widget")?;
    let mut value = meta_view(&widget);
    value["interactions"] = super::widget_interactions::recent(store, &meta.id, &widget).await?;
    value["document"] = json!(serde_json::to_string(&widget.document).map_err(|_| "unavailable")?);
    text_window(&mut value, "document", args)?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refusals_keep_the_gateway_schema() {
        let refusal = outcome("revision_conflict", json!({"current": 2}));
        assert_eq!(refusal["schema"], 1);
        assert_eq!(refusal["current"], 2);
        let error = widgets::validate(&json!({})).unwrap_err();
        assert_eq!(invalid(&error)["schema"], 1);
    }
}
