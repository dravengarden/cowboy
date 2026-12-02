//! A cross-release reset waits, with its stop, for its own MCP launch plan.
//!
//! `reset` declares the replacement adopt-only before the reset stop. During a
//! Provider update that declaration still carries the MCP plan of the release
//! it replaces: the plan for the new release is prepared asynchronously once
//! the session names it. Admission rejected the stale declaration but still
//! sent the stop, so the Machine relaunched the old release from its cached
//! declaration and the Controller declined that worker. Every MCP-bound
//! session stalled about four minutes per automatic update (five times on OVH
//! in a week). The declaration and its stop now wait together, bounded, and
//! leave with the plan of the release they declare.
//!
//! A same-release reload waits the same way. The plan owner is bound to the
//! worker it observed, and a resetting worker is no longer observable, so the
//! reload's own declaration resolves no plan until the recovery pass prepares
//! a fresh owner. Admission denied it while its stop still left, and the
//! Machine relaunched from a cached declaration that MCP launch refuses
//! (2026-11-20, sess-1795152728753 crashed on every reload). A declaration
//! that admission still denies now cancels its reset: the stop never leaves
//! and the running worker is kept.

use super::{
    CoreCommand, Duration, HashMap, HashSet, Mutex, Result, Shared, StartSession, Status,
    WorkerSnapshot, WorkerState,
};

/// Longer than the MCP launch recovery pass needs (5-second ticks); after it
/// the declaration meets ordinary admission, as before.
const PLAN_WAIT: Duration = Duration::from_secs(60);
const RECHECK: Duration = Duration::from_secs(2);
const ROLLBACK_ACK_TIMEOUT: Duration = Duration::from_secs(5);
const CANCEL_REASON: &str =
    "Worker launch admission denied; the reload was cancelled and the current worker keeps running";
const CLEARED_CANCEL_DETAIL: &str = "The conversation was cleared, but its fresh agent could not start yet; send a message or Retry to start it";
const MISMATCH_CANCEL_DETAIL: &str = "Worker launch admission denied; the reload was cancelled and the surviving worker no longer matches the session release";
const STALE_MCP_CANCEL_DETAIL: &str = "Worker launch admission denied; the reload was cancelled and the current worker's MCP launch policy is no longer current";

static WAITING: std::sync::LazyLock<Mutex<HashMap<String, std::time::Instant>>> =
    std::sync::LazyLock::new(Default::default);

/// The command to admit now, or `None` while it waits. `deferred` holds the
/// sessions whose reset declaration waits in this pass (it is ordered first).
pub(super) fn current(
    shared: &Shared,
    key: &str,
    version: u64,
    command: CoreCommand,
    deferred: &mut HashSet<String>,
) -> Option<CoreCommand> {
    // Everything ordered behind a waiting declaration (its reset stop, the
    // configuration replay) waits with it; a cancellation or an ordinary stop
    // still reaches the running worker.
    let urgent = match &command {
        CoreCommand::StopSession { command_id, .. } => !command_id.starts_with("reset-"),
        CoreCommand::Cancel { .. }
        | CoreCommand::CancelSubagent { .. }
        | CoreCommand::QuiesceAccountSession { .. } => true,
        _ => false,
    };
    if !urgent && command.session_id().is_some_and(|id| deferred.contains(id)) {
        return None;
    }
    let mut session = match command {
        CoreCommand::EnsureSession { session }
            if session.adopt_only && shared.resetting.lock().contains(&session.session_id) =>
        {
            session
        }
        command => return Some(command),
    };
    if shared.pending.lock().version(key) != Some(version) {
        deferred.insert(session.session_id);
        return None;
    }
    let id = session.session_id.clone();
    let Some(meta) = shared.hub.session_info(&id).map(|info| info.meta) else {
        return Some(CoreCommand::EnsureSession { session });
    };
    let Ok(plan) = crate::controller_hooks::launch_mcp(&shared.hub, &meta) else {
        let since = *WAITING
            .lock()
            .entry(id.clone())
            .or_insert_with(std::time::Instant::now);
        if since.elapsed() >= PLAN_WAIT {
            WAITING.lock().remove(&id);
            return Some(CoreCommand::EnsureSession { session });
        }
        if deferred.is_empty() {
            let notify = shared.notify.clone();
            tokio::spawn(async move {
                tokio::time::sleep(RECHECK).await;
                let _ = notify.send(());
            });
        }
        tracing::info!(session = %id, "reset declaration waits for its release's MCP launch plan");
        deferred.insert(id);
        return None;
    };
    WAITING.lock().remove(&id);
    // Only the plan of the very release this declaration names, and only if
    // this exact pending version has not been superseded since the snapshot.
    if plan != session.mcp_plan
        && meta.provider_version == session.provider_version
        && meta.provider_generation_digest == session.provider_generation_digest
        && meta.provider_auth_generation == session.provider_auth_generation
        && meta.provider_account_id == session.provider_account_id
    {
        session.mcp_plan = plan;
        if !shared.pending.lock().update_if_version(
            key,
            version,
            CoreCommand::EnsureSession {
                session: session.clone(),
            },
        ) {
            deferred.insert(id);
            return None;
        }
        if let Some(declared) = shared.declarations.lock().get_mut(&id).filter(|declared| {
            declared.provider_version == session.provider_version
                && declared.provider_generation_digest == session.provider_generation_digest
                && declared.provider_auth_generation == session.provider_auth_generation
                && declared.provider_account_id == session.provider_account_id
                && declared.cwd == session.cwd
        }) {
            declared.mcp_plan.clone_from(&session.mcp_plan);
        }
    }
    Some(CoreCommand::EnsureSession { session })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CancelOutcome {
    Cancelled,
    Superseded,
}

/// Strictly verify that `worker` is a connected, non-terminal worker whose
/// launch specification and native conversation identity still match Hub's
/// current session metadata (for both default and named accounts).
fn kept_worker_matches_hub(shared: &Shared, worker: &WorkerSnapshot) -> bool {
    if !worker.has_connected_owner()
        || matches!(worker.state, WorkerState::Exited | WorkerState::Crashed)
    {
        return false;
    }
    let Some(launch) = worker.launch.as_ref() else {
        return false;
    };
    let Some(meta) = shared
        .hub
        .session_info(&worker.session_id)
        .map(|info| info.meta)
    else {
        return false;
    };
    launch.session_id == meta.id
        && launch.provider == meta.provider
        && launch.provider_account_id == meta.provider_account_id
        && launch.provider_version == meta.provider_version
        && launch.provider_generation_digest == meta.provider_generation_digest
        && launch.provider_auth_generation == meta.provider_auth_generation
        && launch.cwd == meta.cwd
        && launch.execution_binding == meta.execution_binding
        && launch.system == meta.system
        && launch.provider_behavior == meta.provider_behavior
        && (meta.agent_session_id.is_none() || worker.agent_session_id == meta.agent_session_id)
}

/// Admission denied `command` before writing it. Atomically claim only the
/// exact pending `(key, version)` (and, for an adopt-only reset declaration,
/// its exact unsent, unattempted active reset stop) before running any async
/// rollback or rejection effects so a stale denial can never consume a newer
/// reset or remove its declaration.
pub(super) async fn denied(
    shared: &std::sync::Arc<Shared>,
    key: String,
    version: u64,
    command: &CoreCommand,
) -> Result<()> {
    let Some(session_id) = command.session_id().map(str::to_owned) else {
        return Ok(());
    };
    // Canonical lock order:
    // `resetting` -> `pending` -> `sent` -> `attempted_sends` -> `fenced_commands` -> `active_reset_commands`.
    let (removed, claimed_reset) = {
        let resetting = shared.resetting.lock();
        let mut pending = shared.pending.lock();
        if pending.version(&key) != Some(version) {
            return Ok(());
        }
        let mut sent = shared.sent.lock();
        let mut attempted = shared.attempted_sends.lock();
        let mut fenced = shared.fenced_commands.lock();
        let mut active_resets = shared.active_reset_commands.lock();

        let removed = pending.remove(&key);
        sent.remove(&key);
        attempted.remove(&key);
        shared.retransmitted_sends.lock().remove(&key);
        fenced.remove(&key);

        let claimed_reset = if let Some(CoreCommand::EnsureSession { session }) = &removed
            && session.adopt_only
            && resetting.contains(&session_id)
            && let Some(stop_id) = active_resets.get(&session_id).cloned()
            && stop_id.starts_with("reset-")
            && !sent.contains(&stop_id)
            && !attempted.contains(&stop_id)
            && matches!(
                pending.get(&stop_id),
                Some(CoreCommand::StopSession {
                    session_id: id,
                    command_id,
                }) if id == &session_id && command_id == &stop_id
            ) {
            pending.remove(&stop_id);
            sent.remove(&stop_id);
            attempted.remove(&stop_id);
            shared.retransmitted_sends.lock().remove(&stop_id);
            fenced.remove(&stop_id);
            active_resets.remove(&session_id);
            Some((session.clone(), stop_id))
        } else {
            None
        };
        (removed, claimed_reset)
    };
    let reason = if let Some((denied_session, stop_id)) = claimed_reset {
        if cancel_claimed_reset(shared, &session_id, &denied_session, &stop_id).await
            == CancelOutcome::Superseded
        {
            return Ok(());
        }
        CANCEL_REASON
    } else {
        "Worker launch admission denied"
    };
    super::apply_command_ack(
        shared,
        session_id,
        key,
        false,
        Some(reason.into()),
        removed,
        false,
    )
    .await;
    Ok(())
}

enum RollbackAwaitOutcome {
    Ready(bool),
    Superseded,
}

async fn await_provider_reload_rollback(
    shared: &Shared,
    session_id: &str,
    kept: Option<&WorkerSnapshot>,
    denied_session: &StartSession,
    cleared: bool,
) -> RollbackAwaitOutcome {
    let expected_target = (
        denied_session.provider_version.as_str(),
        denied_session.provider_generation_digest.as_str(),
    );
    match shared
        .hub
        .prepare_provider_reload_rollback(session_id, kept, expected_target, cleared)
    {
        crate::core::PrepareProviderReloadRollback::NotApplicable
        | crate::core::PrepareProviderReloadRollback::AppliedWithoutStore => {
            RollbackAwaitOutcome::Ready(true)
        }
        crate::core::PrepareProviderReloadRollback::StoreRejected(reason) => {
            tracing::warn!(
                session = %session_id,
                %reason,
                "Provider reload rollback store write rejected; failing closed"
            );
            RollbackAwaitOutcome::Ready(false)
        }
        crate::core::PrepareProviderReloadRollback::Pending(prepared, rx) => {
            let ack = tokio::time::timeout(ROLLBACK_ACK_TIMEOUT, rx).await;
            if shared.active_reset_commands.lock().contains_key(session_id) {
                shared
                    .hub
                    .abort_provider_reload_rollback(*prepared, false, false);
                return RollbackAwaitOutcome::Superseded;
            }
            match ack {
                Ok(Ok(Ok(true))) => {
                    let latest_kept = shared.workers.lock().get(session_id).cloned();
                    RollbackAwaitOutcome::Ready(latest_kept.as_ref().is_some_and(|worker| {
                        shared
                            .hub
                            .commit_provider_reload_rollback(*prepared, worker)
                    }))
                }
                Ok(Ok(Ok(false))) => {
                    shared
                        .hub
                        .abort_provider_reload_rollback(*prepared, true, true);
                    RollbackAwaitOutcome::Ready(false)
                }
                Ok(Ok(Err(_)) | Err(_)) | Err(_) => {
                    shared
                        .hub
                        .abort_provider_reload_rollback(*prepared, false, true);
                    RollbackAwaitOutcome::Ready(false)
                }
            }
        }
    }
}

/// Finish cancelling a reset whose exact unsent, unattempted stop (`stop_id`)
/// was atomically withdrawn alongside its denied declaration.
async fn cancel_claimed_reset(
    shared: &Shared,
    session_id: &str,
    denied_session: &StartSession,
    stop_id: &str,
) -> CancelOutcome {
    WAITING.lock().remove(session_id);
    // Round 3 #7: if this cancelled reload had refreshed a recovery fence to
    // `AwaitingReplacement`, no CommandAck for the withdrawn stop will ever
    // arrive; transition that exact fence to `Failed` and return held prompts
    // through conditional requeue instead of stranding them forever.
    let _ = super::notice_recovery::fail_rejected_recovery_command(
        shared,
        session_id,
        stop_id,
        CANCEL_REASON,
    );
    let kept = shared.workers.lock().get(session_id).cloned();
    // A Clear fenced the kept worker's context for good: it fails closed, and
    // the next prompt or Retry recycles the session into a fresh worker.
    let cleared = kept.as_ref().is_some_and(|worker| {
        !shared.hub.admit_runtime_epoch(
            session_id,
            &worker.worker_epoch,
            worker.agent_session_id.as_deref(),
        )
    });
    // If a cross-release Provider reload was cancelled before its stop left,
    // wait for SQL to confirm restoring the surviving worker's exact pre-reload
    // binding before updating Hub or releasing the worker.
    let rollback_ok = match await_provider_reload_rollback(
        shared,
        session_id,
        kept.as_ref(),
        denied_session,
        cleared,
    )
    .await
    {
        RollbackAwaitOutcome::Ready(ok) => ok,
        RollbackAwaitOutcome::Superseded => return CancelOutcome::Superseded,
    };
    if shared.active_reset_commands.lock().contains_key(session_id) {
        return CancelOutcome::Superseded;
    }
    shared.resetting.lock().remove(session_id);
    shared.reset_replacements.lock().remove(session_id);
    let kept = shared.workers.lock().get(session_id).cloned();
    let cleared = kept.as_ref().is_some_and(|worker| {
        !shared.hub.admit_runtime_epoch(
            session_id,
            &worker.worker_epoch,
            worker.agent_session_id.as_deref(),
        )
    });
    let binding_matches = rollback_ok
        && !cleared
        && kept
            .as_ref()
            .is_some_and(|worker| kept_worker_matches_hub(shared, worker));
    let mcp_current = binding_matches
        && kept
            .as_ref()
            .and_then(|worker| worker.launch.as_ref())
            .is_some_and(|launch| {
                super::native_admission::mcp_launch_current(
                    &shared.hub,
                    &CoreCommand::EnsureSession {
                        session: launch.clone(),
                    },
                )
            });
    let (status, detail) = if cleared {
        shared.declarations.lock().remove(session_id);
        super::fail_config_startup(shared, session_id, CLEARED_CANCEL_DETAIL);
        (Status::Crashed, Some(CLEARED_CANCEL_DETAIL.to_owned()))
    } else if binding_matches
        && mcp_current
        && let Some(worker) = kept.as_ref()
    {
        let _ = super::declarations::update_declaration(shared, worker);
        shared
            .rejected_worker_epochs
            .lock()
            .remove(&(session_id.to_owned(), worker.worker_epoch.clone()));
        shared.config_startups.lock().remove(session_id);
        let _ = shared.notify.send(());
        (super::worker_status(worker.state), None)
    } else if binding_matches && let Some(worker) = kept.as_ref() {
        // The surviving worker still matches the session release, but its MCP
        // launch plan is not current with Hub policy: do not cache its
        // declaration and return held prompts to the queue instead of sending
        // them to a stale plan.
        shared.declarations.lock().remove(session_id);
        super::fail_config_startup(shared, session_id, CANCEL_REASON);
        if worker.state == WorkerState::Busy {
            (Status::Busy, None)
        } else {
            (Status::Crashed, Some(STALE_MCP_CANCEL_DETAIL.to_owned()))
        }
    } else {
        shared.declarations.lock().remove(session_id);
        let detail = kept.is_some().then(|| MISMATCH_CANCEL_DETAIL.to_owned());
        super::fail_config_startup(
            shared,
            session_id,
            detail.as_deref().unwrap_or(CANCEL_REASON),
        );
        (Status::Crashed, detail)
    };
    tracing::warn!(session = %session_id, ?status, "reset declaration denied; reset cancelled");
    shared.hub.set_status(session_id, status, detail);
    CancelOutcome::Cancelled
}

#[cfg(test)]
mod tests {
    use super::super::{Frame, Hub, RemoteRuntime, read_frame, send_pending};
    use super::*;

    async fn wire(runtime: &RemoteRuntime) -> Vec<CoreCommand> {
        let mut bytes = Vec::new();
        send_pending(&runtime.shared, &mut bytes).await.unwrap();
        let mut input = bytes.as_slice();
        let mut commands = Vec::new();
        while let Some(Frame::CoreCommand { command }) = read_frame(&mut input).await.unwrap() {
            commands.push(command);
        }
        commands
    }

    #[tokio::test]
    async fn a_reset_declaration_and_its_stop_wait_together_for_the_launch_plan() {
        let hub = Hub::new();
        hub.create_local_session(
            "s".to_owned(),
            "codex".to_owned(),
            "/tmp".to_owned(),
            "test".to_owned(),
            crate::model::SessionOrigin::Web,
            false,
        );
        let bindings = format!(
            "{}s",
            crate::core::settings_keys::SESSION_MCP_BINDINGS_PREFIX
        );
        // A bound session whose launch plan is not prepared yet.
        hub.set_setting(bindings.clone(), serde_json::json!({"bindings": ["x"]}));
        let worker = super::super::tests::snapshot("s");
        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.clone()]);
        runtime.connect_for_test();
        let mut update = worker.launch.clone().unwrap();
        update.provider_version = "2".to_owned();
        runtime.reset(update);
        // Neither the declaration nor the stop leaves, and neither is refused:
        // the old worker keeps running instead of relaunching its old release.
        let early = wire(&runtime).await;
        assert!(early.is_empty(), "{early:?}");
        let reset = |command: &CoreCommand| match command {
            CoreCommand::EnsureSession { session } => session.adopt_only,
            CoreCommand::StopSession { command_id, .. } => command_id.starts_with("reset-"),
            _ => false,
        };
        assert_eq!(
            runtime
                .pending_for_test()
                .iter()
                .filter(|c| reset(c))
                .count(),
            2
        );
        // Once the plan is current, both leave in order.
        hub.set_setting(bindings, serde_json::Value::Null);
        let commands: Vec<_> = wire(&runtime).await.into_iter().filter(reset).collect();
        assert!(
            matches!(
                commands.as_slice(),
                [
                    CoreCommand::EnsureSession { session },
                    CoreCommand::StopSession { command_id, .. },
                ] if session.adopt_only && command_id.starts_with("reset-")
            ),
            "{commands:?}"
        );
        assert!(WAITING.lock().get("s").is_none());
    }

    fn bound_session(hub: &Hub, id: &str) -> String {
        hub.create_local_session(
            id.to_owned(),
            "codex".to_owned(),
            "/tmp".to_owned(),
            "test".to_owned(),
            crate::model::SessionOrigin::Web,
            false,
        );
        let bindings = format!(
            "{}{id}",
            crate::core::settings_keys::SESSION_MCP_BINDINGS_PREFIX
        );
        hub.set_setting(bindings.clone(), serde_json::json!({"bindings": ["x"]}));
        bindings
    }

    fn reset_stop(command: &CoreCommand) -> bool {
        matches!(command, CoreCommand::StopSession { command_id, .. } if command_id.starts_with("reset-"))
    }

    #[tokio::test]
    async fn a_same_release_reload_waits_for_its_launch_plan() {
        // The plan owner was bound to the worker being reset, so a reload's
        // declaration resolves no plan until a fresh owner is prepared. Its
        // stop must wait instead of relaunching from the Machine's cache
        // (2026-11-20, sess-1795152728753).
        let hub = Hub::new();
        let bindings = bound_session(&hub, "same-release");
        let worker = super::super::tests::snapshot("same-release");
        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.clone()]);
        runtime.connect_for_test();
        runtime.reset(worker.launch.clone().unwrap());
        let early = wire(&runtime).await;
        assert!(early.is_empty(), "{early:?}");
        assert!(runtime.pending_for_test().iter().any(reset_stop));
        hub.set_setting(bindings, serde_json::Value::Null);
        let commands = wire(&runtime).await;
        assert!(commands.iter().any(reset_stop), "{commands:?}");
        assert!(WAITING.lock().get("same-release").is_none());
    }

    #[tokio::test]
    async fn a_denied_reset_declaration_cancels_its_stop_and_keeps_the_worker() {
        let hub = Hub::new();
        bound_session(&hub, "denied");
        let worker = super::super::tests::snapshot("denied");
        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.clone()]);
        runtime.connect_for_test();
        runtime.reset(worker.launch.clone().unwrap());
        // The plan wait is exhausted: the declaration meets admission, which
        // denies it because no current plan exists.
        let expired = std::time::Instant::now()
            .checked_sub(PLAN_WAIT + Duration::from_secs(1))
            .unwrap();
        WAITING.lock().insert("denied".to_owned(), expired);
        let commands = wire(&runtime).await;
        assert!(!commands.iter().any(reset_stop), "{commands:?}");
        assert!(!runtime.pending_for_test().iter().any(reset_stop));
        assert!(!runtime.shared.resetting.lock().contains("denied"));
        assert!(runtime.shared.workers.lock().contains_key("denied"));
        assert_eq!(hub.status("denied"), Some(super::super::Status::Busy));
        assert!(WAITING.lock().get("denied").is_none());
    }

    #[tokio::test]
    async fn a_cancelled_clear_fails_closed_and_keeps_the_old_context_fenced() {
        let hub = Hub::new();
        bound_session(&hub, "kept");
        let worker = super::super::tests::snapshot("kept");
        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.clone()]);
        runtime.connect_for_test();
        assert!(super::super::apply_snapshot(&runtime.shared, &worker));
        hub.prepare_context_reset("kept");
        runtime.reset(worker.launch.clone().unwrap());
        let expired = std::time::Instant::now()
            .checked_sub(PLAN_WAIT + Duration::from_secs(1))
            .unwrap();
        WAITING.lock().insert("kept".to_owned(), expired);
        let commands = wire(&runtime).await;
        assert!(!commands.iter().any(reset_stop), "{commands:?}");
        // No fresh agent yet: the session needs a restart instead of
        // silently running the cleared context.
        assert_eq!(hub.status("kept"), Some(super::super::Status::Crashed));
        super::super::handle_frame(
            &runtime.shared,
            Frame::WorkerEvent {
                session_id: "kept".into(),
                worker_epoch: worker.worker_epoch.clone(),
                runtime_seq: 5,
                event: super::super::RuntimeEvent::ContextUsage {
                    used: 7,
                    size: 10,
                    raw: serde_json::Value::Null,
                    observed_at_ms: 1,
                },
                diagnostics: Vec::new(),
            },
            &mut tokio::io::sink(),
        )
        .await
        .unwrap();
        let meta = hub.session_info("kept").unwrap().meta;
        assert_eq!(meta.context_used, 0);
        assert_eq!(meta.agent_session_id, None);
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn stale_reset_declaration_cannot_overwrite_newer_pending_version() {
        let hub = Hub::new();
        hub.create_local_session(
            "superseded".to_owned(),
            "codex".to_owned(),
            "/tmp".to_owned(),
            "test".to_owned(),
            crate::model::SessionOrigin::Web,
            false,
        );
        let worker = super::super::tests::snapshot("superseded");
        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.clone()]);
        runtime.connect_for_test();

        let mut stale = worker.launch.clone().unwrap();
        stale.adopt_only = true;
        stale.cwd = "/tmp/old-cwd".to_owned();
        stale.mcp_plan = Some(Box::new(crate::mcp_binding::NativeLaunchPlan {
            schema: 1,
            command: "/bin/stale-plan".to_owned(),
            bindings: Vec::new(),
        }));
        runtime.reset(stale.clone());

        let key = "ensure:superseded";
        let v1 = runtime
            .shared
            .pending
            .lock()
            .version(key)
            .expect("initial ensure version");

        // Interleave a newer reset declaration (version v2) with a different cwd.
        let mut newer = worker.launch.clone().unwrap();
        newer.adopt_only = true;
        newer.cwd = "/tmp/new-cwd".to_owned();
        newer.mcp_plan = Some(Box::new(crate::mcp_binding::NativeLaunchPlan {
            schema: 1,
            command: "/bin/newer-plan".to_owned(),
            bindings: Vec::new(),
        }));
        runtime
            .shared
            .declarations
            .lock()
            .insert("superseded".to_owned(), newer.clone());
        let v2 = runtime.shared.pending.lock().insert(
            key.to_owned(),
            CoreCommand::EnsureSession {
                session: newer.clone(),
            },
        );
        assert!(v2 > v1);

        // Passing the stale v1 snapshot into `current()` must be skipped and
        // must NOT overwrite either `pending` (at v2) or `declarations`.
        let mut deferred = HashSet::new();
        assert!(
            !runtime.shared.pending.lock().update_if_version(
                key,
                v1,
                CoreCommand::EnsureSession {
                    session: stale.clone(),
                },
            ),
            "update_if_version must refuse stale version v1 once v2 is installed"
        );
        assert!(
            current(
                &runtime.shared,
                key,
                v1,
                CoreCommand::EnsureSession { session: stale },
                &mut deferred,
            )
            .is_none(),
            "stale snapshot must be skipped once a newer version exists"
        );
        assert!(
            deferred.contains("superseded"),
            "skipping a stale reset declaration must defer the session for this pass"
        );
        // Any reset stop ordered behind the skipped declaration in the same pass
        // must also wait rather than going out ahead of v2's EnsureSession.
        assert!(
            current(
                &runtime.shared,
                "reset-1",
                1,
                CoreCommand::StopSession {
                    session_id: "superseded".to_owned(),
                    command_id: "reset-1".to_owned(),
                },
                &mut deferred,
            )
            .is_none(),
            "reset stop must wait in the same pass when its stale declaration was skipped"
        );
        assert_eq!(runtime.shared.pending.lock().version(key), Some(v2));
        match runtime.shared.pending.lock().get(key) {
            Some(CoreCommand::EnsureSession { session }) => {
                assert_eq!(session.cwd, "/tmp/new-cwd");
                assert_eq!(
                    session.mcp_plan.as_ref().map(|p| p.command.as_str()),
                    Some("/bin/newer-plan")
                );
            }
            other => panic!("expected newer EnsureSession in pending, got {other:?}"),
        }
        assert_eq!(
            runtime
                .shared
                .declarations
                .lock()
                .get("superseded")
                .and_then(|d| d.mcp_plan.as_ref())
                .map(|p| p.command.as_str()),
            Some("/bin/newer-plan")
        );
    }

    #[tokio::test]
    #[allow(clippy::too_many_lines)]
    async fn a_denied_named_cross_release_reload_rolls_back_pin_declarations_and_config_startup() {
        let (sink, mut store_rx) = crate::core::StoreSink::channel(
            32,
            std::sync::Arc::new(crate::core::PersistenceHealth::default()),
        );
        let hub = Hub::with_store(Some(sink));
        let account: crate::provider_account::ProviderAccountId =
            "354e04a2-2a48-8d7c-b153-a5d18aa6725c".parse().unwrap();
        let old_behavior = crate::provider::legacy_behavior("codex");
        let new_behavior = crate::provider::legacy_behavior("claude-code");
        let initial_meta: crate::model::SessionMeta = serde_json::from_value(serde_json::json!({
            "id": "named-reload",
            "provider": "codex",
            "machine_id": "hawk",
            "workspace_id": "project",
            "cwd": "/tmp",
            "title": "named-reload",
            "status": "running",
            "owner_user_id": "owner-1",
            "provider_account_id": account,
            "provider_auth_generation": 2,
            "provider_version": "3.6.56",
            "provider_generation_digest": "sha256:old",
            "agent_session_id": "native-thread-1"
        }))
        .unwrap();
        let mut initial_meta = initial_meta;
        initial_meta.provider_behavior = Some(old_behavior.clone());
        hub.project_persisted_session(initial_meta.clone());
        hub.push(
            "named-reload",
            crate::core::Event::Update {
                update: serde_json::json!({
                    "sessionUpdate": "user_message_chunk",
                    "content": {"text": "hello"}
                }),
            },
        );
        let before = hub.session_info("named-reload").unwrap().meta;

        let mut worker = super::super::tests::snapshot("named-reload");
        worker.state = super::super::WorkerState::Running;
        worker.agent_session_id = Some("native-thread-1".into());
        let kept_launch = worker.launch.as_mut().unwrap();
        kept_launch.provider = "codex".into();
        kept_launch.provider_account_id = account.clone();
        kept_launch.provider_auth_generation = Some(2);
        kept_launch.provider_version = "3.6.56".into();
        kept_launch.provider_generation_digest = "sha256:old".into();
        kept_launch.provider_behavior = Some(old_behavior.clone());
        kept_launch.cwd = "/tmp".into();

        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.clone()]);
        runtime.connect_for_test();

        let carry = crate::core::NamedReleaseCarry {
            session_id: "named-reload".into(),
            auth_generation: 2,
            version: "3.6.58".into(),
            digest: "sha256:new".into(),
        };
        hub.begin_provider_reload(
            &before,
            "3.6.58",
            "sha256:new",
            &new_behavior,
            true,
            Some(&carry),
        )
        .unwrap();
        let mut update_launch = worker.launch.clone().unwrap();
        update_launch.provider_version = "3.6.58".into();
        update_launch.provider_generation_digest = "sha256:new".into();
        update_launch.provider_behavior = Some(new_behavior);
        runtime.reset(update_launch);

        // Simulate a stale rejected epoch recorded during the 3.6.58 mismatch window.
        runtime
            .shared
            .rejected_worker_epochs
            .lock()
            .insert(("named-reload".into(), worker.worker_epoch.clone()));

        // Spawn a FIFO store-writer task that records writes in arrival order
        // and acknowledges `StoreWrite::RollbackProvider`.
        let acks = hub.store_ack_sink();
        let writer_task = tokio::spawn(async move {
            let mut ops = Vec::new();
            while let Some(write) = store_rx.recv().await {
                match write {
                    crate::core::StoreWrite::PutSetting { key, value }
                        if key.starts_with(
                            crate::core::settings_keys::SESSION_PROVIDER_RELOAD_ROLLBACK_PREFIX,
                        ) =>
                    {
                        ops.push(if value.is_null() {
                            "clear_rollback".to_owned()
                        } else {
                            "persist_rollback".to_owned()
                        });
                    }
                    crate::core::StoreWrite::ReloadProvider(meta) => {
                        ops.push(format!("reload:{}", meta.provider_version));
                    }
                    crate::core::StoreWrite::RollbackProvider {
                        meta,
                        expected_target_version,
                        expected_target_digest,
                        ack_id,
                    } => {
                        ops.push(format!(
                            "rollback:{}<-{}@{}",
                            meta.provider_version, expected_target_version, expected_target_digest
                        ));
                        if let Some(id) = ack_id {
                            acks.complete(id, Ok(true));
                        }
                    }
                    _ => {}
                }
            }
            ops
        });

        // No native_store is configured on this test runtime, so admission denies
        // the named-account reset declaration before its stop leaves.
        let commands = wire(&runtime).await;
        assert!(!commands.iter().any(reset_stop), "{commands:?}");
        assert!(!runtime.pending_for_test().iter().any(reset_stop));

        let after = hub.session_info("named-reload").unwrap().meta;
        assert_eq!(after.status, Status::Running);
        assert_eq!(after.provider_version, "3.6.56");
        assert_eq!(after.provider_generation_digest, "sha256:old");
        assert_eq!(after.provider_behavior, Some(old_behavior));
        assert!(after.provider_update.is_none());
        assert!(hub.automatic_update_failed_within(
            "hawk",
            "codex",
            "sha256:new",
            Duration::from_secs(60),
        ));
        assert_eq!(
            runtime
                .shared
                .declarations
                .lock()
                .get("named-reload")
                .map(|d| (
                    d.provider_version.as_str(),
                    d.provider_generation_digest.as_str()
                )),
            Some(("3.6.56", "sha256:old"))
        );
        assert!(
            !runtime
                .shared
                .config_startups
                .lock()
                .contains("named-reload")
        );
        assert!(
            !runtime
                .shared
                .rejected_worker_epochs
                .lock()
                .contains(&("named-reload".into(), worker.worker_epoch))
        );

        drop(runtime);
        drop(hub);
        let ops = writer_task.await.unwrap();
        assert_eq!(
            ops,
            vec![
                "persist_rollback",
                "reload:3.6.58",
                "rollback:3.6.56<-3.6.58@sha256:new",
                "clear_rollback",
            ]
        );
    }

    #[tokio::test]
    async fn a_denied_cross_release_reload_without_matching_worker_fails_closed() {
        let hub = Hub::new();
        let account: crate::provider_account::ProviderAccountId =
            "354e04a2-2a48-8d7c-b153-a5d18aa6725c".parse().unwrap();
        let behavior = crate::provider::legacy_behavior("codex");
        let mut initial_meta: crate::model::SessionMeta =
            serde_json::from_value(serde_json::json!({
                "id": "named-mismatch",
                "provider": "codex",
                "machine_id": "hawk",
                "workspace_id": "project",
                "cwd": "/tmp",
                "title": "named-mismatch",
                "status": "running",
                "owner_user_id": "owner-1",
                "provider_account_id": account,
                "provider_auth_generation": 2,
                "provider_version": "3.6.56",
                "provider_generation_digest": "sha256:old",
                "agent_session_id": "native-thread-2"
            }))
            .unwrap();
        initial_meta.provider_behavior = Some(behavior.clone());
        hub.project_persisted_session(initial_meta);
        hub.push(
            "named-mismatch",
            crate::core::Event::Update {
                update: serde_json::json!({
                    "sessionUpdate": "user_message_chunk",
                    "content": {"text": "hello"}
                }),
            },
        );
        let before = hub.session_info("named-mismatch").unwrap().meta;

        // Cached worker has an unexpected older release that does NOT match rollback.
        let mut worker = super::super::tests::snapshot("named-mismatch");
        worker.state = super::super::WorkerState::Running;
        let kept_launch = worker.launch.as_mut().unwrap();
        kept_launch.provider = "codex".into();
        kept_launch.provider_account_id = account.clone();
        kept_launch.provider_auth_generation = Some(2);
        kept_launch.provider_version = "3.6.55".into();
        kept_launch.provider_generation_digest = "sha256:other".into();
        kept_launch.cwd = "/tmp".into();
        let mut update_launch = kept_launch.clone();
        update_launch.provider_version = "3.6.58".into();
        update_launch.provider_generation_digest = "sha256:new".into();

        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker]);
        runtime.connect_for_test();
        let carry = crate::core::NamedReleaseCarry {
            session_id: "named-mismatch".into(),
            auth_generation: 2,
            version: "3.6.58".into(),
            digest: "sha256:new".into(),
        };
        hub.begin_provider_reload(
            &before,
            "3.6.58",
            "sha256:new",
            &behavior,
            false,
            Some(&carry),
        )
        .unwrap();
        runtime.reset(update_launch);

        let commands = wire(&runtime).await;
        assert!(!commands.iter().any(reset_stop), "{commands:?}");
        assert_eq!(hub.status("named-mismatch"), Some(Status::Crashed));
        assert!(
            !runtime
                .shared
                .declarations
                .lock()
                .contains_key("named-mismatch")
        );
        assert!(
            !runtime
                .shared
                .config_startups
                .lock()
                .contains("named-mismatch")
        );
    }

    fn named_reload_fixture(
        id: &str,
        store_sink: Option<crate::core::StoreSink>,
    ) -> (
        Hub,
        std::sync::Arc<RemoteRuntime>,
        WorkerSnapshot,
        crate::model::SessionMeta,
        cowboy_provider_sdk::ProviderBehaviorContract,
    ) {
        let hub = Hub::with_store(store_sink);
        let account: crate::provider_account::ProviderAccountId =
            "354e04a2-2a48-8d7c-b153-a5d18aa6725c".parse().unwrap();
        let old_behavior = crate::provider::legacy_behavior("codex");
        let mut initial_meta: crate::model::SessionMeta =
            serde_json::from_value(serde_json::json!({
                "id": id,
                "provider": "codex",
                "machine_id": "hawk",
                "workspace_id": "project",
                "cwd": "/tmp",
                "title": id,
                "status": "running",
                "owner_user_id": "owner-1",
                "provider_account_id": account,
                "provider_auth_generation": 2,
                "provider_version": "3.6.56",
                "provider_generation_digest": "sha256:old",
                "agent_session_id": "native-thread-1"
            }))
            .unwrap();
        initial_meta.provider_behavior = Some(old_behavior.clone());
        hub.project_persisted_session(initial_meta);
        hub.push(
            id,
            crate::core::Event::Update {
                update: serde_json::json!({
                    "sessionUpdate": "user_message_chunk",
                    "content": {"text": "hello"}
                }),
            },
        );
        let before = hub.session_info(id).unwrap().meta;

        let mut worker = super::super::tests::snapshot(id);
        worker.state = WorkerState::Running;
        worker.agent_session_id = Some("native-thread-1".into());
        let kept_launch = worker.launch.as_mut().unwrap();
        kept_launch.provider = "codex".into();
        kept_launch.provider_account_id = account;
        kept_launch.provider_auth_generation = Some(2);
        kept_launch.provider_version = "3.6.56".into();
        kept_launch.provider_generation_digest = "sha256:old".into();
        kept_launch.provider_behavior = Some(old_behavior.clone());
        kept_launch.cwd = "/tmp".into();

        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.clone()]);
        runtime.connect_for_test();
        (hub, runtime, worker, before, old_behavior)
    }

    #[tokio::test]
    async fn cancelled_clear_and_mismatched_reload_requeue_held_prompts_before_reopening() {
        // F2: held prompt queued behind a Clear that fails admission MUST be
        // returned to Hub queue rather than sent to the cleared old worker.
        let hub = Hub::new();
        bound_session(&hub, "clear-prompt");
        let worker = super::super::tests::snapshot("clear-prompt");
        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.clone()]);
        runtime.connect_for_test();
        assert!(super::super::apply_snapshot(&runtime.shared, &worker));
        hub.prepare_context_reset("clear-prompt");
        runtime.reset(worker.launch.clone().unwrap());
        runtime.shared.pending.lock().insert(
            "prompt-held-clear".into(),
            CoreCommand::Prompt {
                session_id: "clear-prompt".into(),
                command_id: "prompt-held-clear".into(),
                turn_id: "turn-held-1".into(),
                content: vec![serde_json::json!({"type": "text", "text": "after clear"})],
                cmid: Some("cmid-held-clear".into()),
                trace: None,
                echo_artifacts: false,
                observe_subagents: false,
                expected_worker_epoch: None,
                acknowledged_uncertain_sequence: None,
            },
        );
        let expired = std::time::Instant::now()
            .checked_sub(PLAN_WAIT + Duration::from_secs(1))
            .unwrap();
        WAITING.lock().insert("clear-prompt".to_owned(), expired);

        let commands = wire(&runtime).await;
        assert!(
            !commands
                .iter()
                .any(|c| matches!(c, CoreCommand::Prompt { .. })),
            "held prompt must NOT be sent to cleared old worker: {commands:?}"
        );
        assert!(
            !runtime
                .shared
                .pending
                .lock()
                .contains_key("prompt-held-clear"),
            "held prompt must be removed from pending by fail_config_startup"
        );
        assert_eq!(hub.status("clear-prompt"), Some(Status::Crashed));
        assert!(
            hub.has_queued_cmid("clear-prompt", "cmid-held-clear"),
            "held prompt must be returned to Hub queue"
        );
    }

    #[tokio::test]
    async fn skipped_reset_declaration_defers_its_stop_in_the_same_pass() {
        // F3 (Controller): if EnsureSession(adopt_only) returns Skipped in
        // send_pending (e.g. fenced before write), its StopSession("reset-...")
        // must NOT leave in the same pass.
        let hub = Hub::new();
        hub.create_local_session(
            "skip-defer".to_owned(),
            "codex".to_owned(),
            "/tmp".to_owned(),
            "test".to_owned(),
            crate::model::SessionOrigin::Web,
            false,
        );
        let worker = super::super::tests::snapshot("skip-defer");
        let runtime = RemoteRuntime::for_test(hub, vec![worker.clone()]);
        runtime.connect_for_test();
        runtime.reset(worker.launch.unwrap());
        runtime
            .shared
            .fenced_commands
            .lock()
            .insert("ensure:skip-defer".into());

        // Clear the fence after the snapshot is taken inside send_pending? Even
        // simpler: simulate Skipped via shutdown=false + pending version check
        // by fencing ensure:skip-defer only during send: here fenced_commands
        // skips ensure at line 1915, so instead test when native_admission::send
        // itself returns Skipped by removing ensure right before write or
        // shutting down. Directly verify shutdown makes send return Skipped
        // and defers the stop.
        runtime
            .shared
            .fenced_commands
            .lock()
            .remove("ensure:skip-defer");
        runtime
            .shared
            .shutdown
            .store(true, std::sync::atomic::Ordering::Release);
        let commands = wire(&runtime).await;
        assert!(
            !commands.iter().any(reset_stop),
            "reset stop must never leave when its declaration was skipped: {commands:?}"
        );
    }

    #[tokio::test]
    async fn attempted_reset_stop_after_reconnect_never_rolls_back_hub() {
        // F4: if the reset stop is in `attempted_sends` (surviving reconnect
        // after `sent` was cleared), a denied replay of `ensure:<id>` must NOT
        // withdraw the stop or roll back Hub over a possibly completed reset.
        let (hub, runtime, worker, before, old_behavior) =
            named_reload_fixture("attempted-stop", None);
        let carry = crate::core::NamedReleaseCarry {
            session_id: "attempted-stop".into(),
            auth_generation: 2,
            version: "3.6.58".into(),
            digest: "sha256:new".into(),
        };
        hub.begin_provider_reload(
            &before,
            "3.6.58",
            "sha256:new",
            &old_behavior,
            false,
            Some(&carry),
        )
        .unwrap();
        let mut update_launch = worker.launch.clone().unwrap();
        update_launch.provider_version = "3.6.58".into();
        update_launch.provider_generation_digest = "sha256:new".into();
        runtime.reset(update_launch);

        let stop_id = runtime
            .shared
            .active_reset_commands
            .lock()
            .get("attempted-stop")
            .cloned()
            .expect("active reset stop");
        // Reconnect cleared `sent`, but `attempted_sends` retains the stop.
        runtime.shared.sent.lock().clear();
        runtime
            .shared
            .attempted_sends
            .lock()
            .insert(stop_id.clone());

        let _commands = wire(&runtime).await;
        // Stop was NOT withdrawn and Hub was NOT rolled back to 3.6.56!
        assert!(
            runtime.shared.pending.lock().contains_key(&stop_id),
            "already-attempted reset stop must not be withdrawn"
        );
        assert!(runtime.shared.resetting.lock().contains("attempted-stop"));
        assert_eq!(
            hub.session_info("attempted-stop")
                .unwrap()
                .meta
                .provider_version,
            "3.6.58"
        );
    }

    #[tokio::test]
    async fn rollback_rejects_placeholder_different_native_thread_system_and_behavior_mismatch() {
        // F5: rollback must reject broker- placeholders, different native IDs,
        // mismatched `system` flag, and mismatched `provider_behavior`.
        enum BadCase {
            Placeholder,
            DifferentThread,
            SystemMismatch,
            BehaviorMismatch,
        }
        for (idx, case) in [
            BadCase::Placeholder,
            BadCase::DifferentThread,
            BadCase::SystemMismatch,
            BadCase::BehaviorMismatch,
        ]
        .into_iter()
        .enumerate()
        {
            let id = format!("f5-case-{idx}");
            let (hub, runtime, mut worker, before, old_behavior) = named_reload_fixture(&id, None);
            match case {
                BadCase::Placeholder => worker.worker_epoch = format!("broker-{id}"),
                BadCase::DifferentThread => worker.agent_session_id = Some("other-thread".into()),
                BadCase::SystemMismatch => worker.launch.as_mut().unwrap().system = true,
                BadCase::BehaviorMismatch => {
                    worker.launch.as_mut().unwrap().provider_behavior =
                        Some(crate::provider::legacy_behavior("claude-code"));
                }
            }
            runtime
                .shared
                .workers
                .lock()
                .insert(id.clone(), worker.clone());

            let carry = crate::core::NamedReleaseCarry {
                session_id: id.clone(),
                auth_generation: 2,
                version: "3.6.58".into(),
                digest: "sha256:new".into(),
            };
            hub.begin_provider_reload(
                &before,
                "3.6.58",
                "sha256:new",
                &old_behavior,
                false,
                Some(&carry),
            )
            .unwrap();
            let mut update = worker.launch.clone().unwrap();
            update.provider_version = "3.6.58".into();
            update.provider_generation_digest = "sha256:new".into();
            runtime.reset(update);

            let _ = wire(&runtime).await;
            let meta = hub.session_info(&id).unwrap().meta;
            assert_eq!(
                meta.provider_version, "3.6.58",
                "case {idx}: invalid surviving worker must NOT trigger rollback"
            );
            assert_eq!(meta.status, Status::Crashed, "case {idx}: must fail closed");
        }
    }

    #[tokio::test]
    async fn rollback_fails_closed_when_store_rejects_or_target_mismatch_occurs() {
        // F6: when the store channel is closed (StoreRejected) OR when the
        // store writer acknowledges Ok(false) (row moved off target), Hub must
        // NOT roll back to 3.6.56 and must fail closed without sending prompts.
        for store_closed in [true, false] {
            let id = if store_closed {
                "f6-store-closed"
            } else {
                "f6-target-mismatch"
            };
            let (sink, mut store_rx) = crate::core::StoreSink::channel(
                16,
                std::sync::Arc::new(crate::core::PersistenceHealth::default()),
            );
            let (hub, runtime, worker, before, old_behavior) = named_reload_fixture(id, Some(sink));
            let carry = crate::core::NamedReleaseCarry {
                session_id: id.into(),
                auth_generation: 2,
                version: "3.6.58".into(),
                digest: "sha256:new".into(),
            };
            hub.begin_provider_reload(
                &before,
                "3.6.58",
                "sha256:new",
                &old_behavior,
                false,
                Some(&carry),
            )
            .unwrap();
            let mut update = worker.launch.clone().unwrap();
            update.provider_version = "3.6.58".into();
            update.provider_generation_digest = "sha256:new".into();
            runtime.reset(update);
            runtime.shared.pending.lock().insert(
                format!("prompt-{id}"),
                CoreCommand::Prompt {
                    session_id: id.into(),
                    command_id: format!("prompt-{id}"),
                    turn_id: "turn-f6".into(),
                    content: vec![serde_json::json!({"type": "text", "text": "hold me"})],
                    cmid: Some(format!("cmid-{id}")),
                    trace: None,
                    echo_artifacts: false,
                    observe_subagents: false,
                    expected_worker_epoch: None,
                    acknowledged_uncertain_sequence: None,
                },
            );

            let acks = hub.store_ack_sink();
            let handle = if store_closed {
                drop(store_rx);
                None
            } else {
                Some(tokio::spawn(async move {
                    while let Some(write) = store_rx.recv().await {
                        if let crate::core::StoreWrite::RollbackProvider {
                            ack_id: Some(ack_id),
                            ..
                        } = write
                        {
                            acks.complete(ack_id, Ok(false));
                        }
                    }
                }))
            };

            let commands = wire(&runtime).await;
            assert!(
                !commands
                    .iter()
                    .any(|c| matches!(c, CoreCommand::Prompt { .. }))
            );
            let meta = hub.session_info(id).unwrap().meta;
            assert_eq!(
                meta.provider_version, "3.6.58",
                "Hub must not roll back when SQL did not confirm rollback"
            );
            assert_eq!(meta.status, Status::Crashed);
            assert!(
                hub.has_queued_cmid(id, &format!("cmid-{id}")),
                "held prompt returned to queue"
            );

            drop(runtime);
            drop(hub);
            if let Some(handle) = handle {
                handle.await.unwrap();
            }
        }
    }

    #[tokio::test]
    async fn default_account_mismatch_and_idle_stale_mcp_plan_fail_closed_without_sending_prompts()
    {
        // F8 part 1: default account without execution_binding whose worker
        // release mismatches Hub must NOT be reported running or keep its declaration.
        let hub = Hub::new();
        bound_session(&hub, "def-mismatch");
        let mut worker = super::super::tests::snapshot("def-mismatch");
        worker.state = WorkerState::Running;
        worker.launch.as_mut().unwrap().provider_version = "1.0.0".into();
        worker.launch.as_mut().unwrap().provider_generation_digest = "sha256:v1".into();
        let runtime = RemoteRuntime::for_test(hub.clone(), vec![worker.clone()]);
        runtime.connect_for_test();
        let mut update = worker.launch.clone().unwrap();
        update.provider_version = "2.0.0".into();
        update.provider_generation_digest = "sha256:v2".into();
        runtime.reset(update);
        let expired = std::time::Instant::now()
            .checked_sub(PLAN_WAIT + Duration::from_secs(1))
            .unwrap();
        WAITING.lock().insert("def-mismatch".to_owned(), expired);

        let _ = wire(&runtime).await;
        assert_eq!(hub.status("def-mismatch"), Some(Status::Crashed));
        assert!(
            !runtime
                .shared
                .declarations
                .lock()
                .contains_key("def-mismatch")
        );

        // F8 part 2: idle (`Running`) worker whose MCP launch policy is not
        // current must fail closed and requeue waiting prompts instead of
        // releasing them to the stale plan.
        let hub2 = Hub::new();
        bound_session(&hub2, "stale-mcp-idle");
        let mut idle_worker = super::super::tests::snapshot("stale-mcp-idle");
        idle_worker.state = WorkerState::Running;
        let runtime2 = RemoteRuntime::for_test(hub2.clone(), vec![idle_worker.clone()]);
        runtime2.connect_for_test();
        runtime2.reset(idle_worker.launch.unwrap());
        runtime2.shared.pending.lock().insert(
            "prompt-stale-mcp".into(),
            CoreCommand::Prompt {
                session_id: "stale-mcp-idle".into(),
                command_id: "prompt-stale-mcp".into(),
                turn_id: "turn-stale".into(),
                content: vec![serde_json::json!({"type": "text", "text": "needs new mcp"})],
                cmid: Some("cmid-stale-mcp".into()),
                trace: None,
                echo_artifacts: false,
                observe_subagents: false,
                expected_worker_epoch: None,
                acknowledged_uncertain_sequence: None,
            },
        );
        WAITING.lock().insert("stale-mcp-idle".to_owned(), expired);

        let commands2 = wire(&runtime2).await;
        assert!(
            !commands2
                .iter()
                .any(|c| matches!(c, CoreCommand::Prompt { .. })),
            "waiting prompt must NOT be sent to idle worker with stale MCP plan"
        );
        assert_eq!(hub2.status("stale-mcp-idle"), Some(Status::Crashed));
        assert!(
            !runtime2
                .shared
                .declarations
                .lock()
                .contains_key("stale-mcp-idle")
        );
        assert!(hub2.has_queued_cmid("stale-mcp-idle", "cmid-stale-mcp"));
    }

    #[tokio::test]
    async fn stale_denied_version_cannot_cancel_newer_reset_or_remove_its_declaration() {
        // F9: an older denied (key, version) must not withdraw a newer reset's
        // stop, consume its rollback, or delete its newer `ensure:<id>`.
        let (hub, runtime, worker, before, old_behavior) =
            named_reload_fixture("stale-deny-f9", None);
        let carry = crate::core::NamedReleaseCarry {
            session_id: "stale-deny-f9".into(),
            auth_generation: 2,
            version: "3.6.58".into(),
            digest: "sha256:new".into(),
        };
        hub.begin_provider_reload(
            &before,
            "3.6.58",
            "sha256:new",
            &old_behavior,
            false,
            Some(&carry),
        )
        .unwrap();
        let mut stale_launch = worker.launch.clone().unwrap();
        stale_launch.provider_version = "3.6.57".into();
        stale_launch.provider_generation_digest = "sha256:stale".into();
        runtime.reset(stale_launch.clone());
        let stale_version = runtime
            .shared
            .pending
            .lock()
            .version("ensure:stale-deny-f9")
            .unwrap();

        // A newer reset replaces `ensure:stale-deny-f9` and installs a new stop.
        let mut newer_launch = worker.launch.clone().unwrap();
        newer_launch.provider_version = "3.6.58".into();
        newer_launch.provider_generation_digest = "sha256:new".into();
        runtime.reset(newer_launch.clone());
        let newer_stop = runtime
            .shared
            .active_reset_commands
            .lock()
            .get("stale-deny-f9")
            .cloned()
            .unwrap();

        stale_launch.adopt_only = true;
        denied(
            &runtime.shared,
            "ensure:stale-deny-f9".into(),
            stale_version,
            &CoreCommand::EnsureSession {
                session: stale_launch,
            },
        )
        .await
        .unwrap();

        assert!(
            runtime
                .shared
                .pending
                .lock()
                .contains_key("ensure:stale-deny-f9"),
            "newer ensure declaration must remain untouched"
        );
        assert!(
            runtime.shared.pending.lock().contains_key(&newer_stop),
            "newer reset stop must remain untouched"
        );
        assert_eq!(
            hub.session_info("stale-deny-f9")
                .unwrap()
                .meta
                .provider_version,
            "3.6.58"
        );
    }

    #[test]
    fn reconcile_provider_release_clears_abandoned_update_and_never_charges_surviving_digest() {
        // F11: when reconciliation restores the surviving release for a default
        // account, `provider_update` and the persisted rollback setting must be
        // cleared immediately so a subsequent Running settlement does not treat
        // the abandoned target as finished and cancellation never charges the
        // surviving digest as failed.
        let hub = Hub::new();
        let behavior = crate::provider::legacy_behavior("codex");
        let mut initial_meta: crate::model::SessionMeta =
            serde_json::from_value(serde_json::json!({
                "id": "reconcile-f11",
                "provider": "codex",
                "machine_id": "hawk",
                "workspace_id": "project",
                "cwd": "/tmp",
                "title": "reconcile-f11",
                "status": "running",
                "provider_version": "3.6.56",
                "provider_generation_digest": "sha256:surviving",
                "agent_session_id": "native-f11"
            }))
            .unwrap();
        initial_meta.provider_behavior = Some(behavior.clone());
        hub.project_persisted_session(initial_meta);
        hub.push(
            "reconcile-f11",
            crate::core::Event::Update {
                update: serde_json::json!({
                    "sessionUpdate": "user_message_chunk",
                    "content": {"text": "hi"}
                }),
            },
        );
        let before = hub.session_info("reconcile-f11").unwrap().meta;
        hub.begin_provider_reload(&before, "3.6.58", "sha256:target", &behavior, true, None)
            .unwrap();
        let rollback_key = format!(
            "{}reconcile-f11",
            crate::core::settings_keys::SESSION_PROVIDER_RELOAD_ROLLBACK_PREFIX
        );
        assert!(hub.setting(&rollback_key).is_some());

        let mut surviving = super::super::tests::snapshot("reconcile-f11");
        surviving.state = WorkerState::Running;
        surviving.agent_session_id = Some("native-f11".into());
        let launch = surviving.launch.as_mut().unwrap();
        launch.provider = "codex".into();
        launch.provider_version = "3.6.56".into();
        launch.provider_generation_digest = "sha256:surviving".into();
        launch.provider_behavior = Some(behavior);
        launch.cwd = "/tmp".into();

        hub.reconcile_provider_release(&surviving);
        let reconciled = hub.session_info("reconcile-f11").unwrap().meta;
        assert_eq!(reconciled.provider_version, "3.6.56");
        assert!(
            reconciled.provider_update.is_none(),
            "reconciliation must settle abandoned provider_update"
        );
        assert!(
            hub.setting(&rollback_key).is_none(),
            "reconciliation must clear persisted rollback setting"
        );

        // Even if a late cancellation now runs against the reconciled session,
        // it must NEVER charge automatic_update_failure to sha256:surviving.
        let _ = hub.prepare_provider_reload_rollback(
            "reconcile-f11",
            Some(&surviving),
            ("3.6.58", "sha256:target"),
            false,
        );
        assert!(
            !hub.automatic_update_failed_within(
                "hawk",
                "codex",
                "sha256:surviving",
                Duration::from_secs(60),
            ),
            "surviving release digest must never be charged as a failed update"
        );
    }
}
