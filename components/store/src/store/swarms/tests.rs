//! Conformance tests for Cowboy-hosted Swarm persistence (`swarms`,
//! `swarm_members`, `swarm_read_cursors`, `swarm_messages`, `swarm_tasks`,
//! `swarm_notices`) across SQLite and PostgreSQL.

#![allow(clippy::too_many_lines)]

use std::collections::HashMap;

use serde_json::json;

use super::*;
use crate::agent_model::{Event, NoticeKind, is_reserved_call_notice_cmid, is_tracked_notice_cmid};
use crate::model::{Envelope, SessionMeta};
use crate::prompt_origin::origin_from_cmid;
use crate::store::subagents::{
    AdmitSubagentStart, AdmitSubagentStartOutcome, SubagentWorkspaceMode,
};
use crate::store::{DispatchClaim, NoticeDeliveryState, Store};

async fn open_store(url: &str) -> Store {
    let root = std::env::temp_dir().join(format!("cowboy-swarm-store-{}", uuid::Uuid::new_v4()));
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
        "title": "swarm-test",
        "origin": "api",
        "status": "running"
    }))
    .unwrap();
    store.insert_session(&meta).await.unwrap();
}

fn ensure_req(swarm_id: &str, coord: &str, machine: &str) -> EnsureSwarmRequest {
    EnsureSwarmRequest {
        swarm_id: swarm_id.to_owned(),
        coordinator_session_id: coord.to_owned(),
        owner_user_id: "owner-1".to_owned(),
        provider_account_id: String::new(),
        runtime_machine_id: machine.to_owned(),
        target_machine_id: "hawk".to_owned(),
        title: "Test Swarm".to_owned(),
        clear_generation: 0,
        now_ms: 1_000_000,
    }
}

fn add_req(
    swarm_id: &str,
    coord: &str,
    machine: &str,
    op: &str,
    shards: Vec<SwarmShardSpec>,
    enable_write_tools: bool,
) -> AdmitSwarmAdd {
    AdmitSwarmAdd {
        swarm_id: swarm_id.to_owned(),
        coordinator_session_id: coord.to_owned(),
        owner_user_id: "owner-1".to_owned(),
        provider_account_id: String::new(),
        runtime_machine_id: machine.to_owned(),
        target_machine_id: "hawk".to_owned(),
        operation_id: op.to_owned(),
        args_hash: format!("hash-{op}"),
        spawned_by_id: COORDINATOR_PARTICIPANT_ID.to_owned(),
        spawned_by_name: COORDINATOR_PARTICIPANT_ID.to_owned(),
        depth: 1,
        workspace_mode: SwarmWorkspaceMode::Share,
        model: None,
        enable_write_tools,
        enable_mcp_tools: false,
        forked_from_participant_id: None,
        forked_from_session_id: None,
        forked_before_seq: None,
        fork_mode: None,
        clear_generation: 0,
        ensure_swarm_title: None,
        shards,
        now_ms: 1_000_100,
    }
}

async fn run_notice_kind_and_add_tests(store: &Store, suffix: &str) {
    let cmid = completion_id_for_swarm_wake("swarm-1", "mem-1", 1);
    assert_eq!(NoticeKind::from_cmid(&cmid), Some(NoticeKind::Swarm));
    assert!(is_tracked_notice_cmid(&cmid));
    assert!(is_reserved_call_notice_cmid(&cmid));
    assert_eq!(
        origin_from_cmid(Some(&cmid)),
        crate::prompt_origin::PromptOrigin::cowboy("swarm")
    );

    let coord = format!("coord-add-{suffix}");
    let swarm_id = format!("swarm-add-{suffix}");
    let machine = format!("mach-add-{suffix}");
    insert_session(store, &coord).await;
    let sw = store
        .ensure_active_swarm(ensure_req(&swarm_id, &coord, &machine))
        .await
        .unwrap();
    assert_eq!(sw.swarm_id, swarm_id);
    assert_eq!(sw.state, SwarmState::Active);

    // Multi-shard atomic add with tasks + replay + conflict.
    let s1 = format!("sess-w1-{suffix}");
    let s2 = format!("sess-w2-{suffix}");
    insert_session(store, &s1).await;
    insert_session(store, &s2).await;
    let shards = vec![
        SwarmShardSpec {
            member_id: format!("mem-w1-{suffix}"),
            name: "worker-1".to_owned(),
            session_id: s1.clone(),
            shard_index: 0,
            channel: "main".to_owned(),
            task_title: Some("Task 1".to_owned()),
            task_body: Some("Do part 1".to_owned()),
            task_id: Some(format!("task-1-{suffix}")),
            initial_prompt: Some("Initial prompt 1".to_owned()),
        },
        SwarmShardSpec {
            member_id: format!("mem-w2-{suffix}"),
            name: "worker-2".to_owned(),
            session_id: s2.clone(),
            shard_index: 1,
            channel: "main".to_owned(),
            task_title: Some("Task 2".to_owned()),
            task_body: Some("Do part 2".to_owned()),
            task_id: Some(format!("task-2-{suffix}")),
            initial_prompt: Some("Initial prompt 2".to_owned()),
        },
    ];
    let req = add_req(
        &swarm_id,
        &coord,
        &machine,
        "op-add-1",
        shards.clone(),
        true,
    );
    let AdmitSwarmAddOutcome::Admitted(members) = store.admit_swarm_add(req.clone()).await.unwrap()
    else {
        panic!("expected Admitted");
    };
    assert_eq!(members.len(), 2);
    assert_eq!(members[0].state, SwarmMemberState::Starting);

    // Idempotent replay with same op + args_hash.
    let AdmitSwarmAddOutcome::Replayed(replayed) =
        store.admit_swarm_add(req.clone()).await.unwrap()
    else {
        panic!("expected Replayed");
    };
    assert_eq!(replayed.len(), 2);

    // Operation conflict with different args_hash.
    let mut bad = req.clone();
    bad.args_hash = "different-hash".to_owned();
    assert!(matches!(
        store.admit_swarm_add(bad).await.unwrap(),
        AdmitSwarmAddOutcome::OperationConflict
    ));

    // Name conflict while live.
    let s3 = format!("sess-w3-{suffix}");
    insert_session(store, &s3).await;
    let dup = add_req(
        &swarm_id,
        &coord,
        &machine,
        "op-add-dup",
        vec![SwarmShardSpec {
            member_id: format!("mem-w3-{suffix}"),
            name: "worker-1".to_owned(),
            session_id: s3.clone(),
            shard_index: 0,
            channel: "main".to_owned(),
            task_title: None,
            task_body: None,
            task_id: None,
            initial_prompt: None,
        }],
        false,
    );
    assert!(matches!(
        store.admit_swarm_add(dup).await.unwrap(),
        AdmitSwarmAddOutcome::NameConflict(name) if name == "worker-1"
    ));

    // Conditional start under write_fence: parks write-enabled member to waiting + board brief.
    store
        .set_swarm_write_fence(&coord, true, 1_000_200)
        .await
        .unwrap();
    let parked = store
        .mark_swarm_member_started(
            &members[0].member_id,
            "/tmp/wt1",
            Some("cowboy/swarm/w1"),
            "Initial brief for worker-1",
            1_000_300,
        )
        .await
        .unwrap();
    let StartSwarmMemberOutcome::ParkedWaiting {
        member,
        brief_message,
    } = parked
    else {
        panic!("expected ParkedWaiting under write_fence");
    };
    assert_eq!(member.state, SwarmMemberState::Waiting);
    assert_eq!(member.turn_count, 0);
    assert!(brief_message.body.contains("parked in waiting"));
    // Verify SwarmMemberRecord JSON NEVER leaks internal initial_prompt!
    let member_json = serde_json::to_value(&member).unwrap();
    assert!(
        member_json.get("initial_prompt").is_none(),
        "initial_prompt must never serialize into API JSON"
    );

    // Clear write_fence -> parked worker 1's first wake MUST deliver its full initial_prompt!
    store
        .set_swarm_write_fence(&coord, false, 1_000_400)
        .await
        .unwrap();
    let AdmitSwarmWakeOutcome::Admitted {
        notice: parked_wake,
        ..
    } = store
        .admit_swarm_wake(&swarm_id, &members[0].member_id, 1_000_450)
        .await
        .unwrap()
    else {
        panic!("expected parked worker-1 wake Admitted after unfence");
    };
    assert!(
        parked_wake.notice_text.contains("Initial prompt 1"),
        "parked worker's first wake must deliver its full persisted Turn-1 initial_prompt"
    );

    // Member 2 transitions normally to Working with a Turn-1 notice.
    let started = store
        .mark_swarm_member_started(
            &members[1].member_id,
            "/tmp/wt2",
            Some("cowboy/swarm/w2"),
            "Initial brief for worker-2",
            1_000_500,
        )
        .await
        .unwrap();
    let StartSwarmMemberOutcome::Running {
        member: started_m,
        notice: turn1_notice,
    } = started
    else {
        panic!("expected Running with Turn-1 notice");
    };
    assert_eq!(started_m.state, SwarmMemberState::Working);
    assert_eq!(turn1_notice.target_seq, 0);
    assert!(turn1_notice.notice_text.contains("Initial prompt 2"));

    // Kill member 1 -> name "worker-1" can be reused!
    store
        .mark_swarm_member_stopping(&swarm_id, &members[0].member_id, None, 1_000_600)
        .await
        .unwrap();
    store
        .confirm_swarm_member_killed(&members[0].member_id, 1_000_700)
        .await
        .unwrap();
    let reused = add_req(
        &swarm_id,
        &coord,
        &machine,
        "op-add-reuse",
        vec![SwarmShardSpec {
            member_id: format!("mem-w3-{suffix}"),
            name: "worker-1".to_owned(),
            session_id: s3,
            shard_index: 0,
            channel: "main".to_owned(),
            task_title: None,
            task_body: None,
            task_id: None,
            initial_prompt: None,
        }],
        false,
    );
    let AdmitSwarmAddOutcome::Admitted(reused_members) =
        store.admit_swarm_add(reused).await.unwrap()
    else {
        panic!("expected reused worker-1 Admitted");
    };

    // Read-only depth-1 worker MUST be denied from spawning a writable depth-2 helper!
    let s4 = format!("sess-w4-{suffix}");
    insert_session(store, &s4).await;
    let mut escalate = add_req(
        &swarm_id,
        &coord,
        &machine,
        "op-add-escalate",
        vec![SwarmShardSpec {
            member_id: format!("mem-w4-{suffix}"),
            name: "helper-escalate".to_owned(),
            session_id: s4,
            shard_index: 0,
            channel: "main".to_owned(),
            task_title: None,
            task_body: None,
            task_id: None,
            initial_prompt: None,
        }],
        true,
    );
    escalate.spawned_by_id = reused_members[0].member_id.clone();
    escalate.spawned_by_name = reused_members[0].name.clone();
    escalate.depth = 2;
    assert!(matches!(
        store.admit_swarm_add(escalate).await.unwrap(),
        AdmitSwarmAddOutcome::CallerIneligible
    ));

    // Durable swarm_operations replay, conflict, and receipt lookup.
    store
        .record_swarm_operation(SwarmOperationRecord {
            caller_session_id: coord.clone(),
            operation_id: "op-title-1".to_owned(),
            action: "swarm.title".to_owned(),
            args_hash: "h-title".to_owned(),
            resolved_target_id: Some(swarm_id.clone()),
            result_json: r#"{"ok":true}"#.to_owned(),
            created_at_ms: 1_000_800,
        })
        .await
        .unwrap();
    assert!(matches!(
        store
            .lookup_swarm_operation(&coord, "op-title-1", "swarm.title", "h-title")
            .await
            .unwrap(),
        SwarmOperationLookup::Found(_)
    ));
    assert!(matches!(
        store
            .lookup_swarm_operation(&coord, "op-title-1", "swarm.title", "other-hash")
            .await
            .unwrap(),
        SwarmOperationLookup::Conflict
    ));
    let receipt = store
        .get_swarm_receipt(&coord, "op-title-1")
        .await
        .unwrap()
        .expect("should resolve recorded swarm operation receipt");
    assert_eq!(receipt["action"], "swarm.title");
}

async fn run_board_digest_and_delivery_tests(store: &Store, suffix: &str) {
    let coord = format!("coord-bd-{suffix}");
    let wsess = format!("sess-bd-{suffix}");
    let swarm_id = format!("swarm-bd-{suffix}");
    let machine = format!("mach-bd-{suffix}");
    let mem_id = format!("mem-bd-{suffix}");
    insert_session(store, &coord).await;
    insert_session(store, &wsess).await;
    store
        .ensure_active_swarm(ensure_req(&swarm_id, &coord, &machine))
        .await
        .unwrap();
    let AdmitSwarmAddOutcome::Admitted(_) = store
        .admit_swarm_add(add_req(
            &swarm_id,
            &coord,
            &machine,
            "op-bd-1",
            vec![SwarmShardSpec {
                member_id: mem_id.clone(),
                name: "alpha".to_owned(),
                session_id: wsess.clone(),
                shard_index: 0,
                channel: "main".to_owned(),
                task_title: None,
                task_body: None,
                task_id: None,
                initial_prompt: Some("Turn 1 prompt".to_owned()),
            }],
            false,
        ))
        .await
        .unwrap()
    else {
        panic!("expected Admitted");
    };
    let StartSwarmMemberOutcome::Running {
        notice: turn1_notice,
        ..
    } = store
        .mark_swarm_member_started(&mem_id, "/tmp/wt", None, "brief", 1_000_200)
        .await
        .unwrap()
    else {
        panic!("expected Running with Turn-1 notice");
    };
    // Complete Turn-1 notice via accepted + TurnEnd(end_turn) before settling Turn 1.
    assert!(
        store
            .mark_call_notice_accepted(&wsess, &turn1_notice.completion_id, 1, 1_000_210)
            .await
            .unwrap()
    );
    let t1_done = Envelope {
        session_id: wsess.clone(),
        seq: 2,
        cmid: None,
        event: Event::TurnEnd {
            stop_reason: "EndTurn".to_owned(),
            usage: None,
        },
    };
    store
        .upsert_event_batch(&[t1_done], &HashMap::from([(wsess.clone(), 2u64)]))
        .await
        .unwrap();
    let settled = store
        .settle_swarm_member_turn(&mem_id, 1, None, 1_000_300)
        .await
        .unwrap()
        .expect("should settle turn 1");
    assert!(
        settled.1.is_some(),
        "silent turn without board post must emit a system note"
    );

    // Post 15 messages in `main` targeting alpha.
    let mut first_seq = 0;
    for i in 1..=15 {
        let out = store
            .post_swarm_message(PostSwarmMessage {
                swarm_id: swarm_id.clone(),
                channel: "main".to_owned(),
                sender_participant_id: COORDINATOR_PARTICIPANT_ID.to_owned(),
                sender_name: COORDINATOR_PARTICIPANT_ID.to_owned(),
                sender_kind: SwarmSenderKind::Coordinator,
                body: format!("msg-{i}"),
                mentions: vec!["alpha".to_owned()],
                target_participant_ids: vec![mem_id.clone()],
                screenshot_json: None,
                operation_id: Some(format!("post-{i}")),
                is_non_coordinator_all_mention: false,
                clear_held_target_ids: Vec::new(),
                now_ms: 1_001_000 + i,
            })
            .await
            .unwrap();
        if i == 1 {
            first_seq = out.message.seq;
        }
    }
    // Coordinator posting MUST NOT advance coordinator's own last_read_seq or delivered_seq.
    let coord_cursors = store
        .list_swarm_cursors(&swarm_id, Some(COORDINATOR_PARTICIPANT_ID))
        .await
        .unwrap();
    assert_eq!(coord_cursors[0].last_read_seq, 0);
    assert_eq!(coord_cursors[0].delivered_seq, 0);

    // Worker reading with `since > existing_last_read_seq` MUST NOT advance cursor!
    let skip_read = store
        .read_swarm_messages(
            &swarm_id,
            &mem_id,
            &["main".to_owned()],
            None,
            Some(first_seq + 5),
            10,
            true,
            1_002_000,
        )
        .await
        .unwrap();
    assert!(!skip_read.cursors_advanced);
    let mem_cursors = store
        .list_swarm_cursors(&swarm_id, Some(&mem_id))
        .await
        .unwrap();
    assert_eq!(mem_cursors[0].last_read_seq, 0);

    // Admit wake for alpha: digest must be oldest-first contiguous prefix of <= 12 msgs!
    // Seq 1 is the silent-turn system note, seq 2..=12 are msg-1..=msg-11 (12 total).
    let AdmitSwarmWakeOutcome::Admitted {
        member: m_w1,
        notice,
    } = store
        .admit_swarm_wake(&swarm_id, &mem_id, 1_005_000)
        .await
        .unwrap()
    else {
        panic!("expected wake Admitted");
    };
    assert!(notice.notice_text.contains("msg-1"));
    assert!(notice.notice_text.contains("msg-11"));
    assert!(!notice.notice_text.contains("msg-12"));
    assert_eq!(
        notice.covered_cursors.get("main").copied(),
        Some(first_seq + 10)
    );
    let cmid = notice.completion_id.clone();

    // `accepted` MUST NOT advance `delivered_seq`.
    assert!(
        store
            .mark_call_notice_accepted(&wsess, &cmid, 10, 1_005_100)
            .await
            .unwrap()
    );
    let cursors_after_acc = store
        .list_swarm_cursors(&swarm_id, Some(&mem_id))
        .await
        .unwrap();
    assert_eq!(cursors_after_acc[0].delivered_seq, 0);

    // Cancelled turn (`stop_reason = "cancelled"`) settles notice to `unknown` and MUST NOT advance `delivered_seq`!
    let cancel_ev = Envelope {
        session_id: wsess.clone(),
        seq: 11,
        cmid: None,
        event: Event::TurnEnd {
            stop_reason: "cancelled".to_owned(),
            usage: None,
        },
    };
    let hw1 = HashMap::from([(wsess.clone(), 11u64)]);
    store.upsert_event_batch(&[cancel_ev], &hw1).await.unwrap();
    let n_after_cancel = store
        .call_notice_by_parent_completion_id(&wsess, &cmid)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(n_after_cancel.state, NoticeDeliveryState::Unknown);
    let cursors_after_cancel = store
        .list_swarm_cursors(&swarm_id, Some(&mem_id))
        .await
        .unwrap();
    assert_eq!(cursors_after_cancel[0].delivered_seq, 0);

    // Settle member back to waiting and re-wake; now verify `withdraw` does not advance `delivered_seq`,
    // and `turn_completed` DOES advance `delivered_seq` strictly to `covered_cursors`.
    store
        .settle_swarm_member_turn(&mem_id, m_w1.active_turn_seq, None, 1_005_300)
        .await
        .unwrap();
    let AdmitSwarmWakeOutcome::Admitted { notice: n2, .. } = store
        .admit_swarm_wake(&swarm_id, &mem_id, 1_010_000)
        .await
        .unwrap()
    else {
        panic!("expected second wake Admitted");
    };
    // Withdraw unstamped notice -> must NOT advance delivered_seq.
    assert!(
        store
            .withdraw_unstamped_swarm_notice(
                &wsess,
                &n2.completion_id,
                "test_withdraw",
                true,
                1_010_050,
            )
            .await
            .unwrap()
    );
    let cursors_after_wd = store
        .list_swarm_cursors(&swarm_id, Some(&mem_id))
        .await
        .unwrap();
    assert_eq!(cursors_after_wd[0].delivered_seq, 0);

    // Third wake -> accepted -> TurnEnd(end_turn) -> consumed(turn_completed) -> advances delivered_seq!
    let AdmitSwarmWakeOutcome::Admitted { notice: n3, .. } = store
        .admit_swarm_wake(&swarm_id, &mem_id, 1_015_000)
        .await
        .unwrap()
    else {
        panic!("expected third wake Admitted");
    };
    assert!(matches!(
        store
            .begin_call_notice_dispatch(&wsess, &n3.completion_id, "cmd-3", 1_015_010)
            .await
            .unwrap(),
        DispatchClaim::Claimed(_)
    ));
    let echo_ev = Envelope {
        session_id: wsess.clone(),
        seq: 20,
        cmid: Some(n3.completion_id.clone()),
        event: Event::Update {
            update: json!({
                "sessionUpdate": "user_message_chunk",
                "content": {"type": "text", "text": n3.notice_text}
            }),
        },
    };
    let done_ev = Envelope {
        session_id: wsess.clone(),
        seq: 21,
        cmid: None,
        event: Event::TurnEnd {
            stop_reason: "EndTurn".to_owned(),
            usage: None,
        },
    };
    let hw2 = HashMap::from([(wsess.clone(), 21u64)]);
    store
        .upsert_event_batch(&[echo_ev, done_ev], &hw2)
        .await
        .unwrap();
    let n3_row = store
        .call_notice_by_parent_completion_id(&wsess, &n3.completion_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(n3_row.state, NoticeDeliveryState::Consumed);
    assert_eq!(n3_row.reason.as_deref(), Some("turn_completed"));
    let cursors_after_done = store
        .list_swarm_cursors(&swarm_id, Some(&mem_id))
        .await
        .unwrap();
    assert_eq!(cursors_after_done[0].delivered_seq, first_seq + 10);

    // Reading from default cursor advances `last_read_seq` contiguously (and UPSERTs even a new channel).
    // Expect silent-turn note (seq 1) + 15 posted messages + 1 silent-turn note after turn 2 = 17 total.
    let read_out = store
        .read_swarm_messages(
            &swarm_id,
            &mem_id,
            &["main".to_owned(), "design".to_owned()],
            None,
            None,
            50,
            true,
            1_016_000,
        )
        .await
        .unwrap();
    assert!(read_out.cursors_advanced);
    assert_eq!(read_out.messages.len(), 17);
    let cursors_after_read = store
        .list_swarm_cursors(&swarm_id, Some(&mem_id))
        .await
        .unwrap();
    assert_eq!(cursors_after_read.len(), 2);
    assert!(cursors_after_read.iter().any(|c| c.channel == "design"));
    let main_c = cursors_after_read
        .iter()
        .find(|c| c.channel == "main")
        .unwrap();
    assert_eq!(main_c.last_read_seq, first_seq + 15);

    // Tail read returns the NEWEST `limit` messages in chronological order without advancing cursors.
    let tail_out = store
        .read_swarm_messages_tail(&swarm_id, Some("main"), 5)
        .await
        .unwrap();
    assert!(!tail_out.cursors_advanced);
    assert_eq!(tail_out.messages.len(), 5);
    assert_eq!(tail_out.messages.last().unwrap().seq, first_seq + 15);
    assert!(tail_out.messages.windows(2).all(|w| w[0].seq < w[1].seq));

    // Multi-channel coordinator notice withdrawal: catch coordinator up on prior
    // #main history first so the admitted coordinator notice genuinely covers BOTH
    // #main and #design in a single 10-message digest window.
    store
        .read_swarm_messages(
            &swarm_id,
            COORDINATOR_PARTICIPANT_ID,
            &[],
            None,
            None,
            50,
            true,
            1_016_500,
        )
        .await
        .unwrap();
    store
        .post_swarm_message(PostSwarmMessage {
            swarm_id: swarm_id.clone(),
            channel: "main".to_owned(),
            sender_participant_id: mem_id.clone(),
            sender_name: "alpha".to_owned(),
            sender_kind: SwarmSenderKind::Worker,
            body: "@coordinator update on main".to_owned(),
            mentions: vec![COORDINATOR_PARTICIPANT_ID.to_owned()],
            target_participant_ids: vec![COORDINATOR_PARTICIPANT_ID.to_owned()],
            screenshot_json: None,
            operation_id: Some("post-coord-main".to_owned()),
            is_non_coordinator_all_mention: false,
            clear_held_target_ids: Vec::new(),
            now_ms: 1_017_000,
        })
        .await
        .unwrap();
    store
        .post_swarm_message(PostSwarmMessage {
            swarm_id: swarm_id.clone(),
            channel: "design".to_owned(),
            sender_participant_id: mem_id.clone(),
            sender_name: "alpha".to_owned(),
            sender_kind: SwarmSenderKind::Worker,
            body: "@coordinator update on design".to_owned(),
            mentions: vec![COORDINATOR_PARTICIPANT_ID.to_owned()],
            target_participant_ids: vec![COORDINATOR_PARTICIPANT_ID.to_owned()],
            screenshot_json: None,
            operation_id: Some("post-coord-design".to_owned()),
            is_non_coordinator_all_mention: false,
            clear_held_target_ids: Vec::new(),
            now_ms: 1_017_100,
        })
        .await
        .unwrap();
    let AdmitCoordinatorWakeOutcome::Admitted {
        notice: coord_notice,
    } = store
        .admit_coordinator_wake(&swarm_id, 1_020_000)
        .await
        .unwrap()
    else {
        panic!("expected coordinator wake Admitted across main + design");
    };
    assert!(
        coord_notice.covered_cursors.contains_key("main")
            && coord_notice.covered_cursors.contains_key("design"),
        "expected coordinator notice to cover both main and design, got {:?}",
        coord_notice.covered_cursors
    );
    // Read ONLY #main: notice covers #design too, so it must stay `enqueued`!
    store
        .read_swarm_messages(
            &swarm_id,
            COORDINATOR_PARTICIPANT_ID,
            &[],
            Some("main"),
            None,
            50,
            true,
            1_020_100,
        )
        .await
        .unwrap();
    let still_enqueued = store
        .swarm_notice(&coord, &coord_notice.completion_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        still_enqueued.state,
        NoticeDeliveryState::Enqueued,
        "partial single-channel read must NOT withdraw multi-channel coordinator notice"
    );
    // Now read #design too -> ALL covered channels are read -> notice is withdrawn!
    store
        .read_swarm_messages(
            &swarm_id,
            COORDINATOR_PARTICIPANT_ID,
            &[],
            Some("design"),
            None,
            50,
            true,
            1_020_200,
        )
        .await
        .unwrap();
    let withdrawn = store
        .swarm_notice(&coord, &coord_notice.completion_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(withdrawn.state, NoticeDeliveryState::Consumed);
    assert_eq!(withdrawn.reason.as_deref(), Some("already_read"));

    // In-doubt Unknown notices (`turn_unconfirmed`, `worker_stopped`, `dispatch_unconfirmed`)
    // MUST still count as active notices (blocking overlapping wake N+1) until resolved
    // to a final state (`consumed` or `dispatch_abandoned`).
    let m_cur = store.swarm_member_by_id(&mem_id).await.unwrap().unwrap();
    if m_cur.state == SwarmMemberState::Working {
        store
            .settle_swarm_member_turn(&mem_id, m_cur.active_turn_seq, Some("done"), 1_020_500)
            .await
            .unwrap();
    }
    store
        .post_swarm_message(PostSwarmMessage {
            swarm_id: swarm_id.clone(),
            channel: "main".to_owned(),
            sender_participant_id: COORDINATOR_PARTICIPANT_ID.to_owned(),
            sender_name: "coordinator".to_owned(),
            sender_kind: SwarmSenderKind::Coordinator,
            body: "@alpha in-doubt notice test 1".to_owned(),
            mentions: vec![mem_id.clone()],
            target_participant_ids: vec![mem_id.clone()],
            screenshot_json: None,
            operation_id: Some("post-indoubt-1".to_owned()),
            is_non_coordinator_all_mention: false,
            clear_held_target_ids: Vec::new(),
            now_ms: 1_021_000,
        })
        .await
        .unwrap();
    let AdmitSwarmWakeOutcome::Admitted {
        member: working_m,
        notice: indoubt_notice,
    } = store
        .admit_swarm_wake(&swarm_id, &mem_id, 1_025_000)
        .await
        .unwrap()
    else {
        panic!("expected wake Admitted for in-doubt test");
    };
    store
        .mark_call_notice_unknown(
            &working_m.session_id,
            &indoubt_notice.completion_id,
            "turn_unconfirmed",
            None,
            1_025_100,
        )
        .await
        .unwrap();
    // Simulate a settle while notice is still in-doubt: active_swarm_notice_for_participant
    // still returns it, and admit_swarm_wake refuses overlapping wake N+1!
    assert!(
        store
            .active_swarm_notice_for_participant(&swarm_id, &mem_id)
            .await
            .unwrap()
            .is_some(),
        "turn_unconfirmed must still count as active notice"
    );
    store
        .settle_swarm_member_turn(&mem_id, working_m.active_turn_seq, Some("ok"), 1_025_200)
        .await
        .unwrap();
    assert!(
        matches!(
            store
                .admit_swarm_wake(&swarm_id, &mem_id, 1_030_000)
                .await
                .unwrap(),
            AdmitSwarmWakeOutcome::ActiveNoticeInFlight
        ),
        "in-doubt turn_unconfirmed notice must block overlapping wake N+1"
    );
    // Finalizing the stuck notice to `dispatch_abandoned` releases the block!
    assert!(
        store
            .release_stuck_swarm_notice(
                &swarm_id,
                &indoubt_notice.completion_id,
                false,
                "dispatch_abandoned",
                1_030_100,
            )
            .await
            .unwrap()
    );
    assert!(
        store
            .active_swarm_notice_for_participant(&swarm_id, &mem_id)
            .await
            .unwrap()
            .is_none(),
        "final dispatch_abandoned notice must no longer count as active"
    );
    assert!(matches!(
        store
            .admit_swarm_wake(&swarm_id, &mem_id, 1_035_000)
            .await
            .unwrap(),
        AdmitSwarmWakeOutcome::Admitted { .. }
    ));
}

async fn run_tasks_caps_retention_and_clear_tests(store: &Store, suffix: &str) {
    let coord = format!("coord-cap-{suffix}");
    let swarm_id = format!("swarm-cap-{suffix}");
    let machine = format!("mach-cap-{suffix}");
    insert_session(store, &coord).await;
    store
        .ensure_active_swarm(ensure_req(&swarm_id, &coord, &machine))
        .await
        .unwrap();

    // Unified Stage 2 + Stage 3 runtime-Machine active cap (= 8):
    // Admit 4 active Stage 2 subagents + 4 active Stage 3 swarm workers on the same machine.
    for i in 0..4 {
        let child = format!("sub-child-{i}-{suffix}");
        insert_session(store, &child).await;
        let out = store
            .admit_subagent_start(AdmitSubagentStart {
                subagent_id: format!("sub-{i}-{suffix}"),
                parent_session_id: coord.clone(),
                child_session_id: child,
                operation_id: format!("sub-op-{i}-{suffix}"),
                args_hash: format!("h-{i}"),
                owner_user_id: "owner-1".to_owned(),
                provider_account_id: String::new(),
                runtime_machine_id: machine.clone(),
                target_machine_id: "hawk".to_owned(),
                type_name: "research".to_owned(),
                role: "role".to_owned(),
                workspace_mode: SubagentWorkspaceMode::Share,
                model: None,
                enable_write_tools: false,
                enable_mcp_tools: false,
                prompt_preview: "p".to_owned(),
                clear_generation: 0,
                now_ms: 2_000_000 + i,
            })
            .await
            .unwrap();
        assert!(matches!(out, AdmitSubagentStartOutcome::Admitted(_)));
    }

    let mut swarm_shards = Vec::new();
    for i in 0..4 {
        let sess = format!("sw-sess-{i}-{suffix}");
        insert_session(store, &sess).await;
        swarm_shards.push(SwarmShardSpec {
            member_id: format!("sw-mem-{i}-{suffix}"),
            name: format!("w-{i}"),
            session_id: sess,
            shard_index: i,
            channel: "main".to_owned(),
            task_title: Some(format!("T{i}")),
            task_body: Some("work".to_owned()),
            task_id: Some(format!("t-{i}-{suffix}")),
            initial_prompt: None,
        });
    }
    let AdmitSwarmAddOutcome::Admitted(members) = store
        .admit_swarm_add(add_req(
            &swarm_id,
            &coord,
            &machine,
            "op-cap-4",
            swarm_shards,
            false,
        ))
        .await
        .unwrap()
    else {
        panic!("expected 4 swarm workers Admitted (total 8 active on machine)");
    };

    // 9th active child (either Swarm or Subagent) MUST hit MachineActiveLimit!
    let extra_sw_sess = format!("sw-extra-{suffix}");
    insert_session(store, &extra_sw_sess).await;
    assert!(matches!(
        store
            .admit_swarm_add(add_req(
                &swarm_id,
                &coord,
                &machine,
                "op-cap-extra",
                vec![SwarmShardSpec {
                    member_id: format!("sw-mem-extra-{suffix}"),
                    name: "w-extra".to_owned(),
                    session_id: extra_sw_sess,
                    shard_index: 0,
                    channel: "main".to_owned(),
                    task_title: None,
                    task_body: None,
                    task_id: None,
                    initial_prompt: None,
                }],
                false,
            ))
            .await
            .unwrap(),
        AdmitSwarmAddOutcome::MachineActiveLimit
    ));

    let extra_sub_parent = format!("coord-cap-p2-{suffix}");
    let extra_sub_child = format!("sub-extra-{suffix}");
    insert_session(store, &extra_sub_parent).await;
    insert_session(store, &extra_sub_child).await;
    assert!(matches!(
        store
            .admit_subagent_start(AdmitSubagentStart {
                subagent_id: format!("sub-extra-{suffix}"),
                parent_session_id: extra_sub_parent,
                child_session_id: extra_sub_child,
                operation_id: format!("sub-extra-op-{suffix}"),
                args_hash: "hx".to_owned(),
                owner_user_id: "owner-1".to_owned(),
                provider_account_id: String::new(),
                runtime_machine_id: machine.clone(),
                target_machine_id: "hawk".to_owned(),
                type_name: "research".to_owned(),
                role: "role".to_owned(),
                workspace_mode: SubagentWorkspaceMode::Share,
                model: None,
                enable_write_tools: false,
                enable_mcp_tools: false,
                prompt_preview: "p".to_owned(),
                clear_generation: 0,
                now_ms: 2_000_100,
            })
            .await
            .unwrap(),
        AdmitSubagentStartOutcome::MachineActiveLimit
    ));

    // Plan creates pending tasks (one private, one main) -> worker subscribed only to `main`
    // MUST NOT claim the private channel task, and DOES claim the `main` task -> stopping requeues it.
    let private_task_id = format!("t-priv-{suffix}");
    let pending_task_id = format!("t-pending-{suffix}");
    store
        .set_swarm_plan(
            &swarm_id,
            r#"{"goal":"verify tasks"}"#,
            &[
                (
                    private_task_id.clone(),
                    "secret-ch".to_owned(),
                    "Private task".to_owned(),
                    "Restricted work".to_owned(),
                ),
                (
                    pending_task_id.clone(),
                    "main".to_owned(),
                    "Pending task".to_owned(),
                    "Do pending work".to_owned(),
                ),
            ],
            2_000_900,
        )
        .await
        .unwrap()
        .expect("set_swarm_plan should succeed");
    assert!(matches!(
        store
            .claim_next_swarm_task(
                &swarm_id,
                &members[0].member_id,
                &members[0].name,
                &["main".to_owned()],
                Some("secret-ch"),
                None,
                2_000_950,
            )
            .await
            .unwrap(),
        ClaimSwarmTaskOutcome::NoTask
    ));
    let ClaimSwarmTaskOutcome::Claimed(claimed) = store
        .claim_next_swarm_task(
            &swarm_id,
            &members[0].member_id,
            &members[0].name,
            &["main".to_owned()],
            None,
            Some((&members[0].session_id, "op-claim-1", "h-claim-1")),
            2_001_000,
        )
        .await
        .unwrap()
    else {
        panic!("should claim pending task in visible channel");
    };
    assert_eq!(claimed.task_id, pending_task_id);
    assert_eq!(claimed.status, SwarmTaskStatus::InProgress);
    assert_eq!(
        claimed.claimed_by_id.as_deref(),
        Some(members[0].member_id.as_str())
    );
    // Atomic replay with same operation_id + args_hash returns the exact same task!
    let ClaimSwarmTaskOutcome::Replayed(Some(replayed_claim)) = store
        .claim_next_swarm_task(
            &swarm_id,
            &members[0].member_id,
            &members[0].name,
            &["main".to_owned()],
            None,
            Some((&members[0].session_id, "op-claim-1", "h-claim-1")),
            2_001_010,
        )
        .await
        .unwrap()
    else {
        panic!("replaying claim with same operation_id must return Replayed");
    };
    assert_eq!(replayed_claim.task_id, pending_task_id);
    assert!(matches!(
        store
            .claim_next_swarm_task(
                &swarm_id,
                &members[0].member_id,
                &members[0].name,
                &["main".to_owned()],
                None,
                Some((&members[0].session_id, "op-claim-1", "h-claim-other")),
                2_001_020,
            )
            .await
            .unwrap(),
        ClaimSwarmTaskOutcome::Conflict
    ));
    store
        .mark_swarm_member_stopping(&swarm_id, &members[0].member_id, None, 2_001_100)
        .await
        .unwrap();
    let tasks = store.list_swarm_tasks(&swarm_id).await.unwrap();
    let requeued = tasks.iter().find(|t| t.task_id == claimed.task_id).unwrap();
    assert_eq!(requeued.status, SwarmTaskStatus::Pending);
    assert!(requeued.claimed_by_id.is_none());

    // Transcript clear bumps swarm clear_generation and blocks stale-epoch admit_swarm_add!
    store.clear_events(&coord, 2_001_150).await.unwrap();
    let sw_after_clear = store.swarm_by_id(&swarm_id).await.unwrap().unwrap();
    assert_eq!(sw_after_clear.clear_generation, 1);
    let stale_sess = format!("sw-stale-{suffix}");
    insert_session(store, &stale_sess).await;
    assert!(matches!(
        store
            .admit_swarm_add(add_req(
                &swarm_id,
                &coord,
                &machine,
                "op-stale-clear",
                vec![SwarmShardSpec {
                    member_id: format!("sw-mem-stale-{suffix}"),
                    name: "w-stale".to_owned(),
                    session_id: stale_sess,
                    shard_index: 0,
                    channel: "main".to_owned(),
                    task_title: None,
                    task_body: None,
                    task_id: None,
                    initial_prompt: None,
                }],
                false,
            ))
            .await
            .unwrap(),
        AdmitSwarmAddOutcome::ClearGenerationMismatch
    ));

    // Retention hard-delete guard: soft-deleted member session stays protected even after
    // confirmed killed while the swarm is still non-closed; it becomes purgeable ONLY once
    // all members are confirmed killed/failed AND the swarm transitions to `closed`.
    store
        .soft_delete_swarm_member_session(&members[0].session_id, 2_001_180)
        .await
        .unwrap();
    assert_eq!(
        store.purge_deleted(-1).await.unwrap(),
        0,
        "unconfirmed swarm member session must block hard-delete"
    );
    store
        .confirm_swarm_member_killed(&members[0].member_id, 2_001_200)
        .await
        .unwrap();
    assert_eq!(
        store.purge_deleted(-1).await.unwrap(),
        0,
        "confirmed killed member session must STILL be protected while swarm is non-closed"
    );
    for m in &members[1..] {
        store
            .confirm_swarm_member_killed(&m.member_id, 2_001_210)
            .await
            .unwrap();
    }
    assert!(
        store
            .try_mark_swarm_closed(&swarm_id, 2_001_220)
            .await
            .unwrap(),
        "swarm should transition to closed once all members are confirmed killed"
    );
    let purged = store.purge_deleted(-1).await.unwrap();
    assert!(
        purged >= 1,
        "confirmed killed swarm member session must be purgeable after swarm is closed"
    );
    let m0 = store
        .swarm_member_by_id(&members[0].member_id)
        .await
        .unwrap()
        .expect("killed member roster row remains for audit until swarm row is purged");
    assert_eq!(m0.state, SwarmMemberState::Killed);
    assert_eq!(m0.cleanup_state, SwarmCleanupState::Confirmed);
}

async fn run_conformance(url: &str) {
    let store = open_store(url).await;
    let suffix = uuid::Uuid::new_v4().simple().to_string();
    run_notice_kind_and_add_tests(&store, &suffix).await;
    run_board_digest_and_delivery_tests(&store, &suffix).await;
    run_tasks_caps_retention_and_clear_tests(&store, &suffix).await;
}

#[tokio::test]
async fn sqlite_swarms_conformance() {
    Box::pin(run_conformance("sqlite::memory:")).await;
}

#[tokio::test]
#[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
async fn postgres_swarms_conformance() {
    let url = std::env::var("COWBOY_TEST_POSTGRES_URL")
        .expect("COWBOY_TEST_POSTGRES_URL must be set for postgres tests");
    Box::pin(run_conformance(&url)).await;
}
