//! Machine-owned continuous identity for advertised workspace roots.
//!
//! The Machine is the only party that observes the object behind a root, so it
//! is the only party that may mint an identity for it. The Controller stores
//! and echoes the opaque value; it cannot derive, renew or widen one. This is a
//! read fence, not authority, a lease, a filesystem proof for anyone else, or a
//! cancellation of work the Code adapter has already started.

use std::collections::HashMap;
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::Context as _;

use crate::machine_protocol::{MachineWorkspace, WorkspaceRootIdentity};

/// Why a carried identity was refused. Only `Changed` reports an observation
/// the Machine has actually ended, so only it may retire Controller state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum RootIdentityRefusal {
    /// The carry itself is unusable: wrong adapter, missing or relative root,
    /// oversized value, or a root this Machine does not advertise.
    Unusable(&'static str),
    /// The advertised root no longer holds the object that minted it.
    Changed(&'static str),
}

impl RootIdentityRefusal {
    pub(super) fn detail(&self) -> &'static str {
        match self {
            Self::Unusable(detail) | Self::Changed(detail) => detail,
        }
    }

    pub(super) fn is_changed(&self) -> bool {
        matches!(self, Self::Changed(_))
    }
}

/// Each tracked root holds one open directory handle, so this is also an open
/// file-descriptor budget. Only `observe_roots` inserts; an adapter request can
/// never grow this map. A configuration beyond this size advertises no identity
/// for the excess, which the Controller refuses rather than reads unfenced.
const MAX_TRACKED_ROOTS: usize = 256;

/// The exact object an incarnation was minted for. Device and inode numbers
/// alone would be unsound because the kernel reuses them: a directory deleted
/// and recreated at the same path can land on the same inode. The retained
/// handle below pins the original inode for as long as the identity exists, so
/// a replacement is necessarily a different object.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ObservedObject {
    device: u64,
    inode: u64,
    /// Present on filesystems that record it; an extra axis, never the only one.
    created: Option<std::time::SystemTime>,
    directory: bool,
}

#[derive(Debug)]
struct TrackedRoot {
    /// Kept open only to reserve the inode. It is never read or written, and
    /// grants this Machine no access it did not already have.
    _handle: std::fs::File,
    #[cfg(target_os = "linux")]
    lifetime: Arc<()>,
    object: ObservedObject,
    incarnation: String,
    admitted_path: PathBuf,
}

/// Process-local and never persisted. A restarted Machine mints fresh
/// identities, which correctly ends every Controller observation it had.
#[derive(Debug, Default)]
pub(super) struct RootIdentities {
    roots: HashMap<PathBuf, TrackedRoot>,
}

/// The advertisement path and the adapter path observe the same registry.
pub(super) type SharedRootIdentities = Arc<parking_lot::Mutex<RootIdentities>>;

/// Open the root and describe the exact object behind it. The caller decides
/// whether to retain the handle; both paths must observe through the handle so
/// the description cannot belong to a different object than the one pinned.
fn observe(path: &Path) -> Option<(std::fs::File, ObservedObject)> {
    observe_with(path, 0)
}

/// [`observe`] with extra open flags: `O_NOFOLLOW` requires the configured
/// path itself to be the directory, never a symlink to one.
fn observe_with(path: &Path, flags: libc::c_int) -> Option<(std::fs::File, ObservedObject)> {
    use std::os::unix::fs::MetadataExt as _;
    use std::os::unix::fs::OpenOptionsExt as _;
    // A replaced cwd can be a FIFO. Reject non-directories in the kernel,
    // before opening can block a Machine runtime thread waiting for a writer.
    let handle = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | flags)
        .open(path)
        .ok()?;
    let metadata = handle.metadata().ok()?;
    let object = ObservedObject {
        device: metadata.dev(),
        inode: metadata.ino(),
        created: metadata.created().ok(),
        directory: metadata.is_dir(),
    };
    Some((handle, object))
}

fn mint() -> anyhow::Result<String> {
    let mut random = [0_u8; 16];
    std::fs::File::open("/dev/urandom")
        .context("opening OS randomness")?
        .read_exact(&mut random)
        .context("reading OS randomness")?;
    let mut value = String::with_capacity(32);
    for byte in random {
        value.push_str(&format!("{byte:02x}"));
    }
    Ok(value)
}

/// Independently observed Session cwd objects. These are not advertised
/// workspace identities or Session ownership grants. FIFO eviction ends an
/// observation; re-admission always mints a new value. Retaining handles bounds
/// both inode reuse and descriptor consumption during long-lived Machines.
///
/// Separately, `admissions` remembers, per Session, the object its root held
/// when this Machine prepared that Session's workspace ([`Self::admit_prepared`])
/// (docs/widget-html.md §12.2). Observation never admits, and a durable record
/// (the Machine state directory) survives a Machine restart, so a
/// worktree-only read is bound to the object the preparation saw: a root
/// replaced afterwards, before or after a restart, is refused.
#[derive(Debug, Default)]
pub(super) struct SessionRootIdentities {
    roots: HashMap<PathBuf, TrackedRoot>,
    order: std::collections::VecDeque<PathBuf>,
    admissions: RootAdmissions,
}

/// Sessions whose admitted roots one Machine retains. A Session beyond it
/// loses its record (its worktree-only reads fail closed) until a new
/// preparation admits it again; nothing re-admits on observation.
const MAX_ADMISSIONS: usize = 4096;

/// What a preparation that admits a Session's root is: an execution
/// binding (its id names the workspace generation, so replaying the same
/// preparation keeps the record) or the workspace adapter (which reports
/// whether it created the worktree).
#[derive(Debug, Clone)]
pub(super) enum Preparation {
    Binding(String),
    Workspace { created: bool },
}

/// The object a Session's root held when its workspace was prepared.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Admission {
    session_id: String,
    root: PathBuf,
    generation: String,
    device: u64,
    inode: u64,
    /// Required: the record outlives any handle, so device and inode alone
    /// could name a directory recreated on a reused inode.
    created: std::time::Duration,
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct AdmissionFile {
    schema: u16,
    /// Oldest first.
    admissions: Vec<Admission>,
}

/// Durable per-Session admissions, persisted atomically on every change.
#[derive(Debug, Default)]
struct RootAdmissions {
    file: Option<PathBuf>,
    sessions: HashMap<String, Admission>,
    order: std::collections::VecDeque<String>,
}

impl RootAdmissions {
    fn load(file: PathBuf) -> anyhow::Result<Self> {
        let mut loaded = Self {
            file: Some(file.clone()),
            ..Self::default()
        };
        let bytes = match std::fs::read(&file) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(loaded),
            Err(error) => return Err(error).context("reading Session root admissions"),
        };
        let parsed: AdmissionFile =
            serde_json::from_slice(&bytes).context("decoding Session root admissions")?;
        anyhow::ensure!(parsed.schema == 1, "unknown Session root admission schema");
        for admission in parsed.admissions {
            loaded.order.retain(|id| id != &admission.session_id);
            loaded.order.push_back(admission.session_id.clone());
            loaded
                .sessions
                .insert(admission.session_id.clone(), admission);
        }
        Ok(loaded)
    }

    fn persist(&self) -> anyhow::Result<()> {
        let Some(file) = &self.file else {
            return Ok(());
        };
        let contents = AdmissionFile {
            schema: 1,
            admissions: self
                .order
                .iter()
                .filter_map(|id| self.sessions.get(id).cloned())
                .collect(),
        };
        let bytes = serde_json::to_vec(&contents)?;
        let directory = file.parent().context("admission file has no directory")?;
        let temp = file.with_extension("json.tmp");
        {
            use std::io::Write as _;
            let mut staged = std::fs::File::create(&temp).context("staging admissions")?;
            staged.write_all(&bytes)?;
            staged.sync_all()?;
        }
        std::fs::rename(&temp, file).context("publishing admissions")?;
        std::fs::File::open(directory)?.sync_all()?;
        Ok(())
    }

    /// Insert or replace `admission` and persist it; on a persistence
    /// failure the record is dropped (reads fail closed) and the error
    /// returned.
    fn put(&mut self, admission: Admission) -> anyhow::Result<()> {
        let id = admission.session_id.clone();
        self.order.retain(|entry| entry != &id);
        while self.order.len() >= MAX_ADMISSIONS {
            if let Some(oldest) = self.order.pop_front() {
                self.sessions.remove(&oldest);
            }
        }
        self.order.push_back(id.clone());
        self.sessions.insert(id.clone(), admission);
        if let Err(error) = self.persist() {
            self.forget(&id);
            return Err(error);
        }
        Ok(())
    }

    fn forget(&mut self, session_id: &str) {
        if self.sessions.remove(session_id).is_some() {
            self.order.retain(|entry| entry != session_id);
            let _ = self.persist();
        }
    }
}

pub(super) type SharedSessionRootIdentities = Arc<parking_lot::Mutex<SessionRootIdentities>>;

impl SessionRootIdentities {
    pub(super) fn retain_configuration(
        &mut self,
        previous: &[MachineWorkspace],
        next: &[MachineWorkspace],
    ) {
        self.roots.retain(|_, tracked| {
            !previous.iter().any(|old| {
                tracked.admitted_path.starts_with(&old.canonical_path)
                    && !next
                        .iter()
                        .any(|new| new.id == old.id && new.canonical_path == old.canonical_path)
            })
        });
        self.order.retain(|path| self.roots.contains_key(path));
    }

    /// Load the durable admissions kept in `file` (the Machine state
    /// directory). An unreadable record starts empty, so a Machine always
    /// starts: every worktree-only read then fails closed until its Session
    /// is prepared again.
    pub(super) fn load_admissions(&mut self, file: PathBuf) {
        self.admissions = RootAdmissions::load(file.clone()).unwrap_or_else(|error| {
            tracing::warn!(%error, "Session root admissions unreadable; starting without them");
            RootAdmissions {
                file: Some(file),
                ..RootAdmissions::default()
            }
        });
    }

    /// Admit `session_id`'s root right after this Machine prepared its
    /// workspace, binding the directory object to the Session and the
    /// workspace generation. Replaying the same preparation (the same
    /// execution binding, or the workspace adapter reusing the worktree it
    /// created) keeps the recorded object; only a new generation or another
    /// root replaces it, and another Session sharing the path never does. The
    /// configured path itself must be the directory (never a symlink) and
    /// must record its creation time.
    pub(super) fn admit_prepared(
        &mut self,
        session_id: &str,
        root: &str,
        preparation: Preparation,
    ) -> anyhow::Result<()> {
        let path = PathBuf::from(root);
        anyhow::ensure!(
            path.is_absolute() && root.len() <= 4096 && !session_id.is_empty(),
            "invalid Session root"
        );
        let existing = self
            .admissions
            .sessions
            .get(session_id)
            .filter(|admission| admission.root == path);
        let generation = match (&preparation, existing) {
            (Preparation::Binding(id), Some(admission))
                if admission.generation == format!("binding:{id}") =>
            {
                return Ok(());
            }
            (Preparation::Workspace { created: false }, Some(_)) => return Ok(()),
            (Preparation::Binding(id), _) => format!("binding:{id}"),
            (Preparation::Workspace { .. }, _) => format!("workspace:{}", mint()?),
        };
        let observed = observe_with(&path, libc::O_NOFOLLOW)
            .filter(|(_, object)| object.directory)
            .and_then(|(_, object)| {
                let created = object.created?.duration_since(std::time::UNIX_EPOCH).ok()?;
                Some((object, created))
            });
        let Some((object, created)) = observed else {
            // A new generation that cannot be admitted ends the old record.
            self.admissions.forget(session_id);
            anyhow::bail!("Session root is unavailable or records no creation time");
        };
        self.admissions.put(Admission {
            session_id: session_id.to_owned(),
            root: path,
            generation,
            device: object.device,
            inode: object.inode,
            created,
        })
    }

    /// The device, inode and creation time a worktree-only read of `root`
    /// for `session_id` must find: the object the Session's root was
    /// admitted with, only while the current observation `incarnation` still
    /// pins that same object.
    pub(super) fn admitted_object(
        &self,
        session_id: &str,
        root: &str,
        incarnation: &str,
    ) -> Option<(u64, u64, std::time::Duration)> {
        let path = Path::new(root);
        let admitted = self
            .admissions
            .sessions
            .get(session_id)
            .filter(|admission| admission.root == path)?;
        self.roots
            .get(path)
            .filter(|tracked| {
                tracked.incarnation == incarnation
                    && tracked.object.directory
                    && tracked.object.device == admitted.device
                    && tracked.object.inode == admitted.inode
                    && tracked
                        .object
                        .created
                        .and_then(|created| created.duration_since(std::time::UNIX_EPOCH).ok())
                        == Some(admitted.created)
            })
            .map(|_| (admitted.device, admitted.inode, admitted.created))
    }

    pub(super) fn observe(&mut self, root: &str) -> anyhow::Result<String> {
        let path = PathBuf::from(root);
        anyhow::ensure!(
            path.is_absolute() && root.len() <= 4096,
            "invalid Session root"
        );
        let admitted_path = path.canonicalize().ok();
        let observed = admitted_path
            .as_ref()
            .and_then(|_| observe(&path))
            .filter(|(_, object)| object.directory);
        let Some((handle, object)) = observed else {
            self.roots.remove(&path);
            self.order.retain(|entry| entry != &path);
            anyhow::bail!("Session root is unavailable");
        };
        if let Some(tracked) = self.roots.get(&path)
            && tracked.object == object
        {
            return Ok(tracked.incarnation.clone());
        }
        self.roots.remove(&path);
        self.order.retain(|entry| entry != &path);
        let incarnation = mint()?;
        if self.roots.len() >= MAX_TRACKED_ROOTS
            && let Some(oldest) = self.order.pop_front()
        {
            self.roots.remove(&oldest);
        }
        self.order.push_back(path.clone());
        self.roots.insert(
            path,
            TrackedRoot {
                _handle: handle,
                #[cfg(target_os = "linux")]
                lifetime: Arc::new(()),
                object,
                incarnation: incarnation.clone(),
                admitted_path: admitted_path.expect("observable canonical root"),
            },
        );
        Ok(incarnation)
    }

    pub(super) fn verify(&mut self, root: &str, incarnation: &str) -> bool {
        let path = PathBuf::from(root);
        let Some(tracked) = self.roots.get(&path) else {
            return false;
        };
        // A stale caller must not retire a newer observation.
        if tracked.incarnation != incarnation {
            return false;
        }
        if observe(&path).is_some_and(|(_, object)| object == tracked.object && object.directory) {
            return true;
        }
        self.roots.remove(&path);
        self.order.retain(|entry| entry != &path);
        false
    }

    #[cfg(target_os = "linux")]
    pub(super) fn pin(&mut self, root: &str, incarnation: &str) -> anyhow::Result<SessionRootPin> {
        anyhow::ensure!(self.verify(root, incarnation), "Session root changed");
        let tracked = self.roots.get(Path::new(root)).expect("verified root");
        let lifetime = Arc::downgrade(&tracked.lifetime);
        Ok(SessionRootPin {
            file: tracked._handle.try_clone()?,
            current: Arc::new(move || lifetime.strong_count() != 0),
        })
    }
}

#[cfg(target_os = "linux")]
pub(super) struct SessionRootPin {
    pub(super) file: std::fs::File,
    pub(super) current: Arc<dyn Fn() -> bool + Send + Sync>,
}

impl RootIdentities {
    /// Configuration admission ends identities immediately, even if a watch
    /// subscriber never consumes the intermediate snapshot. Minting remains
    /// exclusive to advertisement; this only drops original pinning handles.
    pub(super) fn retain_configuration(
        &mut self,
        previous: &[MachineWorkspace],
        next: &[MachineWorkspace],
    ) {
        self.roots.retain(|path, _| {
            previous
                .iter()
                .any(|old| Path::new(&old.canonical_path) == path)
                && previous
                    .iter()
                    .filter(|old| Path::new(&old.canonical_path) == path)
                    .all(|old| {
                        next.iter()
                            .any(|new| new.id == old.id && new.canonical_path == old.canonical_path)
                    })
        });
    }

    /// Refresh every advertised root and return the identities to advertise.
    /// A root that cannot be observed right now has no identity, so the
    /// Controller refuses to build a read scope for it rather than guessing.
    pub(super) fn observe_roots(
        &mut self,
        workspaces: &[MachineWorkspace],
    ) -> Vec<WorkspaceRootIdentity> {
        let mut advertised = Vec::with_capacity(workspaces.len());
        let mut live: HashMap<PathBuf, TrackedRoot> =
            HashMap::with_capacity(workspaces.len().min(MAX_TRACKED_ROOTS));
        for workspace in workspaces {
            let path = PathBuf::from(&workspace.canonical_path);
            // Several configured IDs may name one root. Observe it once per
            // advertisement and carry the same retained identity for every
            // alias; removing it from the old map twice would mint a second
            // identity and immediately invalidate the first alias.
            if let Some(tracked) = live.get(&path) {
                advertised.push(WorkspaceRootIdentity {
                    workspace_id: workspace.id.clone(),
                    incarnation: tracked.incarnation.clone(),
                });
                continue;
            }
            if live.len() >= MAX_TRACKED_ROOTS {
                tracing::warn!("advertised workspace root budget exceeded");
                // Later aliases of admitted roots need no additional handle.
                continue;
            }
            let Some((handle, object)) = observe(&path) else {
                continue;
            };
            if !object.directory {
                continue;
            }
            // Keep the existing identity, and its original pinning handle,
            // only for the same object. Anything else — delete/recreate, a
            // replacement worktree, a different mount at the same path — is a
            // new root and a new identity.
            let tracked = match self.roots.remove(&path) {
                Some(tracked) if tracked.object == object => tracked,
                _ => match mint() {
                    Ok(incarnation) => TrackedRoot {
                        _handle: handle,
                        #[cfg(target_os = "linux")]
                        lifetime: Arc::new(()),
                        object,
                        incarnation,
                        admitted_path: path.clone(),
                    },
                    Err(error) => {
                        tracing::warn!(
                            workspace_id = workspace.id,
                            %error,
                            "workspace root identity could not be minted"
                        );
                        continue;
                    }
                },
            };
            advertised.push(WorkspaceRootIdentity {
                workspace_id: workspace.id.clone(),
                incarnation: tracked.incarnation.clone(),
            });
            live.insert(path, tracked);
        }
        // Roots that left the configuration lose their identity entirely; a
        // later re-add observes the object again and mints a new one.
        self.roots = live;
        advertised
    }

    /// Refuse before any read when the live object is not the one that minted
    /// the carried incarnation. This runs per request, so it does not depend
    /// on an inventory refresh having observed the replacement first.
    pub(super) fn verify(
        &mut self,
        root: &str,
        incarnation: &str,
    ) -> Result<(), RootIdentityRefusal> {
        let path = PathBuf::from(root);
        if !path.is_absolute() {
            return Err(RootIdentityRefusal::Unusable(
                "workspace root identity requires an absolute root",
            ));
        }
        let Some(tracked) = self.roots.get_mut(&path) else {
            return Err(RootIdentityRefusal::Unusable(
                "workspace root is not an advertised Machine root",
            ));
        };
        if tracked.incarnation != incarnation {
            return Err(RootIdentityRefusal::Changed(
                "workspace root identity is no longer current",
            ));
        }
        let Some((_handle, object)) = observe(&path) else {
            // Mint nothing for an absent root: an entry with no object would
            // silently accept the next object created at the same path.
            self.roots.remove(&path);
            return Err(RootIdentityRefusal::Changed(
                "workspace root is no longer observable",
            ));
        };
        if object != tracked.object || !object.directory {
            // Retire the carried identity immediately. The next advertisement
            // mints a fresh one; this one can never be revived.
            self.roots.remove(&path);
            return Err(RootIdentityRefusal::Changed(
                "workspace root identity is no longer current",
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directory_observations_refuse_special_files_without_waiting_for_a_writer() {
        let parent = tempfile::tempdir().unwrap();
        let fifo = parent.path().join("fifo");
        crate::test_fifo(&fifo).unwrap();
        assert!(observe(&fifo).is_none());
        let mut identities = SessionRootIdentities::default();
        assert!(identities.observe(fifo.to_str().unwrap()).is_err());
        assert!(identities.roots.is_empty());
        let file = parent.path().join("file");
        std::fs::write(&file, "file").unwrap();
        assert!(observe(&file).is_none());
        assert!(observe(parent.path()).is_some());
    }

    #[test]
    fn session_roots_are_pinned_and_replacement_never_revives_old_observations() {
        let parent = tempfile::tempdir().unwrap();
        let path = parent.path().join("cwd");
        std::fs::create_dir(&path).unwrap();
        let root = path.to_str().unwrap();
        let mut identities = SessionRootIdentities::default();
        let first = identities.observe(root).unwrap();
        assert_eq!(identities.observe(root).unwrap(), first);
        std::fs::write(path.join("file"), "content").unwrap();
        assert!(identities.verify(root, &first));
        std::fs::rename(&path, parent.path().join("original")).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(!identities.verify(root, &first));
        let second = identities.observe(root).unwrap();
        assert_ne!(first, second);
        assert!(!identities.verify(root, &first));
        assert!(identities.verify(root, &second));
        // Even moving the original object back cannot revive a retired token.
        std::fs::remove_dir(&path).unwrap();
        std::fs::rename(parent.path().join("original"), &path).unwrap();
        assert!(!identities.verify(root, &second));
        assert!(!identities.verify(root, &first));
        assert_ne!(identities.observe(root).unwrap(), first);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn cloned_root_handle_does_not_keep_retired_authority_alive() {
        use std::os::unix::fs::MetadataExt as _;
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("root");
        std::fs::create_dir(&root).unwrap();
        let path = root.to_str().unwrap();
        let mut identities = SessionRootIdentities::default();
        let incarnation = identities.observe(path).unwrap();
        let pin = identities.pin(path, &incarnation).unwrap();
        assert!((pin.current)());
        let original_inode = pin.file.metadata().unwrap().ino();
        std::fs::rename(&root, parent.path().join("old")).unwrap();
        std::fs::create_dir(&root).unwrap();
        assert!(!identities.verify(path, &incarnation));
        assert!(!(pin.current)());
        assert_eq!(pin.file.metadata().unwrap().ino(), original_inode);
        assert_ne!(std::fs::metadata(&root).unwrap().ino(), original_inode);
        let next = identities.observe(path).unwrap();
        assert!(!(pin.current)());
        let next_pin = identities.pin(path, &next).unwrap();
        drop(identities);
        assert!(!(next_pin.current)());
    }

    #[test]
    fn session_root_eviction_is_bounded_and_old_tokens_cannot_retire_new_ones() {
        let parent = tempfile::tempdir().unwrap();
        let mut identities = SessionRootIdentities::default();
        let mut observed = Vec::new();
        for index in 0..=MAX_TRACKED_ROOTS {
            let path = parent.path().join(index.to_string());
            std::fs::create_dir(&path).unwrap();
            let root = path.to_str().unwrap().to_owned();
            let token = identities.observe(&root).unwrap();
            observed.push((root, token));
        }
        assert_eq!(identities.roots.len(), MAX_TRACKED_ROOTS);
        assert_eq!(identities.order.len(), MAX_TRACKED_ROOTS);
        assert!(!identities.verify(&observed[0].0, &observed[0].1));
        assert!(identities.verify(&observed[1].0, &observed[1].1));
        let renewed = identities.observe(&observed[0].0).unwrap();
        assert_ne!(renewed, observed[0].1);
        assert!(!identities.verify(&observed[0].0, &observed[0].1));
        assert!(identities.verify(&observed[0].0, &renewed));
        assert!(identities.observe("relative").is_err());
        assert!(
            identities
                .observe(parent.path().join("absent").to_str().unwrap())
                .is_err()
        );
    }

    /// Admissions are bound to the Session and its workspace generation,
    /// made only by a preparation, never by an observation, and survive a
    /// Machine restart and the eviction of observations: a root replaced
    /// afterwards is refused until an authorized preparation admits again.
    #[test]
    fn session_roots_are_admitted_only_by_preparation_and_survive_restarts() {
        let parent = tempfile::tempdir().unwrap();
        let state = parent.path().join("state");
        std::fs::create_dir(&state).unwrap();
        let file = state.join("session-root-admissions.json");
        let path = parent.path().join("worktree");
        std::fs::create_dir(&path).unwrap();
        let root = path.to_str().unwrap();
        let fresh = || {
            let mut identities = SessionRootIdentities::default();
            identities.load_admissions(file.clone());
            identities
        };
        let mut identities = fresh();
        // Observation alone admits nothing.
        let first = identities.observe(root).unwrap();
        assert_eq!(identities.admitted_object("a", root, &first), None);
        let binding = |id: &str| Preparation::Binding(id.to_owned());
        if identities.admit_prepared("a", root, binding("b1")).is_err() {
            // A filesystem without creation times admits nothing.
            return;
        }
        let admitted = identities.admitted_object("a", root, &first).unwrap();
        // Another Session sharing the path has no admission of its own, and
        // its preparation never rebinds this Session's.
        assert_eq!(identities.admitted_object("b", root, &first), None);
        // The root is replaced; observations are evicted; the Machine
        // restarts. Nothing re-admits the replacement.
        std::fs::rename(&path, parent.path().join("moved")).unwrap();
        std::fs::create_dir(&path).unwrap();
        for index in 0..=MAX_TRACKED_ROOTS {
            let other = parent.path().join(format!("o{index}"));
            std::fs::create_dir(&other).unwrap();
            identities.observe(other.to_str().unwrap()).unwrap();
        }
        let mut restarted = fresh();
        let replaced = restarted.observe(root).unwrap();
        assert_eq!(restarted.admitted_object("a", root, &replaced), None);
        // Replaying the same preparation keeps the recorded object, so the
        // replacement is still refused; another Session's preparation of
        // the same path binds only that Session.
        restarted.admit_prepared("a", root, binding("b1")).unwrap();
        assert_eq!(restarted.admitted_object("a", root, &replaced), None);
        restarted.admit_prepared("b", root, binding("b9")).unwrap();
        assert!(restarted.admitted_object("b", root, &replaced).is_some());
        assert_eq!(restarted.admitted_object("a", root, &replaced), None);
        // The workspace adapter reusing the worktree it created keeps the
        // record; a new generation (a new binding) admits what is there.
        restarted
            .admit_prepared("a", root, Preparation::Workspace { created: false })
            .unwrap();
        assert_eq!(restarted.admitted_object("a", root, &replaced), None);
        restarted.admit_prepared("a", root, binding("b2")).unwrap();
        let now = restarted.admitted_object("a", root, &replaced).unwrap();
        assert_ne!((now.0, now.1), (admitted.0, admitted.1));
        assert_eq!(
            fresh().admissions.sessions["a"].generation,
            "binding:b2",
            "persisted"
        );
        // A symlinked root is never admitted, and ends the old record.
        std::fs::remove_dir(&path).unwrap();
        std::os::unix::fs::symlink(parent.path().join("moved"), &path).unwrap();
        assert!(restarted.admit_prepared("a", root, binding("b3")).is_err());
        assert!(!fresh().admissions.sessions.contains_key("a"));
    }

    #[test]
    fn session_configuration_aba_retires_only_roots_under_withdrawn_configuration() {
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let mut identities = SessionRootIdentities::default();
        let a = first.path().to_str().unwrap();
        let b = second.path().to_str().unwrap();
        let original = identities.observe(a).unwrap();
        let independent = identities.observe(b).unwrap();
        let both = [workspace("a", first.path()), workspace("b", second.path())];
        identities.retain_configuration(&both, &both[1..]);
        // No intermediate observation is needed to retire A's old token.
        identities.retain_configuration(&both[1..], &both);
        assert!(!identities.verify(a, &original));
        assert!(identities.verify(b, &independent));
        assert_ne!(identities.observe(a).unwrap(), original);
        assert_eq!(identities.order.len(), identities.roots.len());
    }

    #[test]
    fn session_configuration_retirement_uses_the_original_symlink_target() {
        let parent = tempfile::tempdir().unwrap();
        let original = parent.path().join("original");
        let other = parent.path().join("other");
        let alias = parent.path().join("alias");
        std::fs::create_dir(&original).unwrap();
        std::fs::create_dir(&other).unwrap();
        std::os::unix::fs::symlink(&original, &alias).unwrap();
        let mut identities = SessionRootIdentities::default();
        let root = alias.to_str().unwrap();
        let first = identities.observe(root).unwrap();
        std::fs::remove_file(&alias).unwrap();
        std::os::unix::fs::symlink(&other, &alias).unwrap();
        identities.retain_configuration(&[workspace("original", &original)], &[]);
        std::fs::remove_file(&alias).unwrap();
        std::os::unix::fs::symlink(&original, &alias).unwrap();
        assert!(!identities.verify(root, &first));
        assert_ne!(identities.observe(root).unwrap(), first);
    }

    fn workspace(id: &str, path: &Path) -> MachineWorkspace {
        MachineWorkspace {
            id: id.into(),
            display_name: id.into(),
            canonical_path: path.display().to_string(),
        }
    }

    #[test]
    fn an_unchanged_root_keeps_exactly_one_identity() {
        let root = tempfile::tempdir().expect("temp");
        let roots = [workspace("main", root.path())];
        let mut identities = RootIdentities::default();
        let first = identities.observe_roots(&roots);
        let second = identities.observe_roots(&roots);
        assert_eq!(first.len(), 1);
        assert_eq!(first, second);
        assert!(first[0].is_well_formed());
        // Unrelated content changes are not root replacement.
        std::fs::write(root.path().join("file.txt"), b"x").expect("write");
        assert_eq!(identities.observe_roots(&roots), first);
        assert!(
            identities
                .verify(&roots[0].canonical_path, &first[0].incarnation)
                .is_ok()
        );
    }

    #[test]
    fn a_replaced_root_cannot_keep_or_revive_its_identity() {
        let parent = tempfile::tempdir().expect("temp");
        let path = parent.path().join("root");
        std::fs::create_dir(&path).expect("create");
        let roots = [workspace("main", &path)];
        let mut identities = RootIdentities::default();
        let original = identities.observe_roots(&roots);
        let incarnation = original[0].incarnation.clone();
        std::fs::remove_dir_all(&path).expect("remove");
        std::fs::create_dir(&path).expect("recreate");
        // The Machine refuses before re-advertising anything: the per-request
        // check does not wait for an inventory refresh.
        let refusal = identities
            .verify(&roots[0].canonical_path, &incarnation)
            .expect_err("replaced root must refuse");
        assert!(refusal.is_changed());
        assert!(refusal.detail().contains("no longer current"));
        let replaced = identities.observe_roots(&roots);
        assert_eq!(replaced.len(), 1);
        assert_ne!(replaced[0].incarnation, incarnation);
        // The retired value stays retired even though the path is live again.
        assert!(
            identities
                .verify(&roots[0].canonical_path, &incarnation)
                .is_err()
        );
        assert!(
            identities
                .verify(&roots[0].canonical_path, &replaced[0].incarnation)
                .is_ok()
        );
    }

    /// Device and inode numbers are reused: without the retained handle this
    /// sequence can hand a recreated directory the old inode number, and
    /// the fence would silently pass.
    #[test]
    fn the_retained_handle_is_what_makes_inode_comparison_sound() {
        use std::os::unix::fs::MetadataExt as _;
        let parent = tempfile::tempdir().expect("temp");
        let path = parent.path().join("root");
        std::fs::create_dir(&path).expect("create");
        // Unpinned: the kernel is free to hand back the same inode number.
        std::fs::remove_dir(&path).expect("remove");
        std::fs::create_dir(&path).expect("recreate");
        let unpinned = std::fs::metadata(&path).expect("stat").ino();
        let mut identities = RootIdentities::default();
        assert_eq!(
            identities.observe_roots(&[workspace("main", &path)]).len(),
            1
        );
        std::fs::remove_dir(&path).expect("remove");
        std::fs::create_dir(&path).expect("recreate");
        let pinned = std::fs::metadata(&path).expect("stat").ino();
        assert_ne!(
            pinned, unpinned,
            "the tracked handle must reserve {unpinned}"
        );
        // The earlier unpinned inode may legitimately be reused here. Only
        // the inode retained by RootIdentities is reserved by this contract.
    }

    #[test]
    fn a_removed_root_has_no_identity_and_no_tracked_entry() {
        let parent = tempfile::tempdir().expect("temp");
        let path = parent.path().join("root");
        std::fs::create_dir(&path).expect("create");
        let roots = [workspace("main", &path)];
        let mut identities = RootIdentities::default();
        let original = identities.observe_roots(&roots);
        std::fs::remove_dir(&path).expect("remove");
        assert!(identities.observe_roots(&roots).is_empty());
        assert!(
            identities
                .verify(&roots[0].canonical_path, &original[0].incarnation)
                .is_err()
        );
        // A file at the same path is not a workspace root either.
        std::fs::write(&path, b"x").expect("write");
        assert!(identities.observe_roots(&roots).is_empty());
    }

    #[test]
    fn unadvertised_relative_and_foreign_roots_are_refused() {
        let root = tempfile::tempdir().expect("temp");
        let other = tempfile::tempdir().expect("temp");
        let roots = [workspace("main", root.path())];
        let mut identities = RootIdentities::default();
        let advertised = identities.observe_roots(&roots);
        // An unusable carry is a Controller/protocol error, never evidence
        // that this Machine ended an observation.
        for unusable in [
            identities.verify("relative/path", "x").unwrap_err(),
            identities
                .verify(
                    &other.path().display().to_string(),
                    &advertised[0].incarnation,
                )
                .unwrap_err(),
        ] {
            assert!(!unusable.is_changed());
        }
        // A wrong value for an advertised root did end an observation.
        assert!(
            identities
                .verify(&roots[0].canonical_path, "not-the-minted-value")
                .unwrap_err()
                .is_changed()
        );
    }

    #[test]
    fn dropping_a_root_from_the_configuration_ends_its_identity() {
        let first = tempfile::tempdir().expect("temp");
        let second = tempfile::tempdir().expect("temp");
        let both = [workspace("a", first.path()), workspace("b", second.path())];
        let mut identities = RootIdentities::default();
        let advertised = identities.observe_roots(&both);
        assert_eq!(advertised.len(), 2);
        let dropped = advertised
            .iter()
            .find(|entry| entry.workspace_id == "b")
            .expect("b")
            .clone();
        let kept = advertised
            .iter()
            .find(|entry| entry.workspace_id == "a")
            .expect("a")
            .clone();
        let only_first = [both[0].clone()];
        assert_eq!(identities.observe_roots(&only_first), vec![kept.clone()]);
        assert!(
            identities
                .verify(&both[1].canonical_path, &dropped.incarnation)
                .is_err()
        );
        // The unrelated root is independent and keeps its original identity.
        assert!(
            identities
                .verify(&both[0].canonical_path, &kept.incarnation)
                .is_ok()
        );
        // Re-adding the dropped root mints a new identity, never the old one.
        let readded = identities.observe_roots(&both);
        assert_ne!(
            readded
                .iter()
                .find(|entry| entry.workspace_id == "b")
                .expect("b")
                .incarnation,
            dropped.incarnation
        );
    }

    #[test]
    fn minted_identities_are_unique_and_well_formed() {
        let first = tempfile::tempdir().expect("temp");
        let second = tempfile::tempdir().expect("temp");
        let mut identities = RootIdentities::default();
        let advertised = identities
            .observe_roots(&[workspace("a", first.path()), workspace("b", second.path())]);
        assert_eq!(advertised.len(), 2);
        assert_ne!(advertised[0].incarnation, advertised[1].incarnation);
        for entry in &advertised {
            assert!(entry.is_well_formed());
            assert_eq!(entry.incarnation.len(), 32);
        }
    }

    #[test]
    fn aliases_share_one_current_identity_across_advertisements_and_replacement() {
        let parent = tempfile::tempdir().unwrap();
        let path = parent.path().join("root");
        std::fs::create_dir(&path).unwrap();
        let roots = [workspace("a", &path), workspace("b", &path)];
        let mut identities = RootIdentities::default();
        let first = identities.observe_roots(&roots);
        assert_eq!(first.len(), 2);
        assert_eq!(first[0].incarnation, first[1].incarnation);
        for root in &first {
            identities
                .verify(path.to_str().unwrap(), &root.incarnation)
                .unwrap();
        }
        assert_eq!(identities.observe_roots(&roots), first);
        assert_eq!(identities.roots.len(), 1);

        std::fs::remove_dir(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(
            identities
                .verify(path.to_str().unwrap(), &first[0].incarnation)
                .is_err()
        );
        let replacement = identities.observe_roots(&roots);
        assert_eq!(replacement[0].incarnation, replacement[1].incarnation);
        assert_ne!(replacement[0].incarnation, first[0].incarnation);
        assert_eq!(identities.observe_roots(&roots), replacement);

        // Removing one configured alias still retires the shared identity,
        // even without advertising the intermediate configuration.
        identities.retain_configuration(&roots, &roots[..1]);
        assert!(
            identities
                .verify(path.to_str().unwrap(), &replacement[0].incarnation)
                .is_err()
        );
        let returned = identities.observe_roots(&roots);
        assert_eq!(returned[0].incarnation, returned[1].incarnation);
        assert_ne!(returned[0].incarnation, replacement[0].incarnation);
    }

    #[test]
    fn handle_budget_counts_objects_and_keeps_aliases_after_overflow() {
        let parent = tempfile::tempdir().unwrap();
        let mut roots = Vec::new();
        for index in 0..=MAX_TRACKED_ROOTS {
            let path = parent.path().join(index.to_string());
            std::fs::create_dir(&path).unwrap();
            roots.push(workspace(&index.to_string(), &path));
        }
        roots.push(workspace("alias", Path::new(&roots[0].canonical_path)));
        let mut identities = RootIdentities::default();
        let advertised = identities.observe_roots(&roots);
        assert_eq!(identities.roots.len(), MAX_TRACKED_ROOTS);
        assert_eq!(advertised.len(), MAX_TRACKED_ROOTS + 1);
        assert_eq!(advertised.last().unwrap().workspace_id, "alias");
        assert_eq!(
            advertised.last().unwrap().incarnation,
            advertised[0].incarnation
        );
        assert!(
            identities
                .verify(&roots[MAX_TRACKED_ROOTS].canonical_path, "unminted")
                .is_err()
        );
        assert_eq!(identities.observe_roots(&roots), advertised);
    }
}
