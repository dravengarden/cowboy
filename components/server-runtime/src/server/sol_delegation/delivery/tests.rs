use super::*;
use crate::core::{Event, PersistenceHealth, StoreSink};
use crate::prompt_origin::{DeliveryOrigin, RequestCaller};
use crate::runtime_wire::CoreCommand;
use crate::server::ContentBlock;
use crate::server::peer_notices::tests::{fixture, restore_loaded, worker};
use std::sync::Arc;

const ID: &str = "parent";

fn text(text: &str) -> Value {
    json!({"type":"text","text":text})
}

fn delivery(hub: &Hub, id: &str) -> DeliveryState {
    read(hub.setting(&sol_delegation_delivery::key(id)).as_ref()).unwrap()
}

fn prompt(hub: &Hub, id: &str, cmid: &str, content: Vec<Value>) -> Vec<Value> {
    crate::session_context::prompt_content(
        hub,
        id,
        Some(cmid),
        content
            .into_iter()
            .map(|value| serde_json::from_value::<ContentBlock>(value).unwrap())
            .collect(),
    )
    .unwrap()
}

fn output(hub: &Hub, id: &str, kind: &str) {
    hub.push_tagged_from_worker(
        id,
        Event::Update {
            update: json!({"sessionUpdate":kind,"content":{"type":"text","text":"output"}}),
        },
        None,
    );
}

fn echo(hub: &Hub, id: &str, cmid: &str, blocks: &[Value]) {
    hub.record_prompt_dispatch(
        id,
        cmid.into(),
        DeliveryOrigin::Owner,
        DeliveryOrigin::Owner,
        1,
    );
    hub.set_pending_echo_blocks(id, cmid, blocks.len());
    for (index, block) in blocks.iter().enumerate() {
        hub.push_tagged_from_worker(
            id,
            Event::Update {
                update: json!({"sessionUpdate":"user_message_chunk","content":block}),
            },
            (index == 0).then(|| cmid.to_owned()),
        );
    }
}

fn end(hub: &Hub, id: &str) {
    hub.push(
        id,
        Event::TurnEnd {
            stop_reason: "end_turn".into(),
            usage: None,
        },
    );
}

async fn flush(hub: &Hub) {
    assert!(hub.store_barrier().unwrap().await.unwrap().unwrap());
}

struct DurableFixture {
    _root: tempfile::TempDir,
    store: Store,
    hub: Hub,
    shutdown: tokio::sync::watch::Sender<bool>,
    writer: tokio::task::JoinHandle<()>,
}

impl DurableFixture {
    async fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", root.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        store
            .insert_session(&crate::store::fixtures::session(ID))
            .await
            .unwrap();
        let (hub, shutdown, writer) = Self::start(&store).await;
        Self {
            _root: root,
            store,
            hub,
            shutdown,
            writer,
        }
    }

    async fn start(
        store: &Store,
    ) -> (
        Hub,
        tokio::sync::watch::Sender<bool>,
        tokio::task::JoinHandle<()>,
    ) {
        let health = Arc::new(PersistenceHealth::default());
        let (sink, rx) = StoreSink::channel(128, health.clone());
        let hub = Hub::with_store(Some(sink));
        hub.load_settings(store.load_settings().await.unwrap());
        restore_loaded(&hub, store.load_all().await.unwrap().pop().unwrap());
        let (shutdown, stop) = tokio::sync::watch::channel(false);
        let writer = tokio::spawn(crate::server::background_jobs::run_store_writer_with_acks(
            store.clone(),
            rx,
            health,
            stop,
            Some(hub.store_ack_sink()),
        ));
        (hub, shutdown, writer)
    }

    async fn restart(&mut self) {
        self.shutdown.send(true).unwrap();
        (&mut self.writer).await.unwrap();
        (self.hub, self.shutdown, self.writer) = Self::start(&self.store).await;
    }

    async fn finish(self) {
        self.shutdown.send(true).unwrap();
        self.writer.await.unwrap();
    }

    async fn claim(&self, cmid: &str, effective: bool) {
        claim_in(&self.hub, Some(&self.store), ID, cmid, effective)
            .await
            .unwrap();
    }

    async fn durable(&self) -> DeliveryState {
        flush(&self.hub).await;
        read(
            self.store
                .get_setting(&sol_delegation_delivery::key(ID))
                .await
                .unwrap()
                .as_ref(),
        )
        .unwrap()
    }
}

#[tokio::test]
async fn sol_delegation_delivery_off_is_zero_bytes_and_only_deltas_are_sent() {
    let fixture = DurableFixture::new().await;
    let hub = &fixture.hub;
    let original = vec![text("plan this")];
    fixture.claim("off", false).await;
    assert_eq!(prompt(hub, ID, "off", original.clone()), original);
    assert!(hub.setting(&sol_delegation_delivery::key(ID)).is_none());
    assert!(
        fixture
            .store
            .get_setting(&sol_delegation_delivery::key(ID))
            .await
            .unwrap()
            .is_none()
    );

    for (cmid, target, kind, unchanged) in [
        ("on", true, "agent_thought_chunk", "still-on"),
        ("disable", false, "tool_call", "still-off"),
        ("enable", true, "agent_message_chunk", "on-again"),
    ] {
        fixture.claim(cmid, target).await;
        let blocks = prompt(hub, ID, cmid, original.clone());
        assert_eq!(blocks, vec![original[0].clone(), text(&reminder(target))]);
        let pending = fixture.durable().await;
        assert_eq!(pending.claimed.as_ref().unwrap().cmid, cmid);
        assert_ne!(pending.delivered, Some(target));
        // An offer/claim and even the carrying prompt echo alone are not
        // delivery evidence. Only subsequent agent output confirms it.
        echo(hub, ID, cmid, &blocks);
        assert_eq!(delivery(hub, ID), pending);
        output(hub, ID, kind);
        end(hub, ID);
        let settled = fixture.durable().await;
        assert_eq!(settled.delivered, Some(target));
        assert!(settled.claimed.is_none());
        fixture.claim(unchanged, target).await;
        assert_eq!(prompt(hub, ID, unchanged, original.clone()), original);
        assert_eq!(fixture.durable().await, settled);
    }
    fixture.finish().await;
}

#[tokio::test]
async fn sol_delegation_delivery_image_only_requeue_and_restart_reuse_exact_claim() {
    let mut fixture = DurableFixture::new().await;
    let image = json!({"type":"image","mimeType":"image/png","data":"aW1hZ2U="});
    fixture.claim("image-cmid", true).await;
    let original = vec![image];
    let first = prompt(&fixture.hub, ID, "image-cmid", original.clone());
    assert_eq!(first, vec![original[0].clone(), text(&reminder(true))]);
    let claimed = fixture.durable().await;
    fixture.restart().await;
    assert_eq!(delivery(&fixture.hub, ID), claimed);
    fixture.hub.requeue_dispatch(
        ID,
        reminder(true),
        first.clone(),
        Some("image-cmid".into()),
        None,
        None,
        true,
    );
    let (queue, _) = fixture.hub.queue_and_drafts(ID, |_| true).unwrap();
    assert_eq!(queue.len(), 1);
    let row = &queue[0];
    assert_eq!(row.cmid.as_deref(), Some("image-cmid"));
    assert_eq!(row.content, original);
    assert_eq!(row.text, "");
    fixture.claim("image-cmid", false).await; // same cmid even if preference changed
    assert_eq!(fixture.durable().await, claimed);
    assert_eq!(
        prompt(&fixture.hub, ID, "image-cmid", row.content.clone()),
        first
    );
    // A recovered payload that already has the suffix is not doubled.
    assert_eq!(prompt(&fixture.hub, ID, "image-cmid", first.clone()), first);
    fixture.hub.clear_queue(ID);
    echo(&fixture.hub, ID, "image-cmid", &first);
    flush(&fixture.hub).await;
    fixture.restart().await; // echo is durable; no answer yet
    output(&fixture.hub, ID, "agent_message_chunk");
    end(&fixture.hub, ID);
    assert_eq!(fixture.durable().await.delivered, Some(true));
    fixture.finish().await;
}

#[tokio::test]
async fn sol_delegation_delivery_restart_repairs_answer_written_before_confirmation() {
    let mut fixture = DurableFixture::new().await;
    fixture.claim("carrier", true).await;
    let pending = fixture.durable().await;
    let blocks = prompt(&fixture.hub, ID, "carrier", vec![text("question")]);
    echo(&fixture.hub, ID, "carrier", &blocks);
    output(&fixture.hub, ID, "agent_message_chunk");
    end(&fixture.hub, ID);
    flush(&fixture.hub).await;
    // Model a crash between the durable answer and its subsequent setting
    // write. The persisted echo/output are the recovery proof.
    fixture
        .store
        .put_setting(&sol_delegation_delivery::key(ID), &json!(pending))
        .await
        .unwrap();
    fixture.restart().await;
    fixture.claim("next", true).await;
    assert_eq!(
        prompt(&fixture.hub, ID, "next", vec![text("next")]),
        vec![text("next")]
    );
    let settled = fixture.durable().await;
    assert_eq!(settled.delivered, Some(true));
    assert!(settled.claimed.is_none());
    fixture.finish().await;
}

#[tokio::test]
async fn sol_delegation_delivery_clear_and_renewal_retire_the_epoch() {
    let fixture = DurableFixture::new().await;
    let hub = &fixture.hub;
    fixture.claim("initial", true).await;
    let blocks = prompt(hub, ID, "initial", vec![text("question")]);
    echo(hub, ID, "initial", &blocks);
    output(hub, ID, "agent_message_chunk");
    end(hub, ID);
    let (ack, commit) = hub.begin_clear_conversation(ID).unwrap().unwrap();
    assert!(ack.await.unwrap().unwrap());
    hub.finish_clear_conversation(ID, Some(commit));
    hub.end_clear_conversation(ID);
    let cleared = fixture.durable().await;
    assert_eq!(
        cleared,
        DeliveryState {
            epoch: 1,
            ..DeliveryState::default()
        }
    );
    fixture.claim("after-clear", true).await;
    let blocks = prompt(hub, ID, "after-clear", vec![text("new conversation")]);
    assert_eq!(blocks.last(), Some(&text(&reminder(true))));
    echo(hub, ID, "after-clear", &blocks);
    output(hub, ID, "agent_message_chunk");
    end(hub, ID);
    let before = hub.next_event_seq(ID).unwrap();
    hub.mark_context_rolled_over(ID, before, 60_000, 80_000);
    hub.reset_sol_delegation_delivery(ID);
    assert_eq!(
        fixture.durable().await,
        DeliveryState {
            epoch: 2,
            ..DeliveryState::default()
        }
    );
    fixture.claim("after-renewal", true).await;
    assert_eq!(
        prompt(hub, ID, "after-renewal", vec![text("resume")]).last(),
        Some(&text(&reminder(true)))
    );
    fixture.finish().await;
}

async fn eligible_session(
    fixture: &crate::server::capability_exposure::test_support::Fixture,
    id: &str,
) -> crate::core::SessionMeta {
    let meta = fixture.add(id, "claude-code", false).await;
    fixture
        .state
        .hub
        .set_config_preference(id, "model".into(), json!("opus"))
        .unwrap();
    super::super::snapshot_on_create(&fixture.state, id, Some(true), &RequestCaller::Person).await;
    assert!(super::super::effective(&fixture.state, &meta));
    meta
}

#[tokio::test]
async fn sol_delegation_delivery_model_switch_and_commands_compaction_and_steer_are_skipped() {
    let fixture = fixture().await;
    let meta = eligible_session(&fixture, ID).await;
    let state = &fixture.state;
    let hub = &state.hub;
    for (cmid, command) in [
        ("slash", vec![text("/cost")]),
        ("compact", vec![text("/co"), text("mpact")]),
        ("nbsp", vec![text("\u{a0}/COMPACT ")]),
    ] {
        assert!(claim(state, ID, cmid, &command).await.unwrap().is_none());
        assert_eq!(prompt(hub, ID, cmid, command.clone()), command);
        assert!(hub.setting(&sol_delegation_delivery::key(ID)).is_none());
    }
    let mut snapshot = worker(ID, "busy");
    snapshot.supports_current_turn = true;
    snapshot.current_turn_id = Some("active-turn".into());
    let runtime = crate::remote_runtime::RemoteRuntime::for_test(hub.clone(), vec![snapshot]);
    runtime.connect_for_test();
    state
        .runtime_router
        .install(meta.machine_id.clone(), runtime.clone());
    let steer = vec![text("continue this direction")];
    let _effect = state
        .supervisor
        .start_steer(ID, steer.clone(), "steer".into(), None, false)
        .unwrap();
    assert!(runtime.pending_for_test().iter().any(|command| matches!(
        command, CoreCommand::Steer { content, cmid, .. } if content == &steer && cmid == "steer"
    )));
    assert!(hub.setting(&sol_delegation_delivery::key(ID)).is_none());
    runtime.disconnect_for_test();

    // The prior ordinary prompt delivered guidance. A model switch alone
    // leaves the opt-in setting true but delivers the off delta.
    let delivered = json!(DeliveryState {
        delivered: Some(true),
        epoch: 0,
        claimed: None
    });
    let key = sol_delegation_delivery::key(ID);
    state
        .store
        .as_ref()
        .unwrap()
        .put_setting(&key, &delivered)
        .await
        .unwrap();
    hub.load_settings(vec![(key, delivered)]);
    hub.set_config_preference(ID, "model".into(), json!("sonnet"))
        .unwrap();
    assert!(!super::super::effective(state, &meta));
    let ordinary = vec![text("ordinary")];
    drop(claim(state, ID, "switched", &ordinary).await.unwrap());
    assert_eq!(
        prompt(hub, ID, "switched", ordinary.clone()),
        vec![ordinary[0].clone(), text(&reminder(false))]
    );
    assert!(super::super::source_value(hub, ID));
}

#[tokio::test]
async fn sol_delegation_delivery_only_native_forks_inherit_confirmed_state() {
    let fixture = fixture().await;
    let source = eligible_session(&fixture, ID).await;
    let state = &fixture.state;
    let hub = &state.hub;
    let key = sol_delegation_delivery::key(&source.id);
    let previous = DeliveryState {
        delivered: Some(true),
        epoch: 3,
        claimed: Some(Claim {
            cmid: "source-pending".into(),
            target: false,
            text: reminder(false),
        }),
    };
    state
        .store
        .as_ref()
        .unwrap()
        .put_setting(&key, &json!(previous))
        .await
        .unwrap();
    hub.load_settings(vec![(key, json!(previous))]);
    for id in ["fork", "continuation", "duplicate"] {
        eligible_session(&fixture, id).await;
    }
    copy_for_native_fork(state, ID, "fork").await.unwrap();
    let inherited = DeliveryState {
        claimed: None,
        ..previous.clone()
    };
    assert_eq!(delivery(hub, "fork"), inherited);
    assert_eq!(
        state
            .store
            .as_ref()
            .unwrap()
            .get_setting(&sol_delegation_delivery::key("fork"))
            .await
            .unwrap(),
        Some(json!(inherited))
    );
    let message = vec![text("first prompt")];
    drop(claim(state, "fork", "first", &message).await.unwrap());
    assert_eq!(prompt(hub, "fork", "first", message.clone()), message);
    for fresh in ["continuation", "duplicate"] {
        assert!(hub.setting(&sol_delegation_delivery::key(fresh)).is_none());
        drop(claim(state, fresh, "first", &message).await.unwrap());
        assert_eq!(
            prompt(hub, fresh, "first", message.clone()).last(),
            Some(&text(&reminder(true)))
        );
    }
    assert_eq!(delivery(hub, ID), previous);
}
