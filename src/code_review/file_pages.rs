//! Revision-bound file pages, and the pinned worktree-only reader.
//!
//! `file_page` resolves a path the Code tree shows, which includes symlinks
//! inside the worktree and an aggregate checkout's projected
//! `projects/<name>/…` registered checkouts. `worktree_file_page` is the
//! stricter reader for content Cowboy ingests (HTML widget sources): it is
//! bound to the exact directory object the session root observation saw
//! ([`WorktreeRootIdentity`]), opening the root with `O_DIRECTORY |
//! O_NOFOLLOW` and comparing its identity before resolving any child. It then
//! opens the file relative to that descriptor with kernel-enforced
//! containment, refuses every symlink on the way and never projects. The
//! final component is inspected through a metadata-only handle first
//! (`O_PATH` on Linux), so a device, FIFO or socket under the path is never
//! opened for I/O; only a regular file is reopened for reading, and the page
//! is read from that descriptor. Replacing the root, the file or a parent
//! directory concurrently cannot redirect the read.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt as _;
use std::path::{Component, Path};

use rustix::fd::OwnedFd;
use sha2::Digest as _;

use super::{FILE_PAGE_BYTES, FileDocument, LocalCodeProvider, MAX_FILE_BYTES, safe_relative};

/// The directory object a worktree-only read must start from: the session
/// root as the party that reads it observed it. The Controller observes the
/// roots it reads itself (device, inode and creation time, because it holds
/// no handle and inodes are reused); a Machine pins the observed root with an
/// open handle, so device and inode alone cannot be reused while its
/// observation lives.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct WorktreeRootIdentity {
    pub device: u64,
    pub inode: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created: Option<std::time::Duration>,
}

impl WorktreeRootIdentity {
    /// Observe the directory at `root` without following a final symlink.
    pub fn observe(root: &Path) -> Option<Self> {
        let directory = open_root(root).ok()?;
        let metadata = File::from(directory).metadata().ok()?;
        Some(Self {
            device: metadata.dev(),
            inode: metadata.ino(),
            created: created(&metadata),
        })
    }

    fn matches(&self, metadata: &std::fs::Metadata) -> bool {
        metadata.is_dir()
            && metadata.dev() == self.device
            && metadata.ino() == self.inode
            && self
                .created
                .is_none_or(|expected| created(metadata) == Some(expected))
    }
}

fn created(metadata: &std::fs::Metadata) -> Option<std::time::Duration> {
    metadata
        .created()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
}

impl LocalCodeProvider {
    /// One page of a regular file inside the worktree itself, opened beneath
    /// the root directory object `root` without following any symlink and
    /// without the aggregate-checkout projection.
    pub fn worktree_file_page(
        &self,
        relative: &str,
        cursor: Option<&str>,
        root: &WorktreeRootIdentity,
    ) -> Result<FileDocument, String> {
        let relative = safe_relative(relative)?;
        let file = open_beneath(&self.root, root, &relative).map_err(open_error)?;
        page_from_file(&relative, file, cursor)
    }
}

const ROOT_CHANGED: &str = "the session's worktree changed";
const NOT_REGULAR: &str = "not a regular file";

fn open_error(error: std::io::Error) -> String {
    match error.raw_os_error() {
        Some(libc::ENOENT) => "file not found".to_owned(),
        Some(libc::ELOOP | libc::EXDEV | libc::ENOTDIR) => {
            "the path leaves the worktree or passes through a link".to_owned()
        }
        _ if error.kind() == std::io::ErrorKind::InvalidInput => error.to_string(),
        _ if matches!(error.to_string().as_str(), ROOT_CHANGED | NOT_REGULAR) => error.to_string(),
        _ => "file not readable".to_owned(),
    }
}

fn open_root(root: &Path) -> std::io::Result<OwnedFd> {
    use rustix::fs::{Mode, OFlags};
    Ok(rustix::fs::open(
        root,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
    )?)
}

/// Open the root directory and require the observed object before any
/// child is resolved.
fn bound_root(root: &Path, identity: &WorktreeRootIdentity) -> std::io::Result<OwnedFd> {
    let directory = File::from(open_root(root)?);
    if !identity.matches(&directory.metadata()?) {
        return Err(std::io::Error::other(ROOT_CHANGED));
    }
    Ok(directory.into())
}

/// Open `relative` (already `safe_relative`) beneath the bound root and
/// require a regular file. Linux uses `openat2` with `RESOLVE_BENEATH`,
/// `RESOLVE_NO_SYMLINKS` and `RESOLVE_NO_MAGICLINKS`; a kernel without it,
/// and every other Unix, walks each component with `O_NOFOLLOW`.
pub(super) fn open_beneath(
    root: &Path,
    identity: &WorktreeRootIdentity,
    relative: &Path,
) -> std::io::Result<File> {
    let directory = bound_root(root, identity)?;
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        use rustix::fs::{Mode, OFlags, ResolveFlags};
        match rustix::fs::openat2(
            &directory,
            relative,
            OFlags::PATH | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::empty(),
            ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_MAGICLINKS,
        ) {
            Ok(handle) => return reopen_regular(handle),
            Err(rustix::io::Errno::NOSYS) => {}
            Err(error) => return Err(error.into()),
        }
    }
    walk_beneath(directory, relative)
}

/// The portable walk: every intermediate component is opened with
/// `O_DIRECTORY | O_NOFOLLOW` relative to the previous descriptor and the
/// last is inspected without following it, so no component may be a symlink
/// and nothing is resolved by name from the root again.
pub(super) fn walk_beneath(root: OwnedFd, relative: &Path) -> std::io::Result<File> {
    use rustix::fs::{Mode, OFlags};
    let components = relative
        .components()
        .map(|component| match component {
            Component::Normal(name) => Ok(name),
            _ => Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "invalid path",
            )),
        })
        .collect::<std::io::Result<Vec<_>>>()?;
    let Some((last, parents)) = components.split_last() else {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "invalid path",
        ));
    };
    let mut directory = root;
    for name in parents {
        directory = rustix::fs::openat(
            &directory,
            *name,
            OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::empty(),
        )?;
    }
    open_last(&directory, last)
}

fn read_flags() -> rustix::fs::OFlags {
    use rustix::fs::OFlags;
    OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NOCTTY | OFlags::NONBLOCK
}

fn is_regular(stat: &rustix::fs::Stat) -> bool {
    rustix::fs::FileType::from_raw_mode(stat.st_mode) == rustix::fs::FileType::RegularFile
}

fn same_object(left: &rustix::fs::Stat, right: &rustix::fs::Stat) -> bool {
    left.st_dev == right.st_dev && left.st_ino == right.st_ino
}

/// Linux: a metadata-only `O_PATH` handle of the last component.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn open_last(directory: &OwnedFd, name: &std::ffi::OsStr) -> std::io::Result<File> {
    use rustix::fs::{Mode, OFlags};
    reopen_regular(rustix::fs::openat(
        directory,
        name,
        OFlags::PATH | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
    )?)
}

/// Reopen the object an `O_PATH` handle names for reading, only once its
/// `fstat` shows a regular file. An inode's type never changes and the
/// `/proc/self/fd` link names that exact inode, so nothing but this regular
/// file can be opened for I/O; the identity is compared again after the open.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn reopen_regular(handle: OwnedFd) -> std::io::Result<File> {
    use rustix::fd::{AsFd as _, AsRawFd as _};
    use rustix::fs::Mode;
    let inspected = rustix::fs::fstat(&handle)?;
    if !is_regular(&inspected) {
        return Err(std::io::Error::other(NOT_REGULAR));
    }
    let path = format!("/proc/self/fd/{}", handle.as_fd().as_raw_fd());
    let opened = rustix::fs::open(
        path.as_str(),
        read_flags().difference(rustix::fs::OFlags::NOFOLLOW),
        Mode::empty(),
    )?;
    let reopened = rustix::fs::fstat(&opened)?;
    if !is_regular(&reopened) || !same_object(&inspected, &reopened) {
        return Err(std::io::Error::other(NOT_REGULAR));
    }
    Ok(File::from(opened))
}

/// Elsewhere (macOS Machines): [`open_last_by_stat`].
#[cfg(not(any(target_os = "linux", target_os = "android")))]
fn open_last(directory: &OwnedFd, name: &std::ffi::OsStr) -> std::io::Result<File> {
    open_last_by_stat(directory, name)
}

/// The portable last step: `fstatat(AT_SYMLINK_NOFOLLOW)` on the pinned
/// parent, then `openat(O_NOFOLLOW)` and a comparison of device and inode.
/// Compiled (and tested) on every Unix, used where `O_PATH` is missing.
///
/// Residual: a name swapped for a device node between the two calls is
/// opened (and then refused); `O_NONBLOCK | O_NOCTTY` keep that open from
/// blocking or acquiring a terminal. Creating that device node needs
/// privileges the agent does not have: `mknod` of a character or block
/// device needs root, and a hard link cannot reach a node in devfs from the
/// worktree's filesystem (links never cross filesystems), so an agent cannot
/// place one in its worktree; FIFOs and sockets it can create are refused
/// before any blocking open by the type check and opened non-blocking if
/// swapped in. Linux has no such window.
#[cfg_attr(
    any(target_os = "linux", target_os = "android"),
    allow(dead_code, reason = "exercised by tests; the macOS reader")
)]
fn open_last_by_stat(directory: &OwnedFd, name: &std::ffi::OsStr) -> std::io::Result<File> {
    use rustix::fs::{AtFlags, Mode};
    let inspected = rustix::fs::statat(directory, name, AtFlags::SYMLINK_NOFOLLOW)?;
    if !is_regular(&inspected) {
        return Err(std::io::Error::other(NOT_REGULAR));
    }
    let opened = rustix::fs::openat(directory, name, read_flags(), Mode::empty())?;
    let reopened = rustix::fs::fstat(&opened)?;
    if !is_regular(&reopened) || !same_object(&inspected, &reopened) {
        return Err(std::io::Error::other(NOT_REGULAR));
    }
    Ok(File::from(opened))
}

/// One revision-bound page read from an open file. The revision is taken
/// from the descriptor, so a cursor from another file is refused.
pub(super) fn page_from_file(
    relative: &Path,
    mut file: File,
    cursor: Option<&str>,
) -> Result<FileDocument, String> {
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    let size = metadata.len();
    let revision = file_revision(relative, &metadata);
    let offset = match cursor {
        Some(cursor) => {
            let (cursor_revision, offset) = parse_file_cursor(cursor)?;
            if cursor_revision != revision {
                return Err("file snapshot changed".to_owned());
            }
            offset
        }
        None => 0,
    };
    let available = size.min(MAX_FILE_BYTES as u64) as usize;
    if offset >= available && !(offset == 0 && available == 0) {
        return Err("invalid file cursor".to_owned());
    }
    file.seek(SeekFrom::Start(offset as u64))
        .map_err(|error| error.to_string())?;
    let read_limit = available.saturating_sub(offset).min(FILE_PAGE_BYTES + 4);
    let mut bytes = Vec::with_capacity(read_limit);
    file.take(read_limit as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    let (text, unread_valid_text) =
        file_page_text(&bytes, offset as u64 + (bytes.len() as u64) < size)?;
    let has_next = offset + bytes.len() < available || unread_valid_text;
    if text.is_empty() && has_next {
        return Err("file snapshot changed".to_owned());
    }
    let next_offset = offset + text.len();
    let next_cursor = has_next.then(|| format!("{revision}:{next_offset}"));
    let limited = size > MAX_FILE_BYTES as u64;
    Ok(FileDocument {
        path: relative.to_string_lossy().replace('\\', "/"),
        revision,
        text,
        size,
        truncated: next_cursor.is_some() || limited,
        next_cursor,
        limited,
    })
}

pub(super) fn file_revision(relative: &Path, metadata: &std::fs::Metadata) -> String {
    let mut digest = sha2::Sha256::new();
    digest.update(relative.to_string_lossy().as_bytes());
    for value in [
        metadata.dev(),
        metadata.ino(),
        metadata.size(),
        metadata.mtime() as u64,
        metadata.mtime_nsec() as u64,
        metadata.ctime() as u64,
        metadata.ctime_nsec() as u64,
    ] {
        digest.update(value.to_le_bytes());
    }
    format!("{:x}", digest.finalize())
}

/// Return one complete UTF-8 page and whether this read contains more valid text.
/// A partial code point is allowed only at a read/view boundary, never actual EOF.
pub(super) fn file_page_text(bytes: &[u8], more_in_file: bool) -> Result<(String, bool), String> {
    if bytes.contains(&0) {
        return Err("binary file".to_owned());
    }
    let valid = match std::str::from_utf8(bytes) {
        Ok(text) => text,
        Err(error) if error.error_len().is_none() && more_in_file => {
            std::str::from_utf8(&bytes[..error.valid_up_to()])
                .expect("UTF-8 decoder identified a valid prefix")
        }
        Err(_) => return Err("file is not UTF-8".to_owned()),
    };
    let mut end = valid.len().min(FILE_PAGE_BYTES);
    while !valid.is_char_boundary(end) {
        end -= 1;
    }
    if (end < valid.len() || more_in_file)
        && let Some(newline) = valid[..end].rfind('\n')
    {
        end = newline + 1;
    }
    Ok((valid[..end].to_owned(), end < valid.len()))
}

pub fn parse_file_cursor(cursor: &str) -> Result<(&str, usize), String> {
    let (revision, offset) = cursor
        .rsplit_once(':')
        .ok_or_else(|| "invalid file cursor".to_owned())?;
    if revision.len() != 64 || !revision.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("invalid file cursor".to_owned());
    }
    let offset = offset
        .parse::<usize>()
        .map_err(|_| "invalid file cursor".to_owned())?;
    Ok((revision, offset))
}

#[cfg(test)]
mod tests {
    use super::super::CodeProvider as _;
    use super::*;
    use std::os::unix::fs::symlink;

    fn fixture() -> (tempfile::TempDir, tempfile::TempDir) {
        let worktree = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(worktree.path().join("site")).unwrap();
        std::fs::write(worktree.path().join("site/proto.html"), "inside\n").unwrap();
        std::fs::write(outside.path().join("secret.html"), "secret\n").unwrap();
        (worktree, outside)
    }

    fn identity(root: &Path) -> WorktreeRootIdentity {
        WorktreeRootIdentity::observe(root).unwrap()
    }

    fn page(root: &Path, relative: &str, cursor: Option<&str>) -> Result<FileDocument, String> {
        LocalCodeProvider::new(root).worktree_file_page(relative, cursor, &identity(root))
    }

    fn open_both(root: &Path, relative: &str) -> [std::io::Result<File>; 2] {
        let walked =
            bound_root(root, &identity(root)).and_then(|fd| walk_beneath(fd, Path::new(relative)));
        [
            open_beneath(root, &identity(root), Path::new(relative)),
            walked,
        ]
    }

    /// The macOS last step, compiled and run here too: a regular file opens;
    /// a symlink, a directory and a FIFO are refused without blocking.
    #[test]
    fn the_portable_last_step_opens_only_regular_files() {
        let (worktree, outside) = fixture();
        let site = worktree.path().join("site");
        symlink(outside.path().join("secret.html"), site.join("link.html")).unwrap();
        std::fs::create_dir(site.join("dir.html")).unwrap();
        rustix::fs::mkfifoat(
            rustix::fs::CWD,
            site.join("fifo.html"),
            rustix::fs::Mode::RUSR,
        )
        .unwrap();
        let parent = |root: &Path| {
            rustix::fs::open(
                root.join("site"),
                rustix::fs::OFlags::RDONLY | rustix::fs::OFlags::DIRECTORY,
                rustix::fs::Mode::empty(),
            )
            .unwrap()
        };
        let mut text = String::new();
        open_last_by_stat(&parent(worktree.path()), "proto.html".as_ref())
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
        assert_eq!(text, "inside\n");
        for name in ["link.html", "dir.html", "fifo.html", "absent.html"] {
            assert!(
                open_last_by_stat(&parent(worktree.path()), name.as_ref()).is_err(),
                "{name}"
            );
        }
    }

    #[test]
    fn pinned_reads_open_regular_files_inside_the_worktree() {
        let (worktree, _outside) = fixture();
        for opened in open_both(worktree.path(), "site/proto.html") {
            let mut text = String::new();
            opened.unwrap().read_to_string(&mut text).unwrap();
            assert_eq!(text, "inside\n");
        }
        assert_eq!(
            page(worktree.path(), "site/proto.html", None).unwrap().text,
            "inside\n"
        );
        assert!(page(worktree.path(), "../x.html", None).is_err());
        assert!(page(worktree.path(), "/etc/passwd", None).is_err());
    }

    #[test]
    fn pinned_reads_refuse_symlinked_files_and_parents() {
        let (worktree, outside) = fixture();
        symlink(
            outside.path().join("secret.html"),
            worktree.path().join("link.html"),
        )
        .unwrap();
        symlink(outside.path(), worktree.path().join("linked-dir")).unwrap();
        // Even a symlink that stays inside the worktree is refused.
        symlink("proto.html", worktree.path().join("site/alias.html")).unwrap();
        for path in ["link.html", "linked-dir/secret.html", "site/alias.html"] {
            for opened in open_both(worktree.path(), path) {
                assert!(opened.is_err(), "{path} must be refused");
            }
            let refused = page(worktree.path(), path, None).unwrap_err();
            assert!(!refused.contains("secret"), "{refused}");
        }
    }

    #[test]
    fn pinned_reads_refuse_special_files_without_blocking() {
        let (worktree, _outside) = fixture();
        let fifo = worktree.path().join("pipe.html");
        rustix::fs::mknodat(
            rustix::fs::CWD,
            &fifo,
            rustix::fs::FileType::Fifo,
            rustix::fs::Mode::from_raw_mode(0o600),
            0,
        )
        .unwrap();
        std::fs::create_dir(worktree.path().join("dir.html")).unwrap();
        for path in ["pipe.html", "dir.html"] {
            for opened in open_both(worktree.path(), path) {
                assert!(opened.is_err(), "{path} must be refused");
            }
        }
    }

    /// A FIFO (standing in for any device, FIFO or socket) under the path is
    /// inspected through a metadata-only handle and never opened for I/O:
    /// inotify reports no open of it, while an ordinary read open does.
    #[cfg(target_os = "linux")]
    #[test]
    fn special_files_are_never_opened_for_io() {
        use std::os::unix::fs::OpenOptionsExt as _;
        let (worktree, _outside) = fixture();
        let fifo = worktree.path().join("pipe.html");
        rustix::fs::mknodat(
            rustix::fs::CWD,
            &fifo,
            rustix::fs::FileType::Fifo,
            rustix::fs::Mode::from_raw_mode(0o600),
            0,
        )
        .unwrap();
        use rustix::fs::inotify;
        let inotify =
            inotify::init(inotify::CreateFlags::NONBLOCK | inotify::CreateFlags::CLOEXEC).unwrap();
        inotify::add_watch(&inotify, &fifo, inotify::WatchFlags::OPEN).unwrap();
        let opens = || {
            let mut buffer = [0_u8; 1024];
            rustix::io::read(&inotify, &mut buffer).unwrap_or(0)
        };
        for opened in open_both(worktree.path(), "pipe.html") {
            assert!(opened.is_err());
        }
        assert!(page(worktree.path(), "pipe.html", None).is_err());
        assert_eq!(opens(), 0, "the FIFO was opened for I/O");
        // The observer works: a read open of the FIFO is reported.
        drop(
            std::fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NONBLOCK)
                .open(&fifo)
                .unwrap(),
        );
        assert!(opens() > 0);
    }

    /// A root replaced after it was observed, even by a directory holding
    /// the same relative path (another trusted checkout, say), is refused
    /// before any child is resolved; so is a root that became a symlink.
    #[test]
    fn a_replaced_root_is_refused_before_any_child_is_resolved() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("worktree");
        let other = parent.path().join("other-checkout");
        for directory in [&root, &other] {
            std::fs::create_dir_all(directory.join("site")).unwrap();
            std::fs::write(directory.join("site/proto.html"), "x\n").unwrap();
        }
        let observed = identity(&root);
        let provider = LocalCodeProvider::new(&root);
        assert!(
            provider
                .worktree_file_page("site/proto.html", None, &observed)
                .is_ok()
        );
        std::fs::rename(&root, parent.path().join("old")).unwrap();
        symlink(&other, &root).unwrap();
        let refused = provider
            .worktree_file_page("site/proto.html", None, &observed)
            .unwrap_err();
        assert!(refused.contains("link"), "{refused}");
        std::fs::remove_file(&root).unwrap();
        std::fs::rename(&other, &root).unwrap();
        assert_eq!(
            provider
                .worktree_file_page("site/proto.html", None, &observed)
                .unwrap_err(),
            ROOT_CHANGED
        );
        // The same object under its new name is still the observed root.
        assert!(
            LocalCodeProvider::new(parent.path().join("old"))
                .worktree_file_page("site/proto.html", None, &observed)
                .is_ok()
        );
    }

    /// A parent directory swapped for a symlink between two pages cannot
    /// redirect the second page outside the worktree.
    #[test]
    fn a_parent_swapped_for_a_symlink_mid_read_is_refused() {
        let (worktree, outside) = fixture();
        let body = "line of text\n".repeat(FILE_PAGE_BYTES / 6);
        std::fs::write(worktree.path().join("site/proto.html"), &body).unwrap();
        std::fs::write(outside.path().join("proto.html"), &body).unwrap();
        let provider = LocalCodeProvider::new(worktree.path());
        let first = page(worktree.path(), "site/proto.html", None).unwrap();
        let cursor = first.next_cursor.expect("a second page");
        std::fs::rename(worktree.path().join("site"), worktree.path().join("old")).unwrap();
        symlink(outside.path(), worktree.path().join("site")).unwrap();
        assert!(page(worktree.path(), "site/proto.html", Some(&cursor)).is_err());
        // The general reader resolves the swapped parent, then refuses it
        // only because the target is outside the worktree.
        assert!(
            provider
                .file_page("site/proto.html", Some(&cursor))
                .is_err()
        );
    }
}
