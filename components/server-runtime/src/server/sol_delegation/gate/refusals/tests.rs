use super::super::tests::parent;
use super::*;
use crate::server::capability_exposure::test_support::OWNER_ID;
use crate::server::peer_notices::tests::fixture;

#[test]
fn sol_refusals_use_a_rolling_day_not_calendar_days_and_do_not_count_retries() {
    let mut record = Record::default();
    let time = 2 * DAY_MS;
    assert!(record.record("child-1", "prompt", time));
    assert!(!record.record("child-1", "prompt", time + 10));
    assert!(record.active_pause(time + 10).is_none());
    assert!(record.record("child-2", "prompt", time + DAY_MS - 1));
    let paused_until = time + 2 * DAY_MS - 1;
    assert_eq!(record.active_pause(paused_until - 1), Some(paused_until));
    assert_eq!(record.active_pause(paused_until), None);
    let mut spread = Record::default();
    spread.record("one", "prompt", time);
    spread.record("two", "prompt", time + DAY_MS);
    assert_eq!(
        spread.active_pause(time + DAY_MS),
        None,
        "exactly a day apart"
    );
    spread.record("three", "prompt", time + DAY_MS + 1);
    assert_eq!(
        spread.active_pause(time + DAY_MS + 1),
        Some(time + 2 * DAY_MS + 1)
    );
}

#[tokio::test]
async fn sol_refusals_two_flags_are_durable_and_gate_survives_a_controller_restart() {
    let fixture = fixture().await;
    let state = &fixture.state;
    let parent = parent(&fixture).await;
    let now = crate::usage::now_ms();
    let record = |target, at| record_at(state, &parent.id, Some(OWNER_ID), target, "brief", at);
    assert_eq!(record("child-1", now - 60_000).await.unwrap(), None);
    assert_eq!(record("child-1", now - 10_000).await.unwrap(), None);
    let pause = record("child-2", now).await.unwrap();
    assert_eq!(pause, Some(now + DAY_MS));
    assert!(paused(state, &parent));
    let key = key(&parent.id);
    let store = state.store.as_ref().unwrap();
    let persisted = store.get_setting(&key).await.unwrap().unwrap();
    assert_eq!(persisted["refusals"].as_array().unwrap().len(), 2);
    assert_eq!(persisted["paused_until_ms"], now + DAY_MS);
    assert_eq!(record("child-2", now + 1000).await.unwrap(), pause);
    assert_eq!(store.get_setting(&key).await.unwrap().unwrap(), persisted);

    // The same boot path as the real Controller: reconstruct an empty Hub
    // and load the durable settings into it. Nothing depends on gate memory.
    let restarted = crate::server::peer_notices::tests::fixture().await;
    let restored_parent = restarted.add("planner", "claude-code", false).await;
    restarted
        .state
        .hub
        .set_config_preference("planner", "model".into(), json!("opus"))
        .unwrap();
    restarted
        .state
        .hub
        .load_settings(store.load_settings().await.unwrap());
    assert!(paused(&restarted.state, &restored_parent));
    assert_eq!(
        view(&restarted.state, &restored_parent)["paused_until_ms"],
        now + DAY_MS
    );
    let result = reserve(
        &restarted.state,
        &restored_parent,
        "codex",
        "codex/sol-6-2-medium",
    )
    .await;
    assert!(matches!(result, Err(value) if value["error"] == PAUSED));
    assert!(
        reserve(
            &restarted.state,
            &restored_parent,
            "codex-deepseek",
            "codex-deepseek/sol"
        )
        .await
        .unwrap()
        .is_none()
    );
    restarted
        .state
        .hub
        .retire_sol_delegation_context(&restored_parent.id);
    assert!(!paused(&restarted.state, &restored_parent));
    assert!(
        reserve(
            &restarted.state,
            &restored_parent,
            "codex",
            "codex/sol-6-2-medium"
        )
        .await
        .unwrap()
        .is_none()
    );
    assert_eq!(
        record_at(
            &restarted.state,
            &restored_parent.id,
            Some(OWNER_ID),
            "new-child",
            "brief",
            now
        )
        .await
        .unwrap(),
        None
    );
}
