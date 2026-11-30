//! `html_app` on the widget write path (docs/widget-html.md §9.2). The agent
//! writes `source`; the Controller reads it (a worktree file through the
//! worktree-only code-read path, or the inline text) and checks it in memory.
//! Only after the write itself is validated (duplicate id, revision, stamps,
//! the session's HTML bound and its transcript generation), and under the
//! Controller's widget write order, is the source installed as a private
//! `<sha256>.html` artifact; a write that then fails definitively discards
//! the object it created. The node is rewritten to its stored form
//! `html: {sha256, bytes, version}`. A write whose source has the current
//! version's digest keeps that version; any other source appends one. Cowboy
//! alone writes `html` and a design stamp: a write may repeat the current ones
//! (an agent replacing the document it read) but never forge them.
use std::collections::HashMap;
use std::time::{Duration, Instant};

use super::super::code_reads::session;
use super::super::{CodeReadScope, read_worktree_text};
use super::*;
use crate::artifacts::{PrivateKind, PrivateObject};
use crate::store::session_widgets::html_versions::{HTML_BYTES_PER_SESSION, HtmlVersionWrite};
use crate::widgets::html::{self as rules, HtmlSource};

fn refusal(path: &str, message: &str) -> Value {
    json!({"schema":1,"state":"error","error":{"code":"invalid_widget","path":path,"message":message}})
}

/// A source the Controller read and checked, held in memory until the write
/// it belongs to is admitted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Loaded {
    pub source: HtmlSource,
    pub sha256: String,
    pub bytes: usize,
    pub remote_refs: u64,
    pub content: Vec<u8>,
}

/// What loading a document's source gave.
pub(super) enum Load {
    /// The document carries no source.
    None,
    Loaded(Loaded),
    Refused(Value),
}

/// The bytes of `source`: the inline text, or the whole worktree file read
/// through the session's own code-read scope.
async fn source_bytes(
    state: &AppState,
    meta: &SessionMeta,
    source: &HtmlSource,
) -> Result<Vec<u8>, Value> {
    let path = match source {
        HtmlSource::Inline(html) => return Ok(html.as_bytes().to_vec()),
        HtmlSource::Path(path) => path,
    };
    let at = "root.source.path";
    let mut scope = session::resolve(
        &state.hub,
        &state.machine_control,
        &state.service_id,
        &meta.id,
    )
    .ok_or_else(|| refusal(at, "this session has no worktree to read"))?;
    // A remote Machine observes the session root first; every page is then
    // bound to that observation (and, for a local root, to the object the
    // route recorded), so a root replaced after this point is never read.
    if let CodeReadScope::Session(observed) = &mut scope {
        state
            .machine_control
            .observe_session_read_root(observed)
            .await
            .map_err(|_| refusal(at, "the session's worktree cannot be observed"))?;
    }
    let CodeReadScope::Session(observed) = &scope else {
        return Err(refusal(at, "this session has no worktree to read"));
    };
    let text = read_worktree_text(&state.code, &scope, path, rules::HTML_SOURCE_BYTES)
        .await
        .map_err(|error| match error {
            super::super::WorktreeTextError::TooLarge => refusal(at, "larger than 1 MiB"),
            error => refusal(at, &error.to_string()),
        })?;
    if !session::current(&state.hub, &state.machine_control, observed)
        || !state
            .machine_control
            .session_read_root_is_current(observed)
            .await
    {
        return Err(refusal(
            at,
            "the session's worktree changed while the file was read",
        ));
    }
    Ok(text.into_bytes())
}

/// Read and check the source of an `html_app` root. Nothing is stored.
///
/// # Errors
/// `unavailable` when the session cannot be read.
pub(super) async fn load(
    state: &AppState,
    meta: &SessionMeta,
    document: &Value,
) -> Result<Load, &'static str> {
    use sha2::{Digest as _, Sha256};
    let Some(source) = rules::html_source(document) else {
        return Ok(Load::None);
    };
    let at = match source {
        HtmlSource::Path(_) => "root.source.path",
        HtmlSource::Inline(_) => "root.source.html",
    };
    let bytes = match source_bytes(state, meta, &source).await {
        Ok(bytes) => bytes,
        Err(refused) => return Ok(Load::Refused(refused)),
    };
    let check = match rules::check_document(&bytes) {
        Ok(check) => check,
        Err(message) => return Ok(Load::Refused(refusal(at, message))),
    };
    Ok(Load::Loaded(Loaded {
        source,
        sha256: format!("{:x}", Sha256::digest(&bytes)),
        bytes: bytes.len(),
        remote_refs: check.remote_refs,
        content: bytes,
    }))
}

/// Whether recording `version` keeps the session within its HTML bound.
/// Called under the widget write order, before the object is installed; the
/// write's transaction checks the bound again.
pub(super) async fn within_bound(
    store: &crate::store::Store,
    session_id: &str,
    widget_id: &str,
    version: &HtmlVersionWrite,
) -> Result<bool, &'static str> {
    let held = store
        .session_html_bytes_after_retention(session_id, widget_id, version.version)
        .await
        .map_err(|_| "unavailable")?;
    Ok(held.saturating_add(version.bytes) <= HTML_BYTES_PER_SESSION)
}

/// Install the source of an admitted write, ordered against collection.
pub(super) fn install(
    store: &crate::store::Store,
    session_id: &str,
    loaded: &Loaded,
) -> Result<PrivateObject, &'static str> {
    let object = store
        .artifacts()
        .put_private_pinned(&loaded.content, PrivateKind::Html)
        .map_err(|error| {
            tracing::warn!(session = %session_id, %error, "storing widget HTML failed");
            "unavailable"
        })?;
    if object.sha256 != loaded.sha256 {
        return Err("unavailable");
    }
    Ok(object)
}

/// Remove the object a write installed when the write failed definitively.
/// The caller still holds the widget write order, so no row names it.
pub(super) fn discard(
    store: &crate::store::Store,
    session_id: &str,
    object: Option<&PrivateObject>,
) {
    if let Some(object) = object
        && let Err(error) = store.artifacts().discard_private(object, PrivateKind::Html)
    {
        tracing::warn!(session = %session_id, %error, "discarding widget HTML failed");
    }
}

/// A store write whose commit state is unknown: log the cause, report it
/// opaquely. The installed object is kept (the collector takes it after its
/// grace if nothing roots it).
fn unknown(session_id: &str, error: impl std::fmt::Display) -> &'static str {
    tracing::warn!(session = %session_id, %error, "widget write outcome unknown");
    "outcome_unknown"
}

/// Publish under the widget write order, installing the source only once
/// the write would commit: no widget with this id, the transcript generation
/// it was admitted under, and room in the session's HTML bound. A refusal
/// before installing reports the outcome the transaction would have; one by
/// the transaction discards the object installed for it.
#[expect(
    clippy::too_many_arguments,
    reason = "one widget write, split from its caller"
)]
pub(super) async fn publish_installing(
    store: &crate::store::Store,
    session_id: &str,
    widget_id: &str,
    document: &Value,
    now: i64,
    html: Option<&HtmlVersionWrite>,
    loaded: Option<&Loaded>,
    generation: i64,
) -> Result<crate::store::session_widgets::PublishOutcome, &'static str> {
    use crate::store::session_widgets::PublishOutcome;
    let mut installed = None;
    if let (Some(version), Some(loaded)) = (html, loaded) {
        if let Some(existing) = store
            .session_widget(session_id, widget_id)
            .await
            .map_err(|_| "unavailable")?
        {
            return Ok(PublishOutcome::Exists(existing));
        }
        if store
            .session_widget_generation(session_id)
            .await
            .map_err(|_| "unavailable")?
            != generation
        {
            return Ok(PublishOutcome::Cleared);
        }
        if !within_bound(store, session_id, widget_id, version).await? {
            return Ok(PublishOutcome::HtmlLimit);
        }
        installed = Some(install(store, session_id, loaded)?);
    }
    let result = store
        .publish_session_widget_admitted(
            session_id,
            widget_id,
            document,
            now,
            html,
            Some(generation),
        )
        .await
        .map_err(|error| unknown(session_id, error))?;
    if !matches!(result, PublishOutcome::Committed(_)) {
        discard(store, session_id, installed.as_ref());
    }
    Ok(result)
}

/// Update under the widget write order, installing a new version's source
/// only once the write would commit: the widget is live and open at the
/// expected revision and the session stays within its HTML bound.
#[expect(
    clippy::too_many_arguments,
    reason = "one widget write, split from its caller"
)]
pub(super) async fn update_installing(
    store: &crate::store::Store,
    session_id: &str,
    widget_id: &str,
    (expected, current): (i64, Option<&crate::store::session_widgets::StoredWidget>),
    write: crate::store::session_widgets::WidgetWrite,
    now: i64,
    html: Option<&HtmlVersionWrite>,
    loaded: Option<&Loaded>,
) -> Result<crate::store::session_widgets::UpdateOutcome, &'static str> {
    use crate::store::session_widgets::UpdateOutcome;
    let mut installed = None;
    if let (Some(version), Some(loaded)) = (html, loaded) {
        match current {
            None => return Ok(UpdateOutcome::Unknown),
            Some(current) if current.closed => return Ok(UpdateOutcome::Closed),
            Some(current) if current.revision != expected => {
                return Ok(UpdateOutcome::Conflict(current.revision));
            }
            Some(_) => {}
        }
        if !within_bound(store, session_id, widget_id, version).await? {
            return Ok(UpdateOutcome::HtmlLimit);
        }
        installed = Some(install(store, session_id, loaded)?);
    }
    let result = store
        .update_session_widget_with_html(session_id, widget_id, expected, write, now, html)
        .await
        .map_err(|error| unknown(session_id, error))?;
    if !matches!(result, UpdateOutcome::Committed(_)) {
        discard(store, session_id, installed.as_ref());
    }
    Ok(result)
}

/// Fresh writes that carry an HTML source, per session: a burst of
/// `HTML_WRITE_BURST`, refilled at one per `HTML_WRITE_REFILL`
/// (docs/widget-html.md §10). Checked before the operation is admitted and
/// before any read or write; a replay of an admitted operation gives its
/// token back.
pub(super) const HTML_WRITE_BURST: f64 = 5.0;
pub(super) const HTML_WRITE_REFILL: Duration = Duration::from_secs(1);
const HTML_WRITE_SESSIONS: usize = 4096;

#[derive(Default)]
pub(super) struct WriteRate {
    buckets: HashMap<String, (f64, Instant)>,
}

impl WriteRate {
    fn level(&self, session_id: &str, now: Instant) -> f64 {
        self.buckets
            .get(session_id)
            .map_or(HTML_WRITE_BURST, |(tokens, at)| {
                (tokens
                    + now.saturating_duration_since(*at).as_secs_f64()
                        / HTML_WRITE_REFILL.as_secs_f64())
                .min(HTML_WRITE_BURST)
            })
    }

    /// Take a token, or report how long until one is available.
    pub(super) fn take(&mut self, session_id: &str, now: Instant) -> Result<(), Duration> {
        let level = self.level(session_id, now);
        if level < 1.0 {
            return Err(HTML_WRITE_REFILL.mul_f64(1.0 - level));
        }
        if self.buckets.len() >= HTML_WRITE_SESSIONS && !self.buckets.contains_key(session_id) {
            // Forget sessions whose bucket has refilled; they lose nothing.
            let full = HTML_WRITE_REFILL.mul_f64(HTML_WRITE_BURST);
            self.buckets
                .retain(|_, (_, at)| now.saturating_duration_since(*at) < full);
        }
        self.buckets
            .insert(session_id.to_owned(), (level - 1.0, now));
        Ok(())
    }

    /// Give back a token taken for a replay.
    pub(super) fn refund(&mut self, session_id: &str, now: Instant) {
        let level = self.level(session_id, now);
        self.buckets.insert(
            session_id.to_owned(),
            ((level + 1.0).min(HTML_WRITE_BURST), now),
        );
    }
}

pub(super) static HTML_WRITES: std::sync::LazyLock<parking_lot::Mutex<WriteRate>> =
    std::sync::LazyLock::new(Default::default);

/// Whether a `widgets.publish`/`widgets.update` call may carry an HTML
/// source, judged from its arguments alone (no I/O). Conservative: any
/// `source` member in a document, a patch path or a patch value counts.
pub(super) fn carries_html_source(args: &Value) -> bool {
    fn mentions_source(value: &Value) -> bool {
        match value {
            Value::Object(map) => map
                .iter()
                .any(|(key, value)| key == "source" || mentions_source(value)),
            Value::Array(items) => items.iter().any(mentions_source),
            _ => false,
        }
    }
    let document = args
        .get("document")
        .or_else(|| args.get("change").and_then(|change| change.get("document")));
    if document.is_some_and(|document| rules::html_source(document).is_some()) {
        return true;
    }
    args.get("change")
        .and_then(|change| change.get("ops"))
        .and_then(Value::as_array)
        .is_some_and(|ops| {
            ops.iter().any(|op| {
                op.get("path")
                    .and_then(Value::as_str)
                    .is_some_and(|path| path.contains("source"))
                    || op.get("value").is_some_and(mentions_source)
            })
        })
}

/// Rewrite an `html_app` root to its stored form against the widget's
/// current document. Returns the version to record, if the source changed.
///
/// # Errors
/// The refusal for a forged `html` or design stamp, or a design request this
/// Controller cannot serve.
pub(super) fn stamp(
    document: &mut Value,
    loaded: Option<&Loaded>,
    current: Option<&Value>,
    next_version: i64,
) -> Result<Option<HtmlVersionWrite>, Value> {
    let current = current.and_then(rules::html_root);
    let Some(root) = document
        .get_mut("root")
        .and_then(Value::as_object_mut)
        .filter(|root| root.get("type").and_then(Value::as_str) == Some("html_app"))
    else {
        return Ok(None);
    };
    if let Some(design) = root.get("design") {
        if design.get("provider").is_none() {
            // Design providers arrive with docs/widget-html.md §7 (step 7);
            // a requested design never silently becomes unstyled.
            return Err(refusal(
                "root.design",
                "no design provider is enabled for this session",
            ));
        }
        if current.and_then(|node| node.get("design")) != Some(design) {
            return Err(refusal(
                "root.design",
                "design stamps are written by Cowboy",
            ));
        }
    }
    let current_html = current.and_then(|node| node.get("html"));
    // A supplied stored form must be the current one exactly, whether or not
    // the write also carries a source; a publish (no current) has none.
    if let Some(supplied) = root.get("html")
        && Some(supplied) != current_html
    {
        return Err(refusal(
            "root.html",
            "html is written by Cowboy; send source to publish a version",
        ));
    }
    let Some(loaded) = loaded else {
        if root.contains_key("source") {
            return Err(refusal("root.source", "the source was not read"));
        }
        if current_html.is_none() {
            return Err(refusal(
                "root.html",
                "html is written by Cowboy; send source to publish a version",
            ));
        }
        return Ok(None);
    };
    root.remove("source");
    if let Some(kept) = current_html.filter(|html| html["sha256"] == loaded.sha256.as_str()) {
        root.insert("html".to_owned(), kept.clone());
        return Ok(None);
    }
    let warnings = (loaded.remote_refs > 0).then(|| json!({"remote_refs": loaded.remote_refs}));
    let mut html = json!({"sha256": loaded.sha256, "bytes": loaded.bytes, "version": next_version});
    if let Some(warnings) = &warnings {
        html["warnings"] = warnings.clone();
    }
    root.insert("html".to_owned(), html);
    Ok(Some(HtmlVersionWrite {
        version: next_version,
        html_sha256: loaded.sha256.clone(),
        bytes: i64::try_from(loaded.bytes).unwrap_or(i64::MAX),
        design: None,
        warnings,
    }))
}

/// The stored `html` of a committed document, for the write result.
pub(super) fn committed_html(document: &Value) -> Option<Value> {
    rules::html_root(document).and_then(|root| root.get("html").cloned())
}

/// `widgets.read` with `select: "versions"`: a page of version metadata,
/// newest first.
pub(super) async fn read_versions(
    store: &crate::store::Store,
    meta: &SessionMeta,
    widget: &crate::store::session_widgets::StoredWidget,
    args: &Value,
) -> Result<Value, String> {
    let limit = page_limit(args, 20, 50)?;
    let before = match args.get("before") {
        None | Some(Value::Null) => None,
        Some(value) => Some(
            value
                .as_i64()
                .filter(|before| *before > 0)
                .ok_or("invalid_argument: before is a version number")?,
        ),
    };
    let versions = store
        .session_widget_html_versions(
            &meta.id,
            &widget.widget_id,
            before,
            i64::try_from(limit + 1).unwrap_or(i64::MAX),
        )
        .await
        .map_err(|_| "unavailable")?;
    let more = versions.len() > limit;
    let items: Vec<Value> = versions
        .iter()
        .take(limit)
        .map(|version| {
            let mut item = json!({
                "version": version.version,
                "revision": version.revision,
                "sha256": version.html_sha256,
                "bytes": version.bytes,
                "created_at_ms": version.created_at_ms,
            });
            if let Some(warnings) = &version.warnings {
                item["warnings"] = warnings.clone();
            }
            if let Some(design) = &version.design {
                item["design"] = design.clone();
            }
            item
        })
        .collect();
    let next = more.then(|| items.last().map(|item| item["version"].clone()));
    let pruned = !versions.is_empty()
        && store
            .session_widget_html_version(&meta.id, &widget.widget_id, 1)
            .await
            .map_err(|_| "unavailable")?
            .is_none();
    Ok(json!({
        "widget_id": widget.widget_id,
        "handle": widget.handle,
        "revision": widget.revision,
        "current": committed_html(&widget.document).map(|html| html["version"].clone()),
        "versions": items,
        "next": next.flatten(),
        "pruned": pruned,
    }))
}

/// The bytes of a stored version, verified against its digest.
pub(super) fn version_bytes(store: &crate::store::Store, sha256: &str) -> Option<Vec<u8>> {
    use sha2::{Digest as _, Sha256};
    let path = store.artifacts().private_path(sha256, PrivateKind::Html)?;
    let bytes = std::fs::read(path).ok()?;
    (format!("{:x}", Sha256::digest(&bytes)) == sha256).then_some(bytes)
}

/// `widgets.read` with `select: "html"`: a text window over a version's
/// source (the current version unless `version` names a retained one).
pub(super) async fn read_html(
    store: &crate::store::Store,
    meta: &SessionMeta,
    widget: &crate::store::session_widgets::StoredWidget,
    args: &Value,
) -> Result<Value, String> {
    let number = match args.get("version") {
        None | Some(Value::Null) => committed_html(&widget.document)
            .and_then(|html| html["version"].as_i64())
            .ok_or("not_html")?,
        Some(value) => value
            .as_i64()
            .filter(|version| *version > 0)
            .ok_or("invalid_argument: version is a version number")?,
    };
    let version = store
        .session_widget_html_version(&meta.id, &widget.widget_id, number)
        .await
        .map_err(|_| "unavailable")?
        .ok_or("unknown_version")?;
    let bytes = version_bytes(store, &version.html_sha256).ok_or("unavailable")?;
    let html = String::from_utf8(bytes).map_err(|_| "unavailable")?;
    let mut value = json!({
        "widget_id": widget.widget_id,
        "handle": widget.handle,
        "version": version.version,
        "sha256": version.html_sha256,
        "bytes": version.bytes,
        "html": html,
    });
    html_window(&mut value, args)?;
    Ok(value)
}

/// Serialized budget of a `select: "html"` reply, below the 16 KiB result
/// limit with room for the caller's envelope.
const HTML_WINDOW_BUDGET: usize = crate::agent_api::MAX_RESULT_BYTES - 1024;

/// A window of `value["html"]` by Unicode scalars (`offset`, `chars` up to
/// 4,000) that also fits `HTML_WINDOW_BUDGET` once serialized: JSON escaping
/// and UTF-8 width can make 4,000 scalars far larger than 16 KiB, so the
/// window shrinks to the largest prefix that fits (at least one scalar) and
/// `range.next` follows the scalars actually returned.
fn html_window(value: &mut Value, args: &Value) -> Result<(), String> {
    let offset = usize::try_from(arg_u64(args, "offset", 0, u64::from(u32::MAX))?)
        .map_err(|_| "invalid_argument")?;
    let requested =
        usize::try_from(arg_chars(args, 1000, 4000)?).map_err(|_| "invalid_argument")?;
    let Some(text) = value["html"].as_str().map(str::to_owned) else {
        return Ok(());
    };
    let starts: Vec<usize> = text.char_indices().map(|(index, _)| index).collect();
    let total = starts.len();
    if !explicit_arg(args, "offset") && !explicit_arg(args, "chars") && total > requested {
        return Err("text_window_required".into());
    }
    let offset = offset.min(total);
    let candidate = |take: usize| -> Value {
        let start = starts.get(offset).copied().unwrap_or(text.len());
        let end = starts.get(offset + take).copied().unwrap_or(text.len());
        let mut candidate = value.clone();
        candidate["html"] = json!(&text[start..end]);
        candidate["range"] = json!({"offset":offset,"next":(offset + take < total).then_some(offset + take),"total":total});
        candidate
    };
    let fits = |candidate: &Value| {
        serde_json::to_vec(candidate).is_ok_and(|bytes| bytes.len() <= HTML_WINDOW_BUDGET)
    };
    let most = requested.min(total - offset);
    let mut best = candidate(most);
    if most > 1 && !fits(&best) {
        let (mut low, mut high) = (1, most - 1);
        best = candidate(1);
        while low <= high {
            let middle = low + (high - low) / 2;
            let attempt = candidate(middle);
            if fits(&attempt) {
                best = attempt;
                low = middle + 1;
            } else {
                high = middle - 1;
            }
        }
    }
    *value = best;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn loaded(sha: char) -> Loaded {
        Loaded {
            source: HtmlSource::Path("p.html".into()),
            sha256: sha.to_string().repeat(64),
            bytes: 20,
            remote_refs: 0,
            content: Vec::new(),
        }
    }

    fn write_form() -> Value {
        json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"html_app","id":"p",
            "title":"P","fallback":"f","source":{"path":"p.html"}}})
    }

    #[test]
    fn a_new_source_appends_a_version_and_the_same_one_keeps_it() {
        let mut first = write_form();
        let version = stamp(&mut first, Some(&loaded('a')), None, 1)
            .unwrap()
            .unwrap();
        assert_eq!(version.version, 1);
        assert_eq!(
            first["root"]["html"],
            json!({"sha256":"a".repeat(64),"bytes":20,"version":1})
        );
        assert!(first["root"].get("source").is_none());
        crate::widgets::validate(&first).unwrap();

        let mut same = write_form();
        same["root"]["title"] = json!("Renamed");
        assert_eq!(
            stamp(&mut same, Some(&loaded('a')), Some(&first), 2),
            Ok(None)
        );
        assert_eq!(same["root"]["html"], first["root"]["html"]);

        let mut changed = write_form();
        let mut warned = loaded('b');
        warned.remote_refs = 3;
        let next = stamp(&mut changed, Some(&warned), Some(&first), 2)
            .unwrap()
            .unwrap();
        assert_eq!(
            (next.version, next.warnings),
            (2, Some(json!({"remote_refs":3})))
        );
        assert_eq!(changed["root"]["html"]["warnings"]["remote_refs"], 3);
    }

    #[test]
    fn stored_forms_are_repeated_never_forged() {
        let mut first = write_form();
        stamp(&mut first, Some(&loaded('a')), None, 1).unwrap();
        // Replacing with the document as read keeps the current version.
        let mut again = first.clone();
        again["summary"] = json!("Reviewed");
        assert_eq!(stamp(&mut again, None, Some(&first), 2), Ok(None));
        let mut forged = first.clone();
        forged["root"]["html"]["sha256"] = json!("c".repeat(64));
        assert_eq!(
            stamp(&mut forged, None, Some(&first), 2).unwrap_err()["error"]["path"],
            "root.html"
        );
        let mut publish = first.clone();
        assert_eq!(
            stamp(&mut publish, None, None, 1).unwrap_err()["error"]["path"],
            "root.html",
            "a publish never carries a stored form"
        );
        let mut design = write_form();
        design["root"]["design"] = json!({"pack":"cowboy-app"});
        assert_eq!(
            stamp(&mut design, Some(&loaded('a')), None, 1).unwrap_err()["error"]["message"],
            "no design provider is enabled for this session"
        );
        let mut stamped = write_form();
        stamped["root"]["design"] = json!({"provider":"p@1","pack":"x","version":"1",
            "digest":format!("sha256:{}", "d".repeat(64))});
        assert_eq!(
            stamp(&mut stamped, Some(&loaded('a')), Some(&first), 2).unwrap_err()["error"]["message"],
            "design stamps are written by Cowboy"
        );
        let mut other = json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"divider"}});
        assert_eq!(stamp(&mut other, None, Some(&first), 2), Ok(None));
    }

    #[test]
    fn a_supplied_stored_form_is_checked_even_with_a_source() {
        let mut first = write_form();
        stamp(&mut first, Some(&loaded('a')), None, 1).unwrap();
        // Publish: a source with any stored form is refused.
        let mut publish = write_form();
        publish["root"]["html"] = first["root"]["html"].clone();
        assert_eq!(
            stamp(&mut publish, Some(&loaded('a')), None, 1).unwrap_err()["error"]["path"],
            "root.html"
        );
        // Update: a source with a forged stored form is refused, whatever
        // the source's digest.
        for sha in ['a', 'b'] {
            let mut forged = write_form();
            forged["root"]["html"] = json!({"sha256":"c".repeat(64),"bytes":1,"version":9});
            assert_eq!(
                stamp(&mut forged, Some(&loaded(sha)), Some(&first), 2).unwrap_err()["error"]["path"],
                "root.html"
            );
        }
        // Repeating the exact current stamp beside a new source is fine.
        let mut repeated = write_form();
        repeated["root"]["html"] = first["root"]["html"].clone();
        let next = stamp(&mut repeated, Some(&loaded('b')), Some(&first), 2)
            .unwrap()
            .unwrap();
        assert_eq!(next.version, 2);
        assert_eq!(repeated["root"]["html"]["version"], 2);
    }

    #[test]
    fn html_windows_fit_the_read_budget_and_continue_where_they_stopped() {
        for body in [
            "\u{1}".repeat(5000),
            "🦀".repeat(5000),
            "<p>\"x\"</p>\n".repeat(900),
        ] {
            let total = body.chars().count();
            let mut joined = String::new();
            let mut offset = 0;
            for _ in 0..100 {
                let mut value = json!({"widget_id":"w","handle":"w1","version":1,
                    "sha256":"a".repeat(64),"bytes":body.len(),"html":body});
                html_window(&mut value, &json!({"offset":offset,"chars":4000})).unwrap();
                let size = serde_json::to_vec(&value).unwrap().len();
                assert!(size <= HTML_WINDOW_BUDGET, "{size}");
                let page = value["html"].as_str().unwrap();
                assert!(!page.is_empty());
                joined.push_str(page);
                let returned = page.chars().count();
                assert_eq!(value["range"]["offset"], offset);
                assert_eq!(value["range"]["total"], total);
                match value["range"]["next"].as_u64() {
                    Some(next) => {
                        assert_eq!(next as usize, offset + returned);
                        offset = next as usize;
                    }
                    None => {
                        assert_eq!(offset + returned, total);
                        break;
                    }
                }
            }
            assert_eq!(joined, body);
        }
        let mut implicit = json!({"html":"x".repeat(1001)});
        assert_eq!(
            html_window(&mut implicit, &json!({})).unwrap_err(),
            "text_window_required"
        );
    }

    #[test]
    fn html_writes_are_rate_limited_per_session() {
        let mut rate = WriteRate::default();
        let start = Instant::now();
        for _ in 0..5 {
            rate.take("s1", start).unwrap();
        }
        let wait = rate.take("s1", start).unwrap_err();
        assert!(wait > Duration::ZERO && wait <= HTML_WRITE_REFILL);
        rate.take("s2", start).unwrap();
        // One token per second refills; a replay's refund gives one back.
        rate.take("s1", start + HTML_WRITE_REFILL).unwrap();
        assert!(rate.take("s1", start + HTML_WRITE_REFILL).is_err());
        rate.refund("s1", start + HTML_WRITE_REFILL);
        rate.take("s1", start + HTML_WRITE_REFILL).unwrap();
        // The burst never exceeds five.
        let later = start + HTML_WRITE_REFILL * 60;
        for _ in 0..5 {
            rate.take("s1", later).unwrap();
        }
        assert!(rate.take("s1", later).is_err());
    }

    #[test]
    fn writes_that_may_carry_a_source_are_recognized_without_io() {
        assert!(carries_html_source(&json!({"document": write_form()})));
        assert!(carries_html_source(
            &json!({"change":{"type":"replace","document": write_form()}})
        ));
        assert!(carries_html_source(
            &json!({"change":{"type":"patch","ops":[{"op":"set","path":"/root/source","value":{"path":"p.html"}}]}})
        ));
        assert!(carries_html_source(
            &json!({"change":{"type":"patch","ops":[{"op":"set","path":"/root","value":{"type":"html_app","source":{"html":"x"}}}]}})
        ));
        assert!(!carries_html_source(
            &json!({"change":{"type":"patch","ops":[{"op":"set","path":"/root/title","value":"T"}]}})
        ));
        assert!(!carries_html_source(&json!({"change":{"type":"close"}})));
    }

    /// The `versions` and `html` replies match the shared response fixture
    /// that `contracts/widget-v1.ts` types (`HtmlVersionsReadResult`,
    /// `HtmlSourceReadResult`).
    #[tokio::test]
    async fn read_replies_match_the_contract_fixture() {
        let directory = tempfile::tempdir().unwrap();
        let store = crate::store::Store::connect("sqlite::memory:", directory.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        let meta = crate::store::fixtures::session("s1");
        store.insert_session(&meta).await.unwrap();
        let html = "<!doctype html>\n<p>Hello</p>\n";
        let object = store
            .artifacts()
            .put_private_pinned(html.as_bytes(), PrivateKind::Html)
            .unwrap();
        let mut document = write_form();
        let loaded = Loaded {
            sha256: object.sha256.clone(),
            bytes: html.len(),
            ..loaded('a')
        };
        let version = stamp(&mut document, Some(&loaded), None, 1)
            .unwrap()
            .unwrap();
        let crate::store::session_widgets::PublishOutcome::Committed(widget) = store
            .publish_session_widget_with_html("s1", "proto", &document, 1_000, Some(&version))
            .await
            .unwrap()
        else {
            panic!("not committed")
        };
        let versions = read_versions(&store, &meta, &widget, &json!({}))
            .await
            .unwrap();
        let source = read_html(&store, &meta, &widget, &json!({"offset":0,"chars":20}))
            .await
            .unwrap();
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../../contracts/widget-html-read.fixture.json"
        ))
        .unwrap();
        assert_eq!(
            json!({"$comment": fixture["$comment"], "versions": versions, "html": source}),
            fixture,
            "{}",
            serde_json::to_string_pretty(&json!({"versions": versions, "html": source})).unwrap()
        );
    }

    /// A write installs its source only when it would commit, and a write
    /// the transaction still refuses leaves no object behind.
    #[tokio::test]
    async fn sources_are_installed_only_for_writes_that_commit() {
        use crate::store::session_widgets::{PublishOutcome, UpdateOutcome, WidgetWrite};
        use sha2::{Digest as _, Sha256};
        let directory = tempfile::tempdir().unwrap();
        let store = crate::store::Store::connect("sqlite::memory:", directory.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        store
            .insert_session(&crate::store::fixtures::session("s1"))
            .await
            .unwrap();
        let source = |text: &str| {
            let content = format!("<!doctype html><p>{text}</p>").into_bytes();
            Loaded {
                sha256: format!("{:x}", Sha256::digest(&content)),
                bytes: content.len(),
                content,
                ..loaded('a')
            }
        };
        let version = |loaded: &Loaded, number: i64, bytes: i64| HtmlVersionWrite {
            version: number,
            html_sha256: loaded.sha256.clone(),
            bytes,
            design: None,
            warnings: None,
        };
        let stored = |loaded: &Loaded| {
            store
                .artifacts()
                .private_path(&loaded.sha256, PrivateKind::Html)
                .is_some()
        };
        let document = |loaded: &Loaded, number: i64| {
            json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"html_app","id":"p",
                "title":"P","fallback":"f","html":{"sha256":loaded.sha256,"bytes":loaded.bytes,"version":number}}})
        };
        let publish = |loaded: Loaded, id: &'static str, bytes: i64, generation: i64| {
            let store = store.clone();
            async move {
                let write = version(&loaded, 1, bytes);
                publish_installing(
                    &store,
                    "s1",
                    id,
                    &document(&loaded, 1),
                    1,
                    Some(&write),
                    Some(&loaded),
                    generation,
                )
                .await
                .unwrap()
            }
        };

        // Admitted before a Clear: refused before anything is installed.
        store.clear_events("s1", 0).await.unwrap();
        let stale = source("stale");
        assert_eq!(
            publish(stale.clone(), "a", 10, 0).await,
            PublishOutcome::Cleared
        );
        assert!(!stored(&stale));
        // Beyond the session's bound: refused before installing.
        let huge = source("huge");
        assert_eq!(
            publish(huge.clone(), "a", HTML_BYTES_PER_SESSION + 1, 1).await,
            PublishOutcome::HtmlLimit
        );
        assert!(!stored(&huge));
        // A write that commits installs its source.
        let first = source("first");
        let PublishOutcome::Committed(widget) = publish(first.clone(), "a", 10, 1).await else {
            panic!("not committed")
        };
        assert!(stored(&first));
        // A duplicate id is refused before installing.
        let duplicate = source("duplicate");
        assert!(matches!(
            publish(duplicate.clone(), "a", 10, 1).await,
            PublishOutcome::Exists(_)
        ));
        assert!(!stored(&duplicate));

        let update = |loaded: Loaded,
                      expected: i64,
                      current: crate::store::session_widgets::StoredWidget| {
            let store = store.clone();
            async move {
                let write = version(&loaded, 2, 10);
                update_installing(
                    &store,
                    "s1",
                    "a",
                    (expected, Some(&current)),
                    WidgetWrite::Document(document(&loaded, 2)),
                    2,
                    Some(&write),
                    Some(&loaded),
                )
                .await
                .unwrap()
            }
        };
        // A stale revision is refused before installing.
        let conflicting = source("conflicting");
        assert_eq!(
            update(conflicting.clone(), 7, widget.clone()).await,
            UpdateOutcome::Conflict(1)
        );
        assert!(!stored(&conflicting));
        // The snapshot said revision 1, but another write moved the widget
        // on: the transaction refuses after the source was installed, and
        // the object is discarded.
        let raced = source("raced");
        let UpdateOutcome::Committed(_) = store
            .update_session_widget("s1", "a", 1, WidgetWrite::Document(document(&first, 1)), 3)
            .await
            .unwrap()
        else {
            panic!("not committed")
        };
        assert_eq!(
            update(raced.clone(), 1, widget.clone()).await,
            UpdateOutcome::Conflict(2)
        );
        assert!(!stored(&raced), "a definite refusal discards the object");
        assert!(stored(&first), "an object a version roots stays");
    }
}
