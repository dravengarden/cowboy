//! Clear and widget writes share their session's widget write order
//! (docs/widget-html.md §12.2): a widget write commits and enqueues its
//! transcript notice under it, and Clear holds it from before its durable
//! commit until the Hub has reset. A notice therefore lands either before the
//! Clear's delete (and goes with the old transcript) or after the reset. The
//! order is per session: a Clear awaiting its commit holds no other session.
//! A widget writer's `OrderedWidgetWrite` holds the same lock Clear's
//! `order_session_clear` takes; these tests stand in for a writer with the
//! latter, which needs no store.
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::store::session_widgets::order::order_session_clear;

use crate::core::{
    Event, Hub, PersistenceHealth, SessionOrigin, StoreReceiver, StoreSink, StoreWrite,
};

fn hub() -> (Hub, StoreReceiver) {
    hub_with(&["s"])
}

fn hub_with(sessions: &[&str]) -> (Hub, StoreReceiver) {
    let (sink, mut rx) = StoreSink::channel(64, Arc::new(PersistenceHealth::default()));
    let hub = Hub::with_store(Some(sink));
    for session in sessions {
        hub.create_local_session(
            (*session).to_owned(),
            "codex".to_owned(),
            "/tmp".to_owned(),
            "test".to_owned(),
            SessionOrigin::Web,
            false,
        );
    }
    while rx.try_recv().is_ok() {}
    (hub, rx)
}

fn notice(title: &str) -> Event {
    Event::Update {
        update: serde_json::json!({"sessionUpdate":"notice","severity":"info","title":title,
            "_cowboy":{"widget":{"widgetId":title}}}),
    }
}

/// The next durable write, skipping ones this test does not order.
async fn next(rx: &mut StoreReceiver) -> StoreWrite {
    loop {
        let write = tokio::time::timeout(Duration::from_secs(5), rx.recv())
            .await
            .expect("a store write")
            .expect("the queue is open");
        if matches!(
            write,
            StoreWrite::ClearEvents { .. } | StoreWrite::AppendEvent(_)
        ) {
            return write;
        }
    }
}

#[tokio::test]
async fn widget_notices_never_straddle_a_clear() {
    let (hub, mut rx) = hub();
    // A widget write holds the order while it commits and pushes: Clear
    // waits, so the notice is queued before Clear's delete.
    let order = order_session_clear("s").await;
    let clear = tokio::spawn({
        let hub = hub.clone();
        async move { super::client_commands::clear_conversation_with(&hub, None, "s").await }
    });
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(rx.try_recv().is_err(), "Clear began under a widget write");
    hub.push("s", notice("before"));
    drop(order);
    assert!(matches!(next(&mut rx).await, StoreWrite::AppendEvent(_)));
    let StoreWrite::ClearEvents {
        ack_id: Some(ack), ..
    } = next(&mut rx).await
    else {
        panic!("Clear's durable write follows the notice")
    };
    // While Clear is committing, a widget write waits for the order.
    let pushed = Arc::new(AtomicBool::new(false));
    let write = tokio::spawn({
        let hub = hub.clone();
        let pushed = Arc::clone(&pushed);
        async move {
            let _order = order_session_clear("s").await;
            hub.push("s", notice("after"));
            pushed.store(true, Ordering::SeqCst);
        }
    });
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(
        !pushed.load(Ordering::SeqCst),
        "a notice was pushed mid-Clear"
    );
    hub.store_ack_sink().complete(ack, Ok(true));
    clear.await.unwrap().unwrap();
    write.await.unwrap();
    // Only the notice written after the reset is in the new transcript.
    let (events, _) = hub.log_window("s", None, None, 50, |_| true).unwrap();
    let text = serde_json::to_string(&events.iter().map(|e| &e.event).collect::<Vec<_>>()).unwrap();
    assert!(text.contains("\"after\""), "{text}");
    assert!(!text.contains("\"before\""), "{text}");
    assert!(matches!(next(&mut rx).await, StoreWrite::AppendEvent(_)));
}

/// A Clear waiting for its durable commit holds only its own session's
/// order: a widget write in another session commits and pushes meanwhile,
/// while one in the cleared session still waits for the reset.
#[tokio::test]
async fn a_clear_holds_only_its_own_sessions_widget_writes() {
    let (hub, mut rx) = hub_with(&["clear-a", "write-b"]);
    let clear = tokio::spawn({
        let hub = hub.clone();
        async move { super::client_commands::clear_conversation_with(&hub, None, "clear-a").await }
    });
    let StoreWrite::ClearEvents {
        ack_id: Some(ack), ..
    } = next(&mut rx).await
    else {
        panic!("Clear's durable write")
    };
    // Clear is now awaiting its ack under session A's order.
    let other = tokio::time::timeout(Duration::from_secs(5), order_session_clear("write-b"))
        .await
        .expect("a widget write in another session is not held by the Clear");
    hub.push("write-b", notice("b"));
    drop(other);
    assert!(matches!(next(&mut rx).await, StoreWrite::AppendEvent(_)));
    assert!(
        tokio::time::timeout(Duration::from_millis(50), order_session_clear("clear-a"),)
            .await
            .is_err(),
        "the cleared session's widget writes wait for the reset"
    );
    hub.store_ack_sink().complete(ack, Ok(true));
    clear.await.unwrap().unwrap();
    let (events, _) = hub.log_window("write-b", None, None, 50, |_| true).unwrap();
    let text = serde_json::to_string(&events.iter().map(|e| &e.event).collect::<Vec<_>>()).unwrap();
    assert!(text.contains("\"b\""), "{text}");
}

/// A Clear whose durable write is reported failed although it committed
/// (PostgreSQL applied it and the reply was lost) is applied to the Hub, not
/// abandoned: the generation the store settles on proves the commit. One
/// that really failed changes nothing.
#[tokio::test]
async fn a_clear_whose_commit_reply_was_lost_is_applied() {
    let directory = tempfile::tempdir().unwrap();
    let store = crate::store::Store::connect("sqlite::memory:", directory.path().to_owned())
        .await
        .unwrap();
    store.migrate().await.unwrap();
    store
        .insert_session(&crate::store::fixtures::session("s"))
        .await
        .unwrap();
    for committed in [true, false] {
        let (hub, mut rx) = hub();
        hub.push("s", notice("old"));
        let clear = tokio::spawn({
            let (hub, store) = (hub.clone(), store.clone());
            async move { super::client_commands::clear_conversation_with(&hub, Some(&store), "s").await }
        });
        let StoreWrite::ClearEvents {
            ack_id: Some(ack), ..
        } = next_clear(&mut rx).await
        else {
            panic!("Clear's durable write")
        };
        if committed {
            store.clear_events("s", 0).await.unwrap();
        }
        hub.store_ack_sink()
            .complete(ack, Err("connection reset".into()));
        let result = clear.await.unwrap();
        let (events, _) = hub.log_window("s", None, None, 50, |_| true).unwrap();
        let text =
            serde_json::to_string(&events.iter().map(|e| &e.event).collect::<Vec<_>>()).unwrap();
        if committed {
            result.unwrap();
            assert!(!text.contains("\"old\""), "{text}");
        } else {
            assert!(result.is_err());
            assert!(text.contains("\"old\""), "{text}");
        }
        assert!(!hub.clear_pending("s") || committed);
    }
}

async fn next_clear(rx: &mut StoreReceiver) -> StoreWrite {
    loop {
        let write = next(rx).await;
        if matches!(write, StoreWrite::ClearEvents { .. }) {
            return write;
        }
    }
}
