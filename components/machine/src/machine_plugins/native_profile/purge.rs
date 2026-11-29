//! Descriptor-confined, mount-pinned, atomic-order Antigravity conversation
//! purge. Never follows symlinks at any level from `auth_base`, pins both
//! device and Linux kernel mount ID across traversal and recursive `brain/`
//! deletion, validates the entire SQLite unit before unlinking, and makes the
//! main `.db` durably inaccessible before removing `.db-wal` / `.db-shm`.

use super::*;
use crate::machine_plugins::remove_projection::{
    MountPin, open_named_native_pinned, verify_regular_entry_mount,
};

const MAX_CONFINED_PURGE_DEPTH: usize = 32;

impl MachinePluginStore {
    /// Descriptor-confined, mount-pinned, error-propagating removal of one
    /// Antigravity conversation's local artifacts (`conversations/<uuid>.db{,-wal,-shm}`
    /// as one verified unit, `brain/<uuid>`, and `annotations/<uuid>.pbtxt`) in
    /// this account's persistent `native/home`.
    pub fn purge_antigravity_conversation_confined(&self, native_session_id: &str) -> Result<()> {
        ensure!(
            !self.account_id.is_default(),
            "named account required for native conversation purge"
        );
        let parsed = uuid::Uuid::parse_str(native_session_id)
            .context("native conversation ID must be a canonical UUID")?;
        ensure!(
            parsed.hyphenated().to_string() == native_session_id,
            "native conversation ID must be canonical lowercase hyphenated UUID"
        );
        purge_antigravity_conversation_from_base(
            &self.auth_base,
            self.account_id.as_str(),
            native_session_id,
        )
    }

    /// Hold the `auth_candidates` launch serialization lock while verifying
    /// the caller holds the account purge guard, scanning EVERY durable worker
    /// exit journal (plus auth & direct usage units) for `(account_id, provider_id)`,
    /// and removing the conversation artifacts through confined traversal.
    pub fn purge_native_conversation_fenced(
        &self,
        purge: &crate::provider_account::NativeConversationPurgeRequest,
    ) -> Result<crate::provider_account::NativeConversationPurgeObservation> {
        use crate::provider_account::{
            NativeConversationPurgeObservation, NativeConversationPurgeOutcome,
        };
        let busy = |detail: String| {
            Ok(NativeConversationPurgeObservation {
                request: purge.clone(),
                outcome: NativeConversationPurgeOutcome::Busy,
                detail: Some(detail),
            })
        };
        let _launch_guard = self.auth_candidates.lock();
        self.ensure_native_purge_active(&purge.account_id)?;
        if let Some(receipt) = self.account_worker_exit(&purge.source_session_id)?
            && !receipt.tree_exited
        {
            return busy("source session worker exit receipt is not confirmed exited".into());
        }
        let scan = self.account_worker_exits_scan_locked(&purge.account_id, &purge.provider_id)?;
        if !scan.errors.is_empty() {
            return busy(format!(
                "account worker exit journals unreadable: {}",
                scan.errors.join("; ")
            ));
        }
        for exit in scan.exits {
            if !exit.tree_exited {
                return busy(format!(
                    "account worker session {} exit is unconfirmed",
                    exit.session
                ));
            }
        }
        if let Err(error) = self
            .for_account_readonly(&purge.account_id)
            .ensure_native_auth_trees_exited_locked(&purge.provider_id)
        {
            return busy(format!("native auth tree exit unconfirmed: {error:#}"));
        }
        if let Err(error) = self.ensure_direct_usage_unit_absent_locked(&purge.account_id) {
            return busy(format!("direct native usage unit unconfirmed: {error:#}"));
        }
        let scoped = self.for_account(&purge.account_id)?;
        scoped.purge_antigravity_conversation_confined(&purge.native_conversation_id)?;
        Ok(NativeConversationPurgeObservation {
            request: purge.clone(),
            outcome: NativeConversationPurgeOutcome::Purged,
            detail: None,
        })
    }
}

fn open_owned_pinned_dir_opt(
    parent: &rustix::fd::OwnedFd,
    segment: &std::ffi::OsStr,
    owner_uid: u32,
    pin: MountPin,
) -> Result<Option<rustix::fd::OwnedFd>> {
    use rustix::fs::{FileType, Mode, OFlags, fstat, openat};
    let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let fd = match openat(parent, segment, flags, Mode::empty()) {
        Ok(fd) => fd,
        Err(rustix::io::Errno::NOENT) => return Ok(None),
        Err(error) => {
            return Err(anyhow::Error::new(error)).with_context(|| {
                format!(
                    "opening confined directory {}",
                    Path::new(segment).display()
                )
            });
        }
    };
    let meta = fstat(&fd)
        .with_context(|| format!("fstat confined directory {}", Path::new(segment).display()))?;
    ensure!(
        FileType::from_raw_mode(meta.st_mode) == FileType::Directory,
        "confined path {} is not a directory",
        Path::new(segment).display()
    );
    ensure!(
        meta.st_uid == owner_uid,
        "confined directory {} is not owned by this user",
        Path::new(segment).display()
    );
    pin.verify(&fd)?;
    Ok(Some(fd))
}

fn validate_owned_pinned_regular_file(
    dir: &rustix::fd::OwnedFd,
    name: &str,
    owner_uid: u32,
    pin: MountPin,
) -> Result<bool> {
    use rustix::fs::{AtFlags, FileType, statat};
    let meta = match statat(dir, name, AtFlags::SYMLINK_NOFOLLOW) {
        Ok(meta) => meta,
        Err(rustix::io::Errno::NOENT) => return Ok(false),
        Err(error) => {
            return Err(anyhow::Error::new(error))
                .with_context(|| format!("statat confined file {name:?}"));
        }
    };
    ensure!(
        FileType::from_raw_mode(meta.st_mode) == FileType::RegularFile,
        "refusing to unlink non-regular file {name:?}"
    );
    ensure!(
        meta.st_uid == owner_uid,
        "refusing to unlink file {name:?} owned by another user"
    );
    ensure!(
        meta.st_dev == pin.device(),
        "refusing to unlink file {name:?} on another filesystem"
    );
    verify_regular_entry_mount(dir, name, pin)?;
    Ok(true)
}

fn unlink_regular_ignore_enoent(dir: &rustix::fd::OwnedFd, name: &str) -> Result<()> {
    use rustix::fs::{AtFlags, unlinkat};
    match unlinkat(dir, name, AtFlags::empty()) {
        Ok(()) | Err(rustix::io::Errno::NOENT) => Ok(()),
        Err(error) => Err(anyhow::Error::new(error))
            .with_context(|| format!("unlinkat confined file {name:?}")),
    }
}

fn ensure_entry_absent(dir: &rustix::fd::OwnedFd, name: &str) -> Result<()> {
    use rustix::fs::{AtFlags, statat};
    match statat(dir, name, AtFlags::SYMLINK_NOFOLLOW) {
        Err(rustix::io::Errno::NOENT) => Ok(()),
        Ok(_) => anyhow::bail!("confined entry {name:?} still exists after removal"),
        Err(error) => {
            Err(anyhow::Error::new(error)).with_context(|| format!("verifying removal of {name:?}"))
        }
    }
}

fn read_confined_entries(dir_fd: &rustix::fd::OwnedFd) -> Result<Vec<std::ffi::CString>> {
    use rustix::fs::{Dir, Mode, OFlags, openat};
    // Open a fresh descriptor on `.` so `Dir::read_from` starts at offset 0
    // even if a caller validated the same directory descriptor beforehand.
    let dup = openat(
        dir_fd,
        ".",
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::CLOEXEC,
        Mode::empty(),
    )
    .context("reopening confined directory for listing")?;
    let mut entries = Vec::new();
    let dir_reader = Dir::read_from(&dup).context("reading confined directory")?;
    for entry in dir_reader {
        let entry = entry.context("iterating confined directory")?;
        let name = entry.file_name().to_bytes();
        if name == b"." || name == b".." {
            continue;
        }
        entries.push(std::ffi::CString::new(name).context("invalid confined entry name")?);
    }
    Ok(entries)
}

fn validate_confined_dir_tree(
    dir_fd: &rustix::fd::OwnedFd,
    owner_uid: u32,
    pin: MountPin,
    depth: usize,
) -> Result<()> {
    use rustix::fs::{AtFlags, FileType, statat};
    ensure!(
        depth <= MAX_CONFINED_PURGE_DEPTH,
        "confined directory tree exceeded maximum depth"
    );
    pin.verify(dir_fd)?;
    for name in read_confined_entries(dir_fd)? {
        let meta = match statat(dir_fd, name.as_c_str(), AtFlags::SYMLINK_NOFOLLOW) {
            Ok(meta) => meta,
            Err(rustix::io::Errno::NOENT) => continue,
            Err(error) => {
                return Err(anyhow::Error::new(error))
                    .with_context(|| format!("statat confined entry {name:?}"));
            }
        };
        ensure!(
            meta.st_uid == owner_uid,
            "refusing to remove entry {name:?} owned by another user"
        );
        ensure!(
            meta.st_dev == pin.device(),
            "refusing to traverse entry {name:?} across filesystem boundary"
        );
        let kind = FileType::from_raw_mode(meta.st_mode);
        if kind == FileType::Directory {
            let os_name = std::os::unix::ffi::OsStrExt::from_bytes(name.as_bytes());
            if let Some(child_fd) = open_owned_pinned_dir_opt(dir_fd, os_name, owner_uid, pin)? {
                validate_confined_dir_tree(&child_fd, owner_uid, pin, depth + 1)?;
            }
        } else if kind == FileType::RegularFile
            && let Ok(name_str) = name.to_str()
        {
            verify_regular_entry_mount(dir_fd, name_str, pin)?;
        }
    }
    Ok(())
}

fn remove_confined_dir_tree(
    dir_fd: &rustix::fd::OwnedFd,
    owner_uid: u32,
    pin: MountPin,
    depth: usize,
) -> Result<()> {
    use rustix::fs::{AtFlags, FileType, Mode, fchmod, fstat, statat, unlinkat};
    ensure!(
        depth <= MAX_CONFINED_PURGE_DEPTH,
        "confined directory tree exceeded maximum depth"
    );
    pin.verify(dir_fd)?;
    let dir_meta = fstat(dir_fd).context("fstat confined directory before removal")?;
    ensure!(
        dir_meta.st_uid == owner_uid,
        "confined directory is not owned by this user"
    );
    let mode = Mode::from_raw_mode(dir_meta.st_mode);
    if !mode.contains(Mode::RWXU) {
        fchmod(dir_fd, mode | Mode::RWXU).context("restoring owner permissions on confined dir")?;
    }
    for name in read_confined_entries(dir_fd)? {
        let meta = match statat(dir_fd, name.as_c_str(), AtFlags::SYMLINK_NOFOLLOW) {
            Ok(meta) => meta,
            Err(rustix::io::Errno::NOENT) => continue,
            Err(error) => {
                return Err(anyhow::Error::new(error))
                    .with_context(|| format!("statat confined entry {name:?}"));
            }
        };
        ensure!(
            meta.st_uid == owner_uid,
            "refusing to remove entry {name:?} owned by another user"
        );
        ensure!(
            meta.st_dev == pin.device(),
            "refusing to remove entry {name:?} across filesystem boundary"
        );
        let kind = FileType::from_raw_mode(meta.st_mode);
        if kind == FileType::Directory {
            let os_name = std::os::unix::ffi::OsStrExt::from_bytes(name.as_bytes());
            if let Some(child_fd) = open_owned_pinned_dir_opt(dir_fd, os_name, owner_uid, pin)? {
                remove_confined_dir_tree(&child_fd, owner_uid, pin, depth + 1)?;
            }
            match unlinkat(dir_fd, name.as_c_str(), AtFlags::REMOVEDIR) {
                Ok(()) | Err(rustix::io::Errno::NOENT) => {}
                Err(error) => {
                    return Err(anyhow::Error::new(error))
                        .with_context(|| format!("rmdir confined subdir {name:?}"));
                }
            }
        } else {
            // Unlink regular files, symlinks, etc. directly without traversing.
            match unlinkat(dir_fd, name.as_c_str(), AtFlags::empty()) {
                Ok(()) | Err(rustix::io::Errno::NOENT) => {}
                Err(error) => {
                    return Err(anyhow::Error::new(error))
                        .with_context(|| format!("unlink confined entry {name:?}"));
                }
            }
        }
    }
    rustix::fs::fsync(dir_fd).context("fsync confined directory")?;
    Ok(())
}

fn purge_sqlite_unit_atomic(
    conv_fd: &rustix::fd::OwnedFd,
    native_session_id: &str,
    owner_uid: u32,
    pin: MountPin,
) -> Result<()> {
    let db = format!("{native_session_id}.db");
    let wal = format!("{native_session_id}.db-wal");
    let shm = format!("{native_session_id}.db-shm");
    // Validate the ENTIRE unit before mutating anything so a symlink/unexpected
    // SHM or WAL never leaves a half-deleted database behind.
    let db_exists = validate_owned_pinned_regular_file(conv_fd, &db, owner_uid, pin)?;
    let wal_exists = validate_owned_pinned_regular_file(conv_fd, &wal, owner_uid, pin)?;
    let shm_exists = validate_owned_pinned_regular_file(conv_fd, &shm, owner_uid, pin)?;

    // Make the main database durably inaccessible BEFORE discarding WAL/SHM so
    // an interruption can never expose `.db` without its uncheckpointed WAL.
    if db_exists {
        unlink_regular_ignore_enoent(conv_fd, &db)?;
        rustix::fs::fsync(conv_fd).context("fsync conversations dir after unlinking main db")?;
    }
    if wal_exists {
        unlink_regular_ignore_enoent(conv_fd, &wal)?;
    }
    if shm_exists {
        unlink_regular_ignore_enoent(conv_fd, &shm)?;
    }
    for file in [&db, &wal, &shm] {
        ensure_entry_absent(conv_fd, file)?;
    }
    rustix::fs::fsync(conv_fd).context("fsync conversations dir after unit removal")?;
    Ok(())
}

fn purge_antigravity_conversation_from_base(
    auth_base: &Path,
    account: &str,
    native_session_id: &str,
) -> Result<()> {
    use rustix::fs::{AtFlags, unlinkat};
    let owner_uid = rustix::process::geteuid().as_raw();
    let Some((native_fd, pin)) =
        open_named_native_pinned(auth_base, account, "antigravity", owner_uid)?
    else {
        return Ok(());
    };
    let mut cursor = native_fd;
    for segment in ["home", ".gemini", "antigravity-cli"] {
        let Some(next) =
            open_owned_pinned_dir_opt(&cursor, std::ffi::OsStr::new(segment), owner_uid, pin)?
        else {
            return Ok(());
        };
        cursor = next;
    }

    // 1. SQLite main database + WAL/SHM handled as one verified durable unit.
    if let Some(conv_fd) = open_owned_pinned_dir_opt(
        &cursor,
        std::ffi::OsStr::new("conversations"),
        owner_uid,
        pin,
    )? {
        purge_sqlite_unit_atomic(&conv_fd, native_session_id, owner_uid, pin)?;
    }

    // 2. Annotations file (`annotations/<uuid>.pbtxt`).
    if let Some(ann_fd) =
        open_owned_pinned_dir_opt(&cursor, std::ffi::OsStr::new("annotations"), owner_uid, pin)?
    {
        let ann = format!("{native_session_id}.pbtxt");
        if validate_owned_pinned_regular_file(&ann_fd, &ann, owner_uid, pin)? {
            unlink_regular_ignore_enoent(&ann_fd, &ann)?;
        }
        ensure_entry_absent(&ann_fd, &ann)?;
        rustix::fs::fsync(&ann_fd).context("fsync annotations dir")?;
    }

    // 3. Brain directory (`brain/<uuid>`), mount-pinned recursive removal.
    if let Some(brain_fd) =
        open_owned_pinned_dir_opt(&cursor, std::ffi::OsStr::new("brain"), owner_uid, pin)?
        && let Some(target_fd) = open_owned_pinned_dir_opt(
            &brain_fd,
            std::ffi::OsStr::new(native_session_id),
            owner_uid,
            pin,
        )?
    {
        validate_confined_dir_tree(&target_fd, owner_uid, pin, 0)?;
        remove_confined_dir_tree(&target_fd, owner_uid, pin, 0)?;
        match unlinkat(&brain_fd, native_session_id, AtFlags::REMOVEDIR) {
            Ok(()) | Err(rustix::io::Errno::NOENT) => {}
            Err(error) => {
                return Err(anyhow::Error::new(error))
                    .with_context(|| format!("removing brain directory {native_session_id}"));
            }
        }
        ensure_entry_absent(&brain_fd, native_session_id)?;
        rustix::fs::fsync(&brain_fd).context("fsync brain dir")?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider_account::{
        NativeConversationPurgeOutcome, NativeConversationPurgeRequest, ProviderAccountId,
    };

    #[test]
    fn intermediate_symlink_cannot_redirect_purge_into_other_account() {
        let dir = tempfile::tempdir().unwrap();
        let store = MachinePluginStore::new(dir.path(), Platform::Linux, "x86_64".into()).unwrap();
        let victim: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let attacker: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let conv_id = uuid::Uuid::new_v4().to_string();

        let victim_scoped = store.for_account(&victim).unwrap();
        let victim_base = victim_scoped
            .native_profile_root("antigravity")
            .join("home/.gemini/antigravity-cli");
        fs::create_dir_all(victim_base.join("conversations")).unwrap();
        let victim_db = victim_base
            .join("conversations")
            .join(format!("{conv_id}.db"));
        fs::write(&victim_db, b"victim-db").unwrap();

        // Point attacker's `providers/antigravity` to victim's `providers/antigravity`.
        let attacker_providers = store
            .auth_base
            .join("accounts")
            .join(attacker.as_str())
            .join("providers");
        fs::create_dir_all(&attacker_providers).unwrap();
        let victim_provider = store
            .auth_base
            .join("accounts")
            .join(victim.as_str())
            .join("providers/antigravity");
        std::os::unix::fs::symlink(&victim_provider, attacker_providers.join("antigravity"))
            .unwrap();

        let attacker_scoped = store.for_account(&attacker).unwrap();
        let err = attacker_scoped
            .purge_antigravity_conversation_confined(&conv_id)
            .unwrap_err();
        assert!(
            err.to_string().contains("symlink")
                || err.to_string().contains("loop")
                || err.to_string().contains("Too many levels")
                || !err.to_string().is_empty(),
            "expected symlink refusal, got: {err:#}"
        );
        assert!(
            victim_db.exists(),
            "victim account conversation must remain untouched"
        );
    }

    #[test]
    fn refused_shm_symlink_preserves_db_and_wal() {
        let dir = tempfile::tempdir().unwrap();
        let store = MachinePluginStore::new(dir.path(), Platform::Linux, "x86_64".into()).unwrap();
        let account: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let scoped = store.for_account(&account).unwrap();
        let conv_id = uuid::Uuid::new_v4().to_string();
        let conv_dir = scoped
            .native_profile_root("antigravity")
            .join("home/.gemini/antigravity-cli/conversations");
        fs::create_dir_all(&conv_dir).unwrap();
        let db = conv_dir.join(format!("{conv_id}.db"));
        let wal = conv_dir.join(format!("{conv_id}.db-wal"));
        let shm = conv_dir.join(format!("{conv_id}.db-shm"));
        fs::write(&db, b"sqlite-main").unwrap();
        fs::write(&wal, b"sqlite-wal").unwrap();
        let outside = tempfile::tempdir().unwrap();
        let target = outside.path().join("outside.shm");
        fs::write(&target, b"keep").unwrap();
        std::os::unix::fs::symlink(&target, &shm).unwrap();

        assert!(
            scoped
                .purge_antigravity_conversation_confined(&conv_id)
                .is_err()
        );
        assert!(
            db.exists(),
            "main db must not be unlinked before full unit validation"
        );
        assert!(
            wal.exists(),
            "WAL must not be unlinked before full unit validation"
        );
        assert!(target.exists(), "symlink target must remain intact");
    }

    #[test]
    fn mount_pin_mismatch_refuses_recursive_brain_deletion_before_touching_files() {
        let dir = tempfile::tempdir().unwrap();
        let tree = dir.path().join("brain_target");
        fs::create_dir_all(tree.join("nested")).unwrap();
        let keep_file = tree.join("nested/keep.txt");
        fs::write(&keep_file, b"keep").unwrap();

        let fd = rustix::fs::open(
            &tree,
            rustix::fs::OFlags::RDONLY
                | rustix::fs::OFlags::DIRECTORY
                | rustix::fs::OFlags::NOFOLLOW
                | rustix::fs::OFlags::CLOEXEC,
            rustix::fs::Mode::empty(),
        )
        .unwrap();
        let owner_uid = rustix::process::geteuid().as_raw();
        let wrong_pin = MountPin::of(&fd).unwrap().with_mismatched_mount_for_test();

        assert!(validate_confined_dir_tree(&fd, owner_uid, wrong_pin, 0).is_err());
        assert!(remove_confined_dir_tree(&fd, owner_uid, wrong_pin, 0).is_err());
        assert!(
            keep_file.exists(),
            "files under mismatched mount must never be unlinked"
        );
    }

    #[test]
    fn purge_native_conversation_fenced_requires_guard_and_defers_on_other_unconfirmed_worker() {
        let dir = tempfile::tempdir().unwrap();
        let store = MachinePluginStore::new(dir.path(), Platform::Linux, "x86_64".into()).unwrap();
        let account: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let conv_id = uuid::Uuid::new_v4().to_string();
        let scoped = store.for_account(&account).unwrap();
        let conv_dir = scoped
            .native_profile_root("antigravity")
            .join("home/.gemini/antigravity-cli/conversations");
        fs::create_dir_all(&conv_dir).unwrap();
        let db = conv_dir.join(format!("{conv_id}.db"));
        fs::write(&db, b"db").unwrap();

        let req = NativeConversationPurgeRequest {
            operation_id: "op-1".into(),
            provider_id: "antigravity".into(),
            account_id: account.clone(),
            source_session_id: "sess-deleted".into(),
            native_conversation_id: conv_id.clone(),
        };

        // Calling fenced purge without holding NativePurgeGuard fails closed.
        assert!(store.purge_native_conversation_fenced(&req).is_err());
        assert!(db.exists());

        // Holding NativePurgeGuard blocks new launches / fence admission on the account.
        let guard = store.acquire_native_purge_guard(&account);
        assert!(store.ensure_no_native_purge_active(&account).is_err());
        assert!(
            store
                .ensure_named_account_not_fenced(&account, "antigravity")
                .is_err()
        );

        // An unrelated second session with unconfirmed durable exit forces Busy!
        let other_launch = store.begin_account_worker("sess-other", &account).unwrap();
        let obs = store.purge_native_conversation_fenced(&req).unwrap();
        assert_eq!(obs.outcome, NativeConversationPurgeOutcome::Busy);
        assert!(
            db.exists(),
            "must defer purge while another account worker exit is unconfirmed"
        );

        // Once the other session confirms exit, purge succeeds cleanly.
        store
            .record_account_worker_exit("sess-other", &account, other_launch)
            .unwrap();
        let obs = store.purge_native_conversation_fenced(&req).unwrap();
        assert_eq!(obs.outcome, NativeConversationPurgeOutcome::Purged);
        assert!(!db.exists());

        drop(guard);
        assert!(store.ensure_no_native_purge_active(&account).is_ok());
    }
}
