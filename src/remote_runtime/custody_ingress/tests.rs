use super::*;
use crate::runtime_wire::Frame;
fn scope(session: &str, epoch: &str) -> StreamScope {
    StreamScope {
        agent_no: 1,
        service: "s".into(),
        machine: "m".into(),
        session: session.into(),
        worker_epoch: epoch.into(),
        launch: format!("launch-{epoch}"),
    }
}
fn frame(scope: StreamScope, position: u64) -> OrderedFrame {
    OrderedFrame {
        position,
        observation: None,
        frame: Box::new(Frame::CommandAck {
            session_id: scope.session.clone(),
            command_id: "cmd".into(),
            accepted: true,
            reason: None,
            busy: None,
        }),
        scope,
    }
}

#[tokio::test]
async fn custody_ingress_fenced_error_retires_and_replays_from_durable_cursor() {
    let a = scope("a", "old");
    let b = scope("b", "old");
    let next = scope("a", "new");
    let mut lanes = OrderedIngress::new(4096, 4, 2);
    lanes.admit_lane(a.clone(), 0, 2048, 2).unwrap();
    lanes.admit_lane(b.clone(), 0, 2048, 2).unwrap();
    lanes.enqueue(frame(a.clone(), 1)).unwrap();
    lanes.admit_scope(next.clone()).unwrap();
    lanes.enqueue(frame(next.clone(), 2)).unwrap();
    lanes.enqueue(frame(b, 1)).unwrap();
    lanes.start_ready(|f| async move {
        if f.scope.session == "a" {
            Err("failed")
        } else {
            Ok(())
        }
    });
    for _ in 0..2 {
        let Completion::Completed {
            session,
            position,
            result,
        } = lanes.completed().await.unwrap().unwrap()
        else {
            panic!("expected task completion")
        };
        if session == "a" {
            assert!(result.is_err());
            assert!(lanes.enqueue(frame(next.clone(), 3)).is_err());
            assert!(lanes.retire_lane("a").is_err());
            assert!(lanes.abort_lane("a").unwrap());
        } else {
            assert!(result.is_ok());
            lanes.resume(&session, position).unwrap();
            lanes.retire_lane(&session).unwrap();
        }
    }
    lanes.admit_lane(next.clone(), 0, 4096, 4).unwrap();
    lanes.admit_scope(a.clone()).unwrap();
    lanes.enqueue(frame(a, 1)).unwrap();
    lanes.enqueue(frame(next, 2)).unwrap();
    assert_eq!(lanes.reserved_bytes, 4096);
    assert!(lanes.abort_lane("a").unwrap());
    assert_eq!((lanes.reserved_bytes, lanes.reserved_items), (0, 0));
}

#[tokio::test]
async fn custody_ingress_panic_and_cancel_release_exact_lane_only_after_join() {
    let a = scope("a", "old");
    let b = scope("b", "old");
    let mut lanes = OrderedIngress::<()>::new(4096, 4, 2);
    lanes.admit_lane(a.clone(), 0, 2048, 2).unwrap();
    lanes.admit_lane(b.clone(), 0, 2048, 2).unwrap();
    lanes.enqueue(frame(a.clone(), 1)).unwrap();
    lanes.enqueue(frame(b.clone(), 1)).unwrap();
    lanes.start_ready(|f| async move {
        if f.scope.session == "a" {
            panic!("fixture panic")
        }
        std::future::pending::<()>().await
    });
    let Completion::Fenced {
        session,
        position,
        error,
    } = lanes.completed().await.unwrap().unwrap()
    else {
        panic!("expected exact panic")
    };
    assert_eq!((session.as_str(), position), ("a", 1));
    assert!(error.is_panic());
    assert!(lanes.enqueue(frame(a.clone(), 2)).is_err());
    assert!(lanes.abort_lane("a").unwrap());
    assert_eq!(lanes.reserved_bytes, 2048);
    assert!(!lanes.abort_lane("b").unwrap());
    assert!(lanes.admit_lane(b.clone(), 0, 2048, 2).is_err());
    assert_eq!(lanes.reserved_bytes, 2048);
    assert!(
        matches!(lanes.completed().await.unwrap(),Some(Completion::Aborted{session}) if session=="b")
    );
    assert_eq!((lanes.reserved_bytes, lanes.reserved_items), (0, 0));
    lanes.admit_lane(b, 0, 4096, 4).unwrap();
}
