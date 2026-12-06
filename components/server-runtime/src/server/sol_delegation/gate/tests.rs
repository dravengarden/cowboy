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
    super::super::seed_legacy_setting(&fixture.state, &parent.id, true).await;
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
    // Hold all four results to prove reservation rather than a serial
    // check then create.
    let call = || reserve(state, &parent, "codex", "codex/sol-6-2-medium");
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
    let slot = reserve(state, &parent, "codex", "codex/sol-6-2-medium")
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
async fn sol_gate_legacy_quota_and_non_codex_or_fresh_paths() {
    let fixture = fixture().await;
    let state = &fixture.state;
    let parent = parent(&fixture).await;
    let fresh = fixture.add("fresh", "claude-code", false).await;
    for (parent, provider, preset) in [
        (&parent, "codex-deepseek", "codex-deepseek/sol"),
        (&parent, "claude-code", "claude-code/sonnet"),
        (&fresh, "codex", "codex/sol-6-2-medium"),
    ] {
        assert!(
            reserve(state, parent, provider, preset)
                .await
                .unwrap()
                .is_none()
        );
    }
    assert!(snapshot(state, OWNER_ID).is_none());
    let missing: ProviderAccountId = "fd376b94-c493-4d27-81da-67a1d154ca17".parse().unwrap();
    let slot = reserve(state, &parent, "codex", "codex/sol-6-2-medium")
        .await
        .unwrap()
        .unwrap();
    let refusal = check_quota(state, &parent, OWNER_ID, &missing)
        .await
        .unwrap_err();
    assert_eq!(refusal["error"], QUOTA);
    assert!(!snapshot(state, OWNER_ID).unwrap().available);
    drop(slot);

    state.hub.retire_sol_delegation_context(&parent.id);
    assert!(
        reserve(state, &parent, "codex", "codex/sol-6-2-medium")
            .await
            .unwrap()
            .is_none()
    );
    assert_eq!(view(state, &parent)["active"], 0);
}

#[tokio::test]
async fn sol_gate_only_surviving_legacy_context_is_gated_until_boundary() {
    use cowboy::sol_delegation_delivery::{self, Claim, DeliveryState};
    let fixture = fixture().await;
    let state = &fixture.state;
    for (id, enabled, delivery, gated) in [
        ("fresh", None, None, false),
        ("legacy-enabled", Some(true), None, true),
        ("legacy-disabled", Some(false), None, false),
        (
            "confirmed-on",
            Some(false),
            Some(DeliveryState {
                delivered: Some(true),
                ..Default::default()
            }),
            true,
        ),
        (
            "confirmed-off",
            Some(false),
            Some(DeliveryState {
                delivered: Some(false),
                ..Default::default()
            }),
            true,
        ),
        (
            "unconfirmed-off",
            Some(false),
            Some(DeliveryState {
                delivered: Some(true),
                claimed: Some(Claim {
                    cmid: "old".into(),
                    target: false,
                    text: "old off".into(),
                }),
                ..Default::default()
            }),
            true,
        ),
        (
            "unconfirmed-on",
            None,
            Some(DeliveryState {
                claimed: Some(Claim {
                    cmid: "old".into(),
                    target: true,
                    text: "old on".into(),
                }),
                ..Default::default()
            }),
            true,
        ),
        (
            "cleared",
            Some(false),
            Some(DeliveryState {
                epoch: 8,
                ..Default::default()
            }),
            false,
        ),
    ] {
        let parent = fixture.add(id, "claude-code", false).await;
        state
            .hub
            .set_config_preference(id, "model".into(), json!("sonnet"))
            .unwrap();
        if let Some(enabled) = enabled {
            super::super::seed_legacy_setting(state, id, enabled).await;
        }
        if let Some(delivery) = delivery {
            state
                .hub
                .load_settings(vec![(sol_delegation_delivery::key(id), json!(delivery))]);
        }
        assert_eq!(
            reserve(state, &parent, "codex", "codex/sol-6-2-medium")
                .await
                .unwrap()
                .is_some(),
            gated,
            "{id}"
        );
        assert_eq!(
            super::super::status(state, &parent).is_some(),
            gated,
            "{id}"
        );
        state.hub.retire_sol_delegation_context(id);
        assert!(
            reserve(state, &parent, "codex", "codex/sol-6-2-medium")
                .await
                .unwrap()
                .is_none(),
            "{id}"
        );
        assert!(super::super::status(state, &parent).is_none(), "{id}");
    }
}
