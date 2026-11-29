use super::*;
use crate::core::Event;

fn update(seq: u64, value: serde_json::Value) -> Envelope {
    Envelope {
        session_id: "sess-test".to_owned(),
        seq,
        event: Event::Update { update: value },
        cmid: None,
    }
}

#[test]
fn reducer_coalesces_text_at_the_first_seq() {
    let mut reducer = EventReducer::default();
    let first = reducer
        .reduce(update(
            10,
            serde_json::json!({
                "sessionUpdate": "agent_message_chunk",
                "messageId": "m1",
                "content": {"type": "text", "text": "hello "}
            }),
        ))
        .expect("first chunk persists");
    assert_eq!(first.seq, 10);
    let joined = reducer
        .reduce(update(
            11,
            serde_json::json!({
                "sessionUpdate": "agent_message_chunk",
                "messageId": "m1",
                "content": {"type": "text", "text": "world"}
            }),
        ))
        .expect("second chunk updates canonical row");
    assert_eq!(joined.seq, 10);
    let Event::Update { update } = joined.event else {
        panic!("update")
    };
    assert_eq!(update["content"]["text"], "hello world");
}

#[test]
fn reducer_folds_tool_updates_into_the_original_call() {
    let mut reducer = EventReducer::default();
    reducer.reduce(update(
        20,
        serde_json::json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "tool-1",
            "title": "run",
            "status": "pending"
        }),
    ));
    let folded = reducer
        .reduce(update(
            21,
            serde_json::json!({
                "sessionUpdate": "tool_call_update",
                "toolCallId": "tool-1",
                "status": "completed",
                "content": [{"type": "text", "text": "ok"}]
            }),
        ))
        .expect("tool update folds");
    assert_eq!(folded.seq, 20);
    let Event::Update { update } = folded.event else {
        panic!("update")
    };
    assert_eq!(update["sessionUpdate"], "tool_call");
    assert_eq!(update["status"], "completed");
    assert_eq!(update["title"], "run");
}

#[test]
fn reducer_drops_transient_frames() {
    let mut reducer = EventReducer::default();
    assert!(
        reducer
            .reduce(update(
                30,
                serde_json::json!({"sessionUpdate": "usage_update", "used": 1, "size": 2}),
            ))
            .is_none()
    );
}

#[tokio::test]
async fn store_writer_coalesces_metadata_and_preserves_clear_ordering() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db = dir.path().join("writer-batch.sqlite3");
    let url = format!("sqlite://{}?mode=rwc", db.display());
    let store = Store::connect(&url, dir.path().join("artifacts"))
        .await
        .expect("connect sqlite");
    store.migrate().await.expect("migrate");

    let mut meta = cowboy::core::SessionMeta {
        continued_from: None,
        handoff_resumed: false,
        forked_from: None,
        trigger: None,
        id: "sess-batch".to_owned(),
        provider: "antigravity".to_owned(),
        provider_version: "0.2.45".to_owned(),
        provider_generation_digest: "sha256:test".to_owned(),
        provider_auth_generation: Some(1),
        provider_account_id: crate::provider_account::ProviderAccountId::default(),
        provider_behavior: None,
        machine_id: "hawk".to_owned(),
        workspace_id: None,
        workspace_name: None,
        workspace_source_path: None,
        execution_binding: None,
        cwd: "/tmp".to_owned(),
        title: "batch".to_owned(),
        status: Status::Starting,
        origin: cowboy::model::SessionOrigin::Web,
        agent_session_id: None,
        system: false,
        paused: false,
        closing: false,
        context_used: 0,
        context_size: 0,
        usage: None,
        attention: cowboy::model::SessionAttention::default(),
        background_tasks: 0,
        supports_current_turn: false,
        wrap_up_steering: false,
        provider_update: None,
        provider_update_available: None,
        resource_wait: None,
        next_schedule_ms: None,
        owner_user_id: None,
        owner_username: None,
        trashed_at_ms: None,
    };
    meta.agent_session_id = Some("initial".to_owned());

    let mut reducer = EventReducer::default();
    let ok = background_jobs::apply_store_batch(
        &store,
        &mut reducer,
        vec![
            StoreWrite::InsertSession(Box::new(meta)),
            StoreWrite::UpdateStatus {
                session_id: "sess-batch".to_owned(),
                status: Status::Running,
            },
            StoreWrite::SetAgentSessionId {
                session_id: "sess-batch".to_owned(),
                agent_session_id: Some("old-native".to_owned()),
            },
            StoreWrite::AppendEvent(Envelope {
                session_id: "sess-batch".to_owned(),
                seq: 1,
                event: Event::Update {
                    update: serde_json::json!({
                        "sessionUpdate": "agent_message_chunk",
                        "messageId": "m1",
                        "content": {"type": "text", "text": "hi"}
                    }),
                },
                cmid: None,
            }),
            StoreWrite::UpdateStatus {
                session_id: "sess-batch".to_owned(),
                status: Status::Busy,
            },
            StoreWrite::UpdateConfigOptions {
                session_id: "sess-batch".to_owned(),
                options: serde_json::json!([{"id": "mode", "value": "auto"}]),
            },
            StoreWrite::UpdateSessionUsage {
                session_id: "sess-batch".to_owned(),
                usage: Some(crate::agent_model::SessionUsage {
                    used: 500,
                    size: 100_000,
                    raw: serde_json::json!({}),
                    observed_at_ms: 10,
                    compacted_at_ms: None,
                }),
            },
            // ClearAgentSession must flush prior `old-native` before clearing,
            // and subsequent `new-native` must win.
            StoreWrite::ClearAgentSession {
                session_id: "sess-batch".to_owned(),
                fence_key: "session_cleared_native:sess-batch".to_owned(),
                fence: serde_json::json!({"generation": 1, "ids": ["old-native"]}),
            },
            StoreWrite::SetAgentSessionId {
                session_id: "sess-batch".to_owned(),
                agent_session_id: Some("new-native".to_owned()),
            },
        ],
    )
    .await;
    assert!(ok, "store batch should succeed");

    let loaded = store.load_all().await.expect("load sessions");
    let row = loaded
        .iter()
        .find(|row| row.meta.id == "sess-batch")
        .expect("session persisted");
    assert_eq!(row.meta.status, Status::Busy);
    assert_eq!(row.meta.agent_session_id.as_deref(), Some("new-native"));
    assert_eq!(row.meta.context_used, 500);
    assert_eq!(
        row.config_options,
        Some(serde_json::json!([{"id": "mode", "value": "auto"}]))
    );
    let (events, _, _) = store
        .history_page("sess-batch", 100, 20)
        .await
        .expect("history");
    assert_eq!(events.len(), 1);

    // ClearEvents after buffered SetAgentSessionId must leave agent_session_id NULL.
    let ok = background_jobs::apply_store_batch(
        &store,
        &mut reducer,
        vec![
            StoreWrite::SetAgentSessionId {
                session_id: "sess-batch".to_owned(),
                agent_session_id: Some("stale-before-clear".to_owned()),
            },
            StoreWrite::ClearEvents {
                session_id: "sess-batch".to_owned(),
                calls_before_ms: i64::MAX,
                fence: Some((
                    "session_cleared_native:sess-batch".to_owned(),
                    serde_json::json!({"generation": 2, "ids": ["stale-before-clear"]}),
                )),
                ack_id: None,
                turn_lost: None,
            },
        ],
    )
    .await;
    assert!(ok);
    let loaded = store.load_all().await.expect("load sessions after clear");
    let row = loaded
        .iter()
        .find(|row| row.meta.id == "sess-batch")
        .expect("session after clear");
    assert_eq!(row.meta.agent_session_id, None);
    let (events, _, _) = store
        .history_page("sess-batch", 100, 20)
        .await
        .expect("history after clear");
    assert!(events.is_empty());
}
