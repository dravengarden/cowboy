//! `widgets.*` (docs/widgets.md §6): agent-published structured UI. The
//! Controller validates and stores the document, then projects it into the
//! parent transcript as one anchored notice row that later writes replace in
//! place. Interactions are not admitted yet; inputs render inert.
use super::widget_html::Load;
use super::*;
use crate::store::agent_api_operations::Admission;
use crate::store::session_widgets::{PublishOutcome, StoredWidget, UpdateOutcome, WidgetWrite};
use crate::widgets;

pub(in crate::server) use super::super::agent_api_bridge::WIDGET_WRITES;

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
    let mut value = json!({"schema":1,"state":"error","error":{"code":code}});
    if let (Some(map), Value::Object(extra)) = (value.as_object_mut(), extra) {
        map.extend(extra);
    }
    value
}

fn generated_id(operation: &str) -> String {
    use sha2::{Digest as _, Sha256};
    format!(
        "w-{}",
        &format!("{:x}", Sha256::digest(operation.as_bytes()))[..16]
    )
}

fn html_limit() -> Value {
    outcome(
        "html_limit",
        json!({"message":"a session holds at most 64 MiB of HTML widget versions; Clear releases them"}),
    )
}

/// The committed result, with the stored `html` of an `html_app` so the
/// agent learns its version and warnings.
fn committed(mut value: Value, document: &Value) -> Value {
    if let Some(html) = super::widget_html::committed_html(document) {
        value["html"] = html;
    }
    success(value)
}

fn cleared() -> Value {
    outcome(
        "cleared",
        json!({"message":"the transcript was cleared after this write was admitted; publish again"}),
    )
}

async fn publish(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
    operation: &str,
    now: i64,
    generation: i64,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    only_keys(args, &["widget_id", "document"]).map_err(|_| "invalid_argument")?;
    let widget_id = match args.get("widget_id") {
        None => generated_id(operation),
        Some(Value::String(id)) if widgets::valid_id(id) => id.clone(),
        Some(_) => {
            return Ok(outcome(
                "invalid_argument",
                json!({"message":"widget_id must match [A-Za-z0-9_-]{1,64}"}),
            ));
        }
    };
    let mut document = args.get("document").cloned().unwrap_or(Value::Null);
    if let Err(error) = widgets::validate(&document) {
        return Ok(invalid(&error));
    }
    let loaded = match super::widget_html::load(state, meta, &document).await? {
        Load::Refused(refusal) => return Ok(refusal),
        Load::Loaded(loaded) => Some(loaded),
        Load::None => None,
    };
    // A new widget's first version is 1.
    let html = match super::widget_html::stamp(&mut document, loaded.as_ref(), None, 1) {
        Ok(html) => html,
        Err(refusal) => return Ok(refusal),
    };
    if let Some(refusal) = super::widget_images::resolve(state, meta, &mut document).await? {
        return Ok(refusal);
    }
    if let Err(error) = widgets::validate(&document) {
        return Ok(invalid(&error));
    }
    let _order = WIDGET_WRITES.lock().await;
    // Everything a definite refusal depends on is checked before the source
    // is installed; whatever the transaction still refuses discards it.
    let result = super::widget_html::publish_installing(
        store,
        &meta.id,
        &widget_id,
        &document,
        now,
        html.as_ref(),
        loaded.as_ref(),
        generation,
    )
    .await?;
    match result {
        PublishOutcome::Committed(widget) => {
            push(state, &meta.id, &widget, operation, Map::new());
            Ok(committed(
                json!({"status":"committed","widget_id":widget.widget_id,"handle":widget.handle,
                "revision":widget.revision,"state_version":widget.state_version}),
                &widget.document,
            ))
        }
        PublishOutcome::Exists(widget) => {
            Ok(outcome("exists", json!({"widget":meta_view(&widget)})))
        }
        PublishOutcome::Limit => Ok(outcome(
            "widget_limit",
            json!({"message":"at most 200 open and 500 total widgets per session"}),
        )),
        PublishOutcome::HtmlLimit => Ok(html_limit()),
        PublishOutcome::Cleared => Ok(cleared()),
    }
}

/// The document a `replace` or `patch` change writes over `current`.
fn changed_document(current: Option<&Value>, change: &Map<String, Value>) -> Result<Value, Value> {
    match change.get("type").and_then(Value::as_str) {
        Some("replace") => {
            let document = change.get("document").cloned().unwrap_or(Value::Null);
            widgets::validate(&document).map_err(|error| invalid(&error))?;
            Ok(document)
        }
        Some("patch") => {
            let current = current.ok_or_else(|| outcome("unknown_widget", json!({})))?;
            let ops = change
                .get("ops")
                .and_then(Value::as_array)
                .ok_or_else(|| outcome("invalid_argument", json!({})))?;
            widgets::apply_patch(current, ops).map_err(|error| invalid(&error))
        }
        _ => Err(outcome(
            "invalid_argument",
            json!({"message":"change.type is replace, patch or close"}),
        )),
    }
}

async fn update(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
    operation: &str,
    now: i64,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    only_keys(args, &["widget_id", "expected_revision", "change"])
        .map_err(|_| "invalid_argument")?;
    let widget_id = args
        .get("widget_id")
        .and_then(Value::as_str)
        .filter(|id| widgets::valid_id(id))
        .ok_or("invalid_argument")?;
    let expected = args
        .get("expected_revision")
        .and_then(Value::as_i64)
        .ok_or("invalid_argument")?;
    let change = args
        .get("change")
        .and_then(Value::as_object)
        .ok_or("invalid_argument")?;
    let closing = change.get("type").and_then(Value::as_str) == Some("close");
    // Read an HTML source before taking the write order: a worktree read may
    // take a while and must not hold every widget write of the Controller.
    let preloaded = if closing {
        None
    } else {
        let current = store
            .session_widget(&meta.id, widget_id)
            .await
            .map_err(|_| "unavailable")?;
        match changed_document(current.as_ref().map(|widget| &widget.document), change) {
            Ok(document) => match super::widget_html::load(state, meta, &document).await? {
                Load::Refused(refusal) => return Ok(refusal),
                Load::Loaded(loaded) => Some(loaded),
                Load::None => None,
            },
            // Answered again, in order, below.
            Err(_) => None,
        }
    };
    let _order = WIDGET_WRITES.lock().await;
    let current = store
        .session_widget(&meta.id, widget_id)
        .await
        .map_err(|_| "unavailable")?;
    let mut html = None;
    let mut loaded = None;
    let mut write = if closing {
        let summary = match change.get("summary") {
            None => None,
            Some(Value::String(summary)) => Some(summary.clone()),
            Some(_) => return Err("invalid_argument"),
        };
        if let (Some(summary), Some(current)) = (&summary, &current) {
            let mut probe = current.document.clone();
            probe["summary"] = json!(summary);
            if let Err(error) = widgets::validate(&probe) {
                return Ok(invalid(&error));
            }
        }
        WidgetWrite::Close(summary)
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
        let mut document =
            match changed_document(current.as_ref().map(|widget| &widget.document), change) {
                Ok(document) => document,
                Err(refusal) => return Ok(refusal),
            };
        // The rare write whose source changed since it was read above is
        // read again, in order.
        loaded = match preloaded {
            Some(loaded)
                if crate::widgets::html::html_source(&document).as_ref()
                    == Some(&loaded.source) =>
            {
                Some(loaded)
            }
            _ => match super::widget_html::load(state, meta, &document).await? {
                Load::Refused(refusal) => return Ok(refusal),
                Load::Loaded(loaded) => Some(loaded),
                Load::None => None,
            },
        };
        let next = store
            .next_session_widget_html_version(&meta.id, widget_id)
            .await
            .map_err(|_| "unavailable")?;
        html = match super::widget_html::stamp(
            &mut document,
            loaded.as_ref(),
            current.as_ref().map(|widget| &widget.document),
            next,
        ) {
            Ok(html) => html,
            Err(refusal) => return Ok(refusal),
        };
        if let Err(error) = widgets::validate(&document) {
            return Ok(invalid(&error));
        }
        WidgetWrite::Document(document)
    };
    if let WidgetWrite::Document(document) = &mut write
        && let Some(refusal) = super::widget_images::resolve(state, meta, document).await?
    {
        return Ok(refusal);
    }
    // A new version is installed only once the write would commit: the
    // widget is live and open at the expected revision and the session stays
    // within its HTML bound. A transaction that still refuses discards it.
    let result = super::widget_html::update_installing(
        store,
        &meta.id,
        widget_id,
        (expected, current.as_ref()),
        write,
        now,
        html.as_ref(),
        loaded.as_ref(),
    )
    .await?;
    match result {
        UpdateOutcome::Committed(widget) => {
            let decided = super::widget_interactions::refresh(store, &meta.id, &widget).await;
            push(state, &meta.id, &widget, operation, decided);
            Ok(committed(
                json!({"status":"committed","widget_id":widget.widget_id,"revision":widget.revision,
                "state_version":widget.state_version,"closed":widget.closed}),
                &widget.document,
            ))
        }
        UpdateOutcome::Conflict(current) => {
            Ok(outcome("revision_conflict", json!({"current":current})))
        }
        UpdateOutcome::Unknown => Ok(outcome("unknown_widget", json!({}))),
        UpdateOutcome::Closed => Ok(outcome("closed", json!({}))),
        UpdateOutcome::HtmlLimit => Ok(html_limit()),
    }
}

async fn effect(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    action: &str,
    args: &Value,
    operation: &str,
    generation: i64,
) -> Result<Value, &'static str> {
    let now = chrono::Utc::now().timestamp_millis();
    match action {
        "widgets.publish" => publish(state, meta, args, operation, now, generation).await,
        "widgets.update" => update(state, meta, args, operation, now).await,
        _ => Err("unknown_operation"),
    }
}

/// `widgets.publish` / `widgets.update`: admitted once per operation; a replay
/// returns the recorded result and never writes twice.
pub(super) async fn execute(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    action: &str,
    args: Value,
    operation: &str,
) -> Result<Value, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    // Fresh writes that may carry an HTML source are rate-limited before any
    // I/O; a replay gives its token back below.
    let limited = super::widget_html::carries_html_source(&args);
    if limited
        && let Err(wait) = super::widget_html::HTML_WRITES
            .lock()
            .take(&meta.id, std::time::Instant::now())
    {
        return Ok(outcome(
            "rate_limited",
            json!({"message":"at most 5 HTML widget writes in a burst, then one per second",
                "retry_after_ms": u64::try_from(wait.as_millis()).unwrap_or(u64::MAX).max(1)}),
        ));
    }
    let refund = || {
        if limited {
            super::widget_html::HTML_WRITES
                .lock()
                .refund(&meta.id, std::time::Instant::now());
        }
    };
    let owner = meta.owner_user_id.clone().unwrap_or_default();
    let key = operation_key(operation);
    let hash = crate::managed_calls::canonical_digest(&json!({"action":action,"arguments":args}));
    // The transcript generation this write is admitted under; a publish
    // committing after a later Clear is refused as `cleared`.
    let generation = store
        .session_widget_generation(&meta.id)
        .await
        .map_err(|_| "unavailable")?;
    match store
        .admit_agent_operation(&owner, &meta.id, &key, &hash)
        .await
        .map_err(|_| "unavailable")?
    {
        Admission::Existing(Some(result)) => {
            refund();
            return Ok(result);
        }
        Admission::Existing(None) => {
            refund();
            return Ok(outcome(
                "outcome_unknown",
                json!({"message":"read the widget to learn whether this write applied"}),
            ));
        }
        Admission::Conflict => {
            refund();
            return Err("operation_conflict");
        }
        Admission::New => {}
    }
    let result = effect(state, meta, action, &args, operation, generation).await?;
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
    only_keys(
        args,
        &[
            "widget_id",
            "select",
            "offset",
            "chars",
            "version",
            "before",
            "limit",
        ],
    )?;
    let id = arg_str(args, "widget_id")?;
    let widget = store
        .session_widget(&meta.id, id)
        .await
        .map_err(|_| "unavailable")?
        .ok_or("unknown_widget")?;
    match args.get("select").and_then(Value::as_str) {
        None if args.get("select").is_none() => {}
        Some("document") => {}
        Some("versions") => {
            return super::widget_html::read_versions(store, meta, &widget, args).await;
        }
        Some("html") => return super::widget_html::read_html(store, meta, &widget, args).await,
        _ => return Err("invalid_argument: select is document, versions or html".into()),
    }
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
