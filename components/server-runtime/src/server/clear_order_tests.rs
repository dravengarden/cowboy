//! Clear and widget writes share the widget write order
//! (docs/widget-html.md §12.2): a widget write commits and enqueues its
//! transcript notice under it, and Clear holds it from before its durable
//! commit until the Hub has reset. A notice therefore lands either before the
//! Clear's delete (and goes with the old transcript) or after the reset.
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::core::{
    Event, Hub, PersistenceHealth, SessionOrigin, StoreReceiver, StoreSink, StoreWrite,
};

fn hub() -> (Hub, StoreReceiver) {
    let (sink, mut rx) = StoreSink::channel(64, Arc::new(PersistenceHealth::default()));
    let hub = Hub::with_store(Some(sink));
    hub.create_local_session(
        "s".to_owned(),
        "codex".to_owned(),
        "/tmp".to_owned(),
        "test".to_owned(),
        SessionOrigin::Web,
        false,
    );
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
    let order = super::agent_api_bridge::WIDGET_WRITES.lock().await;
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
            let _order = super::agent_api_bridge::WIDGET_WRITES.lock().await;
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
