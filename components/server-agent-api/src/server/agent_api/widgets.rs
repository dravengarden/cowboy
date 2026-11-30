//! `widgets.*` (docs/widgets.md §6): agent-published structured UI. The
//! Controller validates and stores the document, then projects it into the
//! parent transcript as one anchored notice row that later writes replace in
//! place. Interactions are not admitted yet; inputs render inert.
//!
//! Every write is admitted once (a replay answers from its receipt), captures
//! the transcript generation it is admitted under, and commits through the
//! store's generation-checked write API under its session's widget write
//! order, pushing its notice before releasing that order (docs/widget-html.md
//! §12.2).
use super::widget_html::{ByteReservation, Load, StageScope};
use super::widget_images::ImageInstalls;
use super::*;
use crate::store::agent_api_operations::Admission;
use crate::store::session_widgets::html_versions::{HtmlBound, HtmlVersionWrite};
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

fn html_limit(bound: HtmlBound) -> Value {
    outcome(
        "html_limit",
        json!({"message": match bound {
            HtmlBound::Session => "a session holds at most 256 MiB of HTML widget versions; Clear releases them",
            HtmlBound::Controller => "the Controller holds as much widget HTML as widgets.html_bytes_total allows; Clear or older versions must release some",
        }}),
    )
}

/// The refusal of an `html_app` document while the Service setting
/// `widgets.html_apps` is off (docs/widget-html.md §12.2).
pub(super) fn html_apps_refusal(config: &crate::config::Handle, document: &Value) -> Option<Value> {
    (widgets::html::html_root(document).is_some() && !widgets::html::enabled(config))
        .then(|| outcome("html_apps_disabled", json!({"message":widgets::html::DISABLED})))
}

fn unstored() -> Value {
    outcome(
        "unavailable",
        json!({"message":"an image the widget references could not be stored; nothing was written"}),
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

/// What an admitted write holds until it commits: the user Clears begun
/// when the gateway admitted it (before its worker grant was checked), the
/// worker grant it arrived under (whose staged uploads it may publish), the
/// transcript generation it was admitted under and, for a write that may
/// carry a source, its byte reservation.
pub(super) struct Admitted {
    pub clear_epoch: crate::core::ClearEpoch,
    pub grant_id: String,
    pub generation: WidgetAdmission,
    pub bytes: Option<ByteReservation>,
}

impl Admitted {
    fn stage_scope(&self) -> StageScope<'_> {
        StageScope {
            grant_id: &self.grant_id,
            generation: self.generation.generation(),
        }
    }
}

/// Under the session's widget write order, right before the commit: the
/// refusal when a user Clear began since the gateway admitted the write
/// (whether or not it committed; its worker grant was checked against the
/// worker before that Clear). Clear begins under the same order, so none
/// can begin between this check and the commit.
fn still_admitted(state: &AppState, meta: &SessionMeta, admitted: &Admitted) -> Option<Value> {
    (state.hub.clear_epoch(&meta.id) != Some(admitted.clear_epoch)).then(cleared)
}

/// Reserve now for a write that turns out, in order, to carry a source its
/// admission did not see; a refusal is its recorded result.
fn reserve(
    state: &AppState,
    meta: &SessionMeta,
    admitted: &mut Admitted,
    document: &Value,
) -> Option<Value> {
    if admitted.bytes.is_some() || crate::widgets::html::html_source(document).is_none() {
        return None;
    }
    let budget = super::widget_html::current_budget(&state.service_config);
    match ByteReservation::take(&meta.id, budget) {
        Ok(reservation) => {
            admitted.bytes = Some(reservation);
            None
        }
        Err(refusal) => Some(refusal),
    }
}

/// Settle the reservation to the committed version's inline bytes: a
/// staged source was charged chunk by chunk when it was uploaded.
fn settle(
    admitted: &mut Admitted,
    version: Option<&HtmlVersionWrite>,
    loaded: Option<&super::widget_html::Loaded>,
) {
    if let Some(reservation) = admitted.bytes.take() {
        let staged = loaded.is_some_and(|loaded| loaded.claim.is_some());
        reservation.settle(version.filter(|_| !staged).map_or(0, |version| {
            usize::try_from(version.stored_bytes()).unwrap_or(usize::MAX)
        }));
    }
}

/// The live `widgets.html_bytes_total`.
fn controller_bytes(state: &AppState) -> i64 {
    i64::try_from(
        state
            .service_config
            .get(&crate::config::schema::WIDGETS_HTML_BYTES_TOTAL),
    )
    .unwrap_or(i64::MAX)
}

/// Also the answer when a Clear began and then failed: the write was
/// interrupted either way, so nothing claims the transcript is gone.
fn cleared() -> Value {
    outcome(
        "cleared",
        json!({"message":"a Clear of this transcript interrupted the write and nothing was written; read the current widgets before retrying"}),
    )
}

fn staged_gone() -> Value {
    super::widget_html::staged_gone()
}

/// The store extras of a write: its new version, the staged upload it
/// consumes, and its images, installed inside the transaction once every
/// predicate passed.
fn extras<'a>(
    html: Option<&'a HtmlVersionWrite>,
    loaded: Option<&'a super::widget_html::Loaded>,
    install: &'a mut (dyn FnMut() -> anyhow::Result<()> + Send),
) -> WriteExtras<'a> {
    WriteExtras {
        html,
        staged: loaded.and_then(|loaded| loaded.claim.as_ref()),
        before_commit: Some(install),
    }
}

async fn publish(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    args: &Value,
    operation: &str,
    now: i64,
    admitted: &mut Admitted,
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
    if let Some(refusal) = html_apps_refusal(&state.service_config, &document) {
        return Ok(refusal);
    }
    if let Some(refusal) = reserve(state, meta, admitted, &document) {
        return Ok(refusal);
    }
    let loaded =
        match super::widget_html::load(state, meta, &document, &admitted.stage_scope()).await? {
            Load::Refused(refusal) => return Ok(refusal),
            Load::Loaded(loaded) => Some(*loaded),
            Load::None => None,
        };
    // A new widget's first version is 1.
    let html = match super::widget_html::stamp(
        &mut document,
        loaded.as_ref(),
        None,
        1,
        controller_bytes(state),
    ) {
        Ok(html) => html,
        Err(refusal) => return Ok(refusal),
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
            extras(html.as_ref(), loaded.as_ref(), &mut install),
        )
        .await
        .map_err(|error| unknown(&meta.id, error))?;
    Ok(match result {
        PublishOutcome::Committed(widget) => {
            settle(admitted, html.as_ref(), loaded.as_ref());
            push(state, &write, &widget, operation, Map::new());
            committed(
                json!({"status":"committed","widget_id":widget.widget_id,"handle":widget.handle,
                "revision":widget.revision,"state_version":widget.state_version}),
                &widget.document,
            )
        }
        PublishOutcome::Exists(widget) => outcome("exists", json!({"widget":meta_view(&widget)})),
        PublishOutcome::Limit => outcome(
            "widget_limit",
            json!({"message":"at most 200 open and 500 total widgets per session"}),
        ),
        PublishOutcome::HtmlLimit(bound) => html_limit(bound),
        PublishOutcome::Cleared => cleared(),
        PublishOutcome::Unstored => unstored(),
        PublishOutcome::StagedGone => staged_gone(),
    })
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

/// Load an HTML source before taking the write order: a staged upload is
/// read from the store and checked, which must not hold the session's
/// other widget writes. A change that does not apply is answered again, in
/// order, by the caller.
async fn preload(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    widget_id: &str,
    change: &Map<String, Value>,
    admitted: &mut Admitted,
) -> Result<Result<Option<super::widget_html::Loaded>, Value>, &'static str> {
    let store = state.store.as_ref().ok_or("unavailable")?;
    let current = store
        .session_widget(&meta.id, widget_id)
        .await
        .map_err(|_| "unavailable")?;
    let Ok(document) = changed_document(current.as_ref().map(|widget| &widget.document), change)
    else {
        return Ok(Ok(None));
    };
    if let Some(refusal) = html_apps_refusal(&state.service_config, &document) {
        return Ok(Err(refusal));
    }
    if let Some(refusal) = reserve(state, meta, admitted, &document) {
        return Ok(Err(refusal));
    }
    Ok(
        match super::widget_html::load(state, meta, &document, &admitted.stage_scope()).await? {
            Load::Refused(refusal) => Err(refusal),
            Load::Loaded(loaded) => Ok(Some(*loaded)),
            Load::None => Ok(None),
        },
    )
}

/// The write a `close` change makes, its summary validated in place.
fn close_write(
    change: &Map<String, Value>,
    current: Option<&StoredWidget>,
) -> Result<Result<WidgetWrite, Value>, &'static str> {
    let summary = match change.get("summary") {
        None => None,
        Some(Value::String(summary)) => Some(summary.clone()),
        Some(_) => return Err("invalid_argument"),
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
    admitted: &mut Admitted,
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
    let preloaded = if closing {
        None
    } else {
        match preload(state, meta, widget_id, change, admitted).await? {
            Ok(preloaded) => preloaded,
            Err(refusal) => return Ok(refusal),
        }
    };
    let write = store.order_widget_write(&admitted.generation).await;
    if let Some(refusal) = still_admitted(state, meta, admitted) {
        return Ok(refusal);
    }
    let current = store
        .session_widget(&meta.id, widget_id)
        .await
        .map_err(|_| "unavailable")?;
    let mut html = None;
    let mut loaded = None;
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
        let mut document =
            match changed_document(current.as_ref().map(|widget| &widget.document), change) {
                Ok(document) => document,
                Err(refusal) => return Ok(refusal),
            };
        if let Some(refusal) = html_apps_refusal(&state.service_config, &document) {
            return Ok(refusal);
        }
        if let Some(refusal) = reserve(state, meta, admitted, &document) {
            return Ok(refusal);
        }
        // The rare write whose source changed since it was loaded above is
        // loaded again, in order.
        loaded = match preloaded {
            Some(loaded)
                if crate::widgets::html::html_source(&document).as_ref()
                    == Some(&loaded.source) =>
            {
                Some(loaded)
            }
            _ => match super::widget_html::load(state, meta, &document, &admitted.stage_scope())
                .await?
            {
                Load::Refused(refusal) => return Ok(refusal),
                Load::Loaded(loaded) => Some(*loaded),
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
            controller_bytes(state),
        ) {
            Ok(html) => html,
            Err(refusal) => return Ok(refusal),
        };
        if let Err(error) = widgets::validate(&document) {
            return Ok(invalid(&error));
        }
        WidgetWrite::Document(document)
    };
    // Resolution validates the resolved document as a whole and stores
    // nothing: what is committed is exactly what was validated, and its
    // images are installed in the transaction once every predicate passed.
    let mut images = None;
    if let WidgetWrite::Document(document) = &mut change_write {
        match super::widget_images::resolve(state, meta, document).await? {
            Ok(resolved) => images = Some(resolved),
            Err(refusal) => return Ok(refusal),
        }
    }
    let mut install = || images.as_mut().map_or(Ok(()), ImageInstalls::install);
    // The store checks the admitted generation and decides every refusal
    // (live, open, expected revision, the stored-bytes bounds) in the
    // transaction that writes the new version's bytes.
    let result = store
        .update_session_widget(
            &write,
            widget_id,
            expected,
            change_write,
            now,
            extras(html.as_ref(), loaded.as_ref(), &mut install),
        )
        .await
        .map_err(|error| unknown(&meta.id, error))?;
    Ok(match result {
        UpdateOutcome::Committed(widget) => {
            settle(admitted, html.as_ref(), loaded.as_ref());
            let decided = super::widget_interactions::refresh(store, &write, &widget).await;
            push(state, &write, &widget, operation, decided);
            committed(
                json!({"status":"committed","widget_id":widget.widget_id,"revision":widget.revision,
                "state_version":widget.state_version,"closed":widget.closed}),
                &widget.document,
            )
        }
        UpdateOutcome::Conflict(current) => {
            outcome("revision_conflict", json!({"current":current}))
        }
        UpdateOutcome::Unknown => outcome("unknown_widget", json!({})),
        UpdateOutcome::Closed => outcome("closed", json!({})),
        UpdateOutcome::HtmlLimit(bound) => html_limit(bound),
        UpdateOutcome::Cleared => cleared(),
        UpdateOutcome::Unstored => unstored(),
        UpdateOutcome::StagedGone => staged_gone(),
    })
}

async fn effect(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    action: &str,
    args: &Value,
    operation: &str,
    admitted: &mut Admitted,
) -> Result<Value, &'static str> {
    let now = chrono::Utc::now().timestamp_millis();
    match action {
        "widgets.publish" => publish(state, meta, args, operation, now, admitted).await,
        "widgets.update" => update(state, meta, args, operation, now, admitted).await,
        _ => Err("unknown_operation"),
    }
}

/// Orders admission across concurrent requests of this Controller: a replay
/// is answered from its receipt before anything is reserved, and a fresh
/// write reserves its request token and bytes atomically with its admission.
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

/// `widgets.publish`, `widgets.update` and `widgets.html_stage`.
pub(super) async fn invoke(
    state: &Arc<AppState>,
    meta: &SessionMeta,
    action: &str,
    args: Value,
    operation: &str,
    invocation: &super::super::agent_api_bridge::Invocation,
) -> Result<Value, &'static str> {
    if action == "widgets.html_stage" {
        return super::widget_html_stage::execute(state, meta, args, operation, invocation).await;
    }
    execute(state, meta, action, args, operation, invocation).await
}

/// `widgets.publish` / `widgets.update`: admitted once per operation; a replay
/// returns the recorded result and never writes twice.
async fn execute(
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
    let mut admitted = {
        let _admission = ADMISSIONS.lock().await;
        // A replay is answered from its record before anything is reserved.
        if let Some(existing) = store
            .lookup_agent_operation(&owner, &meta.id, &key, &hash)
            .await
            .map_err(|_| "unavailable")?
        {
            return replayed(existing);
        }
        // A fresh write that may carry an HTML source reserves a request
        // token and an inline source's bytes before it is admitted. An
        // excess write is not admitted, so the same operation may retry.
        let bytes = if super::widget_html::may_carry_source(store, &meta.id, action, &args).await? {
            let budget = super::widget_html::current_budget(&state.service_config);
            match ByteReservation::take(&meta.id, budget) {
                Ok(reservation) => Some(reservation),
                Err(refusal) => return Ok(refusal),
            }
        } else {
            None
        };
        // The transcript generation this write is admitted under: a write
        // committing after a later Clear is refused as `cleared`.
        let generation = store
            .admit_widget_write(&meta.id)
            .await
            .map_err(|_| "unavailable")?;
        match store
            .admit_agent_operation(&owner, &meta.id, &key, &hash)
            .await
            .map_err(|_| "unavailable")?
        {
            // A write the gateway admitted while a Clear was pending is
            // refused like one a Clear overtook, and recorded as such.
            Admission::New => match invocation.clear_epoch {
                Some(clear_epoch) => Admitted {
                    clear_epoch,
                    grant_id: invocation.grant_id.clone(),
                    generation,
                    bytes,
                },
                None => {
                    drop(bytes);
                    let result = cleared();
                    store
                        .finish_agent_operation(&owner, &meta.id, &key, &result)
                        .await
                        .map_err(|error| unknown(&meta.id, error))?;
                    return Ok(result);
                }
            },
            // Another Controller admitted it meanwhile; its token stays spent
            // and the reserved bytes are released.
            existing => return replayed(existing),
        }
    };
    let result = effect(state, meta, action, &args, operation, &mut admitted).await;
    // Whatever the write did not settle: an unknown outcome keeps its bytes
    // charged; a definite refusal releases them.
    if let Some(reservation) = admitted.bytes.take() {
        if result == Err("outcome_unknown") {
            reservation.keep();
        } else {
            drop(reservation);
        }
    }
    let result = result?;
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
