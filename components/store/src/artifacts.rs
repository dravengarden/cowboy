//! Content-addressed storage for large image payloads in durable events.

use std::collections::HashSet;
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use anyhow::{Context as _, Result};
use base64::Engine as _;
use sha2::{Digest as _, Sha256};

static ARTIFACT_TEMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// Orders a new reference against collection (docs/widgets.md §6.3): a pin
/// refreshes the artifact's age under this lock, and the collector re-reads
/// the age under it immediately before unlinking. A sweep that inspected an
/// old modification time therefore sees the refreshed one and keeps the file.
static PIN_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn pin_guard() -> std::sync::MutexGuard<'static, ()> {
    PIN_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Serializes publishing an object (create, rename, directory fsync, and the
/// unlink when that fsync fails) with reusing one, so a writer that reuses an
/// object can never see one another writer is about to withdraw.
static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn write_guard() -> std::sync::MutexGuard<'static, ()> {
    WRITE_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Free space the artifact filesystem keeps after an agent-written object is
/// installed (docs/widget-html.md §12.2). An install that would cross it is
/// refused rather than filling the disk the database and transcripts share.
pub const ARTIFACT_FREE_FLOOR_BYTES: u64 = 1024 * 1024 * 1024;

/// The artifact disk is below its free-space floor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StorageLow;

/// Space reserved for one install until it is dropped.
pub struct SpaceReservation {
    reserved: std::sync::Arc<AtomicU64>,
    bytes: u64,
}

impl Drop for SpaceReservation {
    fn drop(&mut self) {
        self.reserved.fetch_sub(self.bytes, Ordering::Relaxed);
    }
}

// The worker-side half (prompt-echo image references) lives in `echo.rs`, the
// only part of this module hashed into the worker generation.
mod echo;
use echo::INLINE_IMAGE_LIMIT_BYTES;
pub use echo::{ECHO_ARTIFACT_FIELD, large_image_digest, reference_echoed_image};

#[derive(Clone)]
pub struct ArtifactStore {
    root: PathBuf,
    /// Bytes reserved by installs in flight, beyond what `statvfs` shows.
    reserved: std::sync::Arc<AtomicU64>,
    free_floor: std::sync::Arc<AtomicU64>,
}

impl ArtifactStore {
    pub fn new(root: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&root)
            .with_context(|| format!("creating artifact directory {}", root.display()))?;
        Ok(Self::unopened(root))
    }

    /// A store over `root` that never creates it, for a read-only `Store`
    /// that only inspects rows and never writes an artifact.
    pub(crate) fn unopened(root: PathBuf) -> Self {
        Self {
            root,
            reserved: std::sync::Arc::default(),
            free_floor: std::sync::Arc::new(AtomicU64::new(ARTIFACT_FREE_FLOOR_BYTES)),
        }
    }

    /// Reserve `bytes` for an install, or refuse when the artifact
    /// filesystem would keep less than its free-space floor after it and
    /// every install already in flight.
    ///
    /// # Errors
    /// [`StorageLow`] when the space is not there or cannot be measured.
    pub fn reserve_space(&self, bytes: u64) -> std::result::Result<SpaceReservation, StorageLow> {
        let stat = rustix::fs::statvfs(&self.root).map_err(|_| StorageLow)?;
        let available = stat.f_bavail.saturating_mul(stat.f_frsize);
        let reserved = self.reserved.fetch_add(bytes, Ordering::Relaxed) + bytes;
        let reservation = SpaceReservation {
            reserved: std::sync::Arc::clone(&self.reserved),
            bytes,
        };
        if available.saturating_sub(reserved) < self.free_floor.load(Ordering::Relaxed) {
            return Err(StorageLow);
        }
        Ok(reservation)
    }

    /// Change the free-space floor (tests exercise both sides of it).
    #[cfg(any(test, feature = "test-support"))]
    pub fn set_free_floor(&self, bytes: u64) {
        self.free_floor.store(bytes, Ordering::Relaxed);
    }

    /// Replace embedded ACP image data with a stable HTTP reference. Live ACP
    /// traffic remains inline; this runs only on the copy written to history.
    pub fn externalize_images(&self, value: &mut serde_json::Value) -> Result<()> {
        self.externalize(value, crate::managed_calls::media::generated_update(value))
    }

    fn externalize(&self, value: &mut serde_json::Value, force: bool) -> Result<()> {
        let force = force || crate::managed_calls::media::generated_update(value);
        match value {
            serde_json::Value::Array(values) => {
                for value in values {
                    self.externalize(value, force)?;
                }
            }
            serde_json::Value::Object(object) => {
                if object.get("type").and_then(serde_json::Value::as_str) == Some("image") {
                    let mime = object
                        .get("mimeType")
                        .or_else(|| object.get("media_type"))
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("image/png")
                        .to_owned();
                    externalize_object(self, object, &mime, force)?;
                    if let Some(serde_json::Value::Object(source)) = object.get_mut("source") {
                        let source_mime = source
                            .get("media_type")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or(&mime)
                            .to_owned();
                        externalize_object(self, source, &source_mime, force)?;
                    }
                }
                for child in object.values_mut() {
                    self.externalize(child, force)?;
                }
            }
            _ => {}
        }
        Ok(())
    }

    /// Store a prompt's large inline images before it is dispatched to a
    /// worker, so the worker may echo them by digest instead of returning the
    /// bytes over the Machine link. Returns whether any image was stored.
    pub fn store_prompt_images(&self, content: &[serde_json::Value]) -> Result<bool> {
        let mut stored = false;
        for block in content {
            if block.get("type").and_then(serde_json::Value::as_str) != Some("image") {
                continue;
            }
            let Some(data) = block.get("data").and_then(serde_json::Value::as_str) else {
                continue;
            };
            let mime = block
                .get("mimeType")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("image/png");
            stored |= self.put(data, mime)?.is_some();
        }
        Ok(stored)
    }

    fn put(&self, encoded: &str, mime: &str) -> Result<Option<String>> {
        // Small icons cost more as separate HTTP requests; externalize only
        // payloads large enough to materially affect JSONB/WS history.
        if encoded.len() < INLINE_IMAGE_LIMIT_BYTES {
            return Ok(None);
        }
        let bytes = match base64::engine::general_purpose::STANDARD.decode(encoded) {
            Ok(bytes) => bytes,
            Err(error) => {
                tracing::warn!(%error, "leaving malformed image data inline");
                return Ok(None);
            }
        };
        self.put_bytes(&bytes, mime).map(Some)
    }

    /// Explicit binary deliveries also persist small images. Callers validate
    /// the format and limits before publishing a managed artifact.
    pub fn put_bytes(&self, bytes: &[u8], mime: &str) -> Result<String> {
        let hash = format!("{:x}", Sha256::digest(bytes));
        let extension = extension_for_mime(mime);
        let name = format!("{hash}.{extension}");
        self.write_object(&name, bytes)?;
        Ok(format!("/api/artifacts/{name}"))
    }

    /// Store content-addressed bytes under `name`, or refresh the age of the
    /// object already there. Returns whether this call created the object.
    /// Either way the object's directory entry is durable (the directory is
    /// fsynced) before this returns, so a row committed afterwards never names
    /// an object a crash could lose. A failure removes what this call staged
    /// and, when the directory fsync after the rename fails, the object it
    /// published, so a failed call leaves nothing a later reuse could adopt.
    fn write_object(&self, name: &str, bytes: &[u8]) -> Result<bool> {
        let path = self.root.join(name);
        let _guard = write_guard();
        if path.exists() {
            // Refresh the age of a content-addressed object when a new event
            // reuses it. The event row is committed after this method returns;
            // the GC grace period therefore also protects that in-flight
            // reference from a concurrent sweep. The entry may be one a
            // crashed process renamed but never made durable.
            refresh_age(&path)?;
            sync_directory(&self.root)?;
            return Ok(false);
        }
        let temp = self.root.join(format!(
            ".{name}.{}.{}.tmp",
            std::process::id(),
            ARTIFACT_TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        let staged = (|| -> Result<()> {
            let mut file = std::fs::File::create_new(&temp)
                .with_context(|| format!("creating artifact {}", temp.display()))?;
            file.write_all(bytes).context("writing artifact")?;
            #[cfg(test)]
            if FAIL_STAGE.with(std::cell::Cell::get) {
                anyhow::bail!("injected staging failure");
            }
            file.sync_all().context("syncing artifact")
        })();
        if let Err(error) = staged {
            let _ = std::fs::remove_file(&temp);
            return Err(error);
        }
        let created = match std::fs::rename(&temp, &path) {
            Ok(()) => true,
            Err(error) if path.exists() => {
                let _ = std::fs::remove_file(&temp);
                tracing::debug!(%error, artifact = %name, "artifact won concurrent write");
                false
            }
            Err(error) => {
                let _ = std::fs::remove_file(&temp);
                return Err(error).context("publishing artifact");
            }
        };
        if let Err(error) = sync_directory(&self.root) {
            if created {
                let _ = std::fs::remove_file(&path);
            }
            return Err(error);
        }
        Ok(created)
    }

    /// Store agent-written HTML or CSS (docs/widget-html.md §4.3, §9.2) as
    /// `<sha256>.<html|css>`, ordered against collection like
    /// [`Self::put_pinned`]. These names share the content-addressed store
    /// but never its public route: [`Self::path`] and `/api/artifacts/`
    /// admit image names only.
    pub fn put_private_pinned(&self, bytes: &[u8], kind: PrivateKind) -> Result<PrivateObject> {
        let sha256 = format!("{:x}", Sha256::digest(bytes));
        let _guard = pin_guard();
        let created = self.write_object(&format!("{sha256}.{}", kind.extension()), bytes)?;
        Ok(PrivateObject { sha256, created })
    }

    /// Remove a private object this process just created for a write that
    /// then failed definitively. The caller guarantees that no committed row
    /// names it (it holds the writers' order and the write did not commit).
    pub fn discard_private(&self, object: &PrivateObject, kind: PrivateKind) -> Result<()> {
        if !object.created {
            return Ok(());
        }
        let name = format!("{}.{}", object.sha256, kind.extension());
        if !valid_private_artifact_name(&name) {
            return Ok(());
        }
        let _guard = pin_guard();
        match std::fs::remove_file(self.root.join(name)) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error).context("discarding artifact"),
        }
    }

    /// Remove a private object that no version row names any more. The
    /// caller has just established that (holding the writers' order, so no
    /// write is between installing the object and committing its row).
    /// Returns whether a file was removed.
    pub fn reclaim_private(&self, sha256: &str, kind: PrivateKind) -> Result<bool> {
        let name = format!("{sha256}.{}", kind.extension());
        if !valid_private_artifact_name(&name) {
            return Ok(false);
        }
        let _pin = pin_guard();
        let _write = write_guard();
        match std::fs::remove_file(self.root.join(name)) {
            Ok(()) => Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error).context("reclaiming artifact"),
        }
    }

    /// The file of a private object by its digest, when it exists.
    pub fn private_path(&self, sha256: &str, kind: PrivateKind) -> Option<PathBuf> {
        let name = format!("{sha256}.{}", kind.extension());
        valid_private_artifact_name(&name)
            .then(|| self.root.join(name))
            .filter(|path| path.is_file())
    }

    /// Keep an existing artifact for a reference about to be committed.
    /// Returns false when no such artifact exists.
    pub fn pin(&self, name: &str) -> Result<bool> {
        let Some(path) = self.path(name) else {
            return Ok(false);
        };
        let _guard = pin_guard();
        if !path.is_file() {
            return Ok(false);
        }
        refresh_age(&path)?;
        Ok(true)
    }

    /// `put_bytes` ordered against collection like [`Self::pin`].
    pub fn put_pinned(&self, bytes: &[u8], mime: &str) -> Result<String> {
        let _guard = pin_guard();
        self.put_bytes(bytes, mime)
    }

    pub fn path(&self, name: &str) -> Option<PathBuf> {
        valid_artifact_name(name)
            .then(|| self.root.join(name))
            .filter(|path| path.is_file())
    }

    /// Delete content-addressed artifacts that no retained event references.
    /// A grace period prevents racing a file written just before its event row
    /// commits. Shared artifacts survive until their final reference is gone.
    pub fn prune_unreferenced(
        &self,
        referenced: &HashSet<String>,
        minimum_age: Duration,
    ) -> Result<u64> {
        let now = SystemTime::now();
        let mut removed = 0_u64;
        for entry in std::fs::read_dir(&self.root)
            .with_context(|| format!("reading artifact directory {}", self.root.display()))?
        {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if staged_name(&name) {
                // A write that failed or crashed between staging and rename.
                // Nothing names a staged file; one older than the grace is
                // no longer being written.
                let stale = entry.metadata().is_ok_and(|metadata| {
                    metadata.is_file()
                        && now
                            .duration_since(metadata.modified().unwrap_or(now))
                            .unwrap_or_default()
                            >= minimum_age
                });
                if stale {
                    let _guard = write_guard();
                    match std::fs::remove_file(entry.path()) {
                        Ok(()) => removed = removed.saturating_add(1),
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                        Err(error) => {
                            return Err(error)
                                .with_context(|| format!("removing staged artifact {name}"));
                        }
                    }
                }
                continue;
            }
            if !(valid_artifact_name(&name) || valid_private_artifact_name(&name))
                || referenced.contains(&name)
            {
                continue;
            }
            let metadata = entry.metadata()?;
            if !metadata.is_file()
                || now
                    .duration_since(metadata.modified().unwrap_or(now))
                    .unwrap_or_default()
                    < minimum_age
            {
                continue;
            }
            // Re-read the age under the pin lock: a reference pinned since
            // the scan refreshed it, and must survive this sweep.
            let _guard = pin_guard();
            let fresh = std::fs::metadata(entry.path())
                .and_then(|metadata| metadata.modified())
                .map_or(true, |modified| {
                    now.duration_since(modified).unwrap_or_default() < minimum_age
                });
            if fresh {
                continue;
            }
            std::fs::remove_file(entry.path())
                .with_context(|| format!("removing unreferenced artifact {name}"))?;
            removed = removed.saturating_add(1);
        }
        Ok(removed)
    }
}

/// `.<artifact name>.<pid>.<sequence>.tmp`: a file `write_object` staged.
fn staged_name(name: &str) -> bool {
    let Some(inner) = name
        .strip_prefix('.')
        .and_then(|name| name.strip_suffix(".tmp"))
    else {
        return false;
    };
    let mut parts = inner.rsplitn(3, '.');
    let (Some(sequence), Some(pid), Some(artifact)) = (parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    [sequence, pid]
        .iter()
        .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
        && (valid_artifact_name(artifact) || valid_private_artifact_name(artifact))
}

pub fn collect_references(value: &serde_json::Value, output: &mut HashSet<String>) {
    match value {
        serde_json::Value::Array(values) => {
            for value in values {
                collect_references(value, output);
            }
        }
        serde_json::Value::Object(values) => {
            for value in values.values() {
                collect_references(value, output);
            }
        }
        serde_json::Value::String(value) => {
            if let Some(name) = value.strip_prefix("/api/artifacts/")
                && valid_artifact_name(name)
            {
                output.insert(name.to_owned());
            }
        }
        _ => {}
    }
}

/// A private object as stored: its digest and whether the store call that
/// returned it created the file (so a failed write may discard it).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrivateObject {
    pub sha256: String,
    pub created: bool,
}

#[cfg(test)]
static DIRECTORY_SYNCS: AtomicU64 = AtomicU64::new(0);

#[cfg(test)]
thread_local! {
    static FAIL_DIRECTORY_SYNC: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static FAIL_STAGE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Make a rename into `directory` durable.
fn sync_directory(directory: &std::path::Path) -> Result<()> {
    #[cfg(test)]
    if FAIL_DIRECTORY_SYNC.with(std::cell::Cell::get) {
        anyhow::bail!("injected directory fsync failure");
    }
    std::fs::File::open(directory)
        .and_then(|directory| directory.sync_all())
        .with_context(|| format!("syncing artifact directory {}", directory.display()))?;
    #[cfg(test)]
    DIRECTORY_SYNCS.fetch_add(1, Ordering::Relaxed);
    Ok(())
}

/// Agent-written documents kept out of the public artifact route.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrivateKind {
    Html,
    Css,
}

impl PrivateKind {
    #[must_use]
    pub fn extension(self) -> &'static str {
        match self {
            Self::Html => "html",
            Self::Css => "css",
        }
    }
}

/// `<64 lowercase hex>.<html|css>`: a private object the collector manages.
#[must_use]
pub fn valid_private_artifact_name(name: &str) -> bool {
    let Some((hash, extension)) = name.split_once('.') else {
        return false;
    };
    hash.len() == 64
        && hash
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
        && matches!(extension, "html" | "css")
}

/// The private objects one HTML widget version roots: its source and, when
/// its design was stamped, the captured frame CSS.
pub fn html_version_references(
    html_sha256: &str,
    design_json: Option<&str>,
    output: &mut HashSet<String>,
) {
    let mut add = |name: String| {
        if valid_private_artifact_name(&name) {
            output.insert(name);
        }
    };
    add(format!("{html_sha256}.html"));
    let css = design_json
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
        .and_then(|design| {
            design
                .pointer("/frame_css/sha256")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        });
    if let Some(css) = css {
        add(format!("{css}.css"));
    }
}

pub fn valid_artifact_name(name: &str) -> bool {
    let Some((hash, extension)) = name.split_once('.') else {
        return false;
    };
    hash.len() == 64
        && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
        && matches!(extension, "png" | "jpg" | "webp" | "gif" | "avif")
}

fn externalize_object(
    store: &ArtifactStore,
    object: &mut serde_json::Map<String, serde_json::Value>,
    mime: &str,
    force: bool,
) -> Result<()> {
    let Some(data) = object.get("data").and_then(serde_json::Value::as_str) else {
        return resolve_echo_reference(store, object, mime);
    };
    let url = if force {
        match store_generated_image(store, data, mime) {
            Ok(url) => Some(url),
            Err(code) => {
                // One rejected image must never poison the shared event batch.
                // Keep a valid, bounded ACP text block and a closed failure code.
                object.clear();
                object.insert("type".into(), serde_json::json!("text"));
                object.insert(
                    "text".into(),
                    serde_json::json!(format!("Generated image rejected: {code}")),
                );
                object.insert(
                    crate::managed_calls::media::ARTIFACT_REJECTION_MARKER.into(),
                    serde_json::json!(code),
                );
                return Ok(());
            }
        }
    } else {
        store.put(data, mime)?
    };
    if let Some(url) = url {
        object.remove("data");
        object.insert("url".to_owned(), serde_json::Value::String(url));
    }
    Ok(())
}

fn store_generated_image(
    store: &ArtifactStore,
    data: &str,
    mime: &str,
) -> std::result::Result<String, &'static str> {
    use crate::managed_calls::media::MAX_IMAGE_BYTES;
    if data.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
        return Err("artifact_too_large");
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| "artifact_invalid")?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("artifact_too_large");
    }
    store
        .put_bytes(&bytes, mime)
        .map_err(|_| "artifact_storage_failed")
}

fn resolve_echo_reference(
    store: &ArtifactStore,
    object: &mut serde_json::Map<String, serde_json::Value>,
    mime: &str,
) -> Result<()> {
    let Some(digest) = object
        .get(ECHO_ARTIFACT_FIELD)
        .and_then(serde_json::Value::as_str)
    else {
        return Ok(());
    };
    let name = format!("{digest}.{}", extension_for_mime(mime));
    let Some(path) = store.path(&name) else {
        tracing::warn!(artifact = %name, "echoed image reference has no stored artifact");
        return Ok(());
    };
    refresh_age(&path)?;
    object.remove(ECHO_ARTIFACT_FIELD);
    object.insert(
        "url".to_owned(),
        serde_json::Value::String(format!("/api/artifacts/{name}")),
    );
    Ok(())
}

fn refresh_age(path: &std::path::Path) -> Result<()> {
    std::fs::File::options()
        .write(true)
        .open(path)
        .and_then(|file| file.set_modified(SystemTime::now()))
        .with_context(|| format!("refreshing artifact {}", path.display()))
}

fn extension_for_mime(mime: &str) -> &'static str {
    match mime {
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        _ => "png",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn externalizes_large_images_but_keeps_small_ones_inline() {
        let root = std::env::temp_dir().join(format!("cowboy-artifacts-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let store = ArtifactStore::new(root.clone()).unwrap();
        let data = base64::engine::general_purpose::STANDARD.encode(vec![7_u8; 40_000]);
        let mut value = serde_json::json!({"type":"image","data":data,"mimeType":"image/jpeg"});
        store.externalize_images(&mut value).unwrap();
        assert!(value.get("data").is_none());
        let url = value["url"].as_str().unwrap();
        assert_eq!(std::path::Path::new(url).extension().unwrap(), "jpg");
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn prompt_echo_reference_resolves_to_the_inline_artifact_url() {
        let root =
            std::env::temp_dir().join(format!("cowboy-artifact-echo-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let store = ArtifactStore::new(root.clone()).unwrap();
        let data = base64::engine::general_purpose::STANDARD.encode(vec![9_u8; 40_000]);
        let image = serde_json::json!({"type":"image","data":data,"mimeType":"image/jpeg"});
        let small = serde_json::json!({"type":"image","data":"c2hvdA==","mimeType":"image/png"});
        assert!(
            !store
                .store_prompt_images(std::slice::from_ref(&small))
                .unwrap()
        );
        assert!(store.store_prompt_images(&[image.clone(), small]).unwrap());

        let mut inline = image.clone();
        store.externalize_images(&mut inline).unwrap();
        let digest = large_image_digest(&data).unwrap();
        let mut echo = serde_json::json!({"sessionUpdate":"user_message_chunk","content":image});
        reference_echoed_image(&mut echo, std::slice::from_ref(&digest));
        assert!(echo["content"].get("data").is_none());
        store.externalize_images(&mut echo).unwrap();
        assert_eq!(echo["content"], inline);

        let unknown = "b".repeat(64);
        let mut missing = serde_json::json!({
            "type":"image","mimeType":"image/jpeg",ECHO_ARTIFACT_FIELD:unknown,
        });
        store.externalize_images(&mut missing).unwrap();
        assert!(
            missing.get("url").is_none(),
            "an unknown digest is never resolved"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_pin_refreshes_an_old_artifact_past_the_grace_period() {
        let root = std::env::temp_dir().join(format!("cowboy-artifact-pin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let store = ArtifactStore::new(root.clone()).unwrap();
        let name = format!("{}.png", "c".repeat(64));
        let old = SystemTime::now() - Duration::from_hours(48);
        for pinned in [true, false] {
            std::fs::write(root.join(&name), b"image").unwrap();
            std::fs::File::options()
                .write(true)
                .open(root.join(&name))
                .unwrap()
                .set_modified(old)
                .unwrap();
            if pinned {
                assert!(store.pin(&name).unwrap());
            }
            let removed = store
                .prune_unreferenced(&HashSet::new(), Duration::from_hours(24))
                .unwrap();
            assert_eq!(removed, u64::from(!pinned), "pinned={pinned}");
        }
        assert!(
            !store.pin(&name).unwrap(),
            "a missing artifact cannot be pinned"
        );
        assert!(!store.pin("../etc/passwd").unwrap());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn private_documents_are_never_public_and_are_collected_by_their_roots() {
        let root =
            std::env::temp_dir().join(format!("cowboy-artifact-private-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let store = ArtifactStore::new(root.clone()).unwrap();
        let html = b"<!doctype html><script>alert(1)</script>";
        let syncs = DIRECTORY_SYNCS.load(Ordering::Relaxed);
        let object = store.put_private_pinned(html, PrivateKind::Html).unwrap();
        assert!(object.created);
        assert!(
            DIRECTORY_SYNCS.load(Ordering::Relaxed) > syncs,
            "a new object's directory entry is fsynced before the row commits"
        );
        assert!(
            !store
                .put_private_pinned(html, PrivateKind::Html)
                .unwrap()
                .created,
            "storing the same bytes again reuses the object"
        );
        let sha = object.sha256.clone();
        // Discarding the reuse keeps the object; discarding the creation
        // removes it, and is idempotent.
        let other = store
            .put_private_pinned(b"<!doctype html>other", PrivateKind::Html)
            .unwrap();
        let reuse = PrivateObject {
            created: false,
            ..other.clone()
        };
        store.discard_private(&reuse, PrivateKind::Html).unwrap();
        assert!(
            store
                .private_path(&other.sha256, PrivateKind::Html)
                .is_some()
        );
        store.discard_private(&other, PrivateKind::Html).unwrap();
        store.discard_private(&other, PrivateKind::Html).unwrap();
        assert!(
            store
                .private_path(&other.sha256, PrivateKind::Html)
                .is_none()
        );
        assert_eq!(sha, format!("{:x}", Sha256::digest(html)));
        let name = format!("{sha}.html");
        assert!(root.join(&name).is_file());
        assert!(
            store.path(&name).is_none(),
            "the public artifact route never serves HTML"
        );
        assert!(!valid_artifact_name(&name));
        assert!(!store.pin(&name).unwrap());
        assert_eq!(
            store.private_path(&sha, PrivateKind::Html),
            Some(root.join(&name))
        );
        assert_eq!(store.private_path(&sha, PrivateKind::Css), None);
        assert_eq!(store.private_path("../x", PrivateKind::Html), None);
        let mut referenced = HashSet::new();
        html_version_references(
            &sha,
            Some(&serde_json::json!({"frame_css":{"sha256":"f".repeat(64),"bytes":1}}).to_string()),
            &mut referenced,
        );
        assert!(referenced.contains(&name));
        assert!(referenced.contains(&format!("{}.css", "f".repeat(64))));
        assert_eq!(
            store
                .prune_unreferenced(&referenced, Duration::ZERO)
                .unwrap(),
            0
        );
        assert_eq!(
            store
                .prune_unreferenced(&HashSet::new(), Duration::ZERO)
                .unwrap(),
            1,
            "an unrooted version is collected"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    fn entries(root: &std::path::Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// A directory fsync that fails after the rename withdraws the object,
    /// leaves no staged file, and a later reuse of an existing object is
    /// refused unless its directory entry can be made durable.
    #[test]
    fn failed_writes_leave_nothing_behind_and_reuse_requires_durability() {
        let root = tempfile::tempdir().unwrap();
        let store = ArtifactStore::new(root.path().to_owned()).unwrap();
        FAIL_DIRECTORY_SYNC.with(|fail| fail.set(true));
        assert!(
            store
                .put_private_pinned(b"<!doctype html>a", PrivateKind::Html)
                .is_err()
        );
        assert!(
            entries(root.path()).is_empty(),
            "{:?}",
            entries(root.path())
        );
        FAIL_DIRECTORY_SYNC.with(|fail| fail.set(false));
        let object = store
            .put_private_pinned(b"<!doctype html>a", PrivateKind::Html)
            .unwrap();
        assert!(object.created);
        // Reuse fsyncs the directory too, and fails when it cannot.
        let syncs = DIRECTORY_SYNCS.load(Ordering::Relaxed);
        assert!(
            !store
                .put_private_pinned(b"<!doctype html>a", PrivateKind::Html)
                .unwrap()
                .created
        );
        assert!(DIRECTORY_SYNCS.load(Ordering::Relaxed) > syncs);
        FAIL_DIRECTORY_SYNC.with(|fail| fail.set(true));
        assert!(
            store
                .put_private_pinned(b"<!doctype html>a", PrivateKind::Html)
                .is_err()
        );
        FAIL_DIRECTORY_SYNC.with(|fail| fail.set(false));
        // A failure before the rename removes the staged file.
        FAIL_STAGE.with(|fail| fail.set(true));
        assert!(
            store
                .put_private_pinned(b"<!doctype html>b", PrivateKind::Html)
                .is_err()
        );
        FAIL_STAGE.with(|fail| fail.set(false));
        assert_eq!(
            entries(root.path()),
            vec![format!("{}.html", object.sha256)]
        );
    }

    #[test]
    fn the_collector_reaps_stale_staged_files_only() {
        let root = tempfile::tempdir().unwrap();
        let store = ArtifactStore::new(root.path().to_owned()).unwrap();
        let sha = "d".repeat(64);
        let stale = format!(".{sha}.html.42.7.tmp");
        let fresh = format!(".{sha}.png.42.8.tmp");
        let foreign = ".something.else.tmp".to_owned();
        for name in [&stale, &fresh, &foreign] {
            std::fs::write(root.path().join(name), b"partial").unwrap();
        }
        std::fs::File::options()
            .write(true)
            .open(root.path().join(&stale))
            .unwrap()
            .set_modified(SystemTime::now() - Duration::from_hours(48))
            .unwrap();
        assert_eq!(
            store
                .prune_unreferenced(&HashSet::new(), Duration::from_hours(24))
                .unwrap(),
            1
        );
        assert_eq!(entries(root.path()), vec![fresh, foreign]);
    }

    #[test]
    fn installs_are_refused_below_the_free_space_floor() {
        let root = tempfile::tempdir().unwrap();
        let store = ArtifactStore::new(root.path().to_owned()).unwrap();
        store.set_free_floor(0);
        let held = store.reserve_space(1024).unwrap();
        assert_eq!(store.reserved.load(Ordering::Relaxed), 1024);
        drop(held);
        assert_eq!(store.reserved.load(Ordering::Relaxed), 0);
        store.set_free_floor(u64::MAX);
        assert!(store.reserve_space(1).is_err());
        assert_eq!(
            store.reserved.load(Ordering::Relaxed),
            0,
            "a refusal holds nothing"
        );
    }

    #[test]
    fn garbage_collection_preserves_shared_references() {
        let root = std::env::temp_dir().join(format!("cowboy-artifact-gc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let store = ArtifactStore::new(root.clone()).unwrap();
        let name = format!("{}.png", "a".repeat(64));
        std::fs::write(root.join(&name), b"image").unwrap();
        let mut referenced = HashSet::new();
        referenced.insert(name.clone());
        assert_eq!(
            store
                .prune_unreferenced(&referenced, Duration::ZERO)
                .unwrap(),
            0
        );
        referenced.clear();
        assert_eq!(
            store
                .prune_unreferenced(&referenced, Duration::ZERO)
                .unwrap(),
            1
        );
        assert!(!root.join(name).exists());
        std::fs::remove_dir_all(root).unwrap();
    }
}
