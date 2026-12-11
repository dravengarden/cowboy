//! Private diagnostic receipt index. It is not a product Store or a replay
//! queue: the NDJSON remains the primary evidence. A durable append intent
//! binds one exact active-file tail to one receipt, including across crashes.
use super::{MAX_PENDING_BYTES, UiLogBatch, valid_token};
use anyhow::{Context as _, Result, ensure};
use rusqlite::{Connection, OpenFlags, OptionalExtension as _, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use std::fs::{File, OpenOptions};
use std::io::{Read as _, Seek as _, SeekFrom, Write as _};
use std::os::unix::fs::{MetadataExt as _, OpenOptionsExt as _};
use std::path::{Path, PathBuf};

const DAY_MS: i64 = 86_400_000;
// Outlast any immutable retry the browser is allowed to retain.
const RECEIPT_HORIZON: i64 = 8 * DAY_MS;
const EVIDENCE_DAYS: i64 = 45;
const MAX_IDENTITIES: usize = 262_144;
const MAX_PAGES: i64 = 16_384; // 64 MiB of hashes and bounded diagnostic metadata.

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Identity {
    key: [u8; 32],
    digest: [u8; 32],
}

pub(super) fn identity(
    principal: &str,
    batch: &UiLogBatch,
) -> std::result::Result<Option<Identity>, &'static str> {
    let Some(batch_id) = &batch.batch_id else {
        return Ok(None);
    };
    if !valid_token(batch_id, 128) {
        return Err("invalid UI batch identity");
    }
    Ok(Some(Identity {
        key: Sha256::digest(format!("{principal}\0{batch_id}").as_bytes()).into(),
        digest: Sha256::digest(serde_json::to_vec(batch).map_err(
            |cause| match cause.classify() {
                serde_json::error::Category::Io => "UI batch encoding I/O error",
                serde_json::error::Category::Syntax => "invalid UI batch syntax",
                serde_json::error::Category::Data => "invalid UI batch data",
                serde_json::error::Category::Eof => "incomplete UI batch",
            },
        )?)
        .into(),
    }))
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Admission {
    New,
    Duplicate,
    Conflict,
    Capacity,
}
#[derive(Debug, Serialize, Deserialize)]
struct Pending {
    identity: Option<Identity>,
    observed_ms: i64,
    count: usize,
    device: u64,
    inode: u64,
    offset: u64,
    length: usize,
    hash: [u8; 32],
}

pub(super) struct Ledger {
    db: Connection,
    dir: PathBuf,
    count: usize,
    _lock: File,
    // A failed attempt to persist loss must never be followed by a watermark
    // that would declare that same interval complete.
    unresolved_loss: Option<i64>,
}

impl Ledger {
    pub(super) fn open(dir: &Path, now: i64) -> Result<Self> {
        let root = dir.join(".writer-v1");
        super::ensure_dir(&root)?;
        let root = root.canonicalize()?;
        crate::logs::storage::private(&root, true)?;
        let lock_path = root.join("writer.lock");
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&lock_path)?;
        crate::logs::storage::private(&lock_path, false)?;
        fs2::FileExt::try_lock_exclusive(&lock).context("UI receipt writer already active")?;
        let path = root.join("receipts.sqlite");
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
        {
            Ok(file) => {
                file.sync_all()?;
                File::open(&root)?.sync_all()?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.into()),
        }
        crate::logs::storage::private(&path, false)?;
        for suffix in ["-journal", "-wal", "-shm"] {
            let sidecar = root.join(format!("receipts.sqlite{suffix}"));
            if sidecar.try_exists()? {
                crate::logs::storage::private(&sidecar, false)?;
            }
        }
        let db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        db.busy_timeout(std::time::Duration::from_millis(250))?;
        db.pragma_update(None, "journal_mode", "DELETE")?;
        db.pragma_update(None, "synchronous", "FULL")?;
        // Only one sanitized pending payload is retained, and deleted
        // pages do not become a second long-lived record store.
        db.pragma_update(None, "secure_delete", "ON")?;
        db.pragma_update(None, "max_page_count", MAX_PAGES)?;
        ensure!(
            db.pragma_query_value(None, "page_count", |row| row.get::<_, i64>(0))? <= MAX_PAGES,
            "UI receipt index exceeds capacity"
        );
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS receipts (
                identity BLOB PRIMARY KEY, digest BLOB NOT NULL, observed_ms INTEGER NOT NULL
             ) WITHOUT ROWID;
             CREATE INDEX IF NOT EXISTS receipts_age ON receipts(observed_ms);
             CREATE TABLE IF NOT EXISTS pending (id INTEGER PRIMARY KEY CHECK(id=1), intent BLOB NOT NULL, payload BLOB NOT NULL);
             CREATE TABLE IF NOT EXISTS clock (
                id INTEGER PRIMARY KEY CHECK(id=1), created_ms INTEGER NOT NULL, watermark_ms INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS loss (
                day INTEGER NOT NULL, issue TEXT NOT NULL, count INTEGER NOT NULL,
                PRIMARY KEY(day,issue)
             ) WITHOUT ROWID;",
        )?;
        db.execute("INSERT OR IGNORE INTO clock VALUES (1,?1,?1)", [now])?;
        let mut ledger = Self {
            db,
            dir: dir.to_owned(),
            count: 0,
            unresolved_loss: None,
            _lock: lock,
        };
        ledger.recover_pending()?;
        let (_, previous) = ledger.clock()?;
        // No claim of continuous observation across an unobserved lifetime.
        if previous < now {
            ledger.loss(previous, now - 1, "ui_writer_gap", 1)?;
        } else if now < previous {
            // Preserve the durable arrival fence. A clock step at startup
            // must not permanently disable the writer or prove a window
            // whose arrival times cannot yet be ordered.
            ledger.loss(now, previous, "ui_writer_clock_backwards", 1)?;
        }
        ledger.advance(now)?;
        ledger.prune(now)?;
        Ok(ledger)
    }

    fn clock(&self) -> Result<(i64, i64)> {
        Ok(self.db.query_row(
            "SELECT created_ms,watermark_ms FROM clock WHERE id=1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?)
    }

    pub(super) fn watermark(&self) -> Result<i64> {
        self.clock().map(|(_, watermark)| watermark)
    }

    pub(super) fn prune(&mut self, now: i64) -> Result<()> {
        self.db.execute(
            "DELETE FROM receipts WHERE observed_ms < ?1",
            [now - RECEIPT_HORIZON],
        )?;
        self.db.execute(
            "DELETE FROM loss WHERE day < ?1",
            [now.div_euclid(DAY_MS) - EVIDENCE_DAYS + 1],
        )?;
        self.count = self
            .db
            .query_row("SELECT count(*) FROM receipts", [], |r| r.get(0))?;
        Ok(())
    }

    pub(super) fn advance(&self, at: i64) -> Result<()> {
        ensure!(self.unresolved_loss.is_none(), "UI writer loss not durable");
        self.db.execute(
            "UPDATE clock SET watermark_ms=max(watermark_ms,?1) WHERE id=1",
            [at],
        )?;
        Ok(())
    }

    /// Record only the affected bounded UTC days, not a process-global flag.
    pub(super) fn loss(&mut self, from: i64, to: i64, issue: &str, count: usize) -> Result<()> {
        if let Err(error) = self.persist_loss(from, to, issue, count) {
            self.unresolved_loss = Some(self.unresolved_loss.map_or(from, |old| old.min(from)));
            return Err(error);
        }
        Ok(())
    }

    fn persist_loss(&mut self, from: i64, to: i64, issue: &str, count: usize) -> Result<()> {
        let last = to.div_euclid(DAY_MS);
        let first = from.div_euclid(DAY_MS).max(last - EVIDENCE_DAYS + 1);
        let transaction = self.db.transaction()?;
        for day in first..=last {
            transaction.execute(
                "INSERT INTO loss VALUES (?1,?2,?3)
                 ON CONFLICT(day,issue) DO UPDATE SET count=count+excluded.count",
                params![day, issue, count],
            )?;
        }
        transaction.commit()?;
        Ok(())
    }

    /// If even the private ledger is unavailable, retain a fence until the
    /// original loss interval can be persisted (restart also records a gap).
    pub(super) fn note_write_failure(&mut self, at: i64, count: usize) -> Result<()> {
        self.unresolved_loss = Some(self.unresolved_loss.map_or(at, |old| old.min(at)));
        self.loss(
            self.unresolved_loss.unwrap_or(at),
            at,
            "ui_writer_write_loss",
            count,
        )?;
        self.unresolved_loss = None;
        Ok(())
    }

    pub(super) fn seal_through(&mut self, at: i64) -> Result<()> {
        self.recover_pending()?;
        if let Some(old) = self.unresolved_loss {
            self.note_write_failure(at.max(old), 1)?;
        }
        self.advance(at)
    }

    pub(super) fn issues(&self, from: i64, to: i64) -> Result<Vec<String>> {
        let (created, watermark) = self.clock()?;
        let mut issues = Vec::new();
        if created > from {
            issues.push("ui_writer_lifetime_unproven".into());
        }
        if watermark < to || self.unresolved_loss.is_some() {
            issues.push("ui_writer_unsettled".into());
        }
        let mut statement = self
            .db
            .prepare("SELECT DISTINCT issue FROM loss WHERE day>=?1 AND day<=?2 ORDER BY issue")?;
        let stored = statement.query_map(
            params![from.div_euclid(DAY_MS), (to - 1).div_euclid(DAY_MS)],
            |row| row.get::<_, String>(0),
        )?;
        for issue in stored {
            issues.push(issue?);
        }
        Ok(issues)
    }

    fn check(&mut self, identity: Option<&Identity>, at: i64) -> Result<Admission> {
        let Some(identity) = identity else {
            return Ok(Admission::New);
        };
        let previous: Option<Vec<u8>> = self
            .db
            .query_row(
                "SELECT digest FROM receipts WHERE identity=?1",
                [identity.key.as_slice()],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(previous) = previous {
            return Ok(if previous == identity.digest {
                Admission::Duplicate
            } else {
                Admission::Conflict
            });
        }
        if self.count >= MAX_IDENTITIES {
            self.prune(at)?;
        }
        Ok(if self.count >= MAX_IDENTITIES {
            Admission::Capacity
        } else {
            Admission::New
        })
    }

    fn open_active(&self, create: bool) -> Result<File> {
        let path = self.dir.join("active.jsonl");
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(create)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(&path)?;
        let meta = file.metadata()?;
        ensure!(
            meta.is_file()
                && meta.nlink() == 1
                && meta.uid() == rustix::process::geteuid().as_raw()
                && meta.mode() & 0o077 == 0,
            "UI evidence file is not private and regular"
        );
        // A newly created active file must exist durably before its intent.
        if meta.len() == 0 {
            File::open(&self.dir)?.sync_all()?;
        }
        Ok(file)
    }

    pub(super) fn append(
        &mut self,
        identity: Option<Identity>,
        at: i64,
        count: usize,
        bytes: &[u8],
    ) -> Result<Admission> {
        self.recover_pending()?;
        if let Some(old) = self.unresolved_loss {
            self.note_write_failure(at.max(old), 1)?;
        }
        let admission = self.check(identity.as_ref(), at)?;
        if admission != Admission::New {
            self.advance(at)?;
            return Ok(admission);
        }
        ensure!(
            !bytes.is_empty() && bytes.len() <= MAX_PENDING_BYTES,
            "UI append exceeds bound"
        );
        let mut file = self.open_active(true)?;
        let meta = file.metadata()?;
        let pending = Pending {
            identity,
            observed_ms: at,
            count,
            device: meta.dev(),
            inode: meta.ino(),
            offset: file.seek(SeekFrom::End(0))?,
            length: bytes.len(),
            hash: Sha256::digest(bytes).into(),
        };
        self.db.execute(
            "INSERT INTO pending VALUES(1,?1,?2)",
            params![serde_json::to_vec(&pending)?, bytes],
        )?;
        // Only this writer can append or rotate until the intent is resolved.
        file.write_all(bytes)?;
        file.sync_all()?;
        self.finish(&pending, true)?;
        Ok(Admission::New)
    }

    fn finish(&mut self, pending: &Pending, committed: bool) -> Result<()> {
        let transaction = self.db.transaction()?;
        let mut added = 0;
        if committed {
            if let Some(identity) = &pending.identity {
                added = transaction.execute(
                    "INSERT INTO receipts VALUES(?1,?2,?3)",
                    params![
                        identity.key.as_slice(),
                        identity.digest.as_slice(),
                        pending.observed_ms
                    ],
                )?;
            }
        } else {
            transaction.execute(
                "INSERT INTO loss VALUES(?1,'ui_writer_write_loss',?2)
                 ON CONFLICT(day,issue) DO UPDATE SET count=count+excluded.count",
                params![pending.observed_ms.div_euclid(DAY_MS), pending.count],
            )?;
        }
        transaction.execute("DELETE FROM pending WHERE id=1", [])?;
        if self.unresolved_loss.is_none() {
            transaction.execute(
                "UPDATE clock SET watermark_ms=max(watermark_ms,?1) WHERE id=1",
                [pending.observed_ms],
            )?;
        }
        transaction.commit()?;
        self.count += added;
        Ok(())
    }

    /// No second append or rotation can occur while an intent exists. Recover
    /// only its exact file identity and byte extent. A changed inode/extent
    /// is ambiguous: refuse further writes, never delete unrelated evidence.
    pub(super) fn recover_pending(&mut self) -> Result<()> {
        let intent: Option<(Vec<u8>, Vec<u8>)> = self
            .db
            .query_row("SELECT intent,payload FROM pending WHERE id=1", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .optional()?;
        let Some((intent, payload)) = intent else {
            return Ok(());
        };
        let pending: Pending = serde_json::from_slice(&intent)?;
        ensure!(
            pending.length > 0
                && pending.length <= MAX_PENDING_BYTES
                && payload.len() == pending.length
                && <[u8; 32]>::from(Sha256::digest(&payload)) == pending.hash,
            "invalid UI append intent"
        );
        let mut file = self
            .open_active(false)
            .context("opening pending UI append")?;
        let meta = file.metadata()?;
        ensure!(
            meta.dev() == pending.device && meta.ino() == pending.inode,
            "UI append file identity changed"
        );
        let end = pending
            .offset
            .checked_add(pending.length as u64)
            .context("UI append extent overflow")?;
        ensure!(
            (pending.offset..=end).contains(&meta.len()),
            "UI append extent changed"
        );
        file.seek(SeekFrom::Start(pending.offset))?;
        let mut bytes = vec![0; (meta.len() - pending.offset) as usize];
        file.read_exact(&mut bytes)?;
        ensure!(
            payload.starts_with(&bytes),
            "pending UI append content changed"
        );
        if meta.len() == end {
            file.sync_all()?;
            return self.finish(&pending, true);
        }
        // An interrupted partial tail belongs solely to this unacknowledged
        // append. Restore the prior complete NDJSON boundary and expose loss.
        file.set_len(pending.offset)?;
        file.sync_all()?;
        self.finish(&pending, false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn ui_writer_loss_is_date_scoped_and_survives_restart() {
        let dir = tempfile::tempdir().unwrap();
        let start = 100 * DAY_MS;
        let mut ledger = Ledger::open(dir.path(), start).unwrap();
        ledger.note_write_failure(start + 1, 3).unwrap();
        ledger.advance(start + DAY_MS).unwrap();
        drop(ledger);
        let mut ledger = Ledger::open(dir.path(), start + DAY_MS).unwrap();
        assert!(
            ledger
                .issues(start, start + DAY_MS)
                .unwrap()
                .contains(&"ui_writer_write_loss".into())
        );
        ledger.advance(start + 2 * DAY_MS).unwrap();
        assert!(
            ledger
                .issues(start + DAY_MS, start + 2 * DAY_MS)
                .unwrap()
                .is_empty()
        );
        // Admission refusal has no loss receipt.
        ledger.prune(start + 2 * DAY_MS).unwrap();
        assert!(
            ledger
                .issues(start + DAY_MS, start + 2 * DAY_MS)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn ui_writer_backward_restart_keeps_watermark_and_date_scoped_gap() {
        let dir = tempfile::tempdir().unwrap();
        let start = 100 * DAY_MS;
        let ledger = Ledger::open(dir.path(), start).unwrap();
        ledger.advance(start + DAY_MS + 100).unwrap();
        drop(ledger);
        let ledger = Ledger::open(dir.path(), start + DAY_MS - 100).unwrap();
        assert_eq!(ledger.clock().unwrap(), (start, start + DAY_MS + 100));
        for day in [start, start + DAY_MS] {
            assert!(
                ledger
                    .issues(day, day + DAY_MS)
                    .unwrap()
                    .contains(&"ui_writer_clock_backwards".into())
            );
        }
        // After time catches up, subsequent days can settle normally;
        // the affected dates remain incomplete across another restart.
        ledger.advance(start + 2 * DAY_MS).unwrap();
        drop(ledger);
        let ledger = Ledger::open(dir.path(), start + 2 * DAY_MS).unwrap();
        assert!(
            ledger
                .issues(start, start + DAY_MS)
                .unwrap()
                .contains(&"ui_writer_clock_backwards".into())
        );
        ledger.advance(start + 3 * DAY_MS).unwrap();
        assert!(
            ledger
                .issues(start + 2 * DAY_MS, start + 3 * DAY_MS)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn ui_batch_receipts_outlive_old_cache_and_cover_retry_horizon() {
        let dir = tempfile::tempdir().unwrap();
        let at = 100 * DAY_MS;
        let mut ledger = Ledger::open(dir.path(), at).unwrap();
        let original = Identity {
            key: [7; 32],
            digest: [8; 32],
        };
        let payload = b"{\"fixture\":true}\n";
        assert_eq!(
            ledger
                .append(Some(original.clone()), at, 1, payload)
                .unwrap(),
            Admission::New
        );
        // Fixture index entries only: surpass the old 4,096-entry cache
        // without issuing thousands of filesystem flushes in the gate.
        let tx = ledger.db.transaction().unwrap();
        for n in 0u32..4097 {
            let key = Sha256::digest(n.to_le_bytes());
            tx.execute(
                "INSERT INTO receipts VALUES(?1,?2,?3)",
                params![key.as_slice(), [9u8; 32].as_slice(), at + 1],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        ledger.prune(at + 7 * DAY_MS).unwrap();
        assert_eq!(
            ledger.check(Some(&original), at + 7 * DAY_MS).unwrap(),
            Admission::Duplicate
        );
        let mut conflicting = original.clone();
        conflicting.digest = [10; 32];
        assert_eq!(
            ledger.check(Some(&conflicting), at + 7 * DAY_MS).unwrap(),
            Admission::Conflict
        );
        ledger.prune(at + RECEIPT_HORIZON + 1).unwrap();
        assert_eq!(
            ledger
                .check(Some(&original), at + RECEIPT_HORIZON + 1)
                .unwrap(),
            Admission::New
        );
    }

    #[test]
    fn ui_writer_recovers_exact_unacknowledged_append_and_refuses_changed_tail() {
        let dir = tempfile::tempdir().unwrap();
        let at = 100 * DAY_MS;
        let ledger = Ledger::open(dir.path(), at).unwrap();
        let identity = Identity {
            key: [1; 32],
            digest: [2; 32],
        };
        let bytes = b"{\"fixture\":true}\n";
        let mut file = ledger.open_active(true).unwrap();
        let meta = file.metadata().unwrap();
        let pending = Pending {
            identity: Some(identity.clone()),
            observed_ms: at,
            count: 1,
            device: meta.dev(),
            inode: meta.ino(),
            offset: 0,
            length: bytes.len(),
            hash: Sha256::digest(bytes).into(),
        };
        ledger
            .db
            .execute(
                "INSERT INTO pending VALUES(1,?1,?2)",
                params![serde_json::to_vec(&pending).unwrap(), bytes.as_slice()],
            )
            .unwrap();
        file.write_all(bytes).unwrap();
        file.sync_all().unwrap();
        drop(file);
        drop(ledger);
        let mut ledger = Ledger::open(dir.path(), at + 1).unwrap();
        assert_eq!(
            ledger.append(Some(identity), at + 2, 1, bytes).unwrap(),
            Admission::Duplicate
        );
        assert_eq!(fs::read(dir.path().join("active.jsonl")).unwrap(), bytes);
        // An unrelated tail is not a successful receipt and must not be
        // truncated as though it belonged to the old append.
        let active = dir.path().join("active.jsonl");
        let mut unexpected = pending;
        unexpected.identity = None;
        ledger
            .db
            .execute(
                "INSERT INTO pending VALUES(1,?1,?2)",
                params![serde_json::to_vec(&unexpected).unwrap(), bytes.as_slice()],
            )
            .unwrap();
        let changed = b"unrelated-length";
        fs::write(&active, changed).unwrap();
        assert!(ledger.recover_pending().is_err());
        assert_eq!(fs::read(active).unwrap(), changed);
    }
}
