//! Revision-bound file pages, and the pinned worktree-only reader.
//!
//! `file_page` resolves a path the Code tree shows, which includes symlinks
//! inside the worktree and an aggregate checkout's projected
//! `projects/<name>/…` registered checkouts. `worktree_file_page` is the
//! stricter reader for content Cowboy ingests (HTML widget sources,
//! `.cowboy/checks.json`): it opens the file relative to a pinned directory
//! descriptor of the worktree with kernel-enforced containment, refuses every
//! symlink on the way, never projects, checks that the opened descriptor is a
//! regular file and reads the page from that same descriptor. Replacing the
//! file or a parent directory concurrently cannot redirect the read outside
//! the worktree.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt as _;
use std::path::{Component, Path};

use sha2::Digest as _;

use super::{FILE_PAGE_BYTES, FileDocument, LocalCodeProvider, MAX_FILE_BYTES, safe_relative};

impl LocalCodeProvider {
    /// One page of a regular file inside the worktree itself, opened beneath
    /// a pinned worktree descriptor without following any symlink and
    /// without the aggregate-checkout projection.
    pub fn worktree_file_page(
        &self,
        relative: &str,
        cursor: Option<&str>,
    ) -> Result<FileDocument, String> {
        let relative = safe_relative(relative)?;
        let file = open_beneath(&self.root, &relative).map_err(open_error)?;
        page_from_file(&relative, file, cursor)
    }
}

fn open_error(error: std::io::Error) -> String {
    match error.raw_os_error() {
        Some(libc::ENOENT) => "file not found".to_owned(),
        Some(libc::ELOOP | libc::EXDEV | libc::ENOTDIR) => {
            "the path leaves the worktree or passes through a link".to_owned()
        }
        _ if error.kind() == std::io::ErrorKind::InvalidInput => error.to_string(),
        _ => "file not readable".to_owned(),
    }
}

/// `O_NONBLOCK` keeps a FIFO planted under the path from blocking the open;
/// the `fstat` below refuses it.
fn file_flags() -> rustix::fs::OFlags {
    use rustix::fs::OFlags;
    OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NOCTTY | OFlags::NONBLOCK
}

/// Open `relative` (already `safe_relative`) beneath `root` and require a
/// regular file. Linux uses `openat2` with `RESOLVE_BENEATH`,
/// `RESOLVE_NO_SYMLINKS` and `RESOLVE_NO_MAGICLINKS`; a kernel without it,
/// and every other Unix, walks each component with `O_NOFOLLOW`.
pub(super) fn open_beneath(root: &Path, relative: &Path) -> std::io::Result<File> {
    use rustix::fs::{Mode, OFlags};
    let directory = rustix::fs::open(
        root,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::CLOEXEC,
        Mode::empty(),
    )?;
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        use rustix::fs::ResolveFlags;
        match rustix::fs::openat2(
            &directory,
            relative,
            file_flags(),
            Mode::empty(),
            ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_MAGICLINKS,
        ) {
            Ok(fd) => return regular(File::from(fd)),
            Err(rustix::io::Errno::NOSYS) => {}
            Err(error) => return Err(error.into()),
        }
    }
    regular(walk_beneath(directory, relative)?)
}

/// The portable walk: every intermediate component is opened with
/// `O_DIRECTORY | O_NOFOLLOW` relative to the previous descriptor and the
/// last with `O_NOFOLLOW`, so no component may be a symlink and nothing is
/// resolved by name from the root again.
pub(super) fn walk_beneath(root: rustix::fd::OwnedFd, relative: &Path) -> std::io::Result<File> {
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
    Ok(File::from(rustix::fs::openat(
        &directory,
        *last,
        file_flags(),
        Mode::empty(),
    )?))
}

fn regular(file: File) -> std::io::Result<File> {
    if file.metadata()?.file_type().is_file() {
        Ok(file)
    } else {
        Err(std::io::Error::other("not a regular file"))
    }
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

    fn open_both(root: &Path, relative: &str) -> [std::io::Result<File>; 2] {
        let walked = rustix::fs::open(
            root,
            rustix::fs::OFlags::RDONLY | rustix::fs::OFlags::DIRECTORY,
            rustix::fs::Mode::empty(),
        )
        .map_err(std::io::Error::from)
        .and_then(|fd| walk_beneath(fd, Path::new(relative)))
        .and_then(regular);
        [open_beneath(root, Path::new(relative)), walked]
    }

    #[test]
    fn pinned_reads_open_regular_files_inside_the_worktree() {
        let (worktree, _outside) = fixture();
        for opened in open_both(worktree.path(), "site/proto.html") {
            let mut text = String::new();
            opened.unwrap().read_to_string(&mut text).unwrap();
            assert_eq!(text, "inside\n");
        }
        let provider = LocalCodeProvider::new(worktree.path());
        let page = provider
            .worktree_file_page("site/proto.html", None)
            .unwrap();
        assert_eq!(page.text, "inside\n");
        assert!(provider.worktree_file_page("../x.html", None).is_err());
        assert!(provider.worktree_file_page("/etc/passwd", None).is_err());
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
            let provider = LocalCodeProvider::new(worktree.path());
            let refused = provider.worktree_file_page(path, None).unwrap_err();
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

    /// A parent directory swapped for a symlink between two pages cannot
    /// redirect the second page outside the worktree.
    #[test]
    fn a_parent_swapped_for_a_symlink_mid_read_is_refused() {
        let (worktree, outside) = fixture();
        let body = "line of text\n".repeat(FILE_PAGE_BYTES / 6);
        std::fs::write(worktree.path().join("site/proto.html"), &body).unwrap();
        std::fs::write(outside.path().join("proto.html"), &body).unwrap();
        let provider = LocalCodeProvider::new(worktree.path());
        let first = provider
            .worktree_file_page("site/proto.html", None)
            .unwrap();
        let cursor = first.next_cursor.expect("a second page");
        std::fs::rename(worktree.path().join("site"), worktree.path().join("old")).unwrap();
        symlink(outside.path(), worktree.path().join("site")).unwrap();
        assert!(
            provider
                .worktree_file_page("site/proto.html", Some(&cursor))
                .is_err()
        );
        // The general reader resolves the swapped parent, then refuses it
        // only because the target is outside the worktree.
        assert!(
            provider
                .file_page("site/proto.html", Some(&cursor))
                .is_err()
        );
    }
}
