//! Latch observed direct-native background work until the session closes.

use agent_client_protocol::JsonRpcNotification;

use super::ClientState;
use super::background_pins::{SessionActivity, Source, publish_background_tasks};
use crate::agent_sink::AgentSink;
use crate::provider::LaunchSpec;

const DIRECT_NATIVE_ARG: &str = "--cowboy-execution-mode=direct-native";

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize, JsonRpcNotification)]
#[notification(method = "_cowboy/direct_native_activity")]
#[serde(rename_all = "camelCase")]
pub(super) struct DirectNativeActivity {
    session_id: String,
    state: String,
}

pub(super) fn session_activity(spec: &LaunchSpec) -> SessionActivity {
    SessionActivity::new(
        spec.id == "antigravity" && spec.args.iter().any(|arg| arg == DIRECT_NATIVE_ARG),
    )
}

pub(super) fn handle(state: &ClientState, notification: &DirectNativeActivity) {
    observe(
        state.sink.as_ref(),
        &state.session_id,
        &mut state.activity.lock(),
        notification,
    );
}

fn observe(
    sink: &dyn AgentSink,
    session_id: &str,
    activity: &mut SessionActivity,
    notification: &DirectNativeActivity,
) {
    if !activity.direct_native {
        activity.logged_unexpected_direct_native.call_once(|| {
            tracing::warn!(
                session_id,
                native_session_id = %notification.session_id,
                "ignoring direct-native activity from a session without direct-native execution"
            );
        });
        return;
    }
    let pins = match notification.state.as_str() {
        "active" => None,
        "idle" => Some(0),
        _ => return,
    };
    // The connection is dedicated to this worker. Only the proxy's clean
    // session close can clear its pin; a prompt or another source reporting
    // zero background work says nothing about a native daemon.
    activity
        .pins
        .observe(session_id, Source::DirectNativeObserved, pins);
    publish_background_tasks(sink, session_id, activity);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_model::{Event, SessionUsage, Status};
    use crate::core::{Hub, SessionOrigin};
    use crate::remote_runtime::RemoteRuntime;
    use crate::runtime_wire::{Frame, RuntimeEvent, WorkerState, read_frame, worker_pins_count};
    use crate::supervisor::Supervisor;
    use crate::worker::{RemoteSink, send_outbox, shared};
    use serde_json::{Value, json};
    use std::path::PathBuf;
    use std::sync::Arc;

    const SESSION: &str = "sess-1";

    struct LocalSink(Hub);

    impl AgentSink for LocalSink {
        fn observe_local_worker_background(
            &self,
            session_id: &str,
            legacy: u32,
            pins: Option<u32>,
        ) {
            self.0
                .observe_worker_background_level(session_id, legacy, Some(pins));
        }
        fn push(&self, _: &str, _: Event) {
            panic!("pin publication must not add a transcript entry");
        }
        fn push_tagged(&self, id: &str, event: Event, _: Option<String>) {
            self.push(id, event);
        }
        fn set_status(&self, _: &str, _: Status, _: Option<String>) {}
        fn set_config_options(&self, _: &str, _: Value) {}
        fn set_agent_session_id(&self, _: &str, _: String) {}
        fn set_session_usage(&self, _: &str, _: SessionUsage) {}
        fn schedule_wakeup(&self, _: &str, _: i64, _: String) {}
        fn session_is_system(&self, _: &str) -> bool {
            false
        }
        fn broadcast_error(&self, _: Option<String>, _: String) {}
        fn requeue_prompt(&self, _: &str, _: String, _: Vec<Value>, _: Option<String>) {}
    }

    fn notification(state: &str) -> DirectNativeActivity {
        serde_json::from_value(json!({"sessionId": "native-session", "state": state})).unwrap()
    }

    fn launch_activity(id: &str, arg: &str) -> SessionActivity {
        session_activity(&LaunchSpec {
            id: id.to_owned(),
            command: String::new(),
            args: vec![arg.to_owned()],
            env: std::collections::HashMap::new(),
            remove_env: vec![],
            remove_env_prefixes: vec![],
            package_remove_env: std::collections::BTreeSet::new(),
            package_remove_env_prefixes: std::collections::BTreeSet::new(),
        })
    }

    fn controller_hub() -> Hub {
        let hub = Hub::new();
        hub.create_local_session(
            SESSION.to_owned(),
            "antigravity".to_owned(),
            "/fixture".to_owned(),
            "direct-native".to_owned(),
            SessionOrigin::Api,
            false,
        );
        hub.set_status(SESSION, Status::Running, None);
        hub
    }

    fn local_sink() -> LocalSink {
        let (worker, _) = shared();
        let hub = controller_hub();
        hub.observe_worker_background_snapshot(&worker.snapshot());
        LocalSink(hub)
    }

    #[test]
    fn direct_native_notification_pins_and_local_sink_delivers_unknown() {
        let sink = local_sink();
        let mut activity = launch_activity("antigravity", DIRECT_NATIVE_ARG);
        assert_eq!(activity.pins.total(), Some(0));
        assert_eq!(sink.0.worker_pins(SESSION), Some(0));

        observe(&sink, SESSION, &mut activity, &notification("active"));
        assert_eq!(activity.pins.total(), None);
        assert_eq!(sink.0.worker_pins(SESSION), None);
        assert_eq!(sink.0.worker_background_level(SESSION), 0);

        observe(&sink, SESSION, &mut activity, &notification("unknown"));
        assert_eq!(activity.pins.total(), None);
        observe(&sink, SESSION, &mut activity, &notification("idle"));
        assert_eq!(activity.pins.total(), Some(0));
        assert_eq!(sink.0.worker_pins(SESSION), Some(0));
    }

    #[test]
    fn direct_native_idle_does_not_clear_another_background_source() {
        let sink = local_sink();
        let mut activity = launch_activity("antigravity", DIRECT_NATIVE_ARG);
        activity.pins.observe(SESSION, Source::NativeAcp, Some(2));
        observe(&sink, SESSION, &mut activity, &notification("active"));
        assert_eq!(activity.pins.total(), None);
        observe(&sink, SESSION, &mut activity, &notification("idle"));
        assert_eq!(activity.pins.total(), Some(2));
        assert_eq!(sink.0.worker_pins(SESSION), Some(2));
    }

    #[test]
    fn direct_native_notifications_are_ignored_for_other_launches() {
        for (id, arg) in [
            ("claude-code", DIRECT_NATIVE_ARG),
            ("antigravity", "--cowboy-execution-mode=remote"),
            ("antigravity", "--cowboy-execution-mode=direct-native-extra"),
        ] {
            let sink = local_sink();
            let mut activity = launch_activity(id, arg);
            for _ in 0..2 {
                observe(&sink, SESSION, &mut activity, &notification("active"));
                assert!(activity.logged_unexpected_direct_native.is_completed());
            }
            assert_eq!(activity.pins.total(), Some(0));
            assert_eq!(sink.0.worker_pins(SESSION), Some(0));
        }
    }

    #[tokio::test]
    async fn direct_native_delayed_notification_keeps_hibernation_blocked_after_new_turn() {
        let (worker, _) = shared();
        let sink = RemoteSink {
            shared: Arc::clone(&worker),
        };
        let mut activity = launch_activity("antigravity", DIRECT_NATIVE_ARG);
        let hub = controller_hub();
        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.snapshot()]);
        let supervisor = Supervisor::new_remote(
            hub.clone(),
            PathBuf::from("/fixture"),
            0,
            Arc::clone(&runtime),
        );
        assert!(!worker.snapshot().has_worker_pins());

        sink.begin_turn(SESSION, "next-turn", "next-command", None)
            .unwrap();
        observe(&sink, SESSION, &mut activity, &notification("active"));
        activity.pins.observe(SESSION, Source::NativeAcp, Some(0));
        publish_background_tasks(&sink, SESSION, &mut activity);

        sink.end_turn(SESSION, Some("next-turn"), None, "end_turn".to_owned());
        sink.set_status(SESSION, Status::Running, None);
        let snapshot = worker.snapshot();
        assert_eq!(snapshot.state, WorkerState::Running);
        assert_eq!(snapshot.current_turn_id, None);
        assert_eq!(snapshot.background_tasks, Some(0));
        assert!(snapshot.has_worker_pins());
        runtime.connect_for_test();
        assert!(runtime.snapshot_native_test(snapshot).await);
        assert_eq!(
            supervisor.hibernate_session(SESSION),
            Err("session has background work in progress".to_owned())
        );
        assert_eq!(hub.worker_pins(SESSION), None);

        let mut frames = Vec::new();
        send_outbox(&worker, &mut frames, &mut 0).await.unwrap();
        let mut frames = frames.as_slice();
        assert!(matches!(
            read_frame(&mut frames).await.unwrap(),
            Some(Frame::WorkerEvent {
                event: RuntimeEvent::TurnStarted { .. },
                ..
            })
        ));
        let Some(Frame::WorkerEvent {
            event: RuntimeEvent::Update { update, .. },
            ..
        }) = read_frame(&mut frames).await.unwrap()
        else {
            panic!("expected the delayed pin update after the new turn started");
        };
        assert_eq!(worker_pins_count(&update), Some(None));

        observe(&sink, SESSION, &mut activity, &notification("idle"));
        assert_eq!(activity.pins.total(), Some(0));
        let snapshot = worker.snapshot();
        assert!(!snapshot.has_worker_pins());
        assert!(runtime.snapshot_native_test(snapshot).await);
        assert_eq!(hub.worker_pins(SESSION), Some(0));
    }
}
