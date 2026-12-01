//! Widget decisions (docs/widgets.md §8, as revised: a decision is an ordinary
//! user prompt). The Controller composes the message from what the person
//! saw — the widget handle, title and revision, the button label or the
//! question and the chosen option labels — so the page cannot put words in the
//! person's mouth. Inputs that share a `group` (or a lone input) take one
//! decision; they stay inert until a later revision changes the decided
//! input's labels or options, which asks again.
use serde_json::{Map, Value, json};
use sha2::{Digest as _, Sha256};

/// Options a multiple choice may submit when it sets no `max_selected`.
const MAX_SELECTED: u64 = 12;

/// A decision ready to be sent and recorded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decision {
    pub node_id: String,
    pub group_key: String,
    pub signature: String,
    pub labels: Vec<String>,
    pub message: String,
}

/// Why a tap cannot become a decision.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    pub code: &'static str,
    pub message: String,
}

fn refuse(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal {
        code,
        message: message.into(),
    }
}

/// One input of the rendered tree and the implicit group of its card.
struct Input<'v> {
    node: &'v Map<String, Value>,
    card: Option<&'v str>,
}

/// The inputs a person can see, in document order. Only rendered edges are
/// followed (`children`, and a card's `actions`), so a node hidden in an
/// ignored property can neither be addressed nor shadow a visible one.
fn inputs(node: &Value) -> Vec<Input<'_>> {
    fn walk<'v>(node: &'v Value, card: Option<&'v str>, out: &mut Vec<Input<'v>>) {
        let Some(map) = node.as_object() else { return };
        if matches!(
            map.get("type").and_then(Value::as_str),
            Some("button" | "choice")
        ) && map.get("id").and_then(Value::as_str).is_some()
        {
            out.push(Input { node: map, card });
        }
        let id = map.get("id").and_then(Value::as_str);
        for (key, items) in super::node_edges(map) {
            for child in items {
                walk(child, if key == "actions" { id } else { None }, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(node, None, &mut out);
    out
}

fn find<'v>(root: &'v Value, id: &str) -> Option<Input<'v>> {
    inputs(root)
        .into_iter()
        .find(|input| input.node.get("id").and_then(Value::as_str) == Some(id))
}

fn text<'v>(node: &'v Map<String, Value>, key: &str) -> &'v str {
    node.get(key).and_then(Value::as_str).unwrap_or_default()
}

/// Explicit `group` first; card actions without one share their card.
fn group_key(input: &Input<'_>) -> String {
    match (input.node.get("group").and_then(Value::as_str), input.card) {
        (Some(group), _) => format!("group:{group}"),
        (None, Some(card)) => format!("card:{card}"),
        (None, None) => format!("node:{}", text(input.node, "id")),
    }
}

/// Digest of what the person reads and chooses from on this input.
fn signature(node: &Map<String, Value>) -> String {
    let options: Vec<Value> = node
        .get("options")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|option| json!([option.get("value"), option.get("label")]))
        .collect();
    let seen = json!([
        node.get("type"),
        node.get("label"),
        node.get("action").and_then(|action| action.get("kind")),
        options,
        node.get("multiple"),
        node.get("max_selected"),
    ]);
    let digest = Sha256::digest(seen.to_string().as_bytes());
    format!("{digest:x}")[..32].to_owned()
}

fn max_selected(node: &Map<String, Value>) -> u64 {
    if node.get("multiple").and_then(Value::as_bool) == Some(true) {
        node.get("max_selected")
            .and_then(Value::as_u64)
            .unwrap_or(MAX_SELECTED)
    } else {
        1
    }
}

/// The decision a tap on `node_id` makes with the option `values` selected.
pub fn decide(
    document: &Value,
    handle: &str,
    revision: i64,
    node_id: &str,
    values: &[String],
) -> Result<Decision, Refusal> {
    let input = find(&document["root"], node_id)
        .ok_or_else(|| refuse("unknown_input", "this widget has no such input"))?;
    let node = input.node;
    let labels = match text(node, "type") {
        "button" => {
            if node
                .get("action")
                .and_then(|action| action.get("kind"))
                .and_then(Value::as_str)
                != Some("prompt")
            {
                return Err(refuse(
                    "not_a_decision",
                    "this button does not send a message",
                ));
            }
            if node.get("disabled").and_then(Value::as_bool) == Some(true) {
                return Err(refuse("disabled", "this button is disabled"));
            }
            if !values.is_empty() {
                return Err(refuse("invalid_selection", "a button takes no options"));
            }
            vec![text(node, "label").to_owned()]
        }
        _ => {
            let options = node
                .get("options")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or_default();
            let mut seen = std::collections::HashSet::new();
            if values.is_empty()
                || values.len() as u64 > max_selected(node)
                || !values.iter().all(|value| seen.insert(value.as_str()))
            {
                return Err(refuse(
                    "invalid_selection",
                    format!("choose 1 to {} different options", max_selected(node)),
                ));
            }
            // Option order, not tap order: the same selection reads the same.
            let labels: Vec<String> = options
                .iter()
                .filter(|option| {
                    option
                        .get("value")
                        .and_then(Value::as_str)
                        .is_some_and(|value| seen.contains(value))
                })
                .filter_map(|option| option.get("label").and_then(Value::as_str))
                .map(str::to_owned)
                .collect();
            if labels.len() != values.len() {
                return Err(refuse("invalid_selection", "an option is not offered"));
            }
            labels
        }
    };
    let title = document
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let message = if text(node, "type") == "button" {
        format!(
            "Widget #{handle} “{title}” (revision {revision}): {}",
            labels[0]
        )
    } else {
        format!(
            "Widget #{handle} “{title}” (revision {revision}), {}: {}",
            text(node, "label"),
            labels.join("; ")
        )
    };
    Ok(Decision {
        node_id: node_id.to_owned(),
        group_key: group_key(&input),
        signature: signature(node),
        labels,
        message,
    })
}

/// A recorded decision, as far as deciding inertness needs it.
pub struct Decided<'a> {
    pub node_id: &'a str,
    pub group_key: &'a str,
    pub signature: &'a str,
    pub labels: &'a [String],
    pub created_at_ms: i64,
}

/// The inputs of `document` that are already decided, with the decision that
/// settled their group: `{node_id: {labels, chosen, atMs}}`. A decision
/// counts while its input still exists unchanged; `decided` is newest first.
#[must_use]
pub fn decided_inputs(document: &Value, decided: &[Decided<'_>]) -> Map<String, Value> {
    let inputs = inputs(&document["root"]);
    let mut out = Map::new();
    for input in &inputs {
        let key = group_key(input);
        if let Some(record) = decided
            .iter()
            .filter(|record| live(&inputs, record))
            .find(|record| record.group_key == key)
        {
            let id = text(input.node, "id");
            out.insert(
                id.to_owned(),
                json!({
                    "labels": record.labels,
                    "chosen": record.node_id == id,
                    "atMs": record.created_at_ms,
                }),
            );
        }
    }
    out
}

/// A decision counts while its input still exists unchanged, in its group.
fn live(inputs: &[Input<'_>], record: &Decided<'_>) -> bool {
    inputs.iter().any(|input| {
        text(input.node, "id") == record.node_id
            && group_key(input) == record.group_key
            && signature(input.node) == record.signature
    })
}

/// Whether a recorded decision still settles an input of `document`; an
/// update that changes the decided input retires it for good.
#[must_use]
pub fn still_live(document: &Value, record: &Decided<'_>) -> bool {
    live(&inputs(&document["root"]), record)
}

/// The prompt id of a decision: the same tap retried is the same prompt.
#[must_use]
pub fn decision_cmid(
    session_id: &str,
    widget_id: &str,
    revision: i64,
    decision: &Decision,
) -> String {
    let seen = json!([
        session_id,
        widget_id,
        revision,
        decision.node_id,
        decision.labels
    ]);
    let digest = Sha256::digest(seen.to_string().as_bytes());
    format!("widget-{}", &format!("{digest:x}")[..32])
}

/// Bounds of a message an app asks to send (docs/widget-apps.md §7).
const APP_MESSAGE_CHARS: usize = 2000;
const APP_MESSAGE_BYTES: usize = 8 * 1024;

/// A message an app asked to send, checked against the widget it lives in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppMessage {
    pub group_key: String,
    /// The SHA-256 of the app's code: a send from an out-of-date runtime is
    /// refused (the person can still copy it into their composer).
    pub signature: String,
}

/// Checks that `node_id` is a rendered app whose code hashes to
/// `code_sha256`, and that `text` is a plain message the person can read
/// exactly as it will be sent: bounded, no control characters except
/// newline and tab, no bidi or invisible format characters.
pub fn app_message(
    document: &Value,
    node_id: &str,
    code_sha256: &str,
    text: &str,
) -> Result<AppMessage, Refusal> {
    let app = app_node(&document["root"], node_id)
        .ok_or_else(|| refuse("unknown_app", "this widget has no such app"))?;
    let digest = app_code_digest(app);
    if digest != code_sha256 {
        return Err(refuse("app_updated", "the agent updated this app"));
    }
    if text.trim().is_empty()
        || text.chars().count() > APP_MESSAGE_CHARS
        || text.len() > APP_MESSAGE_BYTES
    {
        return Err(refuse(
            "invalid_message",
            "a message is 1 to 2,000 characters",
        ));
    }
    if text
        .chars()
        .any(|c| (c.is_control() && c != '\n' && c != '\t') || super::format_char(c))
    {
        return Err(refuse(
            "invalid_message",
            "the message contains invisible or control characters",
        ));
    }
    Ok(AppMessage {
        group_key: format!("app:{node_id}"),
        signature: digest,
    })
}

/// The code identity a send must carry. An `app` keeps the plain hex digest
/// of its code (existing sends and outbox retries stay valid); a `dom_app`
/// carries `dom_app:<hex>`, a format no plain digest can equal, so the same
/// code changing kind refuses as `app_updated`. (Hashing a prefixed text would
/// not separate them: any text can be an `app`'s code.) An `html_app` carries
/// `html_app:<version>:<sha256>` of its stored version: the monotonic version
/// number as well as the digest, because restoring older bytes makes a new
/// version with an old digest, and a send composed on the old version must
/// still refuse.
#[must_use]
pub fn app_code_digest(app: &Map<String, Value>) -> String {
    if app.get("type").and_then(Value::as_str) == Some("mcp_app") {
        // A signed view is identified by the digest of its signed bytes.
        let view = app
            .get("sha256")
            .and_then(Value::as_str)
            .unwrap_or_default();
        return format!("mcp_app:{view}");
    }
    if app.get("type").and_then(Value::as_str) == Some("html_app") {
        // A document is identified by its version and the digest of that
        // version's bytes (docs/widget-html.md §9.1): a send composed on any
        // other version refuses as `app_updated`, even one with equal bytes.
        let html = app.get("html");
        let version = html
            .and_then(|html| html.get("version"))
            .and_then(Value::as_i64)
            .unwrap_or_default();
        let sha256 = html
            .and_then(|html| html.get("sha256"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        return format!("html_app:{version}:{sha256}");
    }
    let code = app.get("code").and_then(Value::as_str).unwrap_or_default();
    let digest = format!("{:x}", Sha256::digest(code.as_bytes()));
    if app.get("type").and_then(Value::as_str) == Some("dom_app") {
        format!("dom_app:{digest}")
    } else {
        digest
    }
}

/// Whether `node_id` names the document's `html_app` (docs/widget-html.md
/// §9.1): its sends are refused while the Service setting
/// `widgets.html_apps` is off.
#[must_use]
pub fn is_html_app(document: &Value, node_id: &str) -> bool {
    app_node(&document["root"], node_id)
        .is_some_and(|app| app.get("type").and_then(Value::as_str) == Some("html_app"))
}

fn app_node<'v>(node: &'v Value, id: &str) -> Option<&'v Map<String, Value>> {
    let map = node.as_object()?;
    if matches!(
        map.get("type").and_then(Value::as_str),
        Some("app" | "dom_app" | "mcp_app" | "html_app")
    ) && map.get("id").and_then(Value::as_str) == Some(id)
    {
        return Some(map);
    }
    super::node_edges(map).find_map(|(_, items)| items.iter().find_map(|child| app_node(child, id)))
}

/// What an `mcp_app` node names: its binding, view URI and the digest of the
/// signed view bytes it was published for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpAppRef {
    pub binding: String,
    pub uri: String,
    pub sha256: String,
}

/// The `mcp_app` node `node_id`, if it is one: its runs and messages need a
/// live lease of exactly that widget, view and signed digest.
#[must_use]
pub fn mcp_app_ref(document: &Value, node_id: &str) -> Option<McpAppRef> {
    let app = app_node(&document["root"], node_id)?;
    if app.get("type").and_then(Value::as_str) != Some("mcp_app") {
        return None;
    }
    let field = |name: &str| app.get(name).and_then(Value::as_str).map(str::to_owned);
    Some(McpAppRef {
        binding: field("binding")?,
        uri: field("uri")?,
        sha256: field("sha256")?,
    })
}

/// The prompt id of one confirmation: one occurrence is one message.
#[must_use]
pub fn app_message_cmid(
    session_id: &str,
    widget_id: &str,
    node_id: &str,
    code_sha256: &str,
    occurrence: &str,
) -> String {
    let seen = json!([session_id, widget_id, node_id, code_sha256, occurrence]);
    let digest = Sha256::digest(seen.to_string().as_bytes());
    format!("widget-app-{}", &format!("{digest:x}")[..32])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn document() -> Value {
        json!({"schema":"cowboy.widget/1","title":"Cleanup","root":{"type":"stack","children":[
            {"type":"choice","id":"cache","label":"Which cache may be removed?","multiple":true,
             "options":[{"value":"cargo","label":"Cargo target"},{"value":"logs","label":"Old logs"}]},
            {"type":"button","id":"yes","label":"Approve","action":{"kind":"prompt"},"group":"go"},
            {"type":"button","id":"no","label":"Reject","action":{"kind":"prompt"},"group":"go"},
            {"type":"button","id":"copy","label":"Copy","action":{"kind":"copy","text":"x"}}]}})
    }

    #[test]
    fn decisions_compose_from_visible_labels_in_option_order() {
        let doc = document();
        let choice = decide(&doc, "w4", 2, "cache", &["logs".into(), "cargo".into()]).unwrap();
        assert_eq!(
            choice.message,
            "Widget #w4 “Cleanup” (revision 2), Which cache may be removed?: Cargo target; Old logs"
        );
        assert_eq!(choice.group_key, "node:cache");
        let yes = decide(&doc, "w4", 2, "yes", &[]).unwrap();
        assert_eq!(yes.message, "Widget #w4 “Cleanup” (revision 2): Approve");
        assert_eq!(yes.group_key, "group:go");
        for (node, values, code) in [
            ("copy", vec![], "not_a_decision"),
            ("missing", vec![], "unknown_input"),
            ("cache", vec![], "invalid_selection"),
            ("cache", vec!["rm -rf".to_owned()], "invalid_selection"),
            (
                "cache",
                vec!["logs".to_owned(), "logs".to_owned()],
                "invalid_selection",
            ),
            ("yes", vec!["cargo".to_owned()], "invalid_selection"),
        ] {
            assert_eq!(
                decide(&doc, "w4", 2, node, &values).unwrap_err().code,
                code,
                "{node}"
            );
        }
        assert_eq!(
            decision_cmid("s", "w", 2, &choice),
            decision_cmid(
                "s",
                "w",
                2,
                &decide(&doc, "w4", 2, "cache", &["cargo".into(), "logs".into()]).unwrap()
            ),
            "the same selection is the same prompt"
        );
    }

    #[test]
    fn dom_app_messages_are_bound_to_their_node_type() {
        let code = "export default 1";
        let dom = json!({"title":"T","root":{"type":"dom_app","id":"d","title":"D","fallback":"f","code":code}});
        let plain = format!("{:x}", Sha256::digest(code.as_bytes()));
        let typed = format!("dom_app:{plain}");
        assert!(app_message(&dom, "d", &typed, "hi").is_ok());
        assert_eq!(
            app_message(&dom, "d", &plain, "hi").unwrap_err().code,
            "app_updated",
            "the same code as a components app is another app"
        );
        let app = json!({"title":"T","root":{"type":"app","id":"d","title":"D","fallback":"f",
            "code":format!("dom_app\n{code}")}});
        assert_eq!(
            app_message(&app, "d", &typed, "hi").unwrap_err().code,
            "app_updated",
            "no app code can carry a dom_app identity"
        );
    }

    #[test]
    fn html_app_messages_are_bound_to_the_stored_version() {
        let v1 = "a".repeat(64);
        let versioned = |sha: &str, version: i64| {
            json!({"title":"T","root":{"type":"html_app","id":"proto","title":"P","fallback":"f",
                "html":{"sha256":sha,"bytes":10,"version":version}}})
        };
        let doc = |sha: &str| versioned(sha, 1);
        let identity = format!("html_app:1:{v1}");
        assert!(app_message(&doc(&v1), "proto", &identity, "hi").is_ok());
        // Restoring v1's bytes as v3 gives a new identity: a send composed
        // on v1 refuses although the digests are equal.
        assert_eq!(
            app_message(&versioned(&v1, 3), "proto", &identity, "hi")
                .unwrap_err()
                .code,
            "app_updated"
        );
        assert!(
            app_message(
                &versioned(&v1, 3),
                "proto",
                &format!("html_app:3:{v1}"),
                "hi"
            )
            .is_ok()
        );
        assert_eq!(
            app_message(&doc(&v1), "proto", &format!("html_app:{v1}"), "hi")
                .unwrap_err()
                .code,
            "app_updated",
            "the digest alone no longer names a version"
        );
        assert_eq!(
            app_message(&doc(&"b".repeat(64)), "proto", &identity, "hi")
                .unwrap_err()
                .code,
            "app_updated",
            "a send composed on an earlier version"
        );
        assert_eq!(
            app_message(&doc(&v1), "proto", &v1, "hi").unwrap_err().code,
            "app_updated",
            "a plain digest never names an HTML document"
        );
        assert_eq!(
            app_message(&doc(&v1), "proto", &format!("dom_app:{v1}"), "hi")
                .unwrap_err()
                .code,
            "app_updated"
        );
    }

    #[test]
    fn a_signed_view_sends_under_its_view_digest_and_names_its_scope() {
        let view = "a".repeat(64);
        let doc = json!({"title":"T","root":{"type":"mcp_app","id":"view","title":"V",
            "fallback":"f","binding":"suger","tool":"suger_status","uri":"ui://suger/status",
            "sha256":view,"epoch":"e".repeat(32),"input":"{}","result":null}});
        let identity = format!("mcp_app:{view}");
        assert!(app_message(&doc, "view", &identity, "hi").is_ok());
        assert_eq!(
            app_message(&doc, "view", &view, "hi").unwrap_err().code,
            "app_updated",
            "a plain digest never names a signed view"
        );
        assert_eq!(
            mcp_app_ref(&doc, "view"),
            Some(McpAppRef {
                binding: "suger".into(),
                uri: "ui://suger/status".into(),
                sha256: view.clone(),
            })
        );
        let app = json!({"title":"T","root":{"type":"app","id":"dash","title":"D",
            "fallback":"f","code":"x"}});
        assert_eq!(mcp_app_ref(&app, "dash"), None);
    }

    #[test]
    fn app_messages_are_bound_to_current_code_and_plain_text() {
        let doc = json!({"title":"T","root":{"type":"stack","children":[
            {"type":"app","id":"dash","title":"D","fallback":"f","code":"export default 1"}]}});
        let sha = format!("{:x}", Sha256::digest(b"export default 1"));
        let ok = app_message(&doc, "dash", &sha, "Please clean the cache\nthanks").unwrap();
        assert_eq!(ok.group_key, "app:dash");
        assert_eq!(
            app_message(&doc, "dash", "stale", "hi").unwrap_err().code,
            "app_updated"
        );
        assert_eq!(
            app_message(&doc, "nope", &sha, "hi").unwrap_err().code,
            "unknown_app"
        );
        for bad in ["", "evil \u{202E}txt", "bell\u{7}", &"x".repeat(2001)] {
            assert_eq!(
                app_message(&doc, "dash", &sha, bad).unwrap_err().code,
                "invalid_message",
                "{bad:?}"
            );
        }
        assert_ne!(
            app_message_cmid("s", "w", "dash", &sha, "o1"),
            app_message_cmid("s", "w", "dash", &sha, "o2"),
            "two confirmations are two messages"
        );
    }

    #[test]
    fn only_rendered_inputs_count_and_card_actions_share_a_group() {
        let doc = json!({"title":"T","root":{"type":"card","id":"plan","children":[],
            "hidden":{"type":"button","id":"ok","label":"\u{202E}evil","action":{"kind":"prompt"}},
            "actions":[{"type":"button","id":"ok","label":"Approve","action":{"kind":"prompt"}},
                       {"type":"button","id":"no","label":"Reject","action":{"kind":"prompt"}}]}});
        let ok = decide(&doc, "w1", 1, "ok", &[]).unwrap();
        assert_eq!(ok.message, "Widget #w1 “T” (revision 1): Approve");
        assert_eq!(ok.group_key, "card:plan");
        let record = Decided {
            node_id: &ok.node_id,
            group_key: &ok.group_key,
            signature: &ok.signature,
            labels: &ok.labels,
            created_at_ms: 1,
        };
        assert_eq!(decided_inputs(&doc, &[record])["no"]["chosen"], false);
        let mut only_hidden = doc.clone();
        only_hidden["root"]["actions"] = json!([]);
        assert_eq!(
            decide(&only_hidden, "w1", 1, "ok", &[]).unwrap_err().code,
            "unknown_input"
        );
    }

    #[test]
    fn a_group_stays_decided_until_the_decided_input_changes() {
        let mut doc = document();
        let yes = decide(&doc, "w4", 2, "yes", &[]).unwrap();
        let record = Decided {
            node_id: &yes.node_id,
            group_key: &yes.group_key,
            signature: &yes.signature,
            labels: &yes.labels,
            created_at_ms: 9,
        };
        let inert = decided_inputs(&doc, std::slice::from_ref(&record));
        assert_eq!(inert["yes"]["chosen"], true);
        assert_eq!(inert["no"]["chosen"], false);
        assert!(!inert.contains_key("cache"));
        // Moving the decided button out of its group asks again (F5).
        doc["root"]["children"][1]["group"] = json!("other");
        assert!(decided_inputs(&doc, std::slice::from_ref(&record)).is_empty());
        doc["root"]["children"][1]["group"] = json!("go");
        doc["root"]["children"][1]["label"] = json!("Approve again");
        assert!(decided_inputs(&doc, &[record]).is_empty());
    }
}
