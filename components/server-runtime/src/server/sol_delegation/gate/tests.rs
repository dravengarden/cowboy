use super::*;
use crate::server::capability_exposure::test_support::{Fixture, OWNER_ID};
use crate::server::peer_notices::{
    self, Wait,
    tests::{fixture, open_watch},
};

pub(super) async fn parent(fixture: &Fixture) -> SessionMeta {
    let parent = fixture.add("planner", "claude-code", false).await;
    fixture
        .state
        .hub
        .set_config_preference(&parent.id, "model".into(), json!("opus"))
        .unwrap();
    super::super::set(&fixture.state, &parent.id, 0, true)
        .await
        .unwrap();
    parent
}

pub(super) async fn child(fixture: &Fixture, id: &str, provider: &str) {
    fixture.add(id, provider, false).await;
    fixture.state.hub.set_setting(
        format!("{DELEGATION_TASK_PREFIX}{id}"),
        json!({"planner":"planner","task_id":id,"preset":format!("{provider}/sol-6-2-medium")}),
    );
}

#[tokio::test]
async fn sol_slots_four_parallel_delegations_reserve_three_and_release_failure() {
    let fixture = fixture().await;
    let state = &fixture.state;
    let parent = parent(&fixture).await;
    // Owner requests bypass quota, not the shared capacity. Hold all four
    // results to prove reservation rather than a serial check then create.
    let call = || reserve(state, &parent, "codex", "codex/sol-6-2-medium", true);
    let (a, b, c, d) = tokio::join!(call(), call(), call(), call());
    let mut slots = Vec::new();
    let mut busy = 0;
    for result in [a, b, c, d] {
        match result {
            Ok(Some(slot)) => slots.push(slot),
            Err(value) => {
                assert_eq!(value["status"], "rejected");
                assert_eq!(value["error"], BUSY);
                busy += 1;
            }
            _ => panic!("gate unexpectedly skipped"),
        }
    }
    assert_eq!(busy, 1);
    assert_eq!(slots.len(), 3);
    assert_eq!(view(state, &parent)["active"], 3);

    // The would-be child failed to create: the operation's RAII slot drops.
    let mut wait = Wait::default();
    wait.set_delegation_reservation(slots.pop());
    wait.set_delegation_reservation(None);
    assert_eq!(view(state, &parent)["active"], 2);
    let fourth = call().await.unwrap().unwrap();
    assert_eq!(view(state, &parent)["active"], 3);
    drop(fourth);
    drop(slots);
    assert_eq!(view(state, &parent)["active"], 0);
}

#[tokio::test]
async fn sol_slots_count_only_owned_delegated_codex_watches_and_transfer_on_registration() {
    let fixture = fixture().await;
    let state = &fixture.state;
    let parent = parent(&fixture).await;
    child(&fixture, "codex-child", "codex").await;
    child(&fixture, "deepseek-child", "codex-deepseek").await;
    fixture.add("plain-child", "codex", false).await;
    child(&fixture, "other-planners-child", "codex").await;
    state.hub.set_setting(
        format!("{DELEGATION_TASK_PREFIX}other-planners-child"),
        json!({"planner":"other","task_id":"another-task"}),
    );
    let _other = open_watch(state, "other-planners-child");
    let _deepseek = open_watch(state, "deepseek-child");
    let _plain = open_watch(state, "plain-child");
    assert_eq!(view(state, &parent)["active"], 0);
    let slot = reserve(state, &parent, "codex", "codex/sol-6-2-medium", true)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(view(state, &parent)["active"], 1);
    let mut wait = Wait::default();
    wait.set_delegation_reservation(Some(slot));
    let watch_slot = peer_notices::admit(
        &state.hub,
        "sessions.create",
        &mut json!({"notify":true,"body":{"initial_prompt":"brief"}}),
        &parent.id,
    )
    .unwrap();
    let receipt = peer_notices::after_create(state, watch_slot, &parent.id,
        json!({"http_status":200,"result":{"session_id":"codex-child","initial_prompt_id":"brief"}}),
        &mut wait).await;
    assert_eq!(receipt["notify"], true);
    // No interval in which the creator is still counted in addition to
    // its watch, even while the async/inline receipt is being completed.
    assert_eq!(view(state, &parent)["active"], 1);
    // A second watch on the same executor doesn't create another executor.
    let _duplicate = open_watch(state, "codex-child");
    assert_eq!(view(state, &parent)["active"], 1);
}

#[tokio::test]
async fn sol_gate_owner_requested_skips_usage_and_non_codex_or_off_paths_never_reserve() {
    let fixture = fixture().await;
    let state = &fixture.state;
    let parent = parent(&fixture).await;
    assert!(
        reserve(
            state,
            &parent,
            "codex-deepseek",
            "codex-deepseek/sol",
            false
        )
        .await
        .unwrap()
        .is_none()
    );
    let missing: ProviderAccountId = "fd376b94-c493-4d27-81da-67a1d154ca17".parse().unwrap();
    let slot = reserve(state, &parent, "codex", "codex/sol-6-2-medium", true)
        .await
        .unwrap()
        .unwrap();
    assert!(
        check_quota(state, &parent, OWNER_ID, &missing, true)
            .await
            .is_ok()
    );
    assert!(snapshot(state, OWNER_ID).is_none());
    drop(slot);
    let slot = reserve(state, &parent, "codex", "codex/sol-6-2-medium", false)
        .await
        .unwrap()
        .unwrap();
    let refusal = check_quota(state, &parent, OWNER_ID, &missing, false)
        .await
        .unwrap_err();
    assert_eq!(refusal["error"], QUOTA);
    assert!(!snapshot(state, OWNER_ID).unwrap().available);
    drop(slot);

    super::super::set(state, &parent.id, 1, false)
        .await
        .unwrap();
    assert!(
        reserve(state, &parent, "codex", "codex/sol-6-2-medium", false)
            .await
            .unwrap()
            .is_none()
    );
    assert_eq!(view(state, &parent)["active"], 0);
}
