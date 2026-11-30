//! Image sources on the widget write path (docs/widgets.md §5.4, §6.3). Before
//! a document is stored, every `artifact` source must name an existing
//! artifact, which is pinned against collection, and every `event` source is
//! rewritten to the `artifact` of that image block of this session's event.
//! The stored notice event then carries the artifact URL, which the artifact
//! collector already treats as a root for as long as the row exists.
use super::*;
use crate::widgets as rules;
use base64::Engine as _;

const EVENT_MIMES: &[&str] = &["image/png", "image/jpeg", "image/webp", "image/gif"];
/// Max forward distance (in event seqs) from a `tool_call` to its matching
/// `tool_call_update` carrying the completed image block.
const TOOL_SPAN_SCAN_LIMIT: usize = 256;
const TOOL_SPAN_PAGE_SIZE: usize = 64;
const TOOL_SPAN_SCAN_PAGES: usize = 16;

fn refusal(path: &str, message: &str) -> Value {
    json!({"schema":1,"state":"error","error":{"code":"invalid_widget","path":path,"message":message}})
}

/// The `index`-th image block of an event payload, as an artifact URL; an
/// inline block (live events keep their bytes) is stored first.
fn event_image(
    store: &cowboy::artifacts::ArtifactStore,
    payload: &Value,
    index: usize,
) -> Result<Option<String>, &'static str> {
    let mut blocks = Vec::new();
    collect_image_blocks(payload, &mut blocks);
    let Some(block) = blocks.get(index) else {
        return Ok(None);
    };
    if let Some(url) = block.get("url").and_then(Value::as_str) {
        let pinned = rules::artifact_name(url)
            .map(|name| store.pin(name))
            .transpose()
            .map_err(|_| "unavailable")?;
        return Ok(pinned.unwrap_or(false).then(|| url.to_owned()));
    }
    let inline = block
        .get("source")
        .filter(|source| source.get("data").is_some())
        .unwrap_or(block);
    let (Some(data), Some(mime)) = (
        inline.get("data").and_then(Value::as_str),
        inline
            .get("mimeType")
            .or_else(|| inline.get("media_type"))
            .and_then(Value::as_str)
            .or(Some("image/png")),
    ) else {
        return Ok(None);
    };
    if !EVENT_MIMES.contains(&mime)
        || data.len() > crate::managed_calls::media::MAX_IMAGE_BYTES.div_ceil(3) * 4
    {
        return Ok(None);
    }
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(data) else {
        return Ok(None);
    };
    store
        .put_pinned(&bytes, mime)
        .map(Some)
        .map_err(|_| "unavailable")
}

fn collect_image_blocks<'v>(value: &'v Value, out: &mut Vec<&'v Value>) {
    match value {
        Value::Object(map) => {
            if map.get("type").and_then(Value::as_str) == Some("image") {
                out.push(value);
                return;
            }
            for child in map.values() {
                collect_image_blocks(child, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_image_blocks(item, out);
            }
        }
        _ => {}
    }
}

/// The payload of this session's event at `seq`, from memory or storage.
async fn event_payload(
    hub: &crate::core::Hub,
    store: Option<&crate::store::Store>,
    meta: &SessionMeta,
    seq: u64,
) -> Result<Option<Value>, &'static str> {
    let Some(before) = seq.checked_add(1) else {
        return Ok(None);
    };
    let owner = meta.owner_user_id.clone();
    let visible = |session: &SessionMeta| !session.system && session.owner_user_id == owner;
    let mut events = hub
        .log_window(&meta.id, None, Some(before), 1, visible)
        .map(|(events, _)| events)
        .unwrap_or_default();
    events.retain(|event| event.seq == seq);
    if events.is_empty()
        && let Some(store) = store
    {
        events = store
            .history_page(&meta.id, before, 1)
            .await
            .map_err(|_| "unavailable")?
            .0;
        events.retain(|event| event.seq == seq);
    }
    events
        .into_iter()
        .next()
        .map(|event| serde_json::to_value(event.event).map_err(|_| "unavailable"))
        .transpose()
}

fn tool_call_id(payload: &Value) -> Option<&str> {
    let update = payload.get("update")?;
    match update.get("sessionUpdate").and_then(Value::as_str)? {
        "tool_call" | "tool_call_update" => update
            .get("toolCallId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty()),
        _ => None,
    }
}

/// Find image `index` in a later `tool_call_update` of the same tool call.
/// `session.events()` folds a tool call span into `{seq, to}` and agents
/// naturally cite `seq`; when the tool result landed on a later update (`to`),
/// resolve it from the newest matching update in this session.
async fn tool_span_image(
    hub: &crate::core::Hub,
    store: Option<&crate::store::Store>,
    meta: &SessionMeta,
    artifacts: &cowboy::artifacts::ArtifactStore,
    seq: u64,
    call_id: &str,
    index: usize,
) -> Result<Option<String>, &'static str> {
    let max_seq = seq.saturating_add(TOOL_SPAN_SCAN_LIMIT as u64);
    let owner = meta.owner_user_id.clone();
    let visible = |session: &SessionMeta| !session.system && session.owner_user_id == owner;
    if let Some((events, _)) =
        hub.log_window(&meta.id, Some(seq), None, TOOL_SPAN_SCAN_LIMIT, visible)
    {
        for envelope in events.into_iter().rev() {
            if envelope.seq <= seq || envelope.seq > max_seq {
                continue;
            }
            let payload = serde_json::to_value(envelope.event).map_err(|_| "unavailable")?;
            if tool_call_id(&payload) == Some(call_id)
                && let Some(url) = event_image(artifacts, &payload, index)?
            {
                return Ok(Some(url));
            }
        }
    }
    let Some(store) = store else {
        return Ok(None);
    };
    let mut cursor = max_seq.saturating_add(1);
    for _ in 0..TOOL_SPAN_SCAN_PAGES {
        let (page, next_before, _) = store
            .history_page(&meta.id, cursor, TOOL_SPAN_PAGE_SIZE)
            .await
            .map_err(|_| "unavailable")?;
        if page.is_empty() {
            break;
        }
        let oldest = page.first().map_or(0, |event| event.seq);
        for envelope in page.into_iter().rev() {
            if envelope.seq <= seq {
                return Ok(None);
            }
            if envelope.seq > max_seq {
                continue;
            }
            let payload = serde_json::to_value(envelope.event).map_err(|_| "unavailable")?;
            if tool_call_id(&payload) == Some(call_id)
                && let Some(url) = event_image(artifacts, &payload, index)?
            {
                return Ok(Some(url));
            }
        }
        if oldest <= seq.saturating_add(1) {
            break;
        }
        let Some(next) = next_before else {
            break;
        };
        if next >= cursor {
            break;
        }
        cursor = next;
    }
    Ok(None)
}

async fn resolve_event_image(
    hub: &crate::core::Hub,
    store: Option<&crate::store::Store>,
    meta: &SessionMeta,
    artifacts: &cowboy::artifacts::ArtifactStore,
    seq: u64,
    index: usize,
) -> Result<Option<String>, &'static str> {
    let Some(payload) = event_payload(hub, store, meta, seq).await? else {
        return Ok(None);
    };
    if let Some(url) = event_image(artifacts, &payload, index)? {
        return Ok(Some(url));
    }
    let Some(call_id) = tool_call_id(&payload) else {
        return Ok(None);
    };
    tool_span_image(hub, store, meta, artifacts, seq, call_id, index).await
}

/// Pixels of a resolved app image, decoded completely (docs/widget-apps.md
/// §6): `Err(message)` when it is not a still PNG within the app bounds.
fn app_image_pixels(
    store: &cowboy::artifacts::ArtifactStore,
    source: &Value,
) -> Result<u64, &'static str> {
    let bytes = match source["kind"].as_str() {
        Some("data") => base64::engine::general_purpose::STANDARD
            .decode(source["base64"].as_str().unwrap_or_default())
            .map_err(|_| "not a valid PNG")?,
        _ => {
            let name = source["url"]
                .as_str()
                .and_then(rules::artifact_name)
                .ok_or("apps take PNG artifacts only")?;
            if !name.ends_with(".png") {
                return Err("apps take PNG artifacts only");
            }
            let path = store.path(name).ok_or("no such artifact")?;
            let size = std::fs::metadata(&path)
                .map_err(|_| "no such artifact")?
                .len();
            if size > rules::APP_IMAGE_BYTES as u64 {
                return Err("larger than 1 MiB");
            }
            std::fs::read(path).map_err(|_| "no such artifact")?
        }
    };
    rules::app_png(&bytes)
}

/// Verify, pin and resolve every image source of `document` in place.
/// `Ok(Some(refusal))` names the first source that cannot be used. The
/// resolved document is validated again as a whole: an artifact URL is longer
/// than the `event` source it replaces, so a document within the size bound
/// before resolution can exceed it after, and what a write installs and
/// commits is exactly what was validated.
pub(super) async fn resolve(
    state: &AppState,
    meta: &SessionMeta,
    document: &mut Value,
) -> Result<Option<Value>, &'static str> {
    resolve_in(&state.hub, state.store.as_ref(), meta, document).await
}

async fn resolve_in(
    hub: &crate::core::Hub,
    durable: Option<&crate::store::Store>,
    meta: &SessionMeta,
    document: &mut Value,
) -> Result<Option<Value>, &'static str> {
    if let Some(refusal) = resolve_sources(hub, durable, meta, document).await? {
        return Ok(Some(refusal));
    }
    Ok(crate::widgets::validate(document).err().map(|error| {
        json!({"schema":1,"state":"error","error":{"code":"invalid_widget","path":error.path,"message":error.message}})
    }))
}

async fn resolve_sources(
    hub: &crate::core::Hub,
    durable: Option<&crate::store::Store>,
    meta: &SessionMeta,
    document: &mut Value,
) -> Result<Option<Value>, &'static str> {
    let store = durable.ok_or("unavailable")?.artifacts();
    let mut app_pixels = 0_u64;
    for rules::SourceAt {
        pointer,
        path,
        source,
        app,
    } in rules::image_sources(document)
    {
        let url = match source["kind"].as_str() {
            Some("artifact") => {
                let url = source["url"].as_str().unwrap_or_default();
                let name = rules::artifact_name(url).unwrap_or_default();
                if !store.pin(name).map_err(|_| "unavailable")? {
                    return Ok(Some(refusal(&format!("{path}.url"), "no such artifact")));
                }
                if app {
                    match app_image_pixels(&store, &source) {
                        Ok(pixels) => app_pixels += pixels,
                        Err(message) => return Ok(Some(refusal(&path, message))),
                    }
                }
                continue;
            }
            Some("event") => {
                let seq = source["seq"].as_u64().unwrap_or(u64::MAX);
                let index = source["index"].as_u64().unwrap_or(0);
                let image = resolve_event_image(
                    hub,
                    durable,
                    meta,
                    &store,
                    seq,
                    usize::try_from(index).unwrap_or(usize::MAX),
                )
                .await?;
                let Some(url) = image else {
                    return Ok(Some(refusal(
                        &path,
                        &format!("event {seq} of this session has no image {index}"),
                    )));
                };
                url
            }
            _ => {
                if app {
                    match app_image_pixels(&store, &source) {
                        Ok(pixels) => app_pixels += pixels,
                        Err(message) => return Ok(Some(refusal(&path, message))),
                    }
                }
                continue;
            }
        };
        if app {
            match app_image_pixels(&store, &json!({"kind":"artifact","url":url})) {
                Ok(pixels) => app_pixels += pixels,
                Err(message) => return Ok(Some(refusal(&path, message))),
            }
        }
        if let Some(slot) = document.pointer_mut(&pointer) {
            *slot = json!({"kind":"artifact","url":url});
        }
    }
    if app_pixels > rules::APP_PIXELS {
        return Ok(Some(refusal(
            "root",
            "an app's images decode to more than 16 megapixels together",
        )));
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_images_resolve_to_pinned_artifacts() {
        let root =
            std::env::temp_dir().join(format!("cowboy-widget-images-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let store = cowboy::artifacts::ArtifactStore::new(root.clone()).unwrap();
        let stored = store.put_bytes(b"first", "image/png").unwrap();
        let inline = base64::engine::general_purpose::STANDARD.encode(b"second");
        let payload = json!({"update":{"sessionUpdate":"tool_call_update","content":[
            {"type":"content","content":{"type":"image","url":stored,"mimeType":"image/png"}},
            {"type":"content","content":{"type":"image","data":inline,"mimeType":"image/jpeg"}},
            {"type":"content","content":{"type":"image","data":"AAAA","mimeType":"text/html"}}]}});
        assert_eq!(
            event_image(&store, &payload, 0).unwrap(),
            Some(stored.clone())
        );
        let second = event_image(&store, &payload, 1).unwrap().unwrap();
        assert!(second.ends_with(".jpg"));
        assert!(
            root.join(second.trim_start_matches("/api/artifacts/"))
                .is_file()
        );
        assert_eq!(
            event_image(&store, &payload, 2).unwrap(),
            None,
            "not an image type"
        );
        assert_eq!(
            event_image(&store, &payload, 3).unwrap(),
            None,
            "no such block"
        );
        std::fs::remove_file(root.join(stored.trim_start_matches("/api/artifacts/"))).unwrap();
        assert_eq!(
            event_image(&store, &payload, 0).unwrap(),
            None,
            "a vanished artifact"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn tool_call_seq_resolves_image_from_completed_tool_update_in_memory_and_store() {
        use crate::core::{Event, Hub, SessionOrigin, SessionRegistration};
        let dir = tempfile::tempdir().unwrap();
        let store = crate::store::Store::connect("sqlite::memory:", dir.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        let artifacts = store.artifacts();
        let decoy = artifacts.put_bytes(b"decoy", "image/png").unwrap();
        let target = artifacts.put_bytes(b"target", "image/png").unwrap();

        let hub = Hub::new();
        hub.create_session(SessionRegistration {
            id: "s-img".into(),
            provider: "codex".into(),
            provider_version: String::new(),
            provider_generation_digest: String::new(),
            provider_account_id: crate::provider_account::ProviderAccountId::default(),
            provider_auth_generation: None,
            provider_behavior: None,
            machine_id: "hawk".into(),
            workspace_id: None,
            workspace_name: None,
            workspace_source_path: None,
            execution_binding: None,
            cwd: "/tmp".into(),
            title: "t".into(),
            origin: SessionOrigin::Web,
            system: false,
            owner_user_id: None,
            owner_username: None,
        });
        let meta = hub.session_info("s-img").unwrap().meta;
        store.insert_session(&meta).await.unwrap();

        use crate::core::Envelope;
        let raw_events = [
            Event::Update {
                update: json!({"sessionUpdate":"tool_call","toolCallId":"call_1","title":"Read img","status":"pending"}),
            },
            Event::Update {
                update: json!({"sessionUpdate":"tool_call_update","toolCallId":"call_other","status":"completed","content":[{"type":"content","content":{"type":"image","url":decoy,"mimeType":"image/png"}}]}),
            },
            Event::Update {
                update: json!({"sessionUpdate":"tool_call_update","toolCallId":"call_1","status":"in_progress"}),
            },
            Event::Update {
                update: json!({"sessionUpdate":"tool_call_update","toolCallId":"call_1","status":"completed","content":[{"type":"content","content":{"type":"image","url":target,"mimeType":"image/png"}}]}),
            },
        ];
        // Persist unreduced raw sequence (as AppendEvent writes to SQLite) at seq 10..=13.
        let persisted: Vec<Envelope> = raw_events
            .iter()
            .cloned()
            .enumerate()
            .map(|(offset, event)| Envelope {
                session_id: "s-img".into(),
                seq: 10 + offset as u64,
                event,
                cmid: None,
            })
            .collect();
        store
            .upsert_event_batch(
                &persisted,
                &std::collections::HashMap::from([("s-img".to_owned(), 14)]),
            )
            .await
            .unwrap();

        // 1. Durable store fallback (hot log empty): citing start seq 10 resolves target from seq 13,
        //    skipping decoy image belonging to `call_other` at seq 11.
        let cold_hub = Hub::new();
        let from_store = resolve_event_image(&cold_hub, Some(&store), &meta, &artifacts, 10, 0)
            .await
            .unwrap();
        assert_eq!(from_store.as_deref(), Some(target.as_str()));

        // Direct completion seq 13 still resolves directly.
        let from_done = resolve_event_image(&cold_hub, Some(&store), &meta, &artifacts, 13, 0)
            .await
            .unwrap();
        assert_eq!(from_done.as_deref(), Some(target.as_str()));

        // Out-of-range index stays None.
        assert_eq!(
            resolve_event_image(&cold_hub, Some(&store), &meta, &artifacts, 10, 1)
                .await
                .unwrap(),
            None
        );

        // 2. Live Hub hot log (after history_reducer collapses updates): citing the starting seq
        //    also resolves the completed image cleanly.
        for event in raw_events {
            hub.push("s-img", event);
        }
        let (hot, _) = hub.log_window("s-img", None, None, 10, |_| true).unwrap();
        let hot_start = hot[0].seq;
        let from_mem = resolve_event_image(&hub, None, &meta, &artifacts, hot_start, 0)
            .await
            .unwrap();
        assert_eq!(from_mem.as_deref(), Some(target.as_str()));

        // A document within the size bound before resolution that the
        // longer artifact URLs push past it is refused as a whole.
        let document = |filler: usize| {
            let images: Vec<Value> = (0..24)
                .map(|_| json!({"alt":"a","src":{"kind":"event","seq":hot_start}}))
                .collect();
            let mut children = vec![json!({"type":"gallery","images":images})];
            children.extend((0..4).map(|part| {
                json!({"type":"text","text":"x".repeat(filler.saturating_sub(part * 8000).min(8000))})
            }));
            json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"stack","children":children}})
        };
        let mut filler = 0;
        while crate::widgets::validate(&document(filler + 64)).is_ok() {
            filler += 64;
        }
        let mut near = document(filler);
        assert!(crate::widgets::validate(&near).is_ok());
        let refusal = resolve_in(&hub, Some(&store), &meta, &mut near)
            .await
            .unwrap()
            .expect("the resolved document is too large");
        assert_eq!(refusal["error"]["code"], "invalid_widget");
        let mut small = document(0);
        assert_eq!(
            resolve_in(&hub, Some(&store), &meta, &mut small)
                .await
                .unwrap(),
            None
        );
        assert_eq!(
            small["root"]["children"][0]["images"][0]["src"]["kind"],
            "artifact"
        );
    }
}
