//! Direct, bounded reads only from the resolved local Session directory.

use super::{Entry, File, Kind, ReadError, TREE_LIMIT, Tree, child_path};
use std::collections::BTreeMap;
use std::fs::{self, Metadata};
use std::io::Read as _;
use std::os::unix::fs::MetadataExt as _;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

struct Workspace {
    root: PathBuf,
}

struct Resolved {
    path: PathBuf,
    metadata: Metadata,
}

impl Workspace {
    fn open(cwd: &str) -> Result<Self, ReadError> {
        let root = Path::new(cwd)
            .canonicalize()
            .map_err(|_| ReadError::LocalUnavailable)?;
        if !root.is_dir() {
            return Err(ReadError::LocalUnavailable);
        }
        Ok(Self { root })
    }

    fn resolve(&self, relative: &str) -> Result<Resolved, ReadError> {
        let requested = self.root.join(relative);
        let path = requested.canonicalize().map_err(|_| ReadError::NotFound)?;
        if !path.starts_with(&self.root) {
            // Do not reveal whether an out-of-workspace symlink target exists.
            return Err(ReadError::NotFound);
        }
        let metadata = fs::symlink_metadata(&path).map_err(|_| ReadError::NotFound)?;
        // Skip sockets, pipes, devices, and paths that stopped being regular
        // files/directories between canonicalization and stat.
        if !metadata.is_file() && !metadata.is_dir() {
            return Err(ReadError::NotFound);
        }
        if requested.canonicalize().ok().as_ref() != Some(&path) {
            return Err(ReadError::Changed);
        }
        Ok(Resolved { path, metadata })
    }

    fn check_current(&self, relative: &str, original: &Resolved) -> Result<Metadata, ReadError> {
        let current = self.resolve(relative)?;
        if current.path != original.path || !same_object(&current.metadata, &original.metadata) {
            return Err(ReadError::Changed);
        }
        Ok(current.metadata)
    }
}

fn same_object(first: &Metadata, second: &Metadata) -> bool {
    first.dev() == second.dev() && first.ino() == second.ino()
}

fn same_file(first: &Metadata, second: &Metadata) -> bool {
    first.is_file()
        && second.is_file()
        && same_object(first, second)
        && first.len() == second.len()
        && first.mtime() == second.mtime()
        && first.mtime_nsec() == second.mtime_nsec()
        && first.ctime() == second.ctime()
        && first.ctime_nsec() == second.ctime_nsec()
}

fn entry(path: String, metadata: &Metadata) -> Entry {
    let mtime_ms = metadata
        .modified()
        .ok()
        .and_then(|mtime| mtime.duration_since(UNIX_EPOCH).ok())
        .and_then(|duration| u64::try_from(duration.as_millis()).ok());
    let kind = if metadata.is_dir() {
        Kind::Dir
    } else {
        Kind::File
    };
    Entry::new(path, kind, Some(metadata.len()), mtime_ms)
}

/// One directory page, expanded lazily by requesting a child directory as the
/// next root. Count eligible entries even after reaching the response cap.
pub(super) fn tree(cwd: &str, root: String) -> Result<Tree, ReadError> {
    let workspace = Workspace::open(cwd)?;
    let directory = workspace.resolve(&root)?;
    if !directory.metadata.is_dir() {
        return Err(ReadError::NotFound);
    }
    let children = fs::read_dir(&directory.path).map_err(|_| ReadError::NotFound)?;
    let mut first_entries = BTreeMap::new();
    let mut total_count = 0;
    for child in children {
        let child = child.map_err(|_| ReadError::LocalUnavailable)?;
        let Ok(name) = child.file_name().into_string() else {
            continue;
        };
        let Some(path) = child_path(&root, &name) else {
            continue;
        };
        let Ok(resolved) = workspace.resolve(&path) else {
            // A disappearing child or an escaping/dangling symlink is not a
            // directory entry the Artifact Browser can open.
            continue;
        };
        let entry = entry(path, &resolved.metadata);
        total_count += 1;
        first_entries.insert(entry.sort_key(), entry);
        if first_entries.len() > TREE_LIMIT {
            first_entries.pop_last();
        }
    }
    workspace.check_current(&root, &directory)?;
    let entries: Vec<_> = first_entries.into_values().collect();
    Ok(Tree {
        truncated: total_count > entries.len() as u64,
        root,
        entries,
        total_count: Some(total_count),
    })
}

/// Check the object actually opened, not only the earlier pathname. On Linux
/// the kernel can also resolve the open descriptor's current physical path.
fn check_open_file(
    workspace: &Workspace,
    relative: &str,
    original: &Resolved,
    file: &fs::File,
) -> Result<(), ReadError> {
    let actual = file.metadata().map_err(|_| ReadError::LocalUnavailable)?;
    let current = workspace.check_current(relative, original)?;
    if !same_file(&original.metadata, &actual) || !same_file(&actual, &current) {
        return Err(ReadError::Changed);
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::fd::AsRawFd as _;
        let opened_path = PathBuf::from(format!("/proc/self/fd/{}", file.as_raw_fd()))
            .canonicalize()
            .map_err(|_| ReadError::Changed)?;
        if opened_path != original.path || !opened_path.starts_with(&workspace.root) {
            return Err(ReadError::Changed);
        }
    }
    Ok(())
}

pub(super) fn file(cwd: &str, path: String, max_bytes: u64) -> Result<File, ReadError> {
    let workspace = Workspace::open(cwd)?;
    let target = workspace.resolve(&path)?;
    if !target.metadata.is_file() {
        return Err(ReadError::NotFound);
    }
    let size = target.metadata.len();
    let entry = entry(path.clone(), &target.metadata);
    if size > max_bytes {
        return Ok(File::binary(entry, true));
    }
    let mut file = fs::File::open(&target.path).map_err(|_| ReadError::NotFound)?;
    check_open_file(&workspace, &path, &target, &file)?;
    let mut bytes = Vec::with_capacity(size as usize);
    file.by_ref()
        .take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ReadError::LocalUnavailable)?;
    check_open_file(&workspace, &path, &target, &file)?;
    if bytes.len() as u64 != size {
        return Err(ReadError::Changed);
    }
    Ok(File::bytes(entry, bytes))
}
