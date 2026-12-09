//! The execution runtime entry belongs to the runtime Machine, not the remote
//! keeper. Reclaim only the private, identity-marked entry for a terminal ID.
use anyhow::{Context as _, Result, ensure};
use rustix::fd::{AsFd, OwnedFd};
use rustix::fs::{AtFlags, Dir, Mode, OFlags, fstat, open, openat, statat, unlinkat};
use rustix::io::Errno;
use sha2::{Digest as _, Sha256};
use std::fs::File;
use std::io::Read as _;
use std::os::unix::fs::MetadataExt as _;
use std::path::{Path, PathBuf};

use super::deletions::Owner;

const DIRECTORY: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);

pub(crate) fn execution_namespace_root(state: &Path, service_id: Option<&str>) -> PathBuf {
    let hash = format!(
        "{:x}",
        Sha256::digest(service_id.unwrap_or("unassigned").as_bytes())
    );
    state.join("execution").join(hash)
}

#[derive(Clone)]
pub(super) struct RuntimeCleanup {
    state: PathBuf,
    owner: Owner,
}

impl RuntimeCleanup {
    pub(super) fn new(state: &Path, owner: &Owner) -> Option<Self> {
        owner.service_id.as_ref()?;
        // The configured state directory may itself be a host-owned alias
        // (e.g. macOS /var). Resolve it once, never an execution descendant.
        let state = state
            .canonicalize()
            .inspect_err(|error| {
                tracing::warn!(%error, "runtime cleanup state root unavailable");
            })
            .ok()?;
        Some(Self {
            state,
            owner: owner.clone(),
        })
    }

    /// No creation or repair. Only a real private root and an exact entry
    /// marker can nominate a runtime for cleanup.
    pub(super) fn entry(&self, session_id: &str) -> Result<Option<RuntimeEntry>> {
        ensure!(
            crate::execution_protocol::valid_operation_id(session_id),
            "invalid runtime Session identity"
        );
        let namespace = execution_namespace_root(&self.state, self.owner.service_id.as_deref());
        let state_fd = match open(&self.state, DIRECTORY, Mode::empty()) {
            Ok(directory) => directory,
            Err(Errno::NOENT) => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let Some(execution) = child_directory(&state_fd, "execution")? else {
            return Ok(None);
        };
        let Some(namespace_fd) = child_directory(&execution, namespace.file_name().unwrap())?
        else {
            return Ok(None);
        };
        let Some(root) = child_directory(&namespace_fd, "runtime")? else {
            return Ok(None);
        };
        let Some(directory) = child_directory(&root, session_id)? else {
            return Ok(None);
        };
        private_directory(&root)?;
        private_directory(&directory)?;
        let marker = File::from(openat(
            &directory,
            "entry.json",
            OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::empty(),
        )?);
        let metadata = marker.metadata()?;
        ensure!(
            metadata.is_file()
                && metadata.len() <= 8192
                && metadata.mode() & 0o077 == 0
                && metadata.uid() == rustix::process::geteuid().as_raw(),
            "invalid runtime entry marker"
        );
        let mut bytes = Vec::new();
        marker.take(8193).read_to_end(&mut bytes)?;
        let expected = serde_json::json!({
            "schema": 1,
            "service_id": self.owner.service_id,
            "session_id": session_id,
            "runtime": {
                "machine_id": self.owner.machine_id,
                "cwd": namespace.join("runtime").join(session_id).display().to_string(),
            }
        });
        ensure!(
            serde_json::from_slice::<serde_json::Value>(&bytes)? == expected,
            "runtime entry marker identity mismatch"
        );
        Ok(Some(RuntimeEntry { root, directory }))
    }
}

pub(super) struct RuntimeEntry {
    root: OwnedFd,
    directory: OwnedFd,
}

impl RuntimeEntry {
    pub(super) fn verify_same(&self, current: &Self) -> Result<()> {
        for (original, observed) in [
            (&self.root, &current.root),
            (&self.directory, &current.directory),
        ] {
            let original = fstat(original)?;
            let observed = fstat(observed)?;
            ensure!(
                original.st_dev == observed.st_dev && original.st_ino == observed.st_ino,
                "runtime entry was replaced while waiting for owner exit"
            );
        }
        Ok(())
    }

    pub(super) fn remove(self, session_id: &str) -> Result<()> {
        // Recheck the directory name against the retained object. All
        // descendant operations are descriptor-relative; links are unlinked,
        // never followed. Keep the marker until the contents are removed so
        // a partial pass can be retried.
        same_directory(&self.root, session_id, &self.directory)?;
        remove_contents(&self.directory, 0, true)?;
        same_directory(&self.root, session_id, &self.directory)?;
        unlinkat(&self.directory, "entry.json", AtFlags::empty())?;
        unlinkat(&self.root, session_id, AtFlags::REMOVEDIR)?;
        rustix::fs::fsync(&self.root)?;
        Ok(())
    }
}

fn private_directory(directory: &OwnedFd) -> Result<()> {
    let metadata = fstat(directory)?;
    ensure!(
        metadata.st_uid == rustix::process::geteuid().as_raw() && metadata.st_mode & 0o077 == 0,
        "runtime directory is not private and owned"
    );
    Ok(())
}

fn child_directory(parent: impl AsFd, name: impl rustix::path::Arg) -> Result<Option<OwnedFd>> {
    #[cfg(target_os = "linux")]
    let result = rustix::fs::openat2(
        &parent,
        name,
        DIRECTORY,
        Mode::empty(),
        rustix::fs::ResolveFlags::BENEATH
            | rustix::fs::ResolveFlags::NO_SYMLINKS
            | rustix::fs::ResolveFlags::NO_XDEV,
    );
    #[cfg(not(target_os = "linux"))]
    let result = openat(&parent, name, DIRECTORY, Mode::empty());
    match result {
        Ok(directory) => {
            ensure!(
                fstat(&directory)?.st_dev == fstat(&parent)?.st_dev,
                "runtime directory crosses a filesystem boundary"
            );
            Ok(Some(directory))
        }
        Err(Errno::NOENT) => Ok(None),
        Err(error) => Err(error).context("opening confined runtime directory"),
    }
}

fn same_directory(parent: &OwnedFd, name: impl rustix::path::Arg, held: &OwnedFd) -> Result<()> {
    let current = statat(parent, name, AtFlags::SYMLINK_NOFOLLOW)?;
    let held = fstat(held)?;
    ensure!(
        current.st_dev == held.st_dev && current.st_ino == held.st_ino,
        "runtime directory was replaced"
    );
    Ok(())
}

fn remove_contents(directory: &OwnedFd, depth: usize, keep_marker: bool) -> Result<()> {
    ensure!(depth < 128, "runtime directory nesting limit exceeded");
    for entry in Dir::read_from(directory)? {
        let entry = entry?;
        let name = entry.file_name();
        if matches!(name.to_bytes(), b"." | b"..")
            || (keep_marker && name.to_bytes() == b"entry.json")
        {
            continue;
        }
        let metadata = statat(directory, name, AtFlags::SYMLINK_NOFOLLOW)?;
        if rustix::fs::FileType::from_raw_mode(metadata.st_mode) == rustix::fs::FileType::Directory
        {
            if let Some(child) = child_directory(directory, name)? {
                remove_contents(&child, depth + 1, false)?;
                same_directory(directory, name, &child)?;
                unlinkat(directory, name, AtFlags::REMOVEDIR)?;
            }
        } else {
            unlinkat(directory, name, AtFlags::empty())?;
        }
    }
    Ok(())
}
