//! Conformance tests for `subagent_definitions`, `subagent_sessions`,
//! `subagent_turns`, and `subagent_notices` across SQLite and PostgreSQL.

use std::collections::HashMap;

use serde_json::json;

use super::*;
use crate::agent_model::{Event, NoticeKind, is_reserved_call_notice_cmid, is_tracked_notice_cmid};
use crate::model::{Envelope, SessionMeta};
use crate::prompt_origin::origin_from_cmid;
use crate::store::{DispatchClaim, NoticeDeliveryState, NoticeEchoEvidence, Store};

async fn open_store(url: &str) -> Store {
    let root = std::env::temp_dir().join(format!("cowboy-subagent-store-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let store = Store::connect(url, root.join("artifacts")).await.unwrap();
    store.migrate().await.unwrap();
    store
}

async fn insert_session(store: &Store, id: &str) {
    let meta: SessionMeta = serde_json::from_value(json!({
        "id": id,
        "provider": "antigravity",
        "machine_id": "hawk",
        "cwd": "/tmp/work",
        "title": "subagent-test",
        "origin": "api",
        "status": "running"
    }))
    .unwrap();
    store.insert_session(&meta).await.unwrap();
}

fn start_req(
    sub_id: &str,
    parent: &str,
    child: &str,
    op: &str,
    machine: &str,
) -> AdmitSubagentStart {
    AdmitSubagentStart {
        subagent_id: sub_id.to_owned(),
        parent_session_id: parent.to_owned(),
        child_session_id: child.to_owned(),
        operation_id: op.to_owned(),
        args_hash: format!("hash-{op}"),
        owner_user_id: "owner-1".to_owned(),
        provider_account_id: String::new(),
        runtime_machine_id: machine.to_owned(),
        target_machine_id: "hawk".to_owned(),
        type_name: "research".to_owned(),
        role: "Inspector\0nul".to_owned(),
        workspace_mode: SubagentWorkspaceMode::Share,
        model: None,
        enable_write_tools: false,
        enable_mcp_tools: false,
        prompt_preview: "Inspect\0repo".to_owned(),
        clear_generation: 0,
        now_ms: 1_000_000,
    }
}

async fn run_definitions_and_clear_tests(store: &Store, suffix: &str) {
    let parent = format!("parent-def-{suffix}");
    insert_session(store, &parent).await;

    for idx in 0..MAX_DEFINED_TYPES_PER_PARENT {
        let outcome = store
            .upsert_subagent_definition(UpsertSubagentDefinition {
                parent_session_id: parent.clone(),
                name: format!("type_{idx}"),
                description: format!("desc {idx}\0nul"),
                system_prompt: format!("prompt {idx}"),
                enable_write_tools: idx % 2 == 0,
                enable_mcp_tools: false,
                now_ms: 1_000 + idx,
            })
            .await
            .unwrap();
        let UpsertSubagentDefinitionOutcome::Saved(rec) = outcome else {
            panic!("expected Saved for idx {idx}");
        };
        assert_eq!(rec.description, format!("desc {idx}nul"));
    }
    // Updating existing name succeeds even at cap.
    let updated = store
        .upsert_subagent_definition(UpsertSubagentDefinition {
            parent_session_id: parent.clone(),
            name: "type_0".to_owned(),
            description: "updated".to_owned(),
            system_prompt: "updated prompt".to_owned(),
            enable_write_tools: false,
            enable_mcp_tools: true,
            now_ms: 2_000,
        })
        .await
        .unwrap();
    assert!(matches!(updated, UpsertSubagentDefinitionOutcome::Saved(_)));
    // 33rd distinct name hits cap.
    let overflow = store
        .upsert_subagent_definition(UpsertSubagentDefinition {
            parent_session_id: parent.clone(),
            name: "type_overflow".to_owned(),
            description: "overflow".to_owned(),
            system_prompt: "overflow".to_owned(),
            enable_write_tools: false,
            enable_mcp_tools: false,
            now_ms: 2_001,
        })
        .await
        .unwrap();
    assert_eq!(overflow, UpsertSubagentDefinitionOutcome::CapacityExceeded);
    assert_eq!(
        store
            .list_subagent_definitions(&parent)
            .await
            .unwrap()
            .len(),
        usize::try_from(MAX_DEFINED_TYPES_PER_PARENT).unwrap()
    );

    // Clear removes definitions and transitions non-killed subagents to stopping.
    let child = format!("child-def-{suffix}");
    let sub_id = format!("sub-def-{suffix}");
    insert_session(store, &child).await;
    store
        .admit_subagent_start(start_req(&sub_id, &parent, &child, "op-clr", "ovh"))
        .await
        .unwrap();
    store
        .clear_conversation(&parent, 1_020_000, None, None, None)
        .await
        .unwrap();
    assert!(
        store
            .list_subagent_definitions(&parent)
            .await
            .unwrap()
            .is_empty()
    );
    let after_clear = store
        .subagent_session(&parent, &sub_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(after_clear.state, SubagentState::Stopping);
}

#[allow(clippy::too_many_lines)]
async fn run_lifecycle_and_notice_tests(store: &Store, suffix: &str) {
    let parent = format!("parent-life-{suffix}");
    let child = format!("child-life-{suffix}");
    let sub_id = format!("sub-{suffix}-1");
    insert_session(store, &parent).await;
    insert_session(store, &child).await;

    let req = start_req(&sub_id, &parent, &child, "op-start-1", "ovh");
    let AdmitSubagentStartOutcome::Admitted(rec) =
        store.admit_subagent_start(req.clone()).await.unwrap()
    else {
        panic!("expected Admitted");
    };
    assert_eq!(rec.role, "Inspectornul");
    assert_eq!(rec.state, SubagentState::Starting);
    assert_eq!(rec.cleanup_state, SubagentCleanupState::Unconfirmed);

    let AdmitSubagentStartOutcome::Replayed(rep) =
        store.admit_subagent_start(req.clone()).await.unwrap()
    else {
        panic!("expected Replayed");
    };
    assert_eq!(rep.subagent_id, sub_id);

    let mut conflict = req.clone();
    conflict.args_hash = "different-hash".to_owned();
    assert_eq!(
        store.admit_subagent_start(conflict).await.unwrap(),
        AdmitSubagentStartOutcome::OperationConflict
    );

    let running = store
        .mark_subagent_running(
            &sub_id,
            1,
            Some("/work/tree-1"),
            Some("cowboy/sub-1"),
            1_000_100,
        )
        .await
        .unwrap()
        .expect("mark running");
    assert_eq!(running.state, SubagentState::Running);
    assert_eq!(running.workspace_path, "/work/tree-1");

    // Stale turn_seq CAS must not clobber.
    assert!(
        store
            .settle_subagent_turn(SettleSubagentTurn {
                subagent_id: sub_id.clone(),
                expected_turn_seq: 99,
                next_session_state: SubagentState::Idle,
                turn_state: SubagentTurnState::Completed,
                report: Some("stale".to_owned()),
                error: None,
                notice_text: Some("stale".to_owned()),
                current_parent_clear_generation: 0,
                now_ms: 1_000_200,
            })
            .await
            .unwrap()
            .is_none()
    );

    let settled = store
        .settle_subagent_turn(SettleSubagentTurn {
            subagent_id: sub_id.clone(),
            expected_turn_seq: 1,
            next_session_state: SubagentState::Idle,
            turn_state: SubagentTurnState::Completed,
            report: Some("Turn 1 done".to_owned()),
            error: None,
            notice_text: Some("[Cowboy] Subagent turn 1 complete".to_owned()),
            current_parent_clear_generation: 0,
            now_ms: 1_000_300,
        })
        .await
        .unwrap()
        .expect("turn 1 settled");
    assert_eq!(settled.state, SubagentState::Idle);
    assert_eq!(settled.last_report.as_deref(), Some("Turn 1 done"));

    let cid1 = completion_id_for_subagent_turn(&sub_id, 1);
    assert_eq!(NoticeKind::from_cmid(&cid1), Some(NoticeKind::Subagent));
    assert!(is_tracked_notice_cmid(&cid1));
    assert!(is_reserved_call_notice_cmid(&cid1));
    assert_eq!(origin_from_cmid(Some(&cid1)).source, "subagent");

    let notice = store
        .subagent_notice(&parent, &cid1)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(notice.state, NoticeDeliveryState::Enqueued);

    let DispatchClaim::Claimed(_) = store
        .begin_call_notice_dispatch(&parent, &cid1, "cmd-sub-1", 1_000_350)
        .await
        .unwrap()
    else {
        panic!("expected Claimed");
    };
    let echo_ev = Envelope {
        session_id: parent.clone(),
        seq: 10,
        cmid: Some(cid1.clone()),
        event: Event::Update {
            update: json!({
                "sessionUpdate": "user_message_chunk",
                "content": { "type": "text", "text": "[Cowboy] Subagent turn 1 complete" }
            }),
        },
    };
    let turn_end = Envelope {
        session_id: parent.clone(),
        seq: 11,
        cmid: None,
        event: Event::TurnEnd {
            stop_reason: "EndTurn".to_owned(),
            usage: None,
        },
    };
    let highwaters = HashMap::from([(parent.clone(), 11u64)]);
    store
        .upsert_event_batch(&[echo_ev, turn_end], &highwaters)
        .await
        .unwrap();
    let after_end = store
        .call_notice_by_parent_completion_id(&parent, &cid1)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(after_end.state, NoticeDeliveryState::Consumed);
    assert_eq!(after_end.echo_seq, Some(10));
    assert_eq!(
        store
            .call_notice_echo_outcome(&parent, &cid1)
            .await
            .unwrap(),
        NoticeEchoEvidence::Echoed {
            echo_seq: 10,
            turn_completed: Some(true),
            superseded_by_user_turn: false,
        }
    );

    // Multi-turn send (Turn 2) + replay + busy refusal + withdrawal by max_turn_seq.
    let turn2_req = AdmitSubagentTurn {
        parent_session_id: parent.clone(),
        subagent_id: sub_id.clone(),
        operation_id: "op-send-2".to_owned(),
        args_hash: "hash-send-2".to_owned(),
        prompt_preview: "Follow up".to_owned(),
        now_ms: 1_000_600,
    };
    let AdmitSubagentTurnOutcome::Admitted { session, turn } =
        store.admit_subagent_turn(turn2_req.clone()).await.unwrap()
    else {
        panic!("expected turn 2 Admitted");
    };
    assert_eq!(session.active_turn_seq, 2);
    assert_eq!(turn.turn_seq, 2);

    assert!(matches!(
        store.admit_subagent_turn(turn2_req).await.unwrap(),
        AdmitSubagentTurnOutcome::Replayed { .. }
    ));
    assert_eq!(
        store
            .admit_subagent_turn(AdmitSubagentTurn {
                parent_session_id: parent.clone(),
                subagent_id: sub_id.clone(),
                operation_id: "op-send-3".to_owned(),
                args_hash: "hash-send-3".to_owned(),
                prompt_preview: "Too early".to_owned(),
                now_ms: 1_000_650,
            })
            .await
            .unwrap(),
        AdmitSubagentTurnOutcome::Busy
    );

    store
        .settle_subagent_turn(SettleSubagentTurn {
            subagent_id: sub_id.clone(),
            expected_turn_seq: 2,
            next_session_state: SubagentState::Idle,
            turn_state: SubagentTurnState::Completed,
            report: Some("Turn 2 done".to_owned()),
            error: None,
            notice_text: Some("[Cowboy] Subagent turn 2 complete".to_owned()),
            current_parent_clear_generation: 0,
            now_ms: 1_000_700,
        })
        .await
        .unwrap()
        .expect("turn 2 settled");
    let cid2 = completion_id_for_subagent_turn(&sub_id, 2);
    assert_eq!(
        store
            .withdraw_subagent_notices_up_to(&parent, &sub_id, 1, "result_read", 1_000_750)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        store
            .subagent_notice(&parent, &cid2)
            .await
            .unwrap()
            .unwrap()
            .state,
        NoticeDeliveryState::Enqueued
    );
    assert_eq!(
        store
            .withdraw_subagent_notices_up_to(&parent, &sub_id, 2, "result_read", 1_000_760)
            .await
            .unwrap(),
        1
    );
    let withdrawn = store
        .subagent_notice(&parent, &cid2)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(withdrawn.state, NoticeDeliveryState::Consumed);
    assert_eq!(withdrawn.reason.as_deref(), Some("result_read"));
}

async fn run_hard_delete_and_caps_tests(store: &Store, suffix: &str) {
    let parent = format!("parent-cap-{suffix}");
    insert_session(store, &parent).await;

    let mut sub_ids = Vec::new();
    let mut child_ids = Vec::new();
    for idx in 0..MAX_ACTIVE_TIER_B_PER_PARENT {
        let sub_id = format!("sub-cap-{suffix}-{idx}");
        let child_id = format!("child-cap-{suffix}-{idx}");
        insert_session(store, &child_id).await;
        let out = store
            .admit_subagent_start(start_req(
                &sub_id,
                &parent,
                &child_id,
                &format!("op-{idx}"),
                &format!("m-{suffix}"),
            ))
            .await
            .unwrap();
        assert!(matches!(out, AdmitSubagentStartOutcome::Admitted(_)));
        sub_ids.push(sub_id);
        child_ids.push(child_id);
    }
    let extra_child = format!("child-cap-{suffix}-extra");
    insert_session(store, &extra_child).await;
    assert_eq!(
        store
            .admit_subagent_start(start_req(
                &format!("sub-cap-{suffix}-extra"),
                &parent,
                &extra_child,
                "op-extra",
                &format!("m-{suffix}"),
            ))
            .await
            .unwrap(),
        AdmitSubagentStartOutcome::ParentActiveLimit
    );

    // Retention hard-delete must NOT purge parent OR child while subagent is unconfirmed.
    let child0 = &child_ids[0];
    store.delete_session(&parent).await.unwrap();
    store.delete_session(child0).await.unwrap();
    let _ = store.purge_deleted(-1).await.unwrap();
    assert!(
        store
            .subagent_session(&parent, &sub_ids[0])
            .await
            .unwrap()
            .is_some()
    );

    // Confirm kill for all 4 children -> now both parent and child0 purge cleanly.
    for sid in &sub_ids {
        store.confirm_subagent_killed(sid, 2_000_000).await.unwrap();
    }
    let purged = store.purge_deleted(-1).await.unwrap();
    assert!(
        purged >= 2,
        "expected parent and child0 purged, got {purged}"
    );
    assert!(
        store
            .subagent_session(&parent, &sub_ids[0])
            .await
            .unwrap()
            .is_none()
    );
}

async fn run_failed_cleanup_tests(store: &Store, suffix: &str) {
    let parent = format!("parent-fail-{suffix}");
    let child = format!("child-fail-{suffix}");
    let sub_id = format!("sub-fail-{suffix}");
    insert_session(store, &parent).await;
    insert_session(store, &child).await;

    let req = start_req(
        &sub_id,
        &parent,
        &child,
        "op-fail-1",
        &format!("mf-{suffix}"),
    );
    let AdmitSubagentStartOutcome::Admitted(_) = store.admit_subagent_start(req).await.unwrap()
    else {
        panic!("expected Admitted for failed-cleanup test");
    };
    store
        .mark_subagent_running(&sub_id, 1, Some("/work/fail"), None, 1_100_000)
        .await
        .unwrap()
        .expect("mark running");
    // Settle turn into Failed (cleanup_state stays unconfirmed).
    store
        .settle_subagent_turn(SettleSubagentTurn {
            subagent_id: sub_id.clone(),
            expected_turn_seq: 1,
            next_session_state: SubagentState::Failed,
            turn_state: SubagentTurnState::Failed,
            report: None,
            error: Some("child crashed".to_owned()),
            notice_text: None,
            current_parent_clear_generation: 0,
            now_ms: 1_100_100,
        })
        .await
        .unwrap()
        .expect("failed turn settled");

    assert!(
        store
            .non_terminal_or_unconfirmed_subagents()
            .await
            .unwrap()
            .iter()
            .any(|r| r.subagent_id == sub_id)
    );
    assert!(
        store
            .active_or_unconfirmed_subagents_for_account("")
            .await
            .unwrap()
            .iter()
            .any(|r| r.subagent_id == sub_id)
    );
    store.delete_session(&parent).await.unwrap();
    store.delete_session(&child).await.unwrap();
    let _ = store.purge_deleted(-1).await.unwrap();
    assert!(
        store
            .subagent_session(&parent, &sub_id)
            .await
            .unwrap()
            .is_some(),
        "unconfirmed failed subagent must block hard-delete"
    );

    // Confirm failed cleanup -> excluded from reconciler/revocation and purgeable.
    store
        .mark_subagent_failed_confirmed(&sub_id, "child crashed", 1_100_200)
        .await
        .unwrap();
    assert!(
        !store
            .non_terminal_or_unconfirmed_subagents()
            .await
            .unwrap()
            .iter()
            .any(|r| r.subagent_id == sub_id)
    );
    assert!(
        !store
            .active_or_unconfirmed_subagents_for_account("")
            .await
            .unwrap()
            .iter()
            .any(|r| r.subagent_id == sub_id)
    );
    let purged = store.purge_deleted(-1).await.unwrap();
    assert!(
        purged >= 2,
        "expected confirmed failed sessions purged, got {purged}"
    );
}

async fn run_conformance(url: &str) {
    let store = open_store(url).await;
    let suffix = uuid::Uuid::new_v4().simple().to_string();
    run_definitions_and_clear_tests(&store, &suffix).await;
    run_lifecycle_and_notice_tests(&store, &suffix).await;
    run_hard_delete_and_caps_tests(&store, &suffix).await;
    run_failed_cleanup_tests(&store, &suffix).await;
}

#[tokio::test]
async fn sqlite_subagents_conformance() {
    Box::pin(run_conformance("sqlite::memory:")).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_subagents_conformance() {
    let url = std::env::var("COWBOY_TEST_POSTGRES_URL")
        .expect("COWBOY_TEST_POSTGRES_URL must be set for postgres tests");
    Box::pin(run_conformance(&url)).await;
}
