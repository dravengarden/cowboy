//! Per-epoch, bounded reliable payload spool. This type owns a private local
//! SQLite file; consumers must supply an already authenticated scope. Never
//! create a receipt until the corresponding transaction has committed.
use crate::runtime_wire::{
    MAX_FRAME_BYTES,
    custody::{Frontiers, StreamScope},
};
use anyhow::{Context as _, Result, ensure};
use rusqlite::{Connection, OpenFlags, OptionalExtension as _, params};
use sha2::{Digest as _, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    os::unix::fs::{MetadataExt as _, OpenOptionsExt as _},
    path::{Path, PathBuf},
};

const APPLICATION_ID: i64 = 0x43555354; // CUST
const SCHEMA: i64 = 1;
const PAGE_BYTES: u64 = 4096;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Producer,
    Machine,
}
impl Role {
    fn name(self) -> &'static str {
        match self {
            Self::Producer => "producer",
            Self::Machine => "machine",
        }
    }
}

/// The DB page cap is at most one quarter of the reserved physical budget:
/// rollback journal (including page headers) and SQLite metadata fit in the
/// remaining space. DELETE journal avoids an unbounded WAL. Aggregate quota
/// reservation is supplied by the future Machine authority, not this type.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budget {
    pub physical_bytes: u64,
    pub payload_bytes: u64,
    pub records: u64,
}
impl Budget {
    fn pages(self) -> Result<u64> {
        let pages = self.physical_bytes / (4 * PAGE_BYTES);
        ensure!(
            pages >= 16 && pages <= u64::from(u32::MAX - 2),
            "invalid custody physical budget"
        );
        ensure!(
            self.payload_bytes > 0 && self.payload_bytes <= pages * PAGE_BYTES && self.records > 0,
            "invalid custody logical budget"
        );
        Ok(pages)
    }
}

struct Owner {
    root: PathBuf,
    dir: File,
    lock: File,
    db: File,
}
impl Owner {
    fn private(path: &Path, directory: bool) -> Result<fs::Metadata> {
        let meta = fs::symlink_metadata(path)?;
        ensure!(
            if directory {
                meta.is_dir()
            } else {
                meta.is_file() && meta.nlink() == 1
            },
            "invalid custody file type"
        );
        ensure!(
            meta.uid() == rustix::process::geteuid().as_raw() && meta.mode() & 0o077 == 0,
            "custody path is not private"
        );
        Ok(meta)
    }
    fn same(path: &Path, held: &File, directory: bool) -> Result<()> {
        let current = Self::private(path, directory)?;
        let old = held.metadata()?;
        ensure!(
            current.dev() == old.dev() && current.ino() == old.ino(),
            "custody path replaced"
        );
        Ok(())
    }
    fn check(&self) -> Result<()> {
        ensure!(
            self.root.canonicalize()? == self.root,
            "custody root changed"
        );
        Self::same(&self.root, &self.dir, true)?;
        Self::same(&self.root.join("owner.lock"), &self.lock, false)?;
        Self::same(&self.root.join("spool.sqlite"), &self.db, false)?;
        let journal = self.root.join("spool.sqlite-journal");
        match journal.symlink_metadata() {
            Ok(_) => {
                Self::private(&journal, false)?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        Ok(())
    }
}

pub struct Spool {
    db: Connection,
    owner: Owner,
    role: Role,
    budget: Budget,
}

impl Spool {
    /// `directory` must already exist, be private, canonical and launch-owned.
    /// `create` is an explicit one-time mode, never a repair of an unreadable
    /// or unknown-format database. The exclusive lock guards one writer.
    pub fn open(
        directory: &Path,
        scope: &StreamScope,
        role: Role,
        budget: Budget,
        create: bool,
    ) -> Result<Self> {
        ensure!(scope.valid(), "invalid custody scope");
        Self::open_scoped(
            directory,
            &serde_json::to_string(scope)?,
            role,
            budget,
            create,
        )
    }

    // Shared storage mechanics for the Session F journal. Its serialized
    // scope is a distinct type, never a synthetic worker epoch.
    pub(super) fn open_scoped(
        directory: &Path,
        scope_json: &str,
        role: Role,
        budget: Budget,
        create: bool,
    ) -> Result<Self> {
        let pages = budget.pages()?;
        let root = std::path::absolute(directory)?;
        ensure!(
            root.canonicalize()? == root,
            "custody root must be canonical"
        );
        Owner::private(&root, true)?;
        let dir = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
            .open(&root)?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(root.join("owner.lock"))?;
        Owner::same(&root.join("owner.lock"), &lock, false)?;
        fs2::FileExt::try_lock_exclusive(&lock).context("custody spool already owned")?;
        let path = root.join("spool.sqlite");
        let temporary = root.join("spool.creating");
        let staging_journal = root.join("spool.creating-journal");
        if create {
            ensure!(!Self::exists(&path)?, "custody spool already exists");
            // Only uncommitted creation artifacts can be removed, under the
            // exclusive owner lock, before the final path ever existed.
            Self::clear_creation(&root, &dir, &lock)?;
            let result = (|| {
                Self::create_database(&temporary, scope_json, role, budget, pages)?;
                Owner::same(&root, &dir, true)?;
                Owner::same(&root.join("owner.lock"), &lock, false)?;
                ensure!(
                    !Self::exists(&path)? && !Self::exists(&staging_journal)?,
                    "custody creation path changed"
                );
                fs::rename(&temporary, &path)?;
                Ok(())
            })();
            if let Err(error) = result {
                // A final name is never removed, even on ambiguous rename.
                Self::clear_creation(&root, &dir, &lock)
                    .context("cleaning failed custody creation")?;
                return Err(error);
            }
            // After rename, an uncertain directory fsync is not permission
            // to unlink the committed path; reopen using create=false.
            dir.sync_all()?;
        } else {
            ensure!(
                !Self::exists(&temporary)? && !Self::exists(&staging_journal)?,
                "unresolved custody creation"
            );
        }
        Owner::private(&path, false)?;
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&path)?;
        let owner = Owner {
            root,
            dir,
            lock,
            db: file,
        };
        owner.check()?;
        let db = Self::connection(&path)?;
        ensure!(
            db.pragma_query_value(None, "application_id", |r| r.get::<_, i64>(0))?
                == APPLICATION_ID
                && db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? == SCHEMA,
            "unknown custody spool format"
        );
        let saved: (String, String, u64, u64, u64) = db.query_row(
            "SELECT scope,role,physical,quota,records FROM meta WHERE id=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )?;
        ensure!(
            saved
                == (
                    scope_json.to_owned(),
                    role.name().to_owned(),
                    budget.physical_bytes,
                    budget.payload_bytes,
                    budget.records
                ),
            "custody scope or budget mismatch"
        );
        ensure!(
            db.pragma_query_value(None, "page_size", |r| r.get::<_, u64>(0))? == PAGE_BYTES
                && db.pragma_query_value(None, "page_count", |r| r.get::<_, u64>(0))? <= pages,
            "custody physical budget exceeded"
        );
        ensure!(
            db.pragma_query_value(None, "journal_mode", |r| r.get::<_, String>(0))? == "delete",
            "unexpected custody journal mode"
        );
        db.pragma_update(None, "max_page_count", pages)?;
        db.pragma_update(None, "synchronous", "FULL")?;
        let spool = Self {
            db,
            owner,
            role,
            budget,
        };
        spool.validate_records()?;
        Ok(spool)
    }

    fn exists(path: &Path) -> Result<bool> {
        match path.symlink_metadata() {
            Ok(_) => Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error.into()),
        }
    }
    fn clear_creation(root: &Path, dir: &File, lock: &File) -> Result<()> {
        Owner::same(root, dir, true)?;
        Owner::same(&root.join("owner.lock"), lock, false)?;
        ensure!(
            !Self::exists(&root.join("spool.sqlite"))?,
            "refuse to clean staging beside committed spool"
        );
        let stages = [
            root.join("spool.creating"),
            root.join("spool.creating-journal"),
        ];
        // Validate all artifacts before unlinking any of them.
        for stage in &stages {
            if Self::exists(stage)? {
                Owner::private(stage, false)?;
            }
        }
        for stage in &stages {
            if Self::exists(stage)? {
                fs::remove_file(stage)?;
            }
        }
        dir.sync_all()?;
        Ok(())
    }
    fn create_database(
        temporary: &Path,
        scope_json: &str,
        role: Role,
        budget: Budget,
        pages: u64,
    ) -> Result<()> {
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(temporary)?;
        let mut db = Self::connection(temporary)?;
        db.execute_batch(
            "PRAGMA page_size=4096; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;",
        )?;
        db.pragma_update(None, "max_page_count", pages)?;
        let tx = db.transaction()?;
        tx.execute_batch("CREATE TABLE meta (id INTEGER PRIMARY KEY CHECK(id=1), scope TEXT NOT NULL, role TEXT NOT NULL, physical INTEGER NOT NULL, quota INTEGER NOT NULL, records INTEGER NOT NULL, p INTEGER NOT NULL, c INTEGER NOT NULL, d INTEGER NOT NULL, g INTEGER NOT NULL); CREATE TABLE custody_records (seq INTEGER PRIMARY KEY, digest BLOB NOT NULL, payload BLOB);")?;
        tx.pragma_update(None, "application_id", APPLICATION_ID)?;
        tx.pragma_update(None, "user_version", SCHEMA)?;
        tx.execute(
            "INSERT INTO meta VALUES (1,?1,?2,?3,?4,?5,0,0,0,0)",
            params![
                scope_json,
                role.name(),
                budget.physical_bytes,
                budget.payload_bytes,
                budget.records
            ],
        )?;
        tx.commit()?;
        drop(db);
        Ok(())
    }

    fn connection(path: &Path) -> Result<Connection> {
        let db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        db.pragma_update(None, "trusted_schema", false)?;
        db.pragma_update(None, "temp_store", "MEMORY")?;
        Ok(db)
    }
    pub fn frontiers(&self) -> Result<Frontiers> {
        self.owner.check()?;
        let f = self
            .db
            .query_row("SELECT p,c,d FROM meta WHERE id=1", [], |r| {
                Ok(Frontiers {
                    published: r.get(0)?,
                    custody: r.get(1)?,
                    consumed: r.get(2)?,
                })
            })?;
        ensure!(
            f.valid() && (self.role != Role::Machine || f.published == f.custody),
            "invalid custody frontiers"
        );
        Ok(f)
    }
    fn validate_records(&self) -> Result<()> {
        let f = self.frontiers()?;
        let g: u64 = self
            .db
            .query_row("SELECT g FROM meta WHERE id=1", [], |r| r.get(0))?;
        ensure!(g <= f.consumed, "invalid custody confirmation frontier");
        let release = if self.role == Role::Producer {
            f.custody
        } else {
            f.consumed
        };
        let (count, min, max, bad, bytes): (u64,Option<u64>,Option<u64>,u64,u64) = self.db.query_row("SELECT count(*),min(seq),max(seq),coalesce(sum(CASE WHEN length(digest)!=32 OR (seq<=?1 AND payload IS NOT NULL) OR (seq>?1 AND payload IS NULL) THEN 1 ELSE 0 END),0),coalesce(sum(length(payload)),0) FROM custody_records", [release], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?)))?;
        ensure!(
            count == f.published - g
                && count <= self.budget.records
                && bytes <= self.budget.payload_bytes
                && bad == 0
                && (count == 0 || (min == g.checked_add(1) && max == Some(f.published))),
            "custody payload/sequence invariant violated"
        );
        Ok(())
    }

    /// Append a reliable immutable payload, contiguous or exact duplicate.
    /// Digests survive payload release until explicit peer confirmation.
    /// A replay below the reclaimed frontier is refused, never reaccepted
    /// or ACKed without independent original receipt evidence.
    pub fn append(&mut self, seq: u64, payload: &[u8]) -> Result<Frontiers> {
        ensure!(
            seq > 0 && !payload.is_empty() && payload.len() <= MAX_FRAME_BYTES,
            "invalid reliable payload"
        );
        let f = self.frontiers()?;
        let digest = Sha256::digest(payload);
        let tx = self.db.transaction()?;
        if seq <= f.published {
            let prior: Option<Vec<u8>> = tx
                .query_row(
                    "SELECT digest FROM custody_records WHERE seq=?1",
                    [seq],
                    |r| r.get(0),
                )
                .optional()?;
            ensure!(
                prior.as_deref() == Some(digest.as_slice()),
                "conflicting custody replay"
            );
            return Ok(f);
        }
        ensure!(
            Some(seq) == f.published.checked_add(1),
            "custody sequence gap"
        );
        let (count, bytes): (u64, u64) = tx.query_row(
            "SELECT count(*),coalesce(sum(length(payload)),0) FROM custody_records",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        ensure!(
            count < self.budget.records
                && u64::try_from(payload.len())? <= self.budget.payload_bytes.saturating_sub(bytes),
            "custody quota exhausted"
        );
        tx.execute(
            "INSERT INTO custody_records(seq,digest,payload) VALUES (?1,?2,?3)",
            params![seq, digest.as_slice(), payload],
        )?;
        let c = if self.role == Role::Machine {
            seq
        } else {
            f.custody
        };
        tx.execute("UPDATE meta SET p=?1,c=?2 WHERE id=1", params![seq, c])?;
        self.owner.check()?;
        tx.commit()?;
        self.frontiers()
    }
    /// Producer payload release follows a matching committed custody receipt,
    /// never a socket write. Does not change D.
    pub fn record_custody(&mut self, through: u64) -> Result<Frontiers> {
        ensure!(
            self.role == Role::Producer,
            "Machine cannot accept producer custody receipt"
        );
        let f = self.frontiers()?;
        ensure!(
            through >= f.custody && through <= f.published,
            "invalid custody receipt"
        );
        let tx = self.db.transaction()?;
        tx.execute("UPDATE meta SET c=?1 WHERE id=1", [through])?;
        tx.execute(
            "UPDATE custody_records SET payload=NULL WHERE seq<=?1 AND payload IS NOT NULL",
            [through],
        )?;
        self.owner.check()?;
        tx.commit()?;
        self.frontiers()
    }
    /// The caller must have the exact durable Controller consumption receipt.
    /// This primitive does not authenticate a peer or infer completion.
    pub fn record_consumption(&mut self, through: u64) -> Result<Frontiers> {
        let f = self.frontiers()?;
        ensure!(
            through >= f.consumed && through <= f.custody,
            "invalid consumption receipt"
        );
        let tx = self.db.transaction()?;
        tx.execute("UPDATE meta SET d=?1 WHERE id=1", [through])?;
        if self.role == Role::Machine {
            tx.execute(
                "UPDATE custody_records SET payload=NULL WHERE seq<=?1 AND payload IS NOT NULL",
                [through],
            )?;
        }
        self.owner.check()?;
        tx.commit()?;
        self.frontiers()
    }
    /// Reclaim digest rows only after the authenticated peer has durably
    /// confirmed receipt of consumption. The caller must prove this exact
    /// scope and confirmation, not infer it from transport delivery.
    pub fn confirm_consumption_receipt(&mut self, through: u64) -> Result<()> {
        let f = self.frontiers()?;
        let current: u64 = self
            .db
            .query_row("SELECT g FROM meta WHERE id=1", [], |r| r.get(0))?;
        ensure!(
            through >= current && through <= f.consumed,
            "invalid custody confirmation"
        );
        let tx = self.db.transaction()?;
        tx.execute("DELETE FROM custody_records WHERE seq<=?1", [through])?;
        tx.execute("UPDATE meta SET g=?1 WHERE id=1", [through])?;
        self.owner.check()?;
        tx.commit()?;
        self.validate_records()
    }

    /// Read one bounded payload. Never copy the entire suffix to RAM.
    pub fn next_payload(&self, after: u64) -> Result<Option<(u64, Vec<u8>)>> {
        self.owner.check()?;
        let row: Option<(u64,u64)> = self.db.query_row("SELECT seq,length(payload) FROM custody_records WHERE seq>?1 AND payload IS NOT NULL ORDER BY seq LIMIT 1",[after],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
        let Some((seq, len)) = row else {
            return Ok(None);
        };
        ensure!(
            len <= MAX_FRAME_BYTES as u64,
            "custody payload exceeds bound"
        );
        let (payload, digest): (Vec<u8>, Vec<u8>) = self.db.query_row(
            "SELECT payload,digest FROM custody_records WHERE seq=?1",
            [seq],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        ensure!(
            Sha256::digest(&payload).as_slice() == digest,
            "custody payload digest mismatch"
        );
        Ok(Some((seq, payload)))
    }
}

#[cfg(test)]
mod tests;
