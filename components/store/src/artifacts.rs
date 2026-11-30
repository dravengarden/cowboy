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

// The worker-side half (prompt-echo image references) lives in `echo.rs`, the
// only part of this module hashed into the worker generation.
mod echo;
use echo::INLINE_IMAGE_LIMIT_BYTES;
pub use echo::{ECHO_ARTIFACT_FIELD, large_image_digest, reference_echoed_image};

#[derive(Clone)]
pub struct ArtifactStore {
    root: PathBuf,
}

impl ArtifactStore {
    pub fn new(root: PathBuf) -> Result<Self> {
        create_durable_dir(&root)
            .with_context(|| format!("creating artifact directory {}", root.display()))?;
        Ok(Self::unopened(root))
    }

    /// A store over `root` that never creates it, for a read-only `Store`
    /// that only inspects rows and never writes an artifact.
    pub(crate) fn unopened(root: PathBuf) -> Self {
        Self { root }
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

    /// The URL [`Self::put_bytes`] stores `bytes` under, computed without
    /// storing anything: a widget write resolves its images to these URLs,
    /// validates the whole document and installs the bytes only inside its
    /// transaction once every predicate passed.
    #[must_use]
    pub fn url_for(bytes: &[u8], mime: &str) -> String {
        format!(
            "/api/artifacts/{:x}.{}",
            Sha256::digest(bytes),
            extension_for_mime(mime)
        )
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
            if !valid_artifact_name(&name) || referenced.contains(&name) {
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
        && valid_artifact_name(artifact)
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

#[cfg(test)]
static DIRECTORY_SYNCS: AtomicU64 = AtomicU64::new(0);

#[cfg(test)]
thread_local! {
    static FAIL_DIRECTORY_SYNC: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static FAIL_STAGE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Create `directory` and any missing ancestors, fsyncing each newly created
/// directory's parent once, so the directory every object is renamed into
/// cannot itself vanish in a crash after an object was made durable in it.
fn create_durable_dir(directory: &std::path::Path) -> Result<()> {
    let mut missing = Vec::new();
    let mut cursor = Some(directory);
    while let Some(path) = cursor {
        if path.is_dir() {
            break;
        }
        missing.push(path);
        cursor = path.parent();
    }
    for path in missing.into_iter().rev() {
        match std::fs::create_dir(path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists && path.is_dir() => {
                continue;
            }
            Err(error) => {
                return Err(error).with_context(|| format!("creating {}", path.display()));
            }
        }
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            sync_directory(parent)?;
        }
    }
    Ok(())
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

    /// The artifact directory and every ancestor it creates are made
    /// durable once, when the store is opened.
    #[test]
    fn a_new_artifact_directory_is_made_durable_at_init() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("a").join("b").join("artifacts");
        let syncs = DIRECTORY_SYNCS.load(Ordering::Relaxed);
        ArtifactStore::new(root.clone()).unwrap();
        assert!(root.is_dir());
        assert!(DIRECTORY_SYNCS.load(Ordering::Relaxed) >= syncs + 3);
        // Reopening an existing directory syncs nothing more.
        let syncs = DIRECTORY_SYNCS.load(Ordering::Relaxed);
        ArtifactStore::new(root).unwrap();
        assert_eq!(DIRECTORY_SYNCS.load(Ordering::Relaxed), syncs);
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
        let name = |bytes: &[u8]| format!("{:x}.png", Sha256::digest(bytes));
        let (a, b) = (b"png-a".as_slice(), b"png-b".as_slice());
        FAIL_DIRECTORY_SYNC.with(|fail| fail.set(true));
        assert!(store.write_object(&name(a), a).is_err());
        assert!(
            entries(root.path()).is_empty(),
            "{:?}",
            entries(root.path())
        );
        FAIL_DIRECTORY_SYNC.with(|fail| fail.set(false));
        assert!(store.write_object(&name(a), a).unwrap());
        // Reuse fsyncs the directory too, and fails when it cannot.
        let syncs = DIRECTORY_SYNCS.load(Ordering::Relaxed);
        assert!(!store.write_object(&name(a), a).unwrap());
        assert!(DIRECTORY_SYNCS.load(Ordering::Relaxed) > syncs);
        FAIL_DIRECTORY_SYNC.with(|fail| fail.set(true));
        assert!(store.put_pinned(a, "image/png").is_err());
        FAIL_DIRECTORY_SYNC.with(|fail| fail.set(false));
        // A failure before the rename removes the staged file.
        FAIL_STAGE.with(|fail| fail.set(true));
        assert!(store.write_object(&name(b), b).is_err());
        FAIL_STAGE.with(|fail| fail.set(false));
        assert_eq!(entries(root.path()), vec![name(a)]);
    }

    #[test]
    fn the_collector_reaps_stale_staged_files_only() {
        let root = tempfile::tempdir().unwrap();
        let store = ArtifactStore::new(root.path().to_owned()).unwrap();
        let sha = "d".repeat(64);
        let stale = format!(".{sha}.png.42.7.tmp");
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
