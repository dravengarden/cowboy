use super::*;

fn pending(store: &MachinePluginStore) -> (PathBuf, Profile) {
    let home = super::super::tests::ready(store, &super::super::tests::package());
    let (directory, mut profile) = store
        .read_native_profile_metadata("claude-code", 1)
        .unwrap();
    profile.identity = None;
    profile.leader_exited = false;
    profile.process_tree_exited = false;
    profile.login_succeeded = false;
    profile.process = Some(Reservation::new().unwrap());
    logout::persist(&directory, &profile).unwrap();
    assert!(home.exists());
    (directory, profile)
}

fn past_owner(process: &mut Reservation) {
    // Exercise the PID-reuse branch without requiring a privileged reboot.
    let mut wire = serde_json::to_value(&process.owner).unwrap();
    wire["start"] = serde_json::json!(wire["start"].as_u64().unwrap() + 1);
    process.owner = serde_json::from_value(wire).unwrap();
}

#[tokio::test]
async fn orphan_recovery_preserves_unknown_command_results_and_legacy_fences() {
    let temp = tempfile::tempdir().unwrap();
    let open = || {
        MachinePluginStore::new(
            temp.path(),
            crate::machine_protocol::Platform::Linux,
            "x86_64".into(),
        )
        .unwrap()
    };
    let account = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let store = open().for_account(&account).unwrap();
    let (directory, mut profile) = pending(&store);
    store
        .recover_native_auth_processes("claude-code", 1, "login-1", "logout-1")
        .await
        .unwrap();
    assert!(
        !store
            .read_native_profile_metadata("claude-code", 1)
            .unwrap()
            .1
            .process_tree_exited
    );
    assert!(
        store
            .recover_native_auth_processes("claude-code", 1, "other", "logout-1")
            .await
            .is_err()
    );
    past_owner(profile.process.as_mut().unwrap());
    logout::persist(&directory, &profile).unwrap();
    drop(store);
    let store = open().for_account(&account).unwrap();
    store
        .recover_native_auth_processes("claude-code", 1, "login-1", "logout-1")
        .await
        .unwrap();
    let (_, mut recovered) = store
        .read_native_profile_metadata("claude-code", 1)
        .unwrap();
    assert!(recovered.process_tree_exited);
    assert!(!recovered.leader_exited && !recovered.login_succeeded && recovered.identity.is_none());
    assert!(
        store
            .complete_native_profile("claude-code", 1, "login-1")
            .is_err()
    );
    let mut reservation = Reservation::new().unwrap();
    past_owner(&mut reservation);
    recovered.logout = Some(logout::Record {
        request: "logout-1".into(),
        succeeded: None,
        process_tree_exited: false,
        process: Some(reservation),
    });
    logout::persist(&directory, &recovered).unwrap();
    for _ in 0..2 {
        store
            .recover_native_auth_processes("claude-code", 1, "login-1", "logout-1")
            .await
            .unwrap();
        assert!(
            store
                .native_auth_trees_exited("claude-code", 1, "login-1", "logout-1")
                .unwrap()
        );
        assert!(matches!(
            store
                .prepare_native_logout("claude-code", 1, "login-1", "logout-1")
                .unwrap(),
            LogoutPreparation::Observed(None)
        ));
        assert!(
            store
                .cleanup_logged_out_native_profile("claude-code", 1, "login-1", "logout-1")
                .is_err()
        );
        assert!(directory.join("home").exists());
    }
    recovered.process = None; // Old journals never acquire new recovery authority.
    recovered.process_tree_exited = false;
    recovered.logout = None;
    logout::persist(&directory, &recovered).unwrap();
    store
        .recover_native_auth_processes("claude-code", 1, "login-1", "logout-1")
        .await
        .unwrap();
    assert!(
        !store
            .read_native_profile_metadata("claude-code", 1)
            .unwrap()
            .1
            .process_tree_exited
    );
}

#[tokio::test]
#[ignore = "requires delegated writable cgroup v2"]
async fn native_process_binding_is_durable_and_scoped_before_spawn() {
    let temp = tempfile::tempdir().unwrap();
    let store = MachinePluginStore::new(
        temp.path(),
        crate::machine_protocol::Platform::Linux,
        "x86_64".into(),
    )
    .unwrap()
    .for_account(&uuid::Uuid::new_v4().to_string().try_into().unwrap())
    .unwrap();
    let (directory, _) = pending(&store);
    let mut command = tokio::process::Command::new("sleep");
    command.arg("60").kill_on_drop(true);
    let guard = crate::cgroup::Containment::prepare(&mut command).unwrap();
    assert!(
        store
            .bind_native_login_process("claude-code", 1, "other", guard.identity())
            .is_err()
    );
    store
        .bind_native_login_process("claude-code", 1, "login-1", guard.identity())
        .unwrap();
    assert!(
        store
            .bind_native_login_process("claude-code", 1, "login-1", guard.identity())
            .is_err()
    );
    let (_, profile) = store
        .read_native_profile_metadata("claude-code", 1)
        .unwrap();
    assert_eq!(
        profile.process.unwrap().containment.as_ref(),
        Some(guard.identity())
    );
    let mut child = command.spawn().unwrap();
    store
        .recover_native_auth_processes("claude-code", 1, "login-1", "logout-1")
        .await
        .unwrap();
    assert!(child.try_wait().unwrap().is_none());
    guard.finish().await.unwrap();
    child.wait().await.unwrap();
    assert!(directory.join("home").exists());
}

#[tokio::test]
#[ignore = "requires delegated writable cgroup v2"]
async fn crashed_native_owner_recovers_both_trees_without_success_or_deletion() {
    for phase in ["login", "logout"] {
        let temp = tempfile::tempdir().unwrap();
        let ready = temp.path().join("ready");
        let mut owner = tokio::process::Command::new(std::env::current_exe().unwrap());
        owner
            .args([
                "--exact",
                "machine_plugins::native_profile::processes::tests::native_crash_fixture",
                "--ignored",
                "--nocapture",
            ])
            .env("COWBOY_NATIVE_CRASH_TEST_ROOT", temp.path())
            .env("COWBOY_NATIVE_CRASH_TEST_PHASE", phase)
            .kill_on_drop(true);
        let mut owner = owner.spawn().unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while !ready.exists() {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        let account = fs::read_to_string(ready).unwrap().try_into().unwrap();
        owner.kill().await.unwrap();
        let store = MachinePluginStore::new(
            temp.path(),
            crate::machine_protocol::Platform::Linux,
            "x86_64".into(),
        )
        .unwrap()
        .for_account(&account)
        .unwrap();
        store
            .recover_native_auth_processes("claude-code", 1, "login-1", "logout-1")
            .await
            .unwrap();
        store
            .recover_native_auth_processes("claude-code", 1, "login-1", "logout-1")
            .await
            .unwrap();
        let (directory, profile) = store
            .read_native_profile_for_cleanup("claude-code", 1)
            .unwrap();
        assert!(
            profile.process_tree_exited && !profile.login_succeeded && profile.identity.is_none()
        );
        if phase == "logout" {
            let record = profile.logout.unwrap();
            assert!(record.process_tree_exited && record.succeeded.is_none());
            assert!(matches!(
                store
                    .prepare_native_logout("claude-code", 1, "login-1", "logout-1")
                    .unwrap(),
                LogoutPreparation::Observed(None)
            ));
        }
        assert!(directory.join("home").exists());
        assert!(
            store
                .cleanup_logged_out_native_profile("claude-code", 1, "login-1", "logout-1")
                .is_err()
        );
    }
}

#[tokio::test]
#[ignore = "subprocess fixture for crashed_native_owner_recovers_both_trees_without_success_or_deletion"]
async fn native_crash_fixture() {
    use tokio::io::AsyncReadExt as _;
    let Ok(root) = std::env::var("COWBOY_NATIVE_CRASH_TEST_ROOT") else {
        return;
    };
    let root = Path::new(&root);
    let store = MachinePluginStore::new(
        root,
        crate::machine_protocol::Platform::Linux,
        "x86_64".into(),
    )
    .unwrap()
    .for_account(&uuid::Uuid::new_v4().to_string().try_into().unwrap())
    .unwrap();
    let (directory, mut profile) = pending(&store);
    let mut command = tokio::process::Command::new("sh");
    command
        .args([
            "-c",
            "setsid sh -c 'cat /proc/self/cgroup; exec sleep 60' & wait",
        ])
        .stdout(std::process::Stdio::piped())
        .kill_on_drop(true);
    let guard = crate::cgroup::Containment::prepare(&mut command).unwrap();
    if std::env::var("COWBOY_NATIVE_CRASH_TEST_PHASE").unwrap() == "logout" {
        profile.process_tree_exited = true;
        profile.logout = Some(logout::Record {
            request: "logout-1".into(),
            succeeded: None,
            process_tree_exited: false,
            process: Some(Reservation::new().unwrap()),
        });
        logout::persist(&directory, &profile).unwrap();
        store
            .bind_native_logout_process("claude-code", 1, "logout-1", guard.identity())
            .unwrap();
    } else {
        store
            .bind_native_login_process("claude-code", 1, "login-1", guard.identity())
            .unwrap();
    }
    let mut child = command.spawn().unwrap();
    let mut bytes = [0; 4096];
    assert!(child.stdout.take().unwrap().read(&mut bytes).await.unwrap() > 0);
    fs::write(root.join("ready"), store.account_id.as_str()).unwrap();
    std::future::pending::<()>().await;
}

#[tokio::test]
async fn a_login_abandoned_by_an_exited_owner_is_retired_before_the_next_login() {
    let temp = tempfile::tempdir().unwrap();
    let account = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let store = MachinePluginStore::new(
        temp.path(),
        crate::machine_protocol::Platform::Linux,
        "x86_64".into(),
    )
    .unwrap()
    .for_account(&account)
    .unwrap();
    let (directory, mut profile) = pending(&store);
    // A live owner is a concurrent login, never an orphan.
    store
        .recover_abandoned_native_logins("claude-code", "login-2")
        .await
        .unwrap();
    assert!(
        !store
            .read_native_profile_metadata("claude-code", 1)
            .unwrap()
            .1
            .leader_exited
    );
    // The request being prepared is not abandoned by its own retry.
    past_owner(profile.process.as_mut().unwrap());
    logout::persist(&directory, &profile).unwrap();
    store
        .recover_abandoned_native_logins("claude-code", &profile.request)
        .await
        .unwrap();
    assert!(
        !store
            .read_native_profile_metadata("claude-code", 1)
            .unwrap()
            .1
            .leader_exited
    );
    store
        .recover_abandoned_native_logins("claude-code", "login-2")
        .await
        .unwrap();
    let (_, recovered) = store
        .read_native_profile_metadata("claude-code", 1)
        .unwrap();
    assert!(recovered.leader_exited && recovered.process_tree_exited);
    assert!(!recovered.login_succeeded && recovered.identity.is_none());
    store
        .retire_failed_native_logins("claude-code", "login-2")
        .unwrap();
    let (_, retired) = store
        .read_native_profile_for_cleanup("claude-code", 1)
        .unwrap();
    assert!(retired.revoked);
    assert!(!directory.join("home").exists());
    validate_reservation(&store.native_profile_root("claude-code"), "login-2").unwrap();
}

#[tokio::test]
async fn interrupted_legacy_account_sandbox_login_is_left_unresolved() {
    let temp = tempfile::tempdir().unwrap();
    let account = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let store = MachinePluginStore::new(
        temp.path(),
        crate::machine_protocol::Platform::Linux,
        "x86_64".into(),
    )
    .unwrap()
    .for_account(&account)
    .unwrap();
    let (directory, mut profile) = pending(&store);
    profile.account_sandbox = true;
    past_owner(profile.process.as_mut().unwrap());
    logout::persist(&directory, &profile).unwrap();

    // M13: Legacy account_sandbox profiles must NOT be marked failed when
    // recovering abandoned direct logins.
    store
        .recover_abandoned_native_logins("claude-code", "login-2")
        .await
        .unwrap();
    let (_, after) = store
        .read_native_profile_metadata("claude-code", 1)
        .unwrap();
    assert!(!after.leader_exited);
    assert!(!after.process_tree_exited);
    assert!(after.account_sandbox);
}

#[tokio::test]
async fn recover_native_auth_processes_refuses_legacy_account_sandbox_profile() {
    let temp = tempfile::tempdir().unwrap();
    let account = uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let store = MachinePluginStore::new(
        temp.path(),
        crate::machine_protocol::Platform::Linux,
        "x86_64".into(),
    )
    .unwrap()
    .for_account(&account)
    .unwrap();
    let (directory, mut profile) = pending(&store);
    profile.account_sandbox = true;
    past_owner(profile.process.as_mut().unwrap());
    logout::persist(&directory, &profile).unwrap();

    // R2-M7: recover_native_auth_processes must fail closed for legacy account_sandbox profiles.
    let err = store
        .recover_native_auth_processes("claude-code", 1, &profile.request, "logout-1")
        .await
        .unwrap_err()
        .to_string();
    assert!(err.contains("legacy account_sandbox"), "{err}");
    let (_, after) = store
        .read_native_profile_metadata("claude-code", 1)
        .unwrap();
    assert!(!after.process_tree_exited);
}

fn synthetic_containment_identity() -> ContainmentIdentity {
    use std::os::unix::fs::MetadataExt as _;
    let owner = ProcessOwner::current().unwrap();
    let root_meta = std::fs::metadata(crate::cgroup::CGROUP_ROOT).unwrap();
    ContainmentIdentity {
        owner,
        directory: PathBuf::from(crate::cgroup::CGROUP_ROOT)
            .join(format!("agent-contained-{}", uuid::Uuid::new_v4())),
        device: root_meta.dev(),
        inode: 1,
        root_inode: Some(root_meta.ino()),
    }
}

#[tokio::test]
async fn auth_reservation_persists_systemd_unit_and_recovers_only_when_exited() {
    use std::os::unix::process::ExitStatusExt as _;
    let temp = tempfile::tempdir().unwrap();
    let account: crate::provider_account::ProviderAccountId =
        uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let base = MachinePluginStore::new_for_account_fence_test(temp.path());
    let store = base.for_account(&account).unwrap();
    let (directory, _) = pending(&store);
    let identity = synthetic_containment_identity();
    let unit = "cowboy-auth-deadbeef1234.service";
    let expected_cg = format!("/user.slice/user-1000.slice/user@1000.service/app.slice/{unit}");
    store
        .bind_native_login_process_with_unit(
            "claude-code",
            1,
            "login-1",
            &identity,
            Some((unit, Some(expected_cg.as_str()))),
        )
        .unwrap();

    // Mark owner exited (same boot) so recovery checks the recorded transient unit.
    let (_, mut profile) = store
        .read_native_profile_metadata("claude-code", 1)
        .unwrap();
    let next_start = profile
        .process
        .as_ref()
        .unwrap()
        .owner
        .start
        .wrapping_add(1);
    let res = profile.process.as_mut().unwrap();
    res.owner.start = next_start;
    if let Some(identity) = res.containment.as_mut() {
        identity.owner.start = next_start;
    }
    logout::persist(&directory, &profile).unwrap();

    // Active unit hook -> R2-H1 fails closed!
    let mut env = (*store.legacy_sandbox).clone();
    env.systemctl = Some(std::sync::Arc::new(move |args| {
        let stdout = if args.contains(&"show") {
            format!("Id={unit}\nLoadState=loaded\nActiveState=active\nJob=\nControlGroup=\n")
                .into_bytes()
        } else {
            Vec::new()
        };
        Ok(std::process::Output {
            status: std::process::ExitStatus::from_raw(0),
            stdout,
            stderr: Vec::new(),
        })
    }));
    let active_store = store.with_legacy_sandbox_env(env);
    assert!(
        active_store
            .recover_fenced_native_auth_processes("claude-code")
            .await
            .is_err()
    );
    assert!(
        !store
            .read_native_profile_metadata("claude-code", 1)
            .unwrap()
            .1
            .process_tree_exited
    );

    // R3-H8: Even when `systemctl --user show` reports `not-found` with empty
    // `ControlGroup=`, a populated recorded `<app.slice>/<unit>` cgroup fails closed!
    let residual_cg = store
        .legacy_sandbox
        .cgroup_root
        .as_ref()
        .unwrap()
        .join(expected_cg.trim_start_matches('/'));
    std::fs::create_dir_all(&residual_cg).unwrap();
    std::fs::write(residual_cg.join("cgroup.procs"), "4242\n").unwrap();
    assert!(
        store
            .recover_fenced_native_auth_processes("claude-code")
            .await
            .is_err()
    );
    assert!(
        !store
            .read_native_profile_metadata("claude-code", 1)
            .unwrap()
            .1
            .process_tree_exited
    );

    // Once the residual cgroup is empty/gone, recovery confirms unit exit.
    std::fs::remove_dir_all(&residual_cg).unwrap();
    store
        .recover_fenced_native_auth_processes("claude-code")
        .await
        .unwrap();
    assert!(
        store
            .read_native_profile_metadata("claude-code", 1)
            .unwrap()
            .1
            .process_tree_exited
    );
}

#[test]
fn bind_and_spawn_native_login_settles_unstarted_on_fence_or_spawn_failure() {
    let temp = tempfile::tempdir().unwrap();
    let account: crate::provider_account::ProviderAccountId =
        uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let base = MachinePluginStore::new_for_account_fence_test(temp.path());
    let store = base.for_account(&account).unwrap();
    let (_, _) = pending(&store);

    // R2-M2 / R3-M6: Synchronous spawn error settles reservation as exited & failed
    // without requiring a writable delegated cgroup on the test host.
    let identity = synthetic_containment_identity();
    assert!(
        store
            .bind_and_spawn_native_login_process(
                "claude-code",
                1,
                "login-1",
                &identity,
                None,
                || Err(std::io::Error::new(std::io::ErrorKind::NotFound, "missing")),
            )
            .is_err()
    );
    let (_, after) = store
        .read_native_profile_metadata("claude-code", 1)
        .unwrap();
    assert!(after.leader_exited && after.process_tree_exited && !after.login_succeeded);
}

fn write_antigravity_generation(
    native_root: &Path,
    account: &crate::provider_account::ProviderAccountId,
    generation: u64,
    request: &str,
    account_sandbox: bool,
    completed: bool,
) {
    let dir = native_root.join("generations").join(generation.to_string());
    prepare_private_directory(&dir).unwrap();
    let mut res = Reservation::new().unwrap();
    past_owner(&mut res);
    let profile = Profile {
        schema: 1,
        account: account.clone(),
        provider: "antigravity".into(),
        generation,
        request: request.into(),
        contract: "contract".into(),
        version: "0.2.44".into(),
        digest: "digest".into(),
        method: "native".into(),
        identity: completed.then(|| crate::provider_account::NativeIdentity {
            authority: "google".into(),
            subject: "husky@example.com".into(),
            tenant: None,
        }),
        revoked: false,
        leader_exited: completed,
        process_tree_exited: completed,
        login_succeeded: completed,
        logout: None,
        process: (!completed).then_some(res),
        account_sandbox,
    };
    logout::persist(&dir, &profile).unwrap();
}

#[tokio::test]
async fn superseded_legacy_and_direct_generations_resolve_without_wiping_newer_home() {
    let temp = tempfile::tempdir().unwrap();
    let account: crate::provider_account::ProviderAccountId =
        uuid::Uuid::new_v4().to_string().try_into().unwrap();
    let base = MachinePluginStore::new_for_account_fence_test(temp.path());
    let store = base.for_account(&account).unwrap();

    // Write privileged migration watermark: legacy generations < 2 were superseded.
    let control_dir = temp
        .path()
        .join("provider-auth/account-controls")
        .join(account.as_str());
    std::fs::create_dir_all(&control_dir).unwrap();
    std::fs::write(
        control_dir.join("antigravity.json"),
        serde_json::to_vec(&serde_json::json!({
            "schema": 1,
            "fence_epoch": 1,
            "fenced": false,
            "legacy_superseded_before_generation": 2
        }))
        .unwrap(),
    )
    .unwrap();

    // Shared persistent direct home (`native/home`) holding newer gen 3's active credential.
    let native_root = store.native_profile_root("antigravity");
    std::fs::create_dir_all(native_root.join("generations")).unwrap();
    let shared_home = native_root.join("home");
    prepare_private_directory(&shared_home).unwrap();
    let active_token = shared_home.join("token");
    std::fs::write(&active_token, "gen3-live-credential").unwrap();
    let write_gen = |generation, request, account_sandbox, completed| {
        write_antigravity_generation(
            &native_root,
            &account,
            generation,
            request,
            account_sandbox,
            completed,
        );
    };

    // Gen 1: legacy `account_sandbox: true` before watermark 2 (not yet tree-exited).
    write_gen(1, "login-1", true, false);
    // Gen 2: direct generation superseded by newer completed gen 3.
    write_gen(2, "login-2", false, true);
    // Gen 3: active completed direct generation owning `native/home`.
    write_gen(3, "login-3", false, true);

    // R3-M5: Superseded legacy gen 1 recovers & resolves logout cleanly without touching `native/home`.
    store
        .recover_native_auth_processes("antigravity", 1, "login-1", "logout-1")
        .await
        .unwrap();
    assert!(matches!(
        store
            .prepare_native_logout("antigravity", 1, "login-1", "logout-1")
            .unwrap(),
        LogoutPreparation::Observed(Some(true))
    ));
    store
        .cleanup_logged_out_native_profile("antigravity", 1, "login-1", "logout-1")
        .unwrap();
    assert_eq!(
        std::fs::read_to_string(&active_token).unwrap(),
        "gen3-live-credential"
    );

    // R3-H3: Delayed logout of superseded direct gen 2 resolves via supersession without
    // wiping gen 3's active credential in shared `native/home`.
    assert!(matches!(
        store
            .prepare_native_logout("antigravity", 2, "login-2", "logout-2")
            .unwrap(),
        LogoutPreparation::Observed(Some(true))
    ));
    store
        .cleanup_logged_out_native_profile("antigravity", 2, "login-2", "logout-2")
        .unwrap();
    assert_eq!(
        std::fs::read_to_string(&active_token).unwrap(),
        "gen3-live-credential"
    );

    // R3-M2: `record_native_logout_tree_exited_unknown` records confirmed tree exit while
    // preserving `succeeded = None` (unknown command outcome).
    let (gen3_dir, mut gen3) = store
        .read_native_profile_metadata("antigravity", 3)
        .unwrap();
    gen3.logout = Some(logout::Record {
        request: "logout-3".into(),
        succeeded: None,
        process_tree_exited: false,
        process: None,
    });
    logout::persist(&gen3_dir, &gen3).unwrap();
    store
        .record_native_logout_tree_exited_unknown("antigravity", 3, "logout-3")
        .unwrap();
    assert!(
        store
            .native_auth_trees_exited("antigravity", 3, "login-3", "logout-3")
            .unwrap()
    );
    assert!(matches!(
        store
            .prepare_native_logout("antigravity", 3, "login-3", "logout-3")
            .unwrap(),
        LogoutPreparation::Observed(None)
    ));
}
