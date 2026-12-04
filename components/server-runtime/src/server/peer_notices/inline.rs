//! The in-call window borrows a running watch. After an inline reply the
//! watch keeps a durable fallback until the planner advances its turn.
use super::*;
use crate::core::{Event, Outbound};
use tokio::sync::{broadcast, oneshot};

type Events = broadcast::Receiver<Arc<crate::core::FanoutFrame>>;

#[derive(Default)]
pub struct Wait {
    operation: String,
    limit: Option<u64>,
    ms: u64,
    response: Option<oneshot::Receiver<Response>>,
    events: Option<Events>,
    caller: Option<Arc<oneshot::Sender<()>>>,
}

impl Wait {
    pub fn new(
        name: &str,
        input: &Value,
        (negotiated, limit): (u64, u64),
        operation: &str,
    ) -> Self {
        if !matches!(name, "sessions.create" | "queue.submit") || input["notify"] != true {
            return Self::default();
        }
        let Some(requested) = input["wait_ms_before_async"].as_u64() else {
            return Self::default();
        };
        Self {
            operation: operation.to_owned(),
            limit: Some(limit),
            ms: requested.min(negotiated).min(limit),
            response: None,
            events: None,
            caller: None,
        }
    }

    pub fn active(&self) -> bool {
        self.ms > 0
    }

    /// A detached effect can still commit its ordinary receipt, but cannot
    /// claim the result was returned in the original response.
    pub fn observe_caller(&mut self) -> oneshot::Receiver<()> {
        let (caller, response) = oneshot::channel();
        self.caller = Some(Arc::new(caller));
        response
    }

    pub fn observe_parent(&mut self, hub: &Hub) {
        if self.active() {
            self.events = Some(hub.subscribe());
        }
    }

    pub(super) fn start(&mut self, hub: &Hub, receipt: &mut Value) -> Option<Window> {
        if let Some(limit) = self.limit {
            receipt["waited_ms"] = json!(self.ms);
            receipt["wait_limit_ms"] = json!(limit);
        }
        if !self.active()
            || self
                .caller
                .as_ref()
                .is_some_and(|caller| caller.is_closed())
        {
            return None;
        }
        let (reply, response) = oneshot::channel();
        self.response = Some(response);
        Some(Window {
            operation: std::mem::take(&mut self.operation),
            deadline: DeadlineClock::now() + Duration::from_millis(self.ms),
            reply,
            reminders: Vec::new(),
            events: self.events.take().unwrap_or_else(|| hub.subscribe()),
            first_poll: true,
            caller: self.caller.clone(),
        })
    }

    pub async fn finish(self, receipt: &mut Value) {
        if let Some(response) = self.response
            && let Ok(response) = response.await
            && self
                .caller
                .as_ref()
                .is_none_or(|caller| !caller.is_closed())
        {
            response.apply(receipt);
        }
    }
}

pub(super) struct Response {
    result: Option<Value>,
    reminders: Vec<String>,
}

impl Response {
    pub(super) fn apply(self, receipt: &mut Value) {
        if let Some(result) = self.result {
            // Creation's asynchronous result still carries the handler body.
            // Preserve that body on the inline response under its own key.
            if let Some(created) = receipt.get("result") {
                receipt["created"] = created.clone();
            }
            receipt["result"] = result;
            receipt["notify"] = json!("delivered_inline");
            receipt["next"] = json!("Read the result in this receipt.");
        }
        if !self.reminders.is_empty() {
            receipt["reminders"] = json!(self.reminders);
        }
    }
}

pub(super) struct Window {
    operation: String,
    deadline: DeadlineClock,
    reply: oneshot::Sender<Response>,
    reminders: Vec<String>,
    events: Events,
    first_poll: bool,
    caller: Option<Arc<oneshot::Sender<()>>>,
}

pub(super) struct Delivery<'a> {
    pub(super) hub: &'a Hub,
    pub(super) store: Option<&'a Store>,
    pub(super) registry: &'a Registry,
    pub(super) shutdown: &'a tokio::sync::watch::Receiver<bool>,
}

impl Window {
    pub(super) fn remind(&mut self, text: String) {
        self.reminders.push(text);
    }

    pub(super) async fn finish(
        self,
        delivery: Delivery<'_>,
        watch: &Watch,
        terminal: Terminal,
        result: Value,
    ) -> Terminal {
        let Self {
            operation,
            reply,
            reminders,
            events,
            caller,
            ..
        } = self;
        let Terminal::Notice { key, text } = terminal else {
            return terminal;
        };
        if reply.is_closed() || caller.as_ref().is_some_and(|caller| caller.is_closed()) {
            return Terminal::Notice { key, text };
        }
        let record = &watch.record;
        let fallback = Terminal::Notice {
            key,
            text: format!(
                "{text}\nThis result may already have been returned inline to your call {operation}; ignore it if you saw it."
            ),
        };
        // Commit the fallback before allowing the caller to write and send its
        // receipt. A restart can then deliver the same completion by notice.
        if let Some(store) = delivery.store {
            let encoded = serde_json::to_string(&fallback).expect("terminal notice serializes");
            if store
                .save_peer_watch_terminal(record, &encoded)
                .await
                .is_err()
            {
                return fallback;
            }
        }
        let key = (record.sender.clone(), operation);
        let (handoff, handed_off) = oneshot::channel();
        delivery
            .registry
            .inline_handoffs
            .lock()
            .insert(key.clone(), handoff);
        let confirmed = caller.as_ref().is_none_or(|caller| !caller.is_closed())
            && reply
                .send(Response {
                    result: Some(result),
                    reminders,
                })
                .is_ok()
            && confirmed(
                delivery.hub,
                delivery.shutdown,
                &record.sender,
                handed_off,
                events,
            )
            .await;
        delivery.registry.inline_handoffs.lock().remove(&key);
        if confirmed {
            Terminal::Discard
        } else {
            fallback
        }
    }
}

pub(super) async fn poll(deadline: DeadlineClock, window: &mut Option<Window>) -> bool {
    if let Some(active) = window {
        if std::mem::take(&mut active.first_poll) {
            return true;
        }
        let next = DeadlineClock::now() + Duration::from_millis(100);
        tokio::time::sleep_until(next.min(active.deadline).min(deadline)).await;
        if DeadlineClock::now() >= active.deadline
            && let Some(active) = window.take()
        {
            let _ = active.reply.send(Response {
                result: None,
                reminders: active.reminders,
            });
        }
        return DeadlineClock::now() < deadline;
    }
    poll_before(deadline).await
}

/// The calling MCP server flushed the reply to its output transport.
pub fn reply_handed_off(state: &AppState, sender: &str, operation: &str) {
    if let Some(handoff) = state
        .peer_watches
        .inline_handoffs
        .lock()
        .remove(&(sender.into(), operation.into()))
    {
        let _ = handoff.send(state.hub.next_event_seq(sender).unwrap_or_default());
    }
}

async fn confirmed(
    hub: &Hub,
    shutdown: &tokio::sync::watch::Receiver<bool>,
    sender: &str,
    handed_off: oneshot::Receiver<u64>,
    mut events: Events,
) -> bool {
    let Ok(Ok(after)) = tokio::time::timeout(Duration::from_secs(15), handed_off).await else {
        return false;
    };
    let deadline = DeadlineClock::now() + MAX_WATCH;
    while DeadlineClock::now() < deadline {
        let event = tokio::time::timeout(POLL, events.recv()).await;
        match event {
            Ok(Ok(frame)) => {
                if let Outbound::Event { envelope } = frame.outbound()
                    && envelope.session_id == sender
                    && let Some(confirmed) = consumption(&envelope.event, envelope.seq >= after)
                {
                    return confirmed;
                }
            }
            Ok(Err(_)) => return false,
            Err(_) if hub.status(sender) != Some(Status::Busy) => return false,
            Err(_) => {}
        }
        if *shutdown.borrow() {
            return false;
        }
    }
    false
}

fn consumption(event: &Event, after: bool) -> Option<bool> {
    match event {
        Event::TurnEnd { stop_reason, .. } => {
            Some(after && matches!(stop_reason.as_str(), "end_turn" | "EndTurn"))
        }
        Event::Update { update } => match update["sessionUpdate"].as_str() {
            Some("user_message_chunk")
                if update
                    .pointer("/_meta/cowboyDelivery")
                    .and_then(Value::as_str)
                    != Some("current_turn") =>
            {
                Some(false)
            }
            Some("agent_message_chunk" | "agent_thought_chunk" | "tool_call") if after => {
                Some(true)
            }
            _ => None,
        },
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wait(milliseconds: u64, limit: u64) -> Wait {
        Wait::new(
            "queue.submit",
            &json!({"notify":true,"wait_ms_before_async":milliseconds}),
            (milliseconds.min(limit), limit),
            "planner-operation",
        )
    }

    #[tokio::test(start_paused = true)]
    async fn peer_watch_inline_window_expires_and_leaves_the_watch_running() {
        let mut wait = wait(100, 60_000);
        let mut receipt = json!({"notify":true,"status":"accepted"});
        let mut window = wait.start(&Hub::new(), &mut receipt);
        let deadline = DeadlineClock::now() + MAX_WATCH;
        assert!(poll(deadline, &mut window).await);
        window
            .as_mut()
            .unwrap()
            .remind("waiting on approval".into());
        assert!(poll(deadline, &mut window).await);
        assert!(window.is_none());
        wait.finish(&mut receipt).await;
        assert_eq!(receipt["notify"], true);
        assert_eq!(receipt["waited_ms"], 100);
        assert_eq!(receipt["wait_limit_ms"], 60_000);
        assert_eq!(receipt["reminders"], json!(["waiting on approval"]));
        assert!(
            settle(
                PromptProgress::Finished {
                    stop_reason: "end_turn".into(),
                    echo_seq: 1,
                },
                true,
                Some(Status::Running)
            )
            .is_ok()
        );
    }

    #[tokio::test]
    async fn peer_watch_inline_receipt_holds_the_result_on_replay() {
        let mut receipt =
            json!({"status":"accepted","notify":true,"watch":"old","result":{"session_id":"peer"}});
        Response {
            result: Some(json!({"outcome":"finished","stop_reason":"end_turn","reply_tail":"done","read":read_hint("peer")})),
            reminders: vec![],
        }.apply(&mut receipt);
        assert_eq!(receipt["notify"], "delivered_inline");
        assert_eq!(receipt["created"]["session_id"], "peer");
        assert_eq!(receipt["result"]["reply_tail"], "done");
        assert_eq!(
            replayed(None, "me", Some(receipt.clone()), "operation")
                .await
                .unwrap(),
            receipt
        );
    }

    #[tokio::test(start_paused = true)]
    async fn peer_watch_confirms_only_activity_after_handoff_in_the_same_turn() {
        let hub = super::super::tests::hub();
        let (_keep_running, shutdown) = tokio::sync::watch::channel(false);
        for (stop_reason, handed_off, expected) in [
            ("end_turn", true, true),
            ("cancelled", true, false),
            ("end_turn", false, false),
        ] {
            let events = hub.subscribe();
            let (send, receive) = oneshot::channel();
            let after = hub.next_event_seq("me").unwrap_or_default();
            if handed_off {
                send.send(after).unwrap();
            } else {
                drop(send);
            }
            hub.push(
                "me",
                Event::TurnEnd {
                    stop_reason: stop_reason.into(),
                    usage: None,
                },
            );
            assert_eq!(
                confirmed(&hub, &shutdown, "me", receive, events).await,
                expected
            );
        }
    }

    #[tokio::test]
    async fn peer_watch_inline_settlement_preserves_fallback_until_consumed() {
        let hub = super::super::tests::hub();
        let registry = Registry::default();
        let (_running, shutdown) = tokio::sync::watch::channel(false);
        let directory = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", directory.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        for id in ["me", "peer"] {
            store
                .insert_session(&crate::store::fixtures::session(id))
                .await
                .unwrap();
        }
        for (prompt, acknowledge) in [("confirmed", true), ("cancelled", false)] {
            let watch = Watch::new("me".into(), None, "peer".into(), prompt.into(), false);
            store.insert_peer_watch(&watch.record).await.unwrap();
            let mut wait = wait(100, 60_000);
            let mut receipt = json!({"notify":true,"status":"accepted"});
            let window = wait.start(&hub, &mut receipt).unwrap();
            let caller = async {
                wait.finish(&mut receipt).await;
                assert_eq!(receipt["notify"], "delivered_inline");
                assert_eq!(receipt["result"]["outcome"], "finished");
                let rows = store
                    .peer_watches_before_generation("other-generation")
                    .await
                    .unwrap();
                assert!(rows.iter().any(|row| row.prompt == prompt &&
                    row.terminal.as_deref().is_some_and(|value| value.contains(
                        "This result may already have been returned inline to your call planner-operation"
                    ))));
                let handoff = registry
                    .inline_handoffs
                    .lock()
                    .remove(&("me".into(), "planner-operation".into()))
                    .unwrap();
                if acknowledge {
                    handoff
                        .send(hub.next_event_seq("me").unwrap_or_default())
                        .unwrap();
                    hub.push(
                        "me",
                        Event::TurnEnd {
                            stop_reason: "end_turn".into(),
                            usage: None,
                        },
                    );
                }
            };
            let settlement = window.finish(
                Delivery {
                    hub: &hub,
                    store: Some(&store),
                    registry: &registry,
                    shutdown: &shutdown,
                },
                &watch,
                Terminal::Notice {
                    key: format!("peer:{prompt}"),
                    text: "done".into(),
                },
                json!({"outcome":"finished"}),
            );
            let (_, terminal) = tokio::join!(caller, settlement);
            match terminal {
                Terminal::Discard => assert!(acknowledge),
                Terminal::Notice { key, text } => {
                    assert!(!acknowledge);
                    assert_eq!(key, "peer:cancelled");
                    assert!(text.contains("ignore it if you saw it."));
                }
            }
        }
    }

    #[tokio::test]
    async fn peer_watch_dropped_waiter_leaves_the_normal_notice() {
        let hub = super::super::tests::hub();
        let registry = Registry::default();
        let (_running, shutdown) = tokio::sync::watch::channel(false);
        let mut wait = wait(100, 60_000);
        let window = wait.start(&hub, &mut json!({})).unwrap();
        drop(wait);
        let watch = Watch::new("me".into(), None, "peer".into(), "prompt".into(), false);
        let terminal = window
            .finish(
                Delivery {
                    hub: &hub,
                    store: None,
                    registry: &registry,
                    shutdown: &shutdown,
                },
                &watch,
                Terminal::Notice {
                    key: "peer:prompt".into(),
                    text: "done".into(),
                },
                json!({"outcome":"finished"}),
            )
            .await;
        assert!(
            matches!(terminal, Terminal::Notice { key, text } if key == "peer:prompt" && text == "done")
        );
    }

    #[tokio::test]
    async fn peer_watch_detached_writer_keeps_its_receipt_asynchronous() {
        let hub = super::super::tests::hub();
        let registry = Registry::default();
        let (_running, shutdown) = tokio::sync::watch::channel(false);
        let mut wait = wait(100, 60_000);
        let caller = wait.observe_caller();
        let mut receipt = json!({"notify":true});
        let window = wait.start(&hub, &mut receipt).unwrap();
        drop(caller);
        let watch = Watch::new("me".into(), None, "peer".into(), "prompt".into(), false);
        let terminal = window
            .finish(
                Delivery {
                    hub: &hub,
                    store: None,
                    registry: &registry,
                    shutdown: &shutdown,
                },
                &watch,
                Terminal::Notice {
                    key: "peer:prompt".into(),
                    text: "done".into(),
                },
                json!({"outcome":"finished"}),
            )
            .await;
        wait.finish(&mut receipt).await;
        assert_eq!(receipt["notify"], true);
        assert!(receipt.get("result").is_none());
        assert!(registry.inline_handoffs.lock().is_empty());
        assert!(matches!(terminal, Terminal::Notice { text, .. } if text == "done"));
    }

    #[test]
    fn peer_watch_zero_path_limit_is_an_ordinary_watch() {
        let mut receipt = json!({"notify":true});
        assert!(wait(60_000, 0).start(&Hub::new(), &mut receipt).is_none());
        assert_eq!(receipt["waited_ms"], 0);
        assert_eq!(receipt["wait_limit_ms"], 0);
    }
}
