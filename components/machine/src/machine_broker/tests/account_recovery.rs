use super::*;
use crate::cgroup::Containment;
use crate::machine_plugins::{MachinePluginStore, SystemdWorker};
use tokio::io::AsyncWriteExt as _;

struct ReleaseCarryFixture {
    _root: tempfile::TempDir,
    broker: Arc<Broker>,
    previous: StartSession,
    incoming: StartSession,
    launch: uuid::Uuid,
}

fn release_carry_fixture(spawn_mode: SpawnMode) -> ReleaseCarryFixture {
    let root = tempfile::tempdir().unwrap();
    let store = Arc::new(MachinePluginStore::new_for_account_fence_test(root.path()));
    let (previous, incoming) = store.antigravity_release_carry_fixture("sess-dormant");
    let launch = store.begin_bound_account_worker(&previous).unwrap();
    assert!(!incoming.adopt_only);
    assert!(
        !store
            .account_worker_binding_admits(&incoming, false)
            .unwrap(),
        "the old launch is still journaled as live"
    );
    assert!(
        store
            .account_worker_binding_admits(&incoming, true)
            .unwrap(),
        "the signed release carry is otherwise compatible"
    );
    let broker = Arc::new(Broker::new(MachineBrokerArgs {
        socket: root.path().join("broker.sock"),
        worker_command: PathBuf::from("/bin/false"),
        desired_generation: "gen-1".into(),
        spawn_mode,
        worker_environment: BTreeMap::new(),
        provider_store: store,
        worktree_root: root.path().join("worktrees").into(),
        configured_workspaces: None,
        worker_ready_timeout: Duration::from_millis(10),
        call_context_root: None,
        memory_relay: None,
        host_ipv4_only_egress: None,
    }));
    ReleaseCarryFixture {
        _root: root,
        broker,
        previous,
        incoming,
        launch,
    }
}

async fn ensure_binding_admitted(broker: &Broker, session: &StartSession) -> bool {
    // This is the real EnsureSession admission gate, before it declares the
    // session or spawns a worker. No Provider process is needed for the test.
    let lifecycle = broker.session_lifecycle_gate(&session.session_id);
    let _guard = lifecycle.lock().await;
    broker
        .admit_ensure_account_binding(session, false, None)
        .await
}

#[tokio::test]
async fn dormant_named_ensure_reconciles_boot_exit_before_release_carry() {
    for mode in [SpawnMode::Direct, SpawnMode::SystemdUser] {
        let fixture = release_carry_fixture(mode);
        let broker = &fixture.broker;
        let incoming = &fixture.incoming;
        let id = &incoming.session_id;
        let store = &broker.args.provider_store;
        let current_boot = store
            .account_worker_exit_current(id)
            .unwrap()
            .unwrap()
            .boot
            .unwrap();
        if mode == SpawnMode::SystemdUser {
            let unit = format!("{}.service", worker_unit_name(&broker.args.socket, id));
            store
                .bind_account_worker_systemd(
                    id,
                    &fixture.previous.provider_account_id,
                    fixture.launch,
                    SystemdWorker {
                        cgroup: format!("/user.slice/{unit}"),
                        unit,
                        invocation: uuid::Uuid::new_v4(),
                        boot: current_boot,
                    },
                )
                .unwrap();
        }
        store.set_worker_exit_boot_for_test(id, uuid::Uuid::new_v4());
        let before = store.account_worker_exit_current(id).unwrap().unwrap();

        // Adopt-only already permits the carry for a following reset, and
        // has no reason to reconcile the exit before staging that declaration.
        let mut adopt = incoming.clone();
        adopt.adopt_only = true;
        assert!(ensure_binding_admitted(broker, &adopt).await);
        assert_eq!(
            store.account_worker_exit_current(id).unwrap().unwrap(),
            before
        );

        assert!(ensure_binding_admitted(broker, incoming).await);
        let after = store.account_worker_exit_current(id).unwrap().unwrap();
        assert!(after.tree_exited);
        assert_eq!(after.rebooted_into, Some(current_boot));
        assert_eq!(after.launch, fixture.launch);
        assert_eq!(after.binding, before.binding);
        assert!(
            store
                .account_worker_binding_admits(incoming, false)
                .unwrap()
        );
    }
}

#[tokio::test]
async fn dormant_named_ensure_refuses_unconfirmed_exit_on_release_carry() {
    for mode in [SpawnMode::Direct, SpawnMode::SystemdUser] {
        let fixture = release_carry_fixture(mode);
        let broker = &fixture.broker;
        let id = &fixture.incoming.session_id;
        let store = &broker.args.provider_store;
        // Same boot, and the launcher is still alive. In systemd mode a
        // missing captured unit is therefore not proof of a refused launch.
        let before = store.account_worker_exit_current(id).unwrap().unwrap();
        assert!(!before.launcher.as_ref().unwrap().exited().unwrap());
        let (tx, mut rx) = mpsc::unbounded_channel();
        broker.install_controller(tx);
        while rx.try_recv().is_ok() {}
        broker.ensure_session(fixture.incoming.clone()).await;
        assert!(matches!(
            rx.try_recv(),
            Ok(Frame::CommandAck { accepted: false, reason: Some(reason), .. })
                if reason == "session subscription cannot change through worker adoption"
        ));
        assert_eq!(
            store.account_worker_exit_current(id).unwrap().unwrap(),
            before
        );
        assert!(broker.sessions.lock().is_empty());
        assert!(broker.launching.lock().is_empty());
    }
}

#[tokio::test]
#[ignore = "requires user systemd and cgroup v2"]
async fn dormant_named_ensure_reconciles_collected_unit_before_release_carry() {
    assert_release_after_systemd_collection(true).await;
}

#[tokio::test]
#[ignore = "requires user systemd and cgroup v2"]
async fn dormant_named_ensure_reconciles_collected_unbound_launcher_before_release_carry() {
    assert_release_after_systemd_collection(false).await;
}

async fn assert_release_after_systemd_collection(captured: bool) {
    let fixture = release_carry_fixture(SpawnMode::SystemdUser);
    let broker = &fixture.broker;
    let incoming = &fixture.incoming;
    let id = &incoming.session_id;
    let store = &broker.args.provider_store;
    let unit = format!("{}.service", worker_unit_name(&broker.args.socket, id));
    // Stand in for a worker captured by the old broker, without starting
    // Provider code or running a reaper that would update the exit receipt.
    let mut child = Command::new("systemd-run")
        .kill_on_drop(true)
        .args([
            "--user",
            "--quiet",
            "--wait",
            "--collect",
            "--service-type=exec",
            "--property=KillMode=control-group",
            "--property=RuntimeMaxSec=30s",
            &format!("--unit={unit}"),
            &format!("--setenv={}={}", systemd_exit::LAUNCH_ENV, fixture.launch),
            "sleep",
            "30",
        ])
        .spawn()
        .unwrap();
    if captured {
        tokio::time::timeout(Duration::from_secs(5), async {
            while systemd_exit::capture(store, id, &unit).await.is_err() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
    } else {
        // The pre-gate launcher was lost before it captured a unit.
        store.retire_unbound_worker_launcher_for_test(id);
        tokio::time::timeout(Duration::from_secs(5), async {
            while !Command::new("systemctl")
                .args(["--user", "is-active", "--quiet", &unit])
                .status()
                .await
                .is_ok_and(|status| status.success())
            {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
    }
    let before = store.account_worker_exit_current(id).unwrap().unwrap();
    assert_eq!(before.systemd.is_some(), captured);
    assert!(!before.tree_exited);
    assert!(
        !tokio::time::timeout(
            Duration::from_secs(4),
            ensure_binding_admitted(broker, incoming)
        )
        .await
        .expect("normal Ensure must not wait for a live unit's exit")
    );
    assert_eq!(
        store.account_worker_exit_current(id).unwrap().unwrap(),
        before
    );
    assert!(
        child.try_wait().unwrap().is_none(),
        "Ensure must not stop the worker"
    );

    assert!(
        Command::new("systemctl")
            .args(["--user", "stop", &unit])
            .status()
            .await
            .unwrap()
            .success()
    );
    child.wait().await.unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        while !Command::new("systemctl")
            .args(["--user", "show", &unit, "--property=LoadState", "--value"])
            .output()
            .await
            .is_ok_and(|output| output.status.success() && output.stdout == b"not-found\n")
        {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(
        store.account_worker_exit_current(id).unwrap().unwrap(),
        before
    );
    assert!(ensure_binding_admitted(broker, incoming).await);
    let after = store.account_worker_exit_current(id).unwrap().unwrap();
    assert!(after.tree_exited);
    assert_eq!(after.launch, before.launch);
    assert_eq!(after.binding, before.binding);
    assert_eq!(
        after.rebooted_into, None,
        "same-boot exit required systemd proof"
    );
}

#[tokio::test]
async fn dormant_named_ensure_skips_exit_reconciliation_with_worker_ownership() {
    let fixture = release_carry_fixture(SpawnMode::SystemdUser);
    let broker = &fixture.broker;
    let incoming = &fixture.incoming;
    let id = &incoming.session_id;
    let store = &broker.args.provider_store;
    store.set_worker_exit_boot_for_test(id, uuid::Uuid::new_v4());
    let before = store.account_worker_exit_current(id).unwrap().unwrap();
    broker.launching.lock().insert(id.clone());
    assert!(!ensure_binding_admitted(broker, incoming).await);
    assert_eq!(
        store.account_worker_exit_current(id).unwrap().unwrap(),
        before
    );
    broker.launching.lock().remove(id);

    let (tx, _rx) = mpsc::unbounded_channel();
    broker
        .register_worker(WorkerRegistration {
            session_id: id.clone(),
            epoch: "epoch-1".into(),
            generation: "gen-1".into(),
            executable: None,
            fallback_for: None,
            connection_id: 1,
            tx,
        })
        .unwrap();
    assert!(!ensure_binding_admitted(broker, incoming).await);
    assert_eq!(
        store.account_worker_exit_current(id).unwrap().unwrap(),
        before
    );
}

struct Fixture {
    broker: Arc<Broker>,
    launch: StartSession,
    launch_id: uuid::Uuid,
    worker_rx: mpsc::UnboundedReceiver<Frame>,
    guard: Containment,
    child: tokio::process::Child,
}

fn fixture(root: &Path, command: &mut Command) -> Fixture {
    let (mut broker, mut launch, worker_rx) = reconnecting_worker_fixture();
    broker.args.provider_store = Arc::new(
        crate::machine_plugins::MachinePluginStore::new(
            root,
            crate::machine_protocol::Platform::Linux,
            "x86_64".into(),
        )
        .unwrap(),
    );
    launch.provider_account_id = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    launch.provider = "claude-code".into();
    launch.provider_version = "fixture".into();
    launch.provider_generation_digest = "digest".into();
    launch.provider_auth_generation = Some(1);
    broker
        .sessions
        .lock()
        .insert(launch.session_id.clone(), launch.clone());
    let guard = Containment::prepare(command).unwrap();
    let launch_id = broker
        .args
        .provider_store
        .begin_contained_account_worker(&launch, Some(guard.identity()))
        .unwrap();
    let child = command.kill_on_drop(true).spawn().unwrap();
    Fixture {
        broker: Arc::new(broker),
        launch,
        launch_id,
        worker_rx,
        guard,
        child,
    }
}

#[tokio::test]
#[ignore = "requires delegated writable cgroup v2"]
async fn named_direct_stop_preserves_graceful_worker_exit() {
    let temp = tempfile::tempdir().unwrap();
    let marker = temp.path().join("flushed");
    let mut command = Command::new("sh");
    command
        .args([
            "-ec",
            "read line; test \"$line\" = stop; printf done > \"$1\"",
            "worker",
        ])
        .arg(&marker)
        .stdin(std::process::Stdio::piped())
        .process_group(0);
    let Fixture {
        broker,
        launch,
        launch_id,
        mut worker_rx,
        guard,
        mut child,
    } = fixture(temp.path(), &mut command);
    broker
        .direct_worker_pids
        .lock()
        .insert(launch.session_id.clone(), child.id().unwrap());
    let owner = Arc::clone(&broker);
    let reaper = tokio::spawn(async move {
        loop {
            if matches!(
                worker_rx.recv().await,
                Some(Frame::WorkerCommand {
                    command: WorkerCommand::Stop { .. },
                    ..
                })
            ) {
                break;
            }
        }
        // A queued Stop must be processed before containment sends SIGKILL.
        tokio::time::sleep(Duration::from_millis(50)).await;
        child
            .stdin
            .take()
            .unwrap()
            .write_all(b"stop\n")
            .await
            .unwrap();
        assert!(child.wait().await.unwrap().success());
        guard.finish().await.unwrap();
        owner
            .args
            .provider_store
            .record_account_worker_exit_current(
                &launch.session_id,
                &launch.provider_account_id,
                launch_id,
            )
            .unwrap();
        owner.direct_worker_pids.lock().remove(&launch.session_id);
    });
    assert!(broker.force_recycle_failed_start("sess-1").await);
    reaper.await.unwrap();
    assert_eq!(std::fs::read_to_string(marker).unwrap(), "done");
}

#[tokio::test]
#[ignore = "requires delegated writable cgroup v2"]
async fn named_direct_stop_recovers_without_a_session_or_pid_map() {
    for startup in [false, true] {
        let temp = tempfile::tempdir().unwrap();
        let mut command = Command::new("sleep");
        command.arg("60");
        let Fixture {
            broker: original,
            launch,
            guard,
            mut child,
            ..
        } = fixture(temp.path(), &mut command);
        let broker = Arc::new(Broker::new(original.args.clone()));
        drop(original);
        assert!(broker.sessions.lock().is_empty());
        assert!(broker.direct_worker_pids.lock().is_empty());
        let (tx, mut rx) = mpsc::unbounded_channel();
        broker.install_controller(tx);
        while rx.try_recv().is_ok() {}
        let wrong = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        broker
            .quiesce_account_session("sess-1".into(), "wrong".into(), wrong)
            .await;
        assert!(matches!(
            rx.recv().await,
            Some(Frame::CommandAck {
                accepted: false,
                ..
            })
        ));
        assert!(child.try_wait().unwrap().is_none());
        assert!(
            broker
                .args
                .provider_store
                .account_stops()
                .unwrap()
                .is_empty()
        );
        if startup {
            broker
                .args
                .provider_store
                .stop_account_session("sess-1", &launch.provider_account_id)
                .unwrap();
            recover_account_stops(
                Arc::clone(&broker),
                broker.args.provider_store.account_stops().unwrap(),
            )
            .await;
        } else {
            broker
                .quiesce_account_session(
                    "sess-1".into(),
                    "stop".into(),
                    launch.provider_account_id.clone(),
                )
                .await;
            assert!(matches!(
                rx.recv().await,
                Some(Frame::CommandAck { accepted: true, .. })
            ));
        }
        assert!(
            broker
                .args
                .provider_store
                .account_worker_exit_current("sess-1")
                .unwrap()
                .unwrap()
                .tree_exited
        );
        assert!(broker.account_session_stopped("sess-1"));
        assert!(!child.wait().await.unwrap().success());
        guard.finish().await.unwrap();
        recover_account_stops(
            Arc::clone(&broker),
            broker.args.provider_store.account_stops().unwrap(),
        )
        .await;
        assert!(broker.cancelled_sessions.lock().contains("sess-1"));
    }
}
