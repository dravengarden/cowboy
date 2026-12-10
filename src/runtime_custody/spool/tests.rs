use super::*;
use std::os::unix::fs::PermissionsExt as _;

fn scope() -> StreamScope {
    StreamScope {
        agent_no: 1,
        service: "s".into(),
        machine: "m".into(),
        session: "session".into(),
        worker_epoch: "epoch".into(),
        launch: "launch".into(),
    }
}
fn budget() -> Budget {
    Budget {
        physical_bytes: 4 * 1024 * 1024,
        payload_bytes: 128 * 1024,
        records: 16,
    }
}
fn fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
    dir
}

#[test]
fn custody_spool_reopen_and_separate_consumption_receipts() {
    let producer = fixture();
    let machine = fixture();
    let mut p = Spool::open(producer.path(), &scope(), Role::Producer, budget(), true).unwrap();
    let mut m = Spool::open(machine.path(), &scope(), Role::Machine, budget(), true).unwrap();
    assert_eq!(
        p.append(1, b"one").unwrap(),
        Frontiers {
            published: 1,
            custody: 0,
            consumed: 0
        }
    );
    assert!(p.record_consumption(1).is_err());
    assert!(m.append(2, b"gap").is_err());
    assert_eq!(
        m.append(1, b"one").unwrap(),
        Frontiers {
            published: 1,
            custody: 1,
            consumed: 0
        }
    );
    drop(m); // lost custody ACK after committed payload
    let mut m = Spool::open(machine.path(), &scope(), Role::Machine, budget(), false).unwrap();
    assert_eq!(m.next_payload(0).unwrap().unwrap(), (1, b"one".to_vec()));
    assert!(m.append(1, b"different").is_err());
    assert_eq!(m.append(1, b"one").unwrap().custody, 1);
    assert!(!p.record_custody(1).unwrap().can_retire(0));
    assert!(p.next_payload(0).unwrap().is_none());
    drop(p);
    let mut p = Spool::open(producer.path(), &scope(), Role::Producer, budget(), false).unwrap();
    assert!(!p.frontiers().unwrap().can_retire(0));
    assert_eq!(m.record_consumption(1).unwrap().consumed, 1);
    assert!(m.next_payload(0).unwrap().is_none());
    assert!(m.append(1, b"different").is_err());
    assert_eq!(m.append(1, b"one").unwrap().consumed, 1);
    assert!(p.record_consumption(1).unwrap().can_retire(0));
}

#[test]
fn custody_spool_quota_refuses_without_advancing_or_dropping() {
    let dir = fixture();
    let limits = Budget {
        payload_bytes: 4,
        records: 2,
        ..budget()
    };
    let mut spool = Spool::open(dir.path(), &scope(), Role::Producer, limits, true).unwrap();
    spool.append(1, b"1234").unwrap();
    assert!(spool.append(2, b"x").is_err());
    assert_eq!(spool.frontiers().unwrap().published, 1);
    assert_eq!(spool.next_payload(0).unwrap().unwrap().1, b"1234");
    spool.record_custody(1).unwrap();
    spool.append(2, b"x").unwrap();
    spool.record_custody(2).unwrap();
    assert!(
        spool.append(3, b"x").is_err(),
        "digest evidence still charged"
    );
    assert_eq!(spool.frontiers().unwrap().published, 2);
    assert!(spool.confirm_consumption_receipt(2).is_err());
    spool.record_consumption(2).unwrap();
    spool.confirm_consumption_receipt(2).unwrap();
    assert!(spool.append(1, b"1234").is_err());
    spool.append(3, b"x").unwrap();
    assert_eq!(spool.frontiers().unwrap().published, 3);
}

#[test]
fn custody_spool_refuses_scope_changes_and_linked_root() {
    let dir = fixture();
    let mut spool = Spool::open(dir.path(), &scope(), Role::Machine, budget(), true).unwrap();
    spool.append(1, b"payload").unwrap();
    assert!(Spool::open(dir.path(), &scope(), Role::Machine, budget(), false).is_err());
    drop(spool);
    let mut foreign = scope();
    foreign.worker_epoch = "foreign".into();
    assert!(Spool::open(dir.path(), &foreign, Role::Machine, budget(), false).is_err());
    let other = fixture();
    std::os::unix::fs::symlink(dir.path(), other.path().join("link")).unwrap();
    assert!(
        Spool::open(
            &other.path().join("link"),
            &scope(),
            Role::Machine,
            budget(),
            false
        )
        .is_err()
    );
    let spool = Spool::open(dir.path(), &scope(), Role::Machine, budget(), false).unwrap();
    assert_eq!(spool.next_payload(0).unwrap().unwrap().1, b"payload");
}

#[test]
fn custody_spool_interrupted_creation_retries_only_without_committed_path() {
    let dir = fixture();
    let stage = dir.path().join("spool.creating");
    let journal = dir.path().join("spool.creating-journal");
    for path in [&stage, &journal] {
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(path)
            .unwrap();
    }
    assert!(Spool::open(dir.path(), &scope(), Role::Producer, budget(), false).is_err());
    let mut spool = Spool::open(dir.path(), &scope(), Role::Producer, budget(), true).unwrap();
    assert!(!stage.exists() && !journal.exists());
    spool.append(1, b"committed").unwrap();
    drop(spool);
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&stage)
        .unwrap();
    assert!(Spool::open(dir.path(), &scope(), Role::Producer, budget(), true).is_err());
    assert!(Spool::open(dir.path(), &scope(), Role::Producer, budget(), false).is_err());
    assert!(stage.exists());
    fs::remove_file(stage).unwrap();
    let spool = Spool::open(dir.path(), &scope(), Role::Producer, budget(), false).unwrap();
    assert_eq!(spool.next_payload(0).unwrap().unwrap().1, b"committed");
}

#[test]
fn custody_spool_digest_corruption_is_not_replayed() {
    let dir = fixture();
    let mut spool = Spool::open(dir.path(), &scope(), Role::Machine, budget(), true).unwrap();
    spool.append(1, b"correct").unwrap();
    spool
        .db
        .execute(
            "UPDATE custody_records SET payload=?1 WHERE seq=1",
            [b"corrupt".as_slice()],
        )
        .unwrap();
    assert!(
        spool
            .next_payload(0)
            .unwrap_err()
            .to_string()
            .contains("digest mismatch")
    );
    assert_eq!(spool.frontiers().unwrap().consumed, 0);
}

#[test]
fn custody_spool_physical_page_exhaustion_preserves_settlement() {
    let dir = fixture();
    let limits = Budget {
        physical_bytes: 16 * 4 * PAGE_BYTES,
        payload_bytes: 16 * PAGE_BYTES,
        records: 16,
    };
    let mut spool = Spool::open(dir.path(), &scope(), Role::Producer, limits, true).unwrap();
    spool.append(1, b"one").unwrap();
    let error = spool.append(2, &vec![7; 60 * 1024]).unwrap_err();
    assert!(error.chain().any(|e| matches!(e.downcast_ref::<rusqlite::Error>(),Some(rusqlite::Error::SqliteFailure(code,_)) if code.code==rusqlite::ErrorCode::DiskFull)),"{error:?}");
    assert_eq!(spool.frontiers().unwrap().published, 1);
    assert_eq!(spool.next_payload(0).unwrap().unwrap().1, b"one");
    spool.record_custody(1).unwrap();
    spool.record_consumption(1).unwrap();
    assert!(spool.frontiers().unwrap().can_retire(0));
}

/// Crash a separate fixture process after SQLite has spilled uncommitted
/// pages under DELETE journaling. The production reopen path must recover
/// the previously committed frontier and exact payload.
#[test]
fn custody_spool_hot_journal_reopen() {
    const ENV: &str = "COWBOY_TEST_CUSTODY_HOT_JOURNAL";
    if let Some(path) = std::env::var_os(ENV) {
        let path = PathBuf::from(path);
        let db = Spool::connection(&path).unwrap();
        db.execute_batch(
            "PRAGMA synchronous=FULL; PRAGMA cache_size=1; PRAGMA cache_spill=ON; BEGIN IMMEDIATE;",
        )
        .unwrap();
        db.execute(
            "UPDATE custody_records SET payload=?1 WHERE seq=1",
            [vec![9_u8; 64 * 1024]],
        )
        .unwrap();
        db.execute("UPDATE meta SET p=2 WHERE id=1", []).unwrap();
        let journal = fs::read(path.with_file_name("spool.sqlite-journal")).unwrap();
        assert!(
            journal.len() > 512 && journal[..8].iter().any(|b| *b != 0),
            "fixture must leave a hot journal"
        );
        std::process::exit(0);
    }
    let dir = fixture();
    let mut spool = Spool::open(dir.path(), &scope(), Role::Machine, budget(), true).unwrap();
    let original = vec![3_u8; 64 * 1024];
    spool.append(1, &original).unwrap();
    drop(spool);
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "runtime_custody::spool::tests::custody_spool_hot_journal_reopen",
            "--nocapture",
        ])
        .env(ENV, dir.path().join("spool.sqlite"))
        .status()
        .unwrap();
    assert!(status.success());
    assert!(dir.path().join("spool.sqlite-journal").exists());
    let spool = Spool::open(dir.path(), &scope(), Role::Machine, budget(), false).unwrap();
    assert_eq!(
        spool.frontiers().unwrap(),
        Frontiers {
            published: 1,
            custody: 1,
            consumed: 0
        }
    );
    assert_eq!(spool.next_payload(0).unwrap().unwrap().1, original);
}

#[test]
fn custody_spool_torn_prewrite_journal_preserves_committed_payload() {
    use std::io::Write as _;
    let dir = fixture();
    let mut spool = Spool::open(dir.path(), &scope(), Role::Machine, budget(), true).unwrap();
    spool.append(1, b"committed").unwrap();
    drop(spool);
    let mut journal = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(dir.path().join("spool.sqlite-journal"))
        .unwrap();
    journal.write_all(&[0; 16]).unwrap();
    journal.sync_all().unwrap();
    drop(journal);
    let spool = Spool::open(dir.path(), &scope(), Role::Machine, budget(), false).unwrap();
    assert_eq!(spool.frontiers().unwrap().published, 1);
    assert_eq!(spool.next_payload(0).unwrap().unwrap().1, b"committed");
}
