//! Image sources on the widget write path (docs/widgets.md §5.4, §6.3). Before
//! a document is stored, every `artifact` source must name an existing
//! artifact, which is pinned against collection, and every `event` source is
//! rewritten to the `artifact` of that image block of this session's event.
//! An event image whose bytes are inline (live events keep them) is only
//! prepared here: its URL is computed from its digest and its bytes are held
//! in [`ImageInstalls`], which the store write runs inside its transaction
//! after every predicate passed (docs/widget-html.md §12.2), so a refused
//! widget never writes an artifact. The stored notice event then carries the
//! artifact URL, which the artifact collector already treats as a root for
//! as long as the row exists.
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

/// An event image resolved to its artifact URL; `bytes` holds an inline
/// block's content and MIME type, to be installed with the write.
pub(super) struct ResolvedImage {
    url: String,
    bytes: Option<(Vec<u8>, String)>,
}

/// Decoded bytes the images one widget write prepares may hold together.
/// A validated document holds at most 24 images, each up to the event image
/// limit; this bounds what preparation keeps in memory before the write.
pub(super) const PREPARED_IMAGE_BYTES: usize = 32 * 1024 * 1024;

/// Images a widget write installs inside its transaction, once every
/// predicate passed (`WriteExtras::before_commit`). Each distinct image is
/// held once however often the document names it.
pub(super) struct ImageInstalls {
    artifacts: cowboy::artifacts::ArtifactStore,
    pending: Vec<(Vec<u8>, String)>,
    urls: std::collections::HashSet<String>,
    bytes: usize,
}

impl ImageInstalls {
    fn new(artifacts: cowboy::artifacts::ArtifactStore) -> Self {
        Self {
            artifacts,
            pending: Vec::new(),
            urls: std::collections::HashSet::new(),
            bytes: 0,
        }
    }

    /// Hold `bytes` for `url` unless already held; `false` when the batch
    /// would exceed [`PREPARED_IMAGE_BYTES`].
    fn hold(&mut self, url: &str, bytes: (Vec<u8>, String)) -> bool {
        if self.urls.contains(url) {
            return true;
        }
        let total = self.bytes.saturating_add(bytes.0.len());
        if total > PREPARED_IMAGE_BYTES {
            return false;
        }
        self.bytes = total;
        self.urls.insert(url.to_owned());
        self.pending.push(bytes);
        true
    }

    /// Store every prepared image, pinned against collection, or none: a
    /// failure withdraws what this install created and the write rolls
    /// back. Installing again is a no-op.
    pub(super) fn install(&mut self) -> anyhow::Result<()> {
        let pending = std::mem::take(&mut self.pending);
        self.artifacts.put_pinned_batch(&pending)
    }

    #[cfg(test)]
    pub(super) fn pending(&self) -> usize {
        self.pending.len()
    }
}

/// The `index`-th image block of an event payload, as an artifact URL; an
/// inline block (live events keep their bytes) is prepared, not stored.
fn event_image(
    store: &cowboy::artifacts::ArtifactStore,
    payload: &Value,
    index: usize,
) -> Result<Option<ResolvedImage>, &'static str> {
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
        return Ok(pinned.unwrap_or(false).then(|| ResolvedImage {
            url: url.to_owned(),
            bytes: None,
        }));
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
    Ok(Some(ResolvedImage {
        url: cowboy::artifacts::ArtifactStore::url_for(&bytes, mime),
        bytes: Some((bytes, mime.to_owned())),
    }))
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
) -> Result<Option<ResolvedImage>, &'static str> {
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
) -> Result<Option<ResolvedImage>, &'static str> {
    let Some(payload) = event_payload(hub, store, meta, seq).await? else {
        return Ok(None);
    };
    if let Some(image) = event_image(artifacts, &payload, index)? {
        return Ok(Some(image));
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
    app_image_pixels_of(store, source, None)
}

/// [`app_image_pixels`] of a prepared image's own bytes, when it has them.
fn app_image_pixels_of(
    store: &cowboy::artifacts::ArtifactStore,
    source: &Value,
    prepared: Option<&[u8]>,
) -> Result<u64, &'static str> {
    if let Some(bytes) = prepared {
        if bytes.len() > rules::APP_IMAGE_BYTES {
            return Err("larger than 1 MiB");
        }
        return rules::app_png(bytes);
    }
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
/// `Ok(Err(refusal))` names the first source that cannot be used. The
/// resolved document is validated again as a whole: an artifact URL is longer
/// than the `event` source it replaces, so a document within the size bound
/// before resolution can exceed it after, and what a write commits is
/// exactly what was validated. Nothing new is stored here: the images to
/// install come back in [`ImageInstalls`] for the write's transaction.
pub(super) async fn resolve(
    state: &AppState,
    meta: &SessionMeta,
    document: &mut Value,
) -> Result<Result<ImageInstalls, Value>, &'static str> {
    let files = match read_file_sources(state, meta, document).await? {
        Ok(files) => files,
        Err(refusal) => return Ok(Err(refusal)),
    };
    resolve_in(&state.hub, state.store.as_ref(), meta, document, &files).await
}

/// Bytes and MIME type of each `file` source's path, read from the session
/// worktree before resolution.
type FileImages = std::collections::HashMap<String, (Vec<u8>, String)>;

/// The worktree-relative form of a `file` source path: relative paths stay,
/// absolute paths must lie inside the worktree `root`.
fn worktree_relative(path: &str, root: &str) -> Option<String> {
    if !path.starts_with('/') {
        return Some(path.to_owned());
    }
    let root = root.trim_end_matches('/');
    path.strip_prefix(root)
        .and_then(|rest| rest.strip_prefix('/'))
        .filter(|rest| !rest.is_empty())
        .map(str::to_owned)
}

/// The image MIME type `bytes` carry by signature, when it is one a widget
/// shows.
fn sniffed_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// Read every `file` source of `document` from the calling session's current
/// worktree, through the same Machine file read the Code viewer uses: the
/// path must stay inside the worktree, and the answer is discarded when the
/// session was retargeted meanwhile. The model names a path; the bytes go
/// Machine → Controller and never through it.
async fn read_file_sources(
    state: &AppState,
    meta: &SessionMeta,
    document: &Value,
) -> Result<Result<FileImages, Value>, &'static str> {
    let wanted: Vec<(String, String)> = rules::image_sources(document)
        .into_iter()
        .filter(|at| at.source["kind"].as_str() == Some("file"))
        .map(|at| {
            (
                format!("{}.path", at.path),
                at.source["path"].as_str().unwrap_or_default().to_owned(),
            )
        })
        .collect();
    let mut files = FileImages::new();
    if wanted.is_empty() {
        return Ok(Ok(files));
    }
    let Some(scope) = super::super::code_reads::session::resolve(
        &state.hub,
        &state.machine_control,
        &state.service_id,
        &meta.id,
    ) else {
        return Ok(Err(refusal(
            &wanted[0].0,
            "this session has no worktree to read files from",
        )));
    };
    let super::super::CodeReadScope::Session(observed) = &scope else {
        return Err("unavailable");
    };
    let cwd = observed.session().cwd().to_owned();
    let mut total = 0_usize;
    for (at, path) in wanted {
        if files.contains_key(&path) {
            continue;
        }
        let Some(relative) = worktree_relative(&path, &cwd) else {
            return Ok(Err(refusal(
                &at,
                "outside the session worktree; save the image inside the worktree and name that path",
            )));
        };
        let read = match super::super::remote_code_request(
            &state.code,
            &scope,
            crate::code_adapter::CodeOperation::FileRaw {
                path: relative.clone(),
            },
        )
        .await
        {
            Ok(Some(crate::code_adapter::CodeAdapterResponse::FileRaw(file))) => Ok(file),
            Ok(Some(_)) | Err(_) => return Err("unavailable"),
            Ok(None) => {
                let root = cwd.clone();
                tokio::task::spawn_blocking(move || {
                    crate::code_review::LocalCodeProvider::new(std::path::Path::new(&root))
                        .file_raw(&relative)
                })
                .await
                .map_err(|_| "unavailable")?
            }
        };
        let file = match read {
            Ok(file) => file,
            Err(_) => {
                return Ok(Err(refusal(
                    &at,
                    "cannot read this image: it must be an existing .png, .jpg, .gif or .webp file inside the session worktree",
                )));
            }
        };
        if file.bytes.len() > crate::managed_calls::media::MAX_IMAGE_BYTES {
            return Ok(Err(refusal(&at, "image file larger than 8 MiB")));
        }
        let Some(mime) = sniffed_mime(&file.bytes) else {
            return Ok(Err(refusal(
                &at,
                "not a PNG, JPEG, GIF or WebP image by content",
            )));
        };
        total = total.saturating_add(file.bytes.len());
        if total > PREPARED_IMAGE_BYTES {
            return Ok(Err(refusal(
                &at,
                "the widget's images decode to more than 32 MiB together",
            )));
        }
        files.insert(path, (file.bytes, mime.to_owned()));
    }
    if !super::super::code_reads::session::current(&state.hub, &state.machine_control, observed) {
        return Ok(Err(refusal(
            "document",
            "the session's worktree changed while reading image files; retry",
        )));
    }
    Ok(Ok(files))
}

async fn resolve_in(
    hub: &crate::core::Hub,
    durable: Option<&crate::store::Store>,
    meta: &SessionMeta,
    document: &mut Value,
    files: &FileImages,
) -> Result<Result<ImageInstalls, Value>, &'static str> {
    let installs = match resolve_sources(hub, durable, meta, document, files).await? {
        Ok(installs) => installs,
        Err(refusal) => return Ok(Err(refusal)),
    };
    Ok(match crate::widgets::validate(document) {
        Ok(()) => Ok(installs),
        Err(error) => Err(
            json!({"schema":1,"state":"error","error":{"code":"invalid_widget","path":error.path,"message":error.message}}),
        ),
    })
}

async fn resolve_sources(
    hub: &crate::core::Hub,
    durable: Option<&crate::store::Store>,
    meta: &SessionMeta,
    document: &mut Value,
    files: &FileImages,
) -> Result<Result<ImageInstalls, Value>, &'static str> {
    let store = durable.ok_or("unavailable")?.artifacts();
    let mut installs = ImageInstalls::new(store.clone());
    let mut app_pixels = 0_u64;
    for rules::SourceAt {
        pointer,
        path,
        source,
        app,
    } in rules::image_sources(document)
    {
        let image = match source["kind"].as_str() {
            Some("artifact") => {
                let url = source["url"].as_str().unwrap_or_default();
                let name = rules::artifact_name(url).unwrap_or_default();
                if !store.pin(name).map_err(|_| "unavailable")? {
                    return Ok(Err(refusal(&format!("{path}.url"), "no such artifact")));
                }
                if app {
                    match app_image_pixels(&store, &source) {
                        Ok(pixels) => app_pixels += pixels,
                        Err(message) => return Ok(Err(refusal(&path, message))),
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
                let Some(image) = image else {
                    return Ok(Err(refusal(
                        &path,
                        &format!("event {seq} of this session has no image {index}"),
                    )));
                };
                image
            }
            Some("file") => {
                let file = source["path"].as_str().unwrap_or_default();
                let Some((bytes, mime)) = files.get(file) else {
                    return Ok(Err(refusal(&format!("{path}.path"), "unavailable")));
                };
                ResolvedImage {
                    url: cowboy::artifacts::ArtifactStore::url_for(bytes, mime),
                    bytes: Some((bytes.clone(), mime.clone())),
                }
            }
            _ => {
                if app {
                    match app_image_pixels(&store, &source) {
                        Ok(pixels) => app_pixels += pixels,
                        Err(message) => return Ok(Err(refusal(&path, message))),
                    }
                }
                continue;
            }
        };
        let artifact = json!({"kind":"artifact","url":image.url});
        if app {
            let prepared = image.bytes.as_ref().map(|(bytes, _)| bytes.as_slice());
            match app_image_pixels_of(&store, &artifact, prepared) {
                Ok(pixels) => app_pixels += pixels,
                Err(message) => return Ok(Err(refusal(&path, message))),
            }
        }
        if let Some(bytes) = image.bytes
            && !installs.hold(&image.url, bytes)
        {
            return Ok(Err(refusal(
                &path,
                "the widget's images decode to more than 32 MiB together",
            )));
        }
        if let Some(slot) = document.pointer_mut(&pointer) {
            *slot = artifact;
        }
    }
    if app_pixels > rules::APP_PIXELS {
        return Ok(Err(refusal(
            "root",
            "an app's images decode to more than 16 megapixels together",
        )));
    }
    Ok(Ok(installs))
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
        let url = |index| {
            event_image(&store, &payload, index)
                .unwrap()
                .map(|image| image.url)
        };
        assert_eq!(url(0), Some(stored.clone()));
        // An inline block is prepared, not stored: its URL is its digest's,
        // and its bytes wait for the write's transaction.
        let second = event_image(&store, &payload, 1).unwrap().unwrap();
        assert!(second.url.ends_with(".jpg"));
        assert_eq!(second.bytes.as_ref().unwrap().0, b"second");
        let second_path = root.join(second.url.trim_start_matches("/api/artifacts/"));
        assert!(!second_path.exists(), "nothing is stored before the write");
        let mut installs = ImageInstalls::new(store.clone());
        assert!(installs.hold(&second.url, second.bytes.clone().unwrap()));
        // The same image named twice is held once.
        assert!(installs.hold(&second.url, second.bytes.clone().unwrap()));
        assert_eq!(installs.pending(), 1);
        installs.install().unwrap();
        assert!(second_path.is_file());
        assert_eq!(installs.pending(), 0);
        assert_eq!(url(2), None, "not an image type");
        assert_eq!(url(3), None, "no such block");
        std::fs::remove_file(root.join(stored.trim_start_matches("/api/artifacts/"))).unwrap();
        assert_eq!(url(0), None, "a vanished artifact");
        std::fs::remove_dir_all(root).unwrap();
    }

    /// What preparation holds is bounded across the whole write: distinct
    /// images beyond the aggregate decoded-byte budget are refused before
    /// anything is installed.
    #[test]
    fn prepared_images_share_one_byte_budget() {
        let root = tempfile::tempdir().unwrap();
        let store = cowboy::artifacts::ArtifactStore::new(root.path().to_owned()).unwrap();
        let mut installs = ImageInstalls::new(store);
        let image = |n: u8| (vec![n; 8 * 1024 * 1024], "image/png".to_owned());
        for n in 0..4 {
            assert!(installs.hold(&format!("u{n}"), image(n)));
        }
        assert!(!installs.hold("u4", image(4)));
        assert!(installs.hold("u0", image(0)), "already held");
        assert_eq!(installs.pending(), 4);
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
        assert_eq!(from_store.map(|image| image.url), Some(target.clone()));

        // Direct completion seq 13 still resolves directly.
        let from_done = resolve_event_image(&cold_hub, Some(&store), &meta, &artifacts, 13, 0)
            .await
            .unwrap();
        assert_eq!(from_done.map(|image| image.url), Some(target.clone()));

        // Out-of-range index stays None.
        assert!(
            resolve_event_image(&cold_hub, Some(&store), &meta, &artifacts, 10, 1)
                .await
                .unwrap()
                .is_none()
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
        assert_eq!(from_mem.map(|image| image.url), Some(target.clone()));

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
        let Err(refusal) = resolve_in(&hub, Some(&store), &meta, &mut near, &FileImages::new())
            .await
            .unwrap()
        else {
            panic!("the resolved document is too large")
        };
        assert_eq!(refusal["error"]["code"], "invalid_widget");
        let mut small = document(0);
        assert!(
            resolve_in(&hub, Some(&store), &meta, &mut small, &FileImages::new())
                .await
                .unwrap()
                .is_ok()
        );
        assert_eq!(
            small["root"]["children"][0]["images"][0]["src"]["kind"],
            "artifact"
        );
    }

    #[test]
    fn file_paths_stay_inside_the_worktree() {
        let root = "/work/tree/";
        assert_eq!(
            worktree_relative("out/a.png", root).as_deref(),
            Some("out/a.png")
        );
        assert_eq!(
            worktree_relative("/work/tree/out/a.png", root).as_deref(),
            Some("out/a.png")
        );
        assert_eq!(worktree_relative("/work/treehouse/a.png", root), None);
        assert_eq!(worktree_relative("/tmp/a.png", root), None);
        assert_eq!(worktree_relative("/work/tree", root), None);
        assert_eq!(sniffed_mime(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(sniffed_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
        assert_eq!(sniffed_mime(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(sniffed_mime(b"<svg/>"), None);
    }

    #[tokio::test]
    async fn file_sources_resolve_to_installed_artifacts() {
        use crate::core::{Hub, SessionOrigin, SessionRegistration};
        let dir = tempfile::tempdir().unwrap();
        let store = crate::store::Store::connect("sqlite::memory:", dir.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        let hub = Hub::new();
        hub.create_session(SessionRegistration {
            id: "s-file".into(),
            provider: "antigravity".into(),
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
        let meta = hub.session_info("s-file").unwrap().meta;
        let mut png = Vec::new();
        {
            let mut encoder = cowboy::png::Encoder::new(&mut png, 4, 4);
            encoder.set_color(cowboy::png::ColorType::Grayscale);
            let mut writer = encoder.write_header().unwrap();
            writer.write_image_data(&[0; 16]).unwrap();
        }
        let mut files = FileImages::new();
        files.insert("logo.png".into(), (png.clone(), "image/png".into()));
        let document = |path: &str| {
            json!({"schema":"cowboy.widget/1","title":"Logos","root":{"type":"gallery","images":[
                {"alt":"a","src":{"kind":"file","path":path}},
                {"alt":"b","src":{"kind":"file","path":path}}]}})
        };
        let mut found = document("logo.png");
        crate::widgets::validate(&found).unwrap();
        let installs = resolve_in(&hub, Some(&store), &meta, &mut found, &files)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            installs.pending(),
            1,
            "one file, named twice, installs once"
        );
        let url = cowboy::artifacts::ArtifactStore::url_for(&png, "image/png");
        for index in 0..2 {
            assert_eq!(
                found["root"]["images"][index]["src"],
                json!({"kind":"artifact","url":url})
            );
        }
        let mut missing = document("other.png");
        let Err(refusal) = resolve_in(&hub, Some(&store), &meta, &mut missing, &files)
            .await
            .unwrap()
        else {
            panic!("an unread file cannot resolve")
        };
        assert_eq!(refusal["error"]["path"], "root.images[0].src.path");
    }
}
