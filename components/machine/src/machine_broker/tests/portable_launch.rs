//! Deterministic roll barriers using the installed portable Provider fixture.
//! No user-systemd or writable cgroup is required: the fake dispatch at the
//! journal boundary stands for the unit which would run after admission.
use super::*;
use crate::machine_plugins::{MachinePluginStore, SystemdWorker};
use crate::machine_protocol::SealedProviderAuth;
use std::cell::Cell;

pub(super) async fn assert_rotation_retries(
    mut args: MachineBrokerArgs,
    session: &StartSession,
    root: &Path,
    seal: impl Fn(u64) -> SealedProviderAuth,
) {
    args.spawn_mode = SpawnMode::SystemdUser;
    args.worker_ready_timeout = Duration::from_secs(2);
    let broker = Broker::new(args);
    let mut session = session.clone();
    session.adopt_only = false;
    broker
        .sessions
        .lock()
        .insert(session.session_id.clone(), session.clone());
    assert_preparation_and_spawn_retry(&broker, &session, &seal).await;
    assert_exhausted_and_nonretryable(&broker, &session, root, &seal).await;
    assert_gate_retry(&broker, &session, &seal).await;
    assert_retry_observes_fences(&broker, &session, root, &seal).await;
}

async fn assert_preparation_and_spawn_retry(
    broker: &Broker,
    session: &StartSession,
    seal: &impl Fn(u64) -> SealedProviderAuth,
) {
    let store = &broker.args.provider_store;
    let previous = store
        .account_worker_exit_current(&session.session_id)
        .unwrap()
        .unwrap();
    assert!(previous.tree_exited);
    let attempts = Cell::new(0);
    let spawns = Cell::new(0);
    let ((), launch) = broker
        .retry_portable_launch(&session.session_id, || async {
            let attempt = attempts.get() + 1;
            attempts.set(attempt);
            let provider = broker.resolve_launch_provider(session).await?.unwrap();
            if attempt == 1 {
                // An updated replica before release-carry preparation.
                store.apply_auth(&seal(5)).await?;
            }
            let carry = account_worker::prepare_carry_async(
                store,
                session,
                provider.portable_auth_evidence.clone(),
            )
            .await;
            if attempt == 1 {
                let error = carry.as_ref().err().expect("stale carry refused");
                assert!(MachinePluginStore::portable_launch_credentials_changed(
                    error
                ));
                assert_eq!(
                    format!("{error:#}"),
                    "portable Provider credentials changed during worker launch preparation"
                );
            }
            let carry = carry?.expect("compatible release carry");
            if attempt == 2 {
                // A second roll after the carry proof, but before the spawn
                // boundary. The old binding must still be the settled one.
                store.apply_auth(&seal(6)).await?;
            }
            let result = store.begin_and_spawn_contained_account_worker(
                session,
                None,
                Some(&carry),
                provider.portable_auth_evidence.as_ref(),
                None,
                |_| {
                    spawns.set(spawns.get() + 1);
                    Ok(())
                },
            );
            if attempt == 2 {
                let error = result.as_ref().unwrap_err();
                assert!(MachinePluginStore::portable_launch_credentials_changed(
                    error
                ));
                assert_eq!(
                    format!("{error:#}"),
                    "portable Provider credentials changed before worker spawn"
                );
                assert_eq!(
                    store
                        .account_worker_exit_current(&session.session_id)?
                        .unwrap(),
                    previous
                );
            }
            result
        })
        .await
        .unwrap();
    assert_eq!(attempts.get(), 3);
    assert_eq!(spawns.get(), 1);
    assert_ne!(previous.launch, launch);
    let receipt = store
        .account_worker_exit_current(&session.session_id)
        .unwrap()
        .unwrap();
    assert_eq!(receipt.launch, launch);
    assert!(!receipt.tree_exited);
    store
        .record_account_worker_exit_current(
            &session.session_id,
            &session.provider_account_id,
            launch,
        )
        .unwrap();
}

async fn stale_spawn(
    broker: &Broker,
    session: &StartSession,
    root: &Path,
    envelope: SealedProviderAuth,
) -> Result<worker_launch::WorkerExit> {
    let provider = broker.resolve_launch_provider(session).await?.unwrap();
    broker.args.provider_store.apply_auth(&envelope).await?;
    // Same binding, concurrent admission: carry preparation succeeds, but
    // the real synchronous spawn path must refuse before invoking Command.
    broker
        .launch_worker_process(
            session,
            Command::new(root.join("missing-worker")),
            Some(&provider),
            None,
            None,
        )
        .await
}

async fn assert_exhausted_and_nonretryable(
    broker: &Broker,
    session: &StartSession,
    root: &Path,
    seal: &impl Fn(u64) -> SealedProviderAuth,
) {
    let store = &broker.args.provider_store;
    let previous = store
        .account_worker_exit_current(&session.session_id)
        .unwrap()
        .unwrap();
    let generation = Cell::new(6);
    let error = broker
        .retry_portable_launch(&session.session_id, || async {
            generation.set(generation.get() + 1);
            stale_spawn(broker, session, root, seal(generation.get())).await
        })
        .await
        .unwrap_err();
    assert_eq!(generation.get(), 9);
    assert_eq!(
        format!("{error:#}"),
        "starting transient worker unit: portable Provider credentials changed before worker spawn"
    );
    assert!(!worker_generation_failure_allows_fallback(&error));
    assert_eq!(
        store
            .account_worker_exit_current(&session.session_id)
            .unwrap()
            .unwrap(),
        previous
    );
    assert_failure_report(broker, session, &error, true);

    let attempts = Cell::new(0);
    let error = broker
        .retry_portable_launch(&session.session_id, || async {
            attempts.set(attempts.get() + 1);
            let provider = broker.resolve_launch_provider(session).await?.unwrap();
            // A genuine process spawn error, not a credential advance: do
            // not repeat it. The synchronous non-start receipt is settled.
            broker
                .launch_worker_process(
                    session,
                    Command::new(root.join("missing-worker")),
                    Some(&provider),
                    None,
                    None,
                )
                .await
        })
        .await
        .unwrap_err();
    assert_eq!(attempts.get(), 1);
    assert!(!MachinePluginStore::portable_launch_credentials_changed(
        &error
    ));
    assert!(
        format!("{error:#}")
            .starts_with("starting transient worker unit: spawning account worker: ")
    );
    assert!(
        store
            .account_worker_exit_current(&session.session_id)
            .unwrap()
            .unwrap()
            .tree_exited
    );
    assert!(broker.direct_worker_pids.lock().is_empty());
    assert!(broker.direct_worker_trees.lock().is_empty());
    assert_failure_report(broker, session, &error, false);
}

fn assert_failure_report(
    broker: &Broker,
    session: &StartSession,
    error: &anyhow::Error,
    rollout: bool,
) {
    let (tx, mut rx) = mpsc::unbounded_channel();
    broker.install_controller(tx);
    while rx.try_recv().is_ok() {}
    let detail = broker.record_launch_failure(&session.session_id, error);
    let command_id = if rollout {
        let id = format!("rollout:{}", session.session_id);
        broker.command_rejected(&session.session_id, id.clone(), detail.clone());
        id
    } else {
        let id = format!("ensure:{}", session.session_id);
        broker.reject_admission_command(&session.session_id, id.clone(), error);
        id
    };
    assert_eq!(detail, format!("{error:#}"));
    assert_eq!(
        broker.startup_failures.lock().get(&session.session_id),
        Some(&detail)
    );
    let frames: Vec<_> = std::iter::from_fn(|| rx.try_recv().ok()).collect();
    assert!(frames.iter().any(|frame| matches!(
        frame,
        Frame::Snapshot { worker }
            if worker.state == WorkerState::Crashed
                && worker.exit_detail.as_ref() == Some(&detail)
    )));
    assert!(frames.iter().any(|frame| matches!(
        frame,
        Frame::CommandAck { command_id: id, accepted: false, reason: Some(reason), .. }
            if id == &command_id && reason == &detail
    )));
}

async fn gated_attempt(
    broker: &Broker,
    session: &StartSession,
    rotate: Option<SealedProviderAuth>,
    settle: bool,
) -> Result<()> {
    let store = &broker.args.provider_store;
    let provider = broker.resolve_launch_provider(session).await?.unwrap();
    let unit = "fixture.service";
    let mut command = Command::new("sh");
    command
        .args([
            "-c",
            "IFS= read -r token && test \"$token\" = \"$COWBOY_ACCOUNT_WORKER_LAUNCH\"",
        ])
        .stdin(std::process::Stdio::piped())
        .kill_on_drop(true);
    let (mut child, launch) = account_worker::spawn_bound(
        &mut command,
        store,
        session,
        None,
        None,
        provider.portable_auth_evidence.as_ref(),
        None,
    )?;
    let launch = launch.unwrap();
    let receipt = store
        .account_worker_exit_current(&session.session_id)?
        .unwrap();
    // Supply a captured-unit receipt without invoking the real systemd user
    // manager. release_gate re-persists it and executes the real token fence.
    store.bind_account_worker_systemd(
        &session.session_id,
        &session.provider_account_id,
        launch,
        SystemdWorker {
            unit: unit.into(),
            boot: receipt.boot.unwrap_or_else(uuid::Uuid::new_v4),
            invocation: uuid::Uuid::new_v4(),
            cgroup: "/fixture/fixture.service".into(),
        },
    )?;
    let refused = rotate.is_some();
    if let Some(envelope) = rotate {
        store.apply_auth(&envelope).await?;
    }
    let gate = systemd_exit::release_gate(
        store,
        &session.session_id,
        unit,
        launch,
        child.stdin.take().unwrap(),
    )
    .await;
    assert_eq!(gate.is_err(), refused);
    if let Err(error) = &gate {
        assert!(MachinePluginStore::portable_launch_credentials_changed(
            error
        ));
    }
    let wait = child.wait().await.context("waiting for fixture child");
    assert_eq!(wait.as_ref().unwrap().success(), !refused);
    // The fixture's only process has exited: emulate finish_launch's exact
    // tree proof, or an unconfirmed settlement, before reporting to startup.
    let settlement = if settle {
        store.record_account_worker_exit_current(
            &session.session_id,
            &session.provider_account_id,
            launch,
        )
    } else {
        Err(anyhow::anyhow!("fixture unit exit unconfirmed"))
    };
    let result = systemd_exit::gate_exit_result(gate, wait, settlement);
    if !refused {
        assert!(result.unwrap().success());
        return Ok(());
    }
    let (tx, rx) = oneshot::channel();
    tx.send(result).unwrap();
    broker.wait_worker_ready(session, rx).await
}

async fn assert_gate_retry(
    broker: &Broker,
    session: &StartSession,
    seal: &impl Fn(u64) -> SealedProviderAuth,
) {
    broker.clear_terminal_exit_state(&session.session_id);
    broker
        .session_states
        .lock()
        .insert(session.session_id.clone(), WorkerState::Starting);
    let attempts = Cell::new(0);
    broker
        .retry_portable_launch(&session.session_id, || async {
            let attempt = attempts.get() + 1;
            attempts.set(attempt);
            gated_attempt(broker, session, (attempt == 1).then(|| seal(10)), true).await
        })
        .await
        .unwrap();
    assert_eq!(attempts.get(), 2);
    assert!(
        broker.pending_commands.lock().is_empty(),
        "a refused pre-runtime gate must not queue Stop"
    );
    assert!(
        broker
            .args
            .provider_store
            .account_worker_exit_current(&session.session_id)
            .unwrap()
            .unwrap()
            .tree_exited
    );

    // An unconfirmed gate settlement must not dispatch a successor. The
    // refusal and cleanup cause stay attached to the failure.
    let attempts = Cell::new(0);
    let error = broker
        .retry_portable_launch(&session.session_id, || async {
            attempts.set(attempts.get() + 1);
            gated_attempt(broker, session, Some(seal(11)), false).await
        })
        .await
        .unwrap_err();
    assert_eq!(attempts.get(), 1);
    assert!(format!("{error:#}").contains("fixture unit exit unconfirmed"));
    assert!(
        format!("{error:#}")
            .ends_with("portable Provider credentials changed before worker launch gate release")
    );
    assert!(!worker_generation_failure_allows_fallback(&error));
    let store = &broker.args.provider_store;
    let receipt = store
        .account_worker_exit_current(&session.session_id)
        .unwrap()
        .unwrap();
    assert!(!receipt.tree_exited);
    store
        .record_account_worker_exit_current(
            &session.session_id,
            &session.provider_account_id,
            receipt.launch,
        )
        .unwrap();
}

async fn assert_retry_observes_fences(
    broker: &Broker,
    session: &StartSession,
    root: &Path,
    seal: &impl Fn(u64) -> SealedProviderAuth,
) {
    for (index, fence) in ["deleted", "reset", "quiesced"].into_iter().enumerate() {
        let attempts = Cell::new(0);
        let error = broker
            .retry_portable_launch(&session.session_id, || async {
                attempts.set(attempts.get() + 1);
                let result = stale_spawn(broker, session, root, seal(12 + index as u64)).await;
                assert!(MachinePluginStore::portable_launch_credentials_changed(
                    result.as_ref().unwrap_err()
                ));
                match fence {
                    "deleted" => {
                        broker
                            .cancelled_sessions
                            .lock()
                            .insert(session.session_id.clone());
                    }
                    "reset" => {
                        broker
                            .resetting_sessions
                            .lock()
                            .insert(session.session_id.clone(), "reset".into());
                    }
                    "quiesced" => {
                        broker
                            .account_quiesced_sessions
                            .lock()
                            .insert(session.session_id.clone());
                    }
                    _ => unreachable!(),
                }
                result
            })
            .await
            .unwrap_err();
        assert_eq!(attempts.get(), 1);
        assert!(format!("{error:#}").contains(fence));
        broker.cancelled_sessions.lock().remove(&session.session_id);
        broker.resetting_sessions.lock().remove(&session.session_id);
        broker
            .account_quiesced_sessions
            .lock()
            .remove(&session.session_id);
    }
}
