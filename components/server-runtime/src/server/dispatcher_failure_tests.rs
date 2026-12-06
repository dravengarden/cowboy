use super::*;

#[test]
fn a_permanent_refusal_ends_an_earlier_retried_wait() {
    let hub = Hub::new();
    hub.create_local_session(
        "s".into(),
        "claude-code".into(),
        "/tmp".into(),
        "test".into(),
        crate::core::SessionOrigin::Web,
        false,
    );
    let key = format!(
        "{}s",
        crate::core::settings_keys::SESSION_RESOURCE_WAIT_PREFIX
    );
    let not_ready = format!(
        "{}{}",
        session_maintenance::WAIT_PREFIX,
        session_maintenance::TARGET_WAIT_REASON
    );
    retain_failed_dispatch(
        &hub,
        "s".into(),
        "p".into(),
        vec![],
        Some("c1".into()),
        None,
        None,
        &not_ready,
        false,
    );
    assert!(hub.setting(&key).is_some());
    retain_failed_dispatch(
        &hub,
        "s".into(),
        "p".into(),
        vec![],
        Some("c1".into()),
        None,
        None,
        "Execution target unavailable or identity changed; retained prompt was not delivered",
        false,
    );
    assert!(hub.setting(&key).is_none());
    assert_eq!(hub.session_info("s").unwrap().queue_count, 1);
    // A transient disconnect retries even an automatic prompt: no reconnect
    // edge drains every kind of row on a sleeping session.
    assert!(hub.remove_queued_by_cmid("s", "c1"));
    retain_failed_dispatch(
        &hub,
        "s".into(),
        "p".into(),
        vec![],
        Some("c1".into()),
        None,
        None,
        "Machine is not connected",
        false,
    );
    assert_eq!(
        hub.setting(&key).unwrap()["reason"],
        session_maintenance::MACHINE_CONNECTION_WAIT
    );
    assert!(!hub.explicit_wait("s"));
}

// A child's completion notice that woke a sleeping parent while its Machine
// runtime was still reconnecting must not strand that parent's queue: the
// returned row waits for maintenance, which revives the session once the
// Machine is ready. Pause still holds an automatic row.
#[tokio::test]
async fn an_automatic_notice_returned_by_a_disconnect_is_retried_on_a_sleeping_session() {
    let hub = Hub::new();
    hub.create_local_session(
        "parent".into(),
        "claude-code".into(),
        "/tmp".into(),
        "test".into(),
        crate::core::SessionOrigin::Web,
        false,
    );
    let (tx, mut rx) = tokio::sync::mpsc::channel(8);
    hub.set_dispatch_tx(tx);
    hub.set_status("parent", Status::Exited, None);
    let key = format!(
        "{}parent",
        crate::core::settings_keys::SESSION_RESOURCE_WAIT_PREFIX
    );
    let notice = "session-notice:child:agent-1";
    retain_failed_dispatch(
        &hub,
        "parent".into(),
        "child finished".into(),
        vec![],
        Some(notice.into()),
        None,
        None,
        "runtime is not connected",
        false,
    );
    assert_eq!(hub.session_info("parent").unwrap().queue_count, 1);
    assert!(hub.setting(&key).is_some(), "maintenance owns the retry");
    assert!(!hub.explicit_wait("parent"));
    let meta = hub.session_info("parent").unwrap().meta;
    assert!(session_maintenance::retries_wait(&meta, false, false));
    // An ordinary drain cannot revive the sleeping session...
    hub.clear_in_flight("parent");
    assert!(rx.try_recv().is_err());
    // ...maintenance's connected retry does.
    hub.retry_connected_wait("parent");
    let req = rx.try_recv().expect("maintenance revives the parent");
    assert_eq!(req.cmid.as_deref(), Some(notice));
    assert!(!req.explicit);

    // Returned again while the queue is paused: the wait remains, but
    // maintenance leaves the automatic row alone until Resume.
    retain_failed_dispatch(
        &hub,
        "parent".into(),
        req.text,
        req.content,
        req.cmid,
        req.origin,
        req.initiator,
        "runtime is not connected",
        false,
    );
    hub.set_paused("parent", true);
    let meta = hub.session_info("parent").unwrap().meta;
    assert!(hub.setting(&key).is_some());
    assert!(!session_maintenance::retries_wait(&meta, false, false));
    hub.set_paused("parent", false);
    let meta = hub.session_info("parent").unwrap().meta;
    assert!(session_maintenance::retries_wait(&meta, false, false));
}

#[test]
fn an_explicit_send_keeps_its_intent_across_a_transient_machine_wait() {
    let hub = Hub::new();
    hub.create_local_session(
        "s".into(),
        "claude-code".into(),
        "/tmp".into(),
        "test".into(),
        crate::core::SessionOrigin::Web,
        false,
    );
    let key = format!(
        "{}s",
        crate::core::settings_keys::SESSION_RESOURCE_WAIT_PREFIX
    );
    // A rebooting runtime is a transient wait for an explicit send...
    retain_failed_dispatch(
        &hub,
        "s".into(),
        "p".into(),
        vec![],
        Some("c1".into()),
        None,
        None,
        "Machine is not connected",
        true,
    );
    assert!(hub.setting(&key).is_some());
    assert!(hub.explicit_wait("s"));
    assert_eq!(hub.session_info("s").unwrap().queue_count, 1);
    // ...a resource wait keeps it too...
    let busy = format!(
        "{}{}",
        session_maintenance::WAIT_PREFIX,
        session_maintenance::MACHINE_CONNECTION_WAIT
    );
    hub.end_explicit_intent("s");
    retain_failed_dispatch(
        &hub,
        "s".into(),
        "p".into(),
        vec![],
        Some("c1".into()),
        None,
        None,
        &busy,
        true,
    );
    assert!(hub.explicit_wait("s"));
    // ...and a permanent refusal of that send (taken out again first) ends
    // both the wait and the intent.
    assert!(hub.remove_queued_by_cmid("s", "c1"));
    let refused =
        "Execution target unavailable or identity changed; retained prompt was not delivered";
    retain_failed_dispatch(
        &hub,
        "s".into(),
        "p".into(),
        vec![],
        Some("c1".into()),
        None,
        None,
        refused,
        true,
    );
    assert!(hub.setting(&key).is_none());
    assert!(!hub.explicit_wait("s"));
}

#[tokio::test]
async fn shutdown_returns_a_preflight_owned_prompt_before_writer_drain() {
    let hub = Hub::new();
    hub.create_local_session(
        "s".into(),
        "codex".into(),
        "/tmp".into(),
        "test".into(),
        crate::core::SessionOrigin::Web,
        false,
    );
    let (tx, mut requests) = mpsc::channel(4);
    hub.set_dispatch_tx(tx);
    hub.set_status("s", Status::Running, None);
    hub.submit(
        "s",
        "never delivered".into(),
        vec![],
        Some("original-cmid".into()),
        &crate::prompt_origin::RequestCaller::Person,
    );
    let request = requests.recv().await.unwrap();
    let (shutdown, mut stopping) = watch::channel(false);
    let observed = Arc::new(tokio::sync::Notify::new());
    let started = Arc::clone(&observed);
    let owned_hub = hub.clone();
    let task = tokio::spawn(async move {
        let preparation = async {
            started.notify_one();
            std::future::pending::<Result<(), String>>().await
        };
        let error = dispatch_preflight(&mut stopping, preparation)
            .await
            .unwrap_err();
        retain_failed_dispatch(
            &owned_hub,
            request.session_id.clone(),
            request.text.clone(),
            request.content.clone(),
            request.cmid.clone(),
            None,
            None,
            &error,
            false,
        );
    });
    observed.notified().await;
    shutdown.send(true).unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(1), task)
        .await
        .unwrap()
        .unwrap();
    let Some(Outbound::SyncPatch { value, .. }) = hub.queue_resync("s") else {
        panic!("retained queue missing")
    };
    assert_eq!(value["queue"][0]["text"], "never delivered");
    assert_eq!(value["queue"][0]["cmid"], "original-cmid");
    assert!(!hub.session_has_in_flight_prompt("s"));
}

#[test]
fn failed_remote_dispatch_retains_the_original_prompt() {
    let hub = Hub::new();
    hub.create_local_session(
        "remote-session".to_owned(),
        "codex".to_owned(),
        "/tmp".to_owned(),
        "Remote session".to_owned(),
        crate::core::SessionOrigin::Web,
        false,
    );

    retain_failed_dispatch(
        &hub,
        "remote-session".to_owned(),
        "current status?".to_owned(),
        Vec::new(),
        Some("client-message-1".to_owned()),
        None,
        None,
        "machine is not connected",
        false,
    );

    assert_eq!(hub.session_info("remote-session").unwrap().queue_count, 1);
    let Some(Outbound::SyncPatch { value, .. }) = hub.queue_resync("remote-session") else {
        panic!("queued prompt should be available to reconnecting clients");
    };
    assert_eq!(value["queue"][0]["text"], "current status?");
    assert_eq!(value["queue"][0]["cmid"], "client-message-1");
}

#[test]
fn restore_timeout_hold_does_not_look_like_a_send_failure() {
    let hub = Hub::new();
    hub.create_local_session(
        "restore-session".to_owned(),
        "codex".to_owned(),
        "/tmp".to_owned(),
        "Restore session".to_owned(),
        crate::core::SessionOrigin::Web,
        false,
    );

    retain_failed_dispatch(
        &hub,
        "restore-session".to_owned(),
        "再上传 tempfiles 吧".to_owned(),
        Vec::new(),
        Some("client-message-hold".to_owned()),
        None,
        None,
        crate::provider_behavior::NATIVE_RESTORE_TIMEOUT_HOLD,
        false,
    );

    assert_eq!(hub.session_info("restore-session").unwrap().queue_count, 1);
}

#[test]
fn controller_restart_disconnect_is_transient() {
    assert!(is_transient_machine_disconnect(
        r#"machine "hawk" is not connected"#
    ));
    assert!(is_transient_machine_disconnect(
        r#"machine "hawk" disconnected"#
    ));
    assert!(!is_transient_machine_disconnect(
        "agent subprocess exited mid-session"
    ));
}
