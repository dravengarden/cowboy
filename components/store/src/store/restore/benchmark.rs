//! Repeatable production-cardinality restore measurement. This is deliberately
//! excluded from the normal deterministic gate: it creates a disk fixture.
use super::{Store, fixtures};
use crate::{
    agent_model::{Event, Status},
    model::{Envelope, estimated_envelope_bytes},
};
use std::{collections::HashMap, time::Instant};

const SESSIONS: usize = 1_000;
const LIVE: usize = 37;
const EVENTS_PER_SESSION: u64 = 100;

async fn seed(store: &Store) {
    let payload = "x".repeat(2048);
    for index in 0..SESSIONS {
        let id = format!("restore-measure-{index}");
        let mut meta = fixtures::session(&id);
        meta.status = if index < LIVE {
            Status::Busy
        } else {
            Status::Exited
        };
        store.insert_session(&meta).await.unwrap();
        store
            .update_agent_session_id(&id, Some(&format!("native-{index}")))
            .await
            .unwrap();
        let events = (0..EVENTS_PER_SESSION)
            .map(|seq| Envelope {
                session_id: id.clone(),
                seq,
                cmid: None,
                event: Event::Update {
                    // Distinct native message keys model retained canonical rows.
                    update: serde_json::json!({
                        "sessionUpdate": "agent_message_chunk",
                        "messageId": seq.to_string(),
                        "content": {"type":"text", "text":payload}
                    }),
                },
            })
            .collect::<Vec<_>>();
        store
            .upsert_event_batch(&events, &HashMap::from([(id, EVENTS_PER_SESSION)]))
            .await
            .unwrap();
    }
}

#[tokio::test]
#[ignore = "production-cardinality synthetic disk fixture; run explicitly to measure restore"]
async fn restore_synthetic_1000() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("fixture.sqlite");
    let store = Store::connect(
        &format!("sqlite://{}", db.display()),
        dir.path().join("artifacts"),
    )
    .await
    .unwrap();
    store.migrate().await.unwrap();
    seed(&store).await;
    let mut eager_ms = Vec::new();
    let mut selective_ms = Vec::new();
    for _ in 0..3 {
        let started = Instant::now();
        let eager = store.load_all().await.unwrap();
        eager_ms.push(started.elapsed().as_millis());
        let eager_events: usize = eager.iter().map(|row| row.events.len()).sum();
        let eager_bytes: usize = eager
            .iter()
            .flat_map(|row| &row.events)
            .map(estimated_envelope_bytes)
            .sum();
        drop(eager);
        let started = Instant::now();
        let pins = store.load_restore_recovery_pins().await.unwrap();
        let selected = store.load_startup_sessions(&pins).await.unwrap();
        selective_ms.push(started.elapsed().as_millis());
        let resident = selected.iter().filter(|row| row.tail.is_some()).count();
        let selective_events: usize = selected
            .iter()
            .filter_map(|row| row.tail.as_ref())
            .map(|tail| tail.events.len())
            .sum();
        let selective_bytes: usize = selected
            .iter()
            .filter_map(|row| row.tail.as_ref())
            .flat_map(|tail| &tail.events)
            .map(estimated_envelope_bytes)
            .sum();
        assert_eq!(selected.len(), SESSIONS);
        assert_eq!(resident, LIVE);
        println!(
            "restore synthetic: sessions={SESSIONS} resident={resident} eager_events={eager_events} selective_events={selective_events} eager_estimated_tail_bytes={eager_bytes} selective_estimated_tail_bytes={selective_bytes}"
        );
    }
    println!("restore synthetic warm runs (ms): eager={eager_ms:?} selective={selective_ms:?}");
}
