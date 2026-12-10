use super::*;
use std::os::unix::fs::PermissionsExt as _;

fn scope() -> StreamScope {
    StreamScope {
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
