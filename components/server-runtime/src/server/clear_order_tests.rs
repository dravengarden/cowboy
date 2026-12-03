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
        async move { super::client_commands::clear_conversation_with(&hub, "s").await }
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
        async move { super::client_commands::clear_conversation_with(&hub, "clear-a").await }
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

/// A Clear the store writer reports failed changes nothing: the writer
/// settles a lost commit reply itself (`background_jobs::clear_settlement`),
/// so its failure is definite.
#[tokio::test]
async fn a_clear_the_writer_reports_failed_changes_nothing() {
    let (hub, mut rx) = hub();
    hub.push("s", notice("old"));
    let clear = tokio::spawn({
        let hub = hub.clone();
        async move { super::client_commands::clear_conversation_with(&hub, "s").await }
    });
    let StoreWrite::ClearEvents {
        ack_id: Some(ack), ..
    } = next_clear(&mut rx).await
    else {
        panic!("Clear's durable write")
    };
    hub.store_ack_sink()
        .complete(ack, Err("Clear was not saved".into()));
    assert!(clear.await.unwrap().is_err());
    let (events, _) = hub.log_window("s", None, None, 50, |_| true).unwrap();
    let text = serde_json::to_string(&events.iter().map(|e| &e.event).collect::<Vec<_>>()).unwrap();
    assert!(text.contains("\"old\""), "{text}");
    assert!(!hub.clear_pending("s"));
}

async fn next_clear(rx: &mut StoreReceiver) -> StoreWrite {
    loop {
        let write = next(rx).await;
        if matches!(write, StoreWrite::ClearEvents { .. }) {
            return write;
        }
    }
}

/// Two Clears of one session fencing the same worker are ordered: the
/// worker is fenced, settled and lifted under the session's order, so the
/// first Clear's failure can never lift the fence of the second, which
/// commits; that one also persists the discarded epoch with its commit.
#[tokio::test]
async fn overlapping_clears_never_undo_each_others_worker_fence() {
    use crate::server::managed_calls::ClearedWorkers;
    let (hub, mut rx) = hub();
    let workers = Arc::new(ClearedWorkers::default());
    let clear = |workers: Arc<ClearedWorkers>| {
        let hub = hub.clone();
        tokio::spawn(async move {
            let current = || Some("worker-1".to_owned());
            super::client_commands::clear_fenced(&hub, "s", Some((&*workers, &current))).await
        })
    };
    let first = clear(Arc::clone(&workers));
    let StoreWrite::ClearEvents {
        ack_id: Some(first_ack),
        cleared_worker,
        ..
    } = next_clear(&mut rx).await
    else {
        panic!("the first Clear's durable write")
    };
    let (key, epochs) = cleared_worker.expect("the discarded worker is persisted with the Clear");
    assert_eq!(key, "session_cleared_worker:s");
    assert_eq!(epochs, serde_json::json!(["worker-1"]));
    assert!(
        !workers.admits("s", "worker-1", &[]),
        "fenced before the commit"
    );
    // The second Clear waits for the session's order.
    let second = clear(Arc::clone(&workers));
    tokio::time::sleep(Duration::from_millis(50)).await;
    hub.store_ack_sink()
        .complete(first_ack, Err("Clear was not saved".into()));
    assert!(first.await.unwrap().is_err());
    let StoreWrite::ClearEvents {
        ack_id: Some(second_ack),
        ..
    } = next_clear(&mut rx).await
    else {
        panic!("the second Clear's durable write")
    };
    assert!(
        !workers.admits("s", "worker-1", &[]),
        "the second Clear's fence holds"
    );
    hub.store_ack_sink().complete(second_ack, Ok(true));
    second.await.unwrap().unwrap();
    assert!(!workers.admits("s", "worker-1", &hub.cleared_workers("s")));
    // The committed fence holds without any in-memory one (a restart).
    assert_eq!(hub.cleared_workers("s"), vec!["worker-1".to_owned()]);
    assert!(!ClearedWorkers::default().admits("s", "worker-1", &hub.cleared_workers("s")));
}

/// A Clear whose outcome the writer could not settle keeps its worker
/// fenced: it may have committed.
#[tokio::test]
async fn a_clear_of_unknown_outcome_keeps_its_worker_fenced() {
    use crate::server::managed_calls::ClearedWorkers;
    let (hub, mut rx) = hub();
    let workers = ClearedWorkers::default();
    let clear = {
        let hub = hub.clone();
        tokio::spawn(async move {
            let current = || Some("worker-1".to_owned());
            let result =
                super::client_commands::clear_fenced(&hub, "s", Some((&workers, &current))).await;
            (result, workers.admits("s", "worker-1", &[]))
        })
    };
    let StoreWrite::ClearEvents {
        ack_id: Some(ack), ..
    } = next_clear(&mut rx).await
    else {
        panic!("Clear's durable write")
    };
    hub.store_ack_sink().complete(
        ack,
        Err(crate::server::background_jobs::CLEAR_OUTCOME_UNKNOWN.to_owned()),
    );
    let (result, admitted) = clear.await.unwrap();
    assert_eq!(
        result.unwrap_err(),
        crate::server::background_jobs::CLEAR_OUTCOME_UNKNOWN
    );
    assert!(!admitted, "an unknown Clear keeps the worker fenced");
}

/// Clear must refuse before deleting the transcript or forgetting the native
/// resume ID when the session's replacement worker requires protocol 62 for
/// non-baseline experiment overrides and the runtime Machine is on protocol 61.
#[tokio::test]
async fn clear_preserves_transcript_and_resume_id_when_runtime_cannot_deliver_experiment() {
    use crate::machine_protocol::{
        EXPERIMENT_EXTENSIONS_PROTOCOL_VERSION, WORKFLOWS_PROTOCOL_VERSION,
    };
    use crate::runtime_wire::ExperimentExtensionOverrides;
    use tokio::sync::mpsc;

    let (hub, mut rx) = hub();
    hub.set_agent_session_id("s", "native-resume-123".to_owned());
    hub.push("s", notice("keep-me"));
    while rx.try_recv().is_ok() {}
    hub.set_session_experiment_overrides(
        "s",
        ExperimentExtensionOverrides {
            memory_surface_id: Some("direct_v1".to_owned()),
            memory_mcp_path: Some("/mcp/direct".to_owned()),
            ..Default::default()
        },
    );

    let machine_id = hub.session_info("s").unwrap().meta.machine_id;
    let control = crate::machine_control::MachineControl::new(
        crate::service_identity::ServiceIdentity::fixture(),
    );
    let (tx_old, _rx_old) = mpsc::unbounded_channel();
    control.install(
        machine_id.clone(),
        "epoch-old".into(),
        false,
        WORKFLOWS_PROTOCOL_VERSION,
        tx_old,
    );

    let err = super::client_commands::clear_conversation_checked(
        &control,
        &hub,
        None,
        "s",
        &|| true,
        None,
    )
    .await
    .unwrap_err();
    assert!(err.contains("protocol 62"));
    assert!(
        rx.try_recv().is_err(),
        "Clear must not emit durable ClearEvents when refused"
    );
    let info = hub.session_info("s").unwrap();
    assert_eq!(
        info.meta.agent_session_id.as_deref(),
        Some("native-resume-123"),
        "native resume ID must survive Clear refusal"
    );
    let (events, _) = hub.snapshot("s").unwrap();
    assert!(
        events.iter().any(
            |env| matches!(&env.event, Event::Update { update } if update["title"] == "keep-me")
        ),
        "transcript must survive Clear refusal"
    );

    // Once the runtime Machine upgrades to protocol 62, Clear proceeds cleanly.
    let (tx_new, _rx_new) = mpsc::unbounded_channel();
    control.install(
        machine_id,
        "epoch-new".into(),
        false,
        EXPERIMENT_EXTENSIONS_PROTOCOL_VERSION,
        tx_new,
    );
    let clear = {
        let hub = hub.clone();
        tokio::spawn(async move {
            super::client_commands::clear_conversation_checked(
                &control,
                &hub,
                None,
                "s",
                &|| true,
                None,
            )
            .await
        })
    };
    let StoreWrite::ClearEvents {
        ack_id: Some(ack), ..
    } = next_clear(&mut rx).await
    else {
        panic!("expected durable ClearEvents after protocol 62 upgrade")
    };
    hub.store_ack_sink().complete(ack, Ok(true));
    clear.await.unwrap().unwrap();
    assert_eq!(hub.session_info("s").unwrap().meta.agent_session_id, None);
}

/// If a widget write holds the Clear ordering lock while the runtime Machine
/// downgrades 62 -> 61, Clear must re-evaluate under the lock and refuse before
/// deleting history or forgetting the native resume ID.
#[tokio::test]
async fn clear_refuses_when_runtime_downgrades_while_waiting_on_widget_lock() {
    use crate::machine_protocol::{
        EXPERIMENT_EXTENSIONS_PROTOCOL_VERSION, WORKFLOWS_PROTOCOL_VERSION,
    };
    use crate::runtime_wire::ExperimentExtensionOverrides;
    use tokio::sync::mpsc;

    let (hub, mut rx) = hub();
    hub.set_agent_session_id("s", "native-resume-lock".to_owned());
    hub.push("s", notice("keep-lock"));
    while rx.try_recv().is_ok() {}
    hub.set_session_experiment_overrides(
        "s",
        ExperimentExtensionOverrides {
            memory_surface_id: Some("direct_v1".to_owned()),
            memory_mcp_path: Some("/mcp/direct".to_owned()),
            ..Default::default()
        },
    );

    let machine_id = hub.session_info("s").unwrap().meta.machine_id;
    let control = Arc::new(crate::machine_control::MachineControl::new(
        crate::service_identity::ServiceIdentity::fixture(),
    ));
    let (tx_new, _rx_new) = mpsc::unbounded_channel();
    control.install(
        machine_id.clone(),
        "epoch-62".into(),
        false,
        EXPERIMENT_EXTENSIONS_PROTOCOL_VERSION,
        tx_new,
    );

    let order = order_session_clear("s").await;
    let clear = {
        let control = Arc::clone(&control);
        let hub = hub.clone();
        tokio::spawn(async move {
            super::client_commands::clear_conversation_checked(
                &control,
                &hub,
                None,
                "s",
                &|| true,
                None,
            )
            .await
        })
    };
    tokio::time::sleep(Duration::from_millis(40)).await;
    assert!(
        rx.try_recv().is_err(),
        "Clear must wait for widget write order lock"
    );

    // Runtime downgrades 62 -> 61 while Clear waits on the widget write order.
    let (tx_old, _rx_old) = mpsc::unbounded_channel();
    control.install(
        machine_id,
        "epoch-61".into(),
        false,
        WORKFLOWS_PROTOCOL_VERSION,
        tx_old,
    );
    drop(order);

    let err = clear.await.unwrap().unwrap_err();
    assert!(err.contains("protocol 62"), "unexpected error: {err}");
    assert!(
        rx.try_recv().is_err(),
        "Clear must not emit durable ClearEvents after downgrade"
    );
    assert_eq!(
        hub.session_info("s")
            .unwrap()
            .meta
            .agent_session_id
            .as_deref(),
        Some("native-resume-lock")
    );
    let (events, _) = hub.snapshot("s").unwrap();
    assert!(events.iter().any(
        |env| matches!(&env.event, Event::Update { update } if update["title"] == "keep-lock")
    ));
}

/// Clear must fail closed even on protocol 62 when a session carries an
/// unverified non-baseline `cowboy_mcp` override or a corrupt/incomplete
/// durable `matrix_mcp` assignment row.
#[tokio::test]
async fn clear_fails_closed_on_unverified_cowboy_mcp_and_incomplete_matrix_row() {
    use crate::machine_protocol::EXPERIMENT_EXTENSIONS_PROTOCOL_VERSION;
    use crate::runtime_wire::ExperimentExtensionOverrides;
    use crate::store::experiments::{
        CommitProposalInput, CreateProposalInput, DebugPinRequest, EndpointReadiness,
        ExperimentActorKind, ExperimentPolicyFloors, ExperimentSpec, ProposalAction,
        SessionEnrollmentInput,
    };
    use tokio::sync::mpsc;

    let (hub, mut rx) = hub_with(&["s-compact", "s-corrupt"]);
    hub.set_agent_session_id("s-compact", "resume-compact".to_owned());
    hub.set_agent_session_id("s-corrupt", "resume-corrupt".to_owned());
    while rx.try_recv().is_ok() {}
    hub.set_session_experiment_overrides(
        "s-compact",
        ExperimentExtensionOverrides {
            cowboy_mcp_profile: Some("v2_compact".to_owned()),
            ..Default::default()
        },
    );

    let machine_id = hub.session_info("s-compact").unwrap().meta.machine_id;
    let control = crate::machine_control::MachineControl::new(
        crate::service_identity::ServiceIdentity::fixture(),
    );
    let (tx, _rx) = mpsc::unbounded_channel();
    control.install(
        machine_id,
        "epoch-62".into(),
        false,
        EXPERIMENT_EXTENSIONS_PROTOCOL_VERSION,
        tx,
    );

    let compact_err = super::client_commands::clear_conversation_checked(
        &control,
        &hub,
        None,
        "s-compact",
        &|| true,
        None,
    )
    .await
    .unwrap_err();
    assert!(
        compact_err.contains("unverified"),
        "expected unverified shim error, got: {compact_err}"
    );
    assert!(rx.try_recv().is_err());
    assert_eq!(
        hub.session_info("s-compact")
            .unwrap()
            .meta
            .agent_session_id
            .as_deref(),
        Some("resume-compact")
    );

    // Corrupt durable Matrix row (missing mcp_path) must fail closed before Clear.
    let dir = tempfile::tempdir().unwrap();
    let url = format!(
        "sqlite:///{}?mode=rwc",
        dir.path().join("clear.sqlite").display()
    );
    let store = crate::store::Store::connect(&url, dir.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    let owner = "0123456789abcdef0123456789abcdef";
    store
        .insert_user(&crate::store::ProductUser {
            id: owner.into(),
            username: "alice".into(),
            password_algo: "fixture".into(),
            password_hash: "unused".into(),
            created_at_ms: 1,
            updated_at_ms: 1,
            disabled_at_ms: None,
        })
        .await
        .unwrap();
    let spec: ExperimentSpec = serde_json::from_value(serde_json::json!({
        "schema": 1,
        "id": "clear-matrix-exp",
        "name": "Clear Matrix Preflight",
        "layer": "matrix_mcp",
        "seed": "clear-seed",
        "preregistration": {
            "primary_metric": "mcp_calls_per_session",
            "planned_cells": [{ "provider": "codex", "model": "*" }]
        },
        "arms": [
            { "id": "control", "role": "control", "weight_bps": 5000,
              "overrides": { "matrix_mcp": { "surface_id": "legacy_hybrid" } } },
            { "id": "treatment", "role": "treatment", "weight_bps": 5000,
              "overrides": { "matrix_mcp": { "surface_id": "direct_v1" } } }
        ],
        "targeting": { "providers": ["codex"] }
    }))
    .unwrap();
    let floors = ExperimentPolicyFloors {
        enabled: true,
        max_active_experiments: 8,
        hard_min_sessions_per_arm: 5,
        hard_min_days: 1,
        hard_srm_alpha: 0.001,
    };
    let created = store
        .create_experiment(
            owner,
            &spec,
            floors,
            ExperimentActorKind::HumanUi,
            None,
            r#"{"kind":"human"}"#,
            None,
            "clear test",
        )
        .await
        .unwrap();
    let prop = store
        .create_experiment_proposal(&CreateProposalInput {
            proposal_id: "prop-clear-1".into(),
            experiment_id: created.id.clone(),
            owner_user_id: owner.into(),
            expected_revision: created.revision,
            spec_sha256: created.spec_sha256.clone(),
            transition_action: ProposalAction::Start,
            payload_json: "{}".into(),
            proposer_kind: ExperimentActorKind::HumanUi,
            proposer_session_id: None,
            origin_principal_json: r#"{"kind":"human"}"#.into(),
        })
        .await
        .unwrap();
    store
        .commit_experiment_proposal(&CommitProposalInput {
            proposal_id: prop.proposal_id,
            owner_user_id: owner.into(),
            approver_kind: ExperimentActorKind::HumanUi,
            operation_id: "op-clear-1".into(),
            reason: "start".into(),
            floors,
        })
        .await
        .unwrap();
    let mut meta = hub.session_info("s-corrupt").unwrap().meta;
    meta.machine_id = "hawk".into();
    meta.owner_user_id = Some(owner.into());
    meta.owner_username = Some("alice".into());
    let mut readiness = std::collections::BTreeMap::new();
    readiness.insert(
        "matrix_mcp:legacy_hybrid".into(),
        EndpointReadiness::ready(),
    );
    readiness.insert("matrix_mcp:direct_v1".into(), EndpointReadiness::ready());
    let enrolled = store
        .insert_session_with_enrollment(
            &meta,
            Some(&SessionEnrollmentInput {
                enabled: true,
                endpoint_readiness: readiness,
                debug_pin: Some(DebugPinRequest {
                    experiment_id: created.id,
                    arm_id: "treatment".into(),
                }),
                ..Default::default()
            }),
        )
        .await
        .unwrap();
    assert_eq!(enrolled.len(), 1);
    store
        .overwrite_session_experiment_target_json_for_test(
            "s-corrupt",
            r#"{"surface_id":"legacy_hybrid"}"#,
        )
        .await
        .unwrap();

    let corrupt_err = super::client_commands::clear_conversation_checked(
        &control,
        &hub,
        Some(&store),
        "s-corrupt",
        &|| true,
        None,
    )
    .await
    .unwrap_err();
    assert!(
        corrupt_err.contains("invalid_experiment_surface_target"),
        "expected invalid_experiment_surface_target, got: {corrupt_err}"
    );
    assert!(rx.try_recv().is_err());
    assert_eq!(
        hub.session_info("s-corrupt")
            .unwrap()
            .meta
            .agent_session_id
            .as_deref(),
        Some("resume-corrupt")
    );
}
