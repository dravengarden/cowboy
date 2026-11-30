//! The `html_app` node (docs/widget-html.md §9.1): agent-written HTML that is
//! stored as a versioned artifact and only ever shown inside an opaque frame.
//! The Controller never parses or runs the document: it checks bounds, the
//! leading doctype and the encoding, and counts remote references so the
//! agent learns to inline them.
//!
//! A node has two forms. The agent writes `source`: the document inline
//! (`{html}`) or an upload it staged itself (`{staged, sha256}`, §9.2); the
//! Controller never reads a file for it. The Controller resolves the source
//! and stores `html` (`{sha256, bytes, version}`) in its place. Validation
//! accepts both forms, so a patch of a stored document validates; the write
//! path decides which form a caller may send.
use super::{Budget, Checked, FALLBACK_CHARS, Invalid, TITLE_CHARS, hex64, line, object, one_of};
use serde_json::{Map, Value};

/// Largest source document (docs/widget-html.md §9.1, §9.2). Real
/// single-file prototypes run to about 1.8 MB; a source holds twice that.
pub const HTML_SOURCE_BYTES: usize = 4 * 1024 * 1024;
/// Largest inline `source.html`, measured as serialized JSON like app code.
pub const HTML_INLINE_BYTES: usize = super::APP_CODE_BYTES;
/// Largest captured frame CSS of a version (§7.2).
pub const HTML_FRAME_CSS_BYTES: usize = 256 * 1024;
/// Versions one widget retains; older ones are pruned (§9.2).
pub const HTML_VERSIONS: i64 = 50;
/// Stored HTML plus frame CSS of one session (§9.2): 64 whole sources.
pub const HTML_SESSION_BYTES: i64 = 256 * 1024 * 1024;
/// Largest counter a stored version or count may hold (`maxCounter`).
const MAX_COUNTER: u64 = (1 << 31) - 1;

/// The refusal message while the Service setting `widgets.html_apps` is off.
pub const DISABLED: &str =
    "HTML apps are disabled on this Controller (Service setting widgets.html_apps)";

/// Whether this Controller accepts `html_app` widgets and staged HTML
/// uploads: the Service setting `widgets.html_apps`, read at every use.
#[must_use]
pub fn enabled(config: &crate::config::Handle) -> bool {
    config.get(&crate::config::schema::WIDGETS_HTML_APPS)
}

/// The node's write-form source.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HtmlSource {
    /// The document itself, at most `HTML_INLINE_BYTES` serialized.
    Inline(String),
    /// A sealed upload of this session (`widgets.html_stage`), named by its
    /// id and the digest the agent sealed it with.
    Staged { staged: String, sha256: String },
}

fn only(map: &Map<String, Value>, path: &str, allowed: &[&str]) -> Checked {
    match map.keys().find(|key| !allowed.contains(&key.as_str())) {
        Some(key) => Err(Invalid::at(&format!("{path}.{key}"), "unknown field")),
        None => Ok(()),
    }
}

fn counter(value: Option<&Value>, path: &str, min: u64) -> Checked {
    match value.and_then(Value::as_u64) {
        Some(n) if (min..=MAX_COUNTER).contains(&n) => Ok(()),
        _ => Err(Invalid::at(path, &format!("expected an integer ≥ {min}"))),
    }
}

/// A staged upload id as `widgets.html_stage` issues it: `stg-` and 32
/// lowercase hex digits.
#[must_use]
pub fn valid_staged_id(id: &str) -> bool {
    id.len() == 36
        && id.starts_with("stg-")
        && id[4..]
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn source(value: &Value, path: &str) -> Checked {
    let map = object(value, path)?;
    only(map, path, &["html", "staged", "sha256"])?;
    match (map.get("html"), map.get("staged")) {
        (Some(html @ Value::String(_)), None) if map.get("sha256").is_none() => {
            if serde_json::to_string(html).map_or(usize::MAX, |s| s.len()) <= HTML_INLINE_BYTES {
                Ok(())
            } else {
                Err(Invalid::at(
                    &format!("{path}.html"),
                    "expected HTML of at most 14 KiB (serialized); upload larger documents with `cowboy widget html-upload` and send source.staged",
                ))
            }
        }
        (Some(_), None) if map.get("sha256").is_none() => Err(Invalid::at(
            &format!("{path}.html"),
            "expected HTML of at most 14 KiB (serialized)",
        )),
        (None, Some(staged)) => {
            if !staged.as_str().is_some_and(valid_staged_id) {
                return Err(Invalid::at(
                    &format!("{path}.staged"),
                    "expected a staged upload id (stg-…)",
                ));
            }
            if !hex64(map.get("sha256")) {
                return Err(Invalid::at(
                    &format!("{path}.sha256"),
                    "expected the sealed upload's sha256",
                ));
            }
            Ok(())
        }
        _ => Err(Invalid::at(path, "expected exactly one of html, staged")),
    }
}

fn stored(value: &Value, path: &str) -> Checked {
    let map = object(value, path)?;
    only(map, path, &["sha256", "bytes", "version", "warnings"])?;
    if !hex64(map.get("sha256")) {
        return Err(Invalid::at(
            &format!("{path}.sha256"),
            "expected a SHA-256 digest",
        ));
    }
    match map.get("bytes").and_then(Value::as_u64) {
        Some(bytes) if (1..=HTML_SOURCE_BYTES as u64).contains(&bytes) => {}
        _ => return Err(Invalid::at(&format!("{path}.bytes"), "expected 1 to 4 MiB")),
    }
    counter(map.get("version"), &format!("{path}.version"), 1)?;
    if let Some(warnings) = map.get("warnings") {
        let at = format!("{path}.warnings");
        let warnings = object(warnings, &at)?;
        only(warnings, &at, &["remote_refs"])?;
        counter(warnings.get("remote_refs"), &format!("{at}.remote_refs"), 0)?;
    }
    Ok(())
}

fn design(value: &Value, path: &str) -> Checked {
    let map = object(value, path)?;
    let id = |name: &str| -> Checked {
        if map
            .get(name)
            .and_then(Value::as_str)
            .is_some_and(super::valid_id)
        {
            Ok(())
        } else {
            Err(Invalid::at(&format!("{path}.{name}"), "expected an id"))
        }
    };
    if !map.contains_key("provider") {
        only(map, path, &["pack"])?;
        return id("pack");
    }
    // The stamped form (§7.3); only the Controller writes it.
    only(
        map,
        path,
        &["provider", "pack", "version", "digest", "frame_css"],
    )?;
    id("pack")?;
    line(map.get("provider"), &format!("{path}.provider"), 160, false)?;
    line(map.get("version"), &format!("{path}.version"), 64, false)?;
    if !map
        .get("digest")
        .and_then(Value::as_str)
        .and_then(|digest| digest.strip_prefix("sha256:"))
        .is_some_and(|hex| hex64(Some(&Value::String(hex.to_owned()))))
    {
        return Err(Invalid::at(
            &format!("{path}.digest"),
            "expected sha256:<hex>",
        ));
    }
    if let Some(css) = map.get("frame_css") {
        let at = format!("{path}.frame_css");
        let css = object(css, &at)?;
        only(css, &at, &["sha256", "bytes"])?;
        if !hex64(css.get("sha256")) {
            return Err(Invalid::at(
                &format!("{at}.sha256"),
                "expected a SHA-256 digest",
            ));
        }
        match css.get("bytes").and_then(Value::as_u64) {
            Some(bytes) if bytes <= HTML_FRAME_CSS_BYTES as u64 => {}
            _ => {
                return Err(Invalid::at(
                    &format!("{at}.bytes"),
                    "expected at most 256 KiB",
                ));
            }
        }
    }
    Ok(())
}

fn poster(value: &Value, path: &str, budget: &mut Budget) -> Checked {
    let map = object(value, path)?;
    if map.contains_key("kind") {
        super::image_source(Some(value), path)?;
        budget.images += 1;
        return Ok(());
    }
    only(map, path, &["light", "dark"])?;
    for scheme in ["light", "dark"] {
        super::image_source(map.get(scheme), &format!("{path}.{scheme}"))?;
    }
    budget.images += 2;
    Ok(())
}

/// Bounds of an `html_app` node. It is the widget's root and its only app.
pub(super) fn html_app(node: &Map<String, Value>, path: &str, budget: &mut Budget) -> Checked {
    let field = |name: &str| format!("{path}.{name}");
    if path != "root" {
        return Err(Invalid::at(path, "an html_app is the widget's root"));
    }
    budget.apps += 1;
    if !node
        .get("id")
        .and_then(Value::as_str)
        .is_some_and(super::valid_id)
    {
        return Err(Invalid::at(&field("id"), "required on an app"));
    }
    line(node.get("title"), &field("title"), TITLE_CHARS, false)?;
    super::text(
        node.get("fallback"),
        &field("fallback"),
        FALLBACK_CHARS,
        false,
    )?;
    match (node.get("source"), node.get("html")) {
        (None, None) => return Err(Invalid::at(&field("source"), "required")),
        (source_value, stored_value) => {
            if let Some(value) = source_value {
                source(value, &field("source"))?;
            }
            if let Some(value) = stored_value {
                stored(value, &field("html"))?;
            }
        }
    }
    if let Some(value) = node.get("design") {
        design(value, &field("design"))?;
    }
    if let Some(value) = node.get("poster") {
        poster(value, &field("poster"), budget)?;
    }
    if let Some(viewport) = node.get("viewport")
        && !viewport.as_str().is_some_and(super::valid_id)
    {
        return Err(Invalid::at(&field("viewport"), "expected a preset id"));
    }
    one_of(
        node.get("height"),
        &field("height"),
        &["xs", "sm", "md", "lg"],
        true,
    )
}

/// The node a `set` of `<pointer>` = `…/source` adds a source to: an
/// `html_app` node that has none yet.
pub(super) fn source_slot<'v>(
    document: &'v mut Value,
    pointer: &str,
) -> Option<&'v mut Map<String, Value>> {
    let parent = pointer.strip_suffix("/source")?;
    document
        .pointer_mut(parent)?
        .as_object_mut()
        .filter(|node| node.get("type").and_then(Value::as_str) == Some("html_app"))
}

/// The `html_app` root of a document, if it has one.
#[must_use]
pub fn html_root(document: &Value) -> Option<&Map<String, Value>> {
    document
        .get("root")
        .and_then(Value::as_object)
        .filter(|root| root.get("type").and_then(Value::as_str) == Some("html_app"))
}

/// The write-form source of an `html_app` root (validated before).
#[must_use]
pub fn html_source(document: &Value) -> Option<HtmlSource> {
    let source = html_root(document)?.get("source")?;
    if let (Some(staged), Some(sha256)) = (
        source.get("staged").and_then(Value::as_str),
        source.get("sha256").and_then(Value::as_str),
    ) {
        return Some(HtmlSource::Staged {
            staged: staged.to_owned(),
            sha256: sha256.to_owned(),
        });
    }
    source
        .get("html")
        .and_then(Value::as_str)
        .map(|html| HtmlSource::Inline(html.to_owned()))
}

/// What publishing a document learned about it, besides its bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HtmlCheck {
    /// Remote references (`http:`, `https:` or protocol-relative URLs in
    /// `src`, `href`, `srcset`, `poster`, `action`, `url(` and `@import`),
    /// which fail silently under the frame policy (§5 step 4).
    pub remote_refs: u64,
}

/// Rest of `text` after a run of HTML whitespace and comments.
fn skip_prologue(mut text: &str) -> Option<&str> {
    loop {
        text = text.trim_start_matches(['\t', '\n', '\x0c', '\r', ' ']);
        match text.strip_prefix("<!--") {
            Some(rest) => text = &rest[rest.find("-->")? + 3..],
            None => return Some(text),
        }
    }
}

fn starts_with_doctype(text: &str) -> bool {
    let Some(rest) = skip_prologue(text.strip_prefix('\u{feff}').unwrap_or(text)) else {
        return false;
    };
    let Some(head) = rest.get(..14) else {
        return false;
    };
    if !head.eq_ignore_ascii_case("<!doctype html") {
        return false;
    }
    rest[14..]
        .trim_start_matches(['\t', '\n', '\x0c', '\r', ' '])
        .starts_with('>')
}

/// Remote references of a document. A heuristic byte scan until the static
/// path's tokenizer (§3.3, step 4 of §12) replaces it; it only feeds
/// `warnings`, never a security decision.
#[must_use]
pub fn remote_references(text: &str) -> u64 {
    let lower = text.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut count = 0_u64;
    for marker in [
        "src=", "href=", "srcset=", "poster=", "action=", "url(", "@import",
    ] {
        let mut from = 0;
        while let Some(found) = lower[from..].find(marker) {
            let mut at = from + found + marker.len();
            while at < bytes.len()
                && matches!(bytes[at], b' ' | b'\t' | b'\n' | b'\r' | b'"' | b'\'')
            {
                at += 1;
            }
            let rest = &lower[at..];
            if rest.starts_with("http:") || rest.starts_with("https:") || rest.starts_with("//") {
                count += 1;
            }
            from = at.max(from + found + 1);
        }
    }
    count
}

/// The publish rules of a source document (§9.1): at most 4 MiB of UTF-8
/// without NUL that starts with `<!doctype html>` after an optional byte
/// order mark, whitespace and comments.
///
/// # Errors
/// The rule the document breaks, for the agent to repair.
pub fn check_document(bytes: &[u8]) -> Result<HtmlCheck, &'static str> {
    if bytes.is_empty() {
        return Err("the document is empty");
    }
    if bytes.len() > HTML_SOURCE_BYTES {
        return Err("larger than 4 MiB");
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "the document is not UTF-8")?;
    if text.contains('\0') {
        return Err("the document contains NUL");
    }
    if !starts_with_doctype(text) {
        return Err("the document must start with <!doctype html>");
    }
    Ok(HtmlCheck {
        remote_refs: remote_references(text),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::widgets::{apply_patch, validate};
    use serde_json::json;

    const STAGED: &str = "stg-0123456789abcdef0123456789abcdef";

    fn stored_doc() -> Value {
        json!({"schema":"cowboy.widget/1","title":"Prototype","root":{
            "type":"html_app","id":"proto","title":"Checkout","fallback":"A checkout prototype",
            "html":{"sha256":"a".repeat(64),"bytes":120,"version":1}}})
    }

    #[test]
    fn shared_vectors_hold() {
        let vectors: Value = serde_json::from_str(include_str!(
            "../../../../contracts/widget-html-vectors.json"
        ))
        .unwrap();
        for vector in vectors["documents"].as_array().unwrap() {
            let name = vector["name"].as_str().unwrap();
            let result = validate(&vector["document"]);
            match vector["rust"].as_str().unwrap() {
                "valid" => assert!(result.is_ok(), "{name}: {result:?}"),
                path => assert_eq!(result.map_err(|e| e.path).unwrap_err(), path, "{name}"),
            }
        }
        for vector in vectors["sources"].as_array().unwrap() {
            let name = vector["name"].as_str().unwrap();
            let html = vector["html"].as_str().unwrap();
            let result = check_document(html.as_bytes());
            match &vector["remote_refs"] {
                Value::Null => assert!(result.is_err(), "{name}"),
                refs => assert_eq!(
                    result.unwrap().remote_refs,
                    refs.as_u64().unwrap(),
                    "{name}"
                ),
            }
        }
    }

    #[test]
    fn the_node_is_the_root_and_the_only_app() {
        let mut nested = stored_doc();
        nested["root"] = json!({"type":"stack","children":[stored_doc()["root"].clone()]});
        assert_eq!(validate(&nested).unwrap_err().path, "root.children[0]");
        validate(&stored_doc()).unwrap();
        let mut both = stored_doc();
        both["root"]["source"] = json!({"staged":STAGED,"sha256":"a".repeat(64)});
        validate(&both).unwrap();
        let mut neither = stored_doc();
        neither["root"].as_object_mut().unwrap().remove("html");
        assert_eq!(validate(&neither).unwrap_err().path, "root.source");
    }

    #[test]
    fn sources_and_stored_forms_are_bounded() {
        let mut doc = stored_doc();
        // Worktree paths are gone: the agent uploads the bytes itself.
        doc["root"]["source"] = json!({ "path": "proto/index.html" });
        assert_eq!(validate(&doc).unwrap_err().path, "root.source.path");
        for bad in ["stg-1", "STG-0123456789abcdef0123456789abcdef", "../x.html"] {
            doc["root"]["source"] = json!({ "staged": bad, "sha256": "a".repeat(64) });
            assert_eq!(
                validate(&doc).unwrap_err().path,
                "root.source.staged",
                "{bad}"
            );
        }
        doc["root"]["source"] = json!({ "staged": STAGED });
        assert_eq!(validate(&doc).unwrap_err().path, "root.source.sha256");
        doc["root"]["source"] = json!({ "staged": STAGED, "sha256": "A".repeat(64) });
        assert_eq!(validate(&doc).unwrap_err().path, "root.source.sha256");
        doc["root"]["source"] = json!({ "staged": STAGED, "sha256": "a".repeat(64) });
        validate(&doc).unwrap();
        doc["root"]["source"] = json!({"staged":STAGED,"sha256":"a".repeat(64),"html":"x"});
        assert_eq!(validate(&doc).unwrap_err().path, "root.source");
        doc["root"]["source"] = json!({"html":"x","sha256":"a".repeat(64)});
        assert_eq!(validate(&doc).unwrap_err().path, "root.source");
        doc["root"]["source"] = json!({"html":"x".repeat(15 * 1024)});
        assert_eq!(validate(&doc).unwrap_err().path, "root.source.html");
        doc["root"]["source"] = json!({"html":"<!doctype html>"});
        validate(&doc).unwrap();
        doc["root"]["html"]["bytes"] = json!(HTML_SOURCE_BYTES + 1);
        assert_eq!(validate(&doc).unwrap_err().path, "root.html.bytes");
        doc["root"]["html"]["bytes"] = json!(1);
        doc["root"]["html"]["version"] = json!(0);
        assert_eq!(validate(&doc).unwrap_err().path, "root.html.version");
        doc["root"]["html"]["version"] = json!(2);
        doc["root"]["html"]["extra"] = json!(true);
        assert_eq!(validate(&doc).unwrap_err().path, "root.html.extra");
    }

    #[test]
    fn design_and_posters_take_their_two_forms() {
        let mut doc = stored_doc();
        doc["root"]["design"] = json!({"pack":"cowboy-app"});
        validate(&doc).unwrap();
        doc["root"]["design"] = json!({"provider":"meta-ux-design@1.0.0","pack":"cowboy-app",
            "version":"0.3.2","digest":format!("sha256:{}", "b".repeat(64)),
            "frame_css":{"sha256":"c".repeat(64),"bytes":2048}});
        validate(&doc).unwrap();
        doc["root"]["design"]["digest"] = json!("b".repeat(64));
        assert_eq!(validate(&doc).unwrap_err().path, "root.design.digest");
        doc["root"]["design"] = json!({"pack":"x","url":"https://example.com"});
        assert_eq!(validate(&doc).unwrap_err().path, "root.design.url");
        doc["root"].as_object_mut().unwrap().remove("design");
        doc["root"]["poster"] = json!({"kind":"event","seq":4});
        validate(&doc).unwrap();
        doc["root"]["poster"] =
            json!({"light":{"kind":"event","seq":4},"dark":{"kind":"event","seq":5}});
        validate(&doc).unwrap();
        assert_eq!(crate::widgets::image_sources(&doc).len(), 2);
        doc["root"]["poster"] = json!({"light":{"kind":"event","seq":4}});
        assert_eq!(validate(&doc).unwrap_err().path, "root.poster.dark");
    }

    #[test]
    fn a_patch_keeps_the_stored_form_and_may_add_a_source() {
        let patched = apply_patch(
            &stored_doc(),
            &[json!({"op":"set","path":"/root/source","value":{"staged":STAGED,"sha256":"b".repeat(64)}})],
        )
        .unwrap();
        assert_eq!(
            html_source(&patched),
            Some(HtmlSource::Staged {
                staged: STAGED.into(),
                sha256: "b".repeat(64)
            })
        );
        assert!(html_root(&patched).unwrap().contains_key("html"));
    }

    #[test]
    fn documents_need_a_leading_doctype() {
        check_document(b"<!DOCTYPE html><p>x").unwrap();
        check_document("\u{feff}  <!-- generated -->\n<!doctype HTML >".as_bytes()).unwrap();
        assert!(check_document(b"<html><!doctype html>").is_err());
        assert!(check_document(b"<!-- unterminated <!doctype html>").is_err());
        assert!(check_document(b"<!doctype html\0>").is_err());
        assert!(check_document(&[0xff, 0xfe]).is_err());
        assert!(check_document(b"").is_err());
        let large = format!("<!doctype html>{}", "x".repeat(HTML_SOURCE_BYTES));
        assert_eq!(check_document(large.as_bytes()), Err("larger than 4 MiB"));
        assert_eq!(
            remote_references(
                "<img src=\"https://x/a.png\"><a href='//cdn/x'>x</a><style>a{background:url( http://y)}</style>\
                 <img src=\"data:image/png;base64,AA\"><a href=\"#top\">"
            ),
            3
        );
    }
}
