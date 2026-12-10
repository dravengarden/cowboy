use super::*;
use std::os::unix::fs::PermissionsExt as _;

fn scope() -> JournalScope {
    JournalScope {
        service: "service".into(),
        machine: "machine".into(),
        session: "session".into(),
    }
}

fn frame(scope: &JournalScope, agent_no: u32, position: u64) -> OrderedFrame {
    OrderedFrame {
        scope: StreamScope {
            agent_no,
            service: scope.service.clone(),
            machine: scope.machine.clone(),
            session: scope.session.clone(),
            worker_epoch: format!("epoch-{agent_no}"),
            launch: format!("launch-{agent_no}"),
        },
        position,
        observation: None,
        frame: Box::new(Frame::CommandAck {
            session_id: scope.session.clone(),
            command_id: format!("command-{position}"),
            accepted: true,
            reason: None,
            busy: None,
        }),
    }
}

#[test]
fn custody_journal_retains_order_across_agent_epochs_and_lost_completion() {
    let root = tempfile::tempdir().unwrap();
    std::fs::set_permissions(root.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
    let budget = Budget {
        physical_bytes: 4 * 1024 * 1024,
        payload_bytes: 128 * 1024,
        records: 16,
    };
    let scope = scope();
    let first = frame(&scope, 1, 1);
    let second = frame(&scope, 2, 2);
    let mut journal = OrderedJournal::open(root.path(), scope.clone(), budget, true).unwrap();
    assert!(journal.append(&second, &second.scope).is_err());
    assert!(journal.append(&first, &second.scope).is_err());
    journal.append(&first, &first.scope).unwrap();
    journal.append(&second, &second.scope).unwrap();
    assert!(journal.complete(2).is_err());
    drop(journal);

    let mut journal = OrderedJournal::open(root.path(), scope.clone(), budget, false).unwrap();
    assert_eq!(journal.next(0).unwrap(), Some(first.clone()));
    assert_eq!(journal.next(1).unwrap(), Some(second.clone()));
    journal.append(&first, &first.scope).unwrap(); // lost append response
    let mut conflict = first.clone();
    conflict.frame = second.frame.clone();
    assert!(journal.append(&conflict, &conflict.scope).is_err());
    journal.complete(1).unwrap();
    drop(journal);

    let mut journal = OrderedJournal::open(root.path(), scope.clone(), budget, false).unwrap();
    journal.complete(1).unwrap(); // lost completion response
    assert_eq!(journal.next(1).unwrap(), Some(second.clone()));
    assert!(journal.next(0).is_err());
    assert!(journal.confirm(2).is_err());
    journal.confirm(1).unwrap();
    assert!(journal.append(&first, &first.scope).is_err());
    journal.complete(2).unwrap();
    assert_eq!(journal.next(2).unwrap(), None);
    assert_eq!(
        journal.positions().unwrap(),
        Positions {
            retained: 2,
            completed: 2
        }
    );
    drop(journal);

    let foreign = JournalScope {
        session: "other".into(),
        ..scope
    };
    assert!(OrderedJournal::open(root.path(), foreign, budget, false).is_err());
}
