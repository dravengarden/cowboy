//! `html_app` on the widget write path (docs/widget-html.md §9.2). The agent
//! writes `source`; the Controller reads it (a worktree file through the same
//! code-read path as `.cowboy/checks.json`, or the inline text), checks it,
//! stores it as a private `<sha256>.html` artifact and rewrites the node to
//! its stored form `html: {sha256, bytes, version}`. A write whose source has
//! the current version's digest keeps that version; any other source appends
//! one. Cowboy alone writes `html` and a design stamp: a write may repeat the
//! current ones (an agent replacing the document it read) but never forge
//! them.
use super::super::code_reads::session;
use super::super::{CodeReadScope, read_worktree_text};
use super::*;
use crate::artifacts::PrivateKind;
use crate::store::session_widgets::html_versions::HtmlVersionWrite;
use crate::widgets::html::{self as rules, HtmlSource};

fn refusal(path: &str, message: &str) -> Value {
    json!({"schema":1,"state":"error","error":{"code":"invalid_widget","path":path,"message":message}})
}

/// A source the Controller read, checked and stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Loaded {
    pub source: HtmlSource,
    pub sha256: String,
    pub bytes: usize,
    pub remote_refs: u64,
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
    let scope = session::resolve(
        &state.hub,
        &state.machine_control,
        &state.service_id,
        &meta.id,
    )
    .ok_or_else(|| refusal(at, "this session has no worktree to read"))?;
    let CodeReadScope::Session(observed) = &scope else {
        return Err(refusal(at, "this session has no worktree to read"));
    };
    let cwd = observed.session().cwd().to_owned();
    let text = read_worktree_text(&state.code, &scope, cwd, path, rules::HTML_SOURCE_BYTES)
        .await
        .map_err(|error| match error {
            super::super::WorktreeTextError::TooLarge => refusal(at, "larger than 1 MiB"),
            error => refusal(at, &error.to_string()),
        })?;
    if !session::current(&state.hub, &state.machine_control, observed) {
        return Err(refusal(
            at,
            "the session's worktree changed while the file was read",
        ));
    }
    Ok(text.into_bytes())
}

/// Read, check and store the source of an `html_app` root.
///
/// # Errors
/// `unavailable` when the artifact store cannot take the document.
pub(super) async fn load(
    state: &AppState,
    meta: &SessionMeta,
    document: &Value,
) -> Result<Load, &'static str> {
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
    let store = state.store.as_ref().ok_or("unavailable")?;
    let sha256 = store
        .artifacts()
        .put_private_pinned(&bytes, PrivateKind::Html)
        .map_err(|error| {
            tracing::warn!(session = %meta.id, %error, "storing widget HTML failed");
            "unavailable"
        })?;
    Ok(Load::Loaded(Loaded {
        source,
        sha256,
        bytes: bytes.len(),
        remote_refs: check.remote_refs,
    }))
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
    let Some(loaded) = loaded else {
        if root.contains_key("source") {
            return Err(refusal("root.source", "the source was not read"));
        }
        if root.get("html") != current_html || current_html.is_none() {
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
    text_window(&mut value, "html", args)?;
    Ok(value)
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
}
