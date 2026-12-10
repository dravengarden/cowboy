//! Linux filesystem admission. All mutations are relative to an observed
//! directory handle. Lock files and Cargo's outputs outside incremental are
//! never removed, even on terminal deletion.
use super::{Detached, Layout};
use anyhow::{Context as _, Result, ensure};
use rustix::fs::{
    AtFlags, FlockOperation, Mode, OFlags, RenameFlags, ResolveFlags, flock, openat2,
    renameat_with, unlinkat,
};
use std::collections::HashSet;
use std::fs::{self, File, Metadata};
use std::io;
use std::os::fd::AsRawFd as _;
use std::os::unix::fs::MetadataExt as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

mod lease;
mod processes;

const MAX_ENTRIES: usize = 100_000;
const MAX_PROFILES: usize = 64;
const PASS_BUDGET: Duration = Duration::from_secs(5);
const LOCK_NAMES: [&str; 3] = [".cargo-lock", ".cargo-build-lock", ".cargo-artifact-lock"];
type Identity = (u64, u64);

fn identity(meta: &Metadata) -> Identity {
    (meta.dev(), meta.ino())
}

fn fd_path(file: &File) -> PathBuf {
    PathBuf::from(format!("/proc/self/fd/{}", file.as_raw_fd()))
}

fn directory(parent: &File, name: &Path) -> Result<File> {
    Ok(openat2(
        parent,
        name,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::CLOEXEC,
        Mode::empty(),
        ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_XDEV,
    )?
    .into())
}

fn absolute_directory(path: &Path) -> Result<File> {
    let root = File::open("/")?;
    let parent = path.parent().context("Cargo directory has no parent")?;
    let name = path.file_name().context("Cargo directory has no name")?;
    let relative = parent.strip_prefix("/")?;
    let relative = if relative.as_os_str().is_empty() {
        Path::new(".")
    } else {
        relative
    };
    let parent: File = openat2(
        &root,
        relative,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::CLOEXEC,
        Mode::empty(),
        ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS,
    )?
    .into();
    directory(&parent, Path::new(name))
}

fn regular(parent: &File, name: &Path, flags: OFlags) -> Result<File> {
    let file: File = openat2(
        parent,
        name,
        flags | OFlags::NONBLOCK | OFlags::CLOEXEC,
        Mode::empty(),
        ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_XDEV,
    )?
    .into();
    ensure!(file.metadata()?.is_file(), "not a regular Cargo entry");
    Ok(file)
}

fn budget(deadline: Instant) -> Result<()> {
    ensure!(
        Instant::now() < deadline,
        "Cargo reclaim observation budget exhausted"
    );
    Ok(())
}

fn marked_build(build: &File) -> Result<()> {
    regular(build, Path::new(".rustc_info.json"), OFlags::RDONLY)?;
    Ok(())
}

/// Discover direct profiles and target-triple profiles, but do not descend
/// arbitrarily into (for example) a dependency's build script output.
fn profiles(build: &File, deadline: Instant) -> Result<Vec<PathBuf>> {
    let mut profiles = Vec::new();
    for entry in fs::read_dir(fd_path(build))? {
        budget(deadline)?;
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let name = PathBuf::from(entry.file_name());
        if !possible_profile(&name) {
            continue;
        }
        let parent = directory(build, &name)?;
        if has_incremental(&parent)? {
            profiles.push(name);
        } else if !has_profile_lock(&parent)? {
            for child in fs::read_dir(fd_path(&parent))? {
                budget(deadline)?;
                let child = child?;
                if child.file_type()?.is_dir()
                    && possible_profile(Path::new(&child.file_name()))
                    && has_incremental(&directory(&parent, Path::new(&child.file_name()))?)?
                {
                    profiles.push(name.join(child.file_name()));
                }
                ensure!(profiles.len() <= MAX_PROFILES, "too many Cargo profiles");
            }
        }
        ensure!(profiles.len() <= MAX_PROFILES, "too many Cargo profiles");
    }
    profiles.sort_by_key(|path| {
        let gate = path
            .file_name()
            .is_some_and(|name| name.to_string_lossy().starts_with("gate-"));
        (!gate, path.clone())
    });
    Ok(profiles)
}

fn possible_profile(name: &Path) -> bool {
    let name = name.to_string_lossy();
    !name.starts_with('.')
        && !matches!(name.as_ref(), "deps" | "build" | "examples" | "incremental")
}

fn has_profile_lock(profile: &File) -> Result<bool> {
    for name in LOCK_NAMES {
        match fs::symlink_metadata(fd_path(profile).join(name)) {
            Ok(_) => return Ok(true),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    Ok(false)
}

fn has_incremental(profile: &File) -> Result<bool> {
    match fs::symlink_metadata(fd_path(profile).join("incremental")) {
        Ok(meta) => Ok(meta.is_dir()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

struct Node {
    path: PathBuf,
    id: Identity,
    directory: bool,
}

struct Tree {
    nodes: Vec<Node>,
    ids: HashSet<Identity>,
    bytes: u64,
}

impl Tree {
    fn observe(root: &File, deadline: Instant, authorized: &impl Fn() -> bool) -> Result<Self> {
        let mut tree = Self {
            nodes: Vec::new(),
            ids: HashSet::new(),
            bytes: 0,
        };
        tree.ids.insert(identity(&root.metadata()?));
        let mut pending = vec![PathBuf::new()];
        while let Some(relative) = pending.pop() {
            budget(deadline)?;
            ensure!(authorized(), "Cargo reclaim authority changed");
            let dir = if relative.as_os_str().is_empty() {
                root.try_clone()?
            } else {
                directory(root, &relative)?
            };
            for entry in fs::read_dir(fd_path(&dir))? {
                budget(deadline)?;
                ensure!(authorized(), "Cargo reclaim authority changed");
                ensure!(
                    tree.nodes.len() < MAX_ENTRIES,
                    "Cargo incremental observation entry limit"
                );
                let entry = entry?;
                let path = relative.join(entry.file_name());
                let node = tree.observe_node(root, &path, &entry.file_type()?)?;
                if node.directory {
                    pending.push(path);
                }
            }
        }
        Ok(tree)
    }

    fn observe_node(&mut self, root: &File, path: &Path, ty: &fs::FileType) -> Result<&Node> {
        let file = if ty.is_dir() {
            directory(root, path)?
        } else {
            ensure!(ty.is_file(), "non-regular entry in Cargo incremental tree");
            lease::probe(regular(root, path, OFlags::RDONLY)?)?
        };
        let metadata = file.metadata()?;
        let id = identity(&metadata);
        if self.ids.insert(id) {
            self.bytes = self
                .bytes
                .saturating_add(metadata.blocks().saturating_mul(512));
        }
        self.nodes.push(Node {
            path: path.to_owned(),
            id,
            directory: metadata.is_dir(),
        });
        Ok(self.nodes.last().expect("just pushed"))
    }
}

/// Both lock families are needed when Cargo separates final artifacts from
/// intermediates. Never create missing locks or wait on a busy one.
struct LockSet {
    observations: Vec<(File, &'static str, Option<Identity>)>,
    _locks: Vec<File>,
    target_profile: File,
}

impl LockSet {
    fn verify(&self) -> Result<()> {
        for (parent, name, expected) in &self.observations {
            let current = match regular(parent, Path::new(name), OFlags::RDONLY) {
                Ok(file) => {
                    let meta = file.metadata()?;
                    ensure!(meta.nlink() == 1, "Cargo lock has another name");
                    Some(identity(&meta))
                }
                Err(error) if missing(&error) => None,
                Err(error) => return Err(error),
            };
            ensure!(current == *expected, "Cargo lock pathname changed");
        }
        Ok(())
    }
}

fn lock_profile(build: &File, target: &File, profile: &File, relative: &Path) -> Result<LockSet> {
    let target_profile = directory(target, relative)?;
    let mut locks = Vec::new();
    let mut observations = Vec::new();
    let mut ids = HashSet::new();
    let mut build_lock = false;
    let mut artifact_lock = false;
    for (parent, profile_kind) in [(build, 0), (target, 0), (profile, 1), (&target_profile, 2)] {
        for name in LOCK_NAMES {
            let lock = match regular(parent, Path::new(name), OFlags::RDWR) {
                Ok(lock) => lock,
                Err(error) if missing(&error) => {
                    observations.push((parent.try_clone()?, name, None));
                    continue;
                }
                Err(error) => return Err(error),
            };
            build_lock |= profile_kind == 1 && name != ".cargo-artifact-lock";
            artifact_lock |= profile_kind == 2 && name != ".cargo-build-lock";
            let metadata = lock.metadata()?;
            ensure!(metadata.nlink() == 1, "Cargo lock has another name");
            let id = identity(&metadata);
            observations.push((parent.try_clone()?, name, Some(id)));
            if ids.insert(id) {
                flock(&lock, FlockOperation::NonBlockingLockExclusive)
                    .context("Cargo build lock is busy")?;
                // OFD locks conflict with POSIX record locks too, but unlike
                // F_SETLK cannot be released by closing an unrelated handle.
                try_record_lock(&lock)?;
                locks.push(lock);
            }
        }
    }
    ensure!(
        build_lock && artifact_lock,
        "missing Cargo profile lock evidence"
    );
    Ok(LockSet {
        observations,
        _locks: locks,
        target_profile,
    })
}

#[allow(unsafe_code)]
fn try_record_lock(lock: &File) -> Result<()> {
    // SAFETY: flock is a plain C struct, zero initializes its length and
    // start to the whole file. The live descriptor and record stay valid
    // throughout the nonblocking F_OFD_SETLK call.
    let mut record: libc::flock = unsafe { std::mem::zeroed() };
    record.l_type = libc::F_WRLCK.try_into()?;
    record.l_whence = libc::SEEK_SET.try_into()?;
    let rc = unsafe { libc::fcntl(lock.as_raw_fd(), libc::F_OFD_SETLK, &raw const record) };
    if rc == -1 {
        return Err(io::Error::last_os_error().into());
    }
    Ok(())
}

fn missing(error: &anyhow::Error) -> bool {
    error.downcast_ref::<rustix::io::Errno>() == Some(&rustix::io::Errno::NOENT)
        || error
            .downcast_ref::<io::Error>()
            .is_some_and(|e| e.kind() == io::ErrorKind::NotFound)
}

pub(super) fn detach<G>(
    layout: &Layout,
    authorized: impl Fn() -> bool,
    commit: impl Fn() -> Option<G>,
) -> Result<Vec<Detached>> {
    // Ordinary user Machines intentionally refuse if the host /proc view is
    // incomplete. Never turn an unreadable process into evidence of idleness.
    processes::require_host_visibility()?;
    let build = absolute_directory(&layout.build)?;
    marked_build(&build)?;
    let target = absolute_directory(&layout.target)?;
    let mut marker = regular(&target, Path::new("CACHEDIR.TAG"), OFlags::RDONLY)?;
    let mut signature = [0_u8; 44];
    std::io::Read::read_exact(&mut marker, &mut signature)?;
    ensure!(
        &signature == b"Signature: 8a477f597d28d172789f06886806bc55\n",
        "missing Cargo cache tag"
    );
    let deadline = Instant::now() + PASS_BUDGET;
    let mut detached = Vec::new();
    for relative in profiles(&build, deadline)? {
        if !authorized() || budget(deadline).is_err() {
            break;
        }
        let result = detach_profile(
            layout,
            &build,
            &target,
            &relative,
            deadline,
            &authorized,
            &commit,
            processes::no_references,
        );
        match result {
            Ok(entry) => detached.push(entry),
            Err(error) => {
                tracing::debug!(profile = %relative.display(), %error, "preserving Cargo profile")
            }
        }
    }
    Ok(detached)
}

#[allow(clippy::too_many_arguments)]
fn detach_profile<G>(
    layout: &Layout,
    build: &File,
    target: &File,
    relative: &Path,
    deadline: Instant,
    authorized: &impl Fn() -> bool,
    commit: &impl Fn() -> Option<G>,
    no_references: impl Fn(&Path, &HashSet<Identity>, i32, Instant, &dyn Fn() -> bool) -> Result<()>,
) -> Result<Detached> {
    let profile = directory(build, relative)?;
    let incremental = directory(&profile, Path::new("incremental"))?;
    let original = identity(&incremental.metadata()?);
    let logical = layout.build.join(relative).join("incremental");
    // Refuse a running Cargo build before traversing or probing any data.
    // Hold its existing nonblocking fences through the bounded observation
    // and atomic detach, never through the asynchronous unlink.
    let locks = lock_profile(build, target, &profile, relative)?;
    let mut tree = Tree::observe(&incremental, deadline, authorized)?;
    no_references(
        &logical,
        &tree.ids,
        incremental.as_raw_fd(),
        deadline,
        authorized,
    )?;
    budget(deadline)?;
    let commit_guard = commit().context("Session lifecycle changed before Cargo detach")?;
    ensure!(authorized(), "Cargo reclaim authority changed");
    ensure!(
        identity(&absolute_directory(&layout.build)?.metadata()?) == identity(&build.metadata()?),
        "Cargo build root changed"
    );
    ensure!(
        identity(&absolute_directory(&layout.target)?.metadata()?) == identity(&target.metadata()?),
        "Cargo target root changed"
    );
    ensure!(
        identity(&directory(build, relative)?.metadata()?) == identity(&profile.metadata()?),
        "Cargo profile changed"
    );
    ensure!(
        identity(&directory(target, relative)?.metadata()?)
            == identity(&locks.target_profile.metadata()?),
        "Cargo artifact profile changed"
    );
    ensure!(
        identity(&directory(&profile, Path::new("incremental"))?.metadata()?) == original,
        "Cargo incremental directory changed"
    );
    locks.verify()?;
    budget(deadline)?;
    ensure!(authorized(), "Cargo reclaim authority changed");
    let name = format!(".cowboy-incremental-{}.quarantine", uuid::Uuid::new_v4());
    renameat_with(
        &profile,
        "incremental",
        &profile,
        name.as_str(),
        RenameFlags::NOREPLACE,
    )?;
    let moved = directory(&profile, Path::new(&name));
    if !moved.is_ok_and(|file| {
        file.metadata()
            .is_ok_and(|meta| identity(&meta) == original)
    }) {
        // Do not unlink an object that raced our pathname check. Never replace
        // a new incremental directory that Cargo may have created.
        let _ = renameat_with(
            &profile,
            name.as_str(),
            &profile,
            "incremental",
            RenameFlags::NOREPLACE,
        );
        anyhow::bail!("Cargo incremental identity changed during quarantine");
    }
    drop(commit_guard);
    drop(locks);
    // Parents are always removed after their observed children.
    tree.nodes
        .sort_by_key(|node| std::cmp::Reverse(node.path.components().count()));
    Ok(Detached {
        path: logical,
        bytes: tree.bytes,
        quarantine: Quarantine {
            profile,
            name,
            original,
            tree,
        },
    })
}

pub(super) struct Quarantine {
    profile: File,
    name: String,
    original: Identity,
    tree: Tree,
}

pub(super) fn unlink(entry: &Detached) -> io::Result<()> {
    let quarantine = &entry.quarantine;
    let result = (|| {
        let root = directory(&quarantine.profile, Path::new(&quarantine.name))?;
        let logical = entry
            .path
            .parent()
            .context("incremental parent missing")?
            .join(&quarantine.name);
        ensure!(
            identity(&absolute_directory(&logical)?.metadata()?) == quarantine.original,
            "quarantine moved"
        );
        processes::no_references(
            &logical,
            &quarantine.tree.ids,
            root.as_raw_fd(),
            Instant::now() + PASS_BUDGET,
            &|| true,
        )?;
        unlink_observed(quarantine)
    })();
    result.map_err(io::Error::other)
}

fn unlink_observed(quarantine: &Quarantine) -> Result<()> {
    let root = directory(&quarantine.profile, Path::new(&quarantine.name))?;
    ensure!(
        identity(&root.metadata()?) == quarantine.original,
        "quarantine was replaced"
    );
    let deadline = Instant::now() + Duration::from_secs(30);
    for node in &quarantine.tree.nodes {
        budget(deadline)?;
        let parent = node
            .path
            .parent()
            .context("incremental entry has no parent")?;
        let parent = if parent.as_os_str().is_empty() {
            root.try_clone()?
        } else {
            directory(&root, parent)?
        };
        let name = node
            .path
            .file_name()
            .context("incremental entry has no name")?;
        let file = if node.directory {
            directory(&parent, Path::new(name))?
        } else {
            regular(&parent, Path::new(name), OFlags::RDONLY)?
        };
        ensure!(
            identity(&file.metadata()?) == node.id,
            "quarantined entry changed"
        );
        unlinkat(
            &parent,
            name,
            if node.directory {
                AtFlags::REMOVEDIR
            } else {
                AtFlags::empty()
            },
        )?;
    }
    ensure!(
        identity(&directory(&quarantine.profile, Path::new(&quarantine.name))?.metadata()?)
            == quarantine.original,
        "quarantine was replaced"
    );
    unlinkat(
        &quarantine.profile,
        quarantine.name.as_str(),
        AtFlags::REMOVEDIR,
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn fixture() -> (tempfile::TempDir, Layout) {
        let temp = tempfile::tempdir().unwrap();
        let build = temp.path().join("target");
        fs::create_dir_all(build.join("gate-clippy/incremental/state")).unwrap();
        fs::create_dir_all(build.join("debug/incremental")).unwrap();
        fs::create_dir_all(build.join("gate-clippy/deps")).unwrap();
        for profile in ["gate-clippy", "debug"] {
            fs::write(build.join(profile).join(".cargo-lock"), "").unwrap();
        }
        fs::write(build.join("gate-clippy/deps/binary"), "keep").unwrap();
        fs::write(
            build.join("gate-clippy/incremental/state/work"),
            "regenerable",
        )
        .unwrap();
        fs::write(build.join(".rustc_info.json"), "{}").unwrap();
        let layout = Layout {
            target: build.clone(),
            build,
        };
        (temp, layout)
    }

    fn attempt(layout: &Layout, authorization: bool) -> Result<Detached> {
        let build = absolute_directory(&layout.build)?;
        detach_profile(
            layout,
            &build,
            &build,
            Path::new("gate-clippy"),
            Instant::now() + PASS_BUDGET,
            &|| authorization,
            &|| Some(()),
            |_, _, _, _, _| Ok(()),
        )
    }

    #[test]
    fn quarantine_detaches_only_incremental_gate_profiles_first() {
        let (_temp, layout) = fixture();
        let build = absolute_directory(&layout.build).unwrap();
        assert_eq!(
            profiles(&build, Instant::now() + PASS_BUDGET).unwrap(),
            [PathBuf::from("gate-clippy"), PathBuf::from("debug")]
        );
        let detached = attempt(&layout, true).unwrap();
        assert!(detached.bytes > 0);
        assert!(!layout.build.join("gate-clippy/incremental").exists());
        fs::create_dir(layout.build.join("gate-clippy/incremental")).unwrap();
        fs::write(layout.build.join("gate-clippy/incremental/new"), "keep").unwrap();
        unlink_observed(&detached.quarantine).unwrap();
        assert!(layout.build.join("gate-clippy/incremental/new").is_file());
        assert!(layout.build.join("gate-clippy/deps/binary").is_file());
        assert!(layout.build.join("gate-clippy/.cargo-lock").is_file());
        assert!(layout.build.join("debug/incremental").is_dir());
    }

    #[test]
    fn busy_lock_unknown_entries_and_revoked_authority_refuse() {
        let (_temp, layout) = fixture();
        let file = File::open(layout.build.join("gate-clippy/.cargo-lock")).unwrap();
        flock(&file, FlockOperation::NonBlockingLockExclusive).unwrap();
        assert!(attempt(&layout, true).is_err());
        drop(file);
        assert!(attempt(&layout, false).is_err());
        let state = layout.build.join("gate-clippy/incremental/state");
        symlink(layout.build.join("gate-clippy/deps"), state.join("link")).unwrap();
        assert!(attempt(&layout, true).is_err());
        fs::remove_file(state.join("link")).unwrap();
        assert!(state.join("work").is_file());
        fs::remove_file(layout.build.join("gate-clippy/.cargo-lock")).unwrap();
        assert!(attempt(&layout, true).is_err());
    }

    #[test]
    fn redirected_artifact_lock_and_replaced_lock_are_refused() {
        let (temp, mut layout) = fixture();
        let build = absolute_directory(&layout.build).unwrap();
        layout.target = temp.path().join("artifacts");
        fs::create_dir_all(layout.target.join("gate-clippy")).unwrap();
        let artifact = layout.target.join("gate-clippy/.cargo-artifact-lock");
        fs::write(&artifact, "").unwrap();
        let target = absolute_directory(&layout.target).unwrap();
        let lock = File::open(&artifact).unwrap();
        flock(&lock, FlockOperation::NonBlockingLockExclusive).unwrap();
        let attempt = || {
            detach_profile(
                &layout,
                &build,
                &target,
                Path::new("gate-clippy"),
                Instant::now() + PASS_BUDGET,
                &|| true,
                &|| Some(()),
                |_, _, _, _, _| Ok(()),
            )
        };
        assert!(attempt().is_err());
        drop(lock);
        assert!(
            detach_profile(
                &layout,
                &build,
                &target,
                Path::new("gate-clippy"),
                Instant::now() + PASS_BUDGET,
                &|| true,
                &|| Some(()),
                |_, _, _, _, _| {
                    fs::rename(&artifact, artifact.with_extension("old"))?;
                    fs::write(&artifact, "")?;
                    Ok(())
                },
            )
            .is_err()
        );
        assert!(
            layout
                .build
                .join("gate-clippy/incremental/state/work")
                .is_file()
        );
        let detached = attempt().unwrap();
        unlink_observed(&detached.quarantine).unwrap();
        assert!(artifact.is_file());
    }

    #[test]
    fn a_reference_observation_refuses_before_detachment() {
        let (_temp, layout) = fixture();
        let build = absolute_directory(&layout.build).unwrap();
        assert!(
            detach_profile(
                &layout,
                &build,
                &build,
                Path::new("gate-clippy"),
                Instant::now() + PASS_BUDGET,
                &|| true,
                &|| Some(()),
                |_, _, _, _, _| anyhow::bail!("reference")
            )
            .is_err()
        );
        assert!(
            layout
                .build
                .join("gate-clippy/incremental/state/work")
                .is_file()
        );
    }
}
