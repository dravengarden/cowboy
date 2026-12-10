//! Serialized worker ownership at the broker lifecycle and spawn boundaries.
use super::super::*;

impl Broker {
    pub(in crate::machine_broker) async fn launch_worker_process(
        &self,
        session: &StartSession,
        mut command: Command,
        provider: Option<&crate::machine_plugins::ProviderLaunchContext>,
        lease: Option<crate::account_admission::Lease>,
        dispatch_id: Option<uuid::Uuid>,
    ) -> Result<worker_launch::WorkerExit> {
        // Close the final race between the async owner check above and spawn:
        // two concurrent launch tasks must never overwrite each other's PID.
        // `Command::spawn` is synchronous, so this lock is not held across an
        // await point. Pre-verify any carried release off Tokio before taking locks.
        let launch_portable = provider.and_then(|p| p.portable_auth_evidence.as_ref());
        let launch_native_donor = provider.and_then(|p| p.native_donor_auth_evidence.as_ref());
        let carry_proof = account_worker::prepare_carry_async(
            &self.args.provider_store,
            session,
            launch_portable.cloned(),
        )
        .await?;
        let serialized_unit = self
            .serialized_worker_unit(session, lease.as_ref(), dispatch_id)
            .await?;
        self.check_worker_launch_allowed(&session.session_id)?;
        let mut direct_workers = if self.args.spawn_mode == SpawnMode::Direct {
            let workers = self.direct_worker_pids.lock();
            ensure!(
                !self
                    .direct_worker_trees
                    .lock()
                    .contains(&session.session_id),
                "previous direct worker subtree exit is unconfirmed"
            );
            ensure!(
                !workers.contains_key(&session.session_id),
                "direct worker {} acquired a process owner during launch",
                session.session_id
            );
            Some(workers)
        } else {
            None
        };
        let containment = if lease.is_some()
            || (self.args.spawn_mode == SpawnMode::Direct
                && !session.provider_account_id.is_default())
        {
            Some(
                crate::cgroup::Containment::prepare(&mut command).context(if lease.is_some() {
                    "containment_unavailable"
                } else {
                    "preparing named Direct worker containment"
                })?,
            )
        } else {
            None
        };
        let mut launch_owner = None;
        // Every named launch invalidates earlier proof, including switching
        // from Direct to systemd. A failed spawn leaves no process to reap.
        let mut spawn = || {
            let owner = self.begin_agent_launch_owner(session, &mut command)?;
            let result = account_worker::spawn_bound(
                &mut command,
                &self.args.provider_store,
                session,
                if self.args.spawn_mode == SpawnMode::Direct {
                    containment
                        .as_ref()
                        .map(crate::cgroup::Containment::identity)
                } else {
                    None
                },
                carry_proof.as_ref(),
                launch_portable,
                launch_native_donor,
            )
            .context(match self.args.spawn_mode {
                SpawnMode::Direct => "spawning worker process",
                SpawnMode::SystemdUser => "starting transient worker unit",
            });
            launch_owner = Some(self.settle_nonstart_agent_launch(owner, result.is_err())?);
            result
        };
        let (child, contained_launch) = if let Some(lease) = &lease {
            let identity = containment
                .as_ref()
                .expect("serialized containment")
                .identity();
            lease.spawn_bound(
                identity,
                serialized_unit
                    .as_ref()
                    .map(|(unit, cgroup, _)| (unit.as_str(), Some(cgroup.as_str()))),
                dispatch_id,
                spawn,
            )?
        } else {
            spawn()?
        };
        if let Some(lease) = &lease
            && let Err(error) = lease.note_worker_launch(contained_launch)
        {
            // Dispatch is already durable via containment. Do not abandon
            // the reaper on an uncertain secondary journal update.
            tracing::warn!(%error, "serialized worker launch id update unconfirmed");
        }
        let mut launch_owner = launch_owner.context("missing durable launch intent")?;
        let session_id = session.session_id.clone();
        let direct_pid = register_direct_pid(&mut direct_workers, &child, &session_id)?;
        self.note_agent_launch_pid(&mut launch_owner, direct_pid);
        drop(direct_workers);
        let direct_worker_pids = Arc::clone(&self.direct_worker_pids);
        let direct_worker_trees = Arc::clone(&self.direct_worker_trees);
        let provider_store = Arc::clone(&self.args.provider_store);
        let provider_account = session.provider_account_id.clone();
        let systemd_unit = (self.args.spawn_mode == SpawnMode::SystemdUser
            && contained_launch.is_some())
        .then(|| {
            format!(
                "{}.service",
                worker_unit_name(&self.args.socket, &session_id)
            )
        });
        if containment.is_some() && direct_pid.is_some() {
            direct_worker_trees.lock().insert(session_id.clone());
        }
        let (exit_tx, exit_rx) = oneshot::channel();
        tokio::spawn(reap_admitted_worker(WorkerReaper {
            child,
            provider_store,
            launch_owner,
            session_id,
            systemd_unit,
            contained_launch,
            provider_account,
            containment,
            direct_worker_pids,
            direct_worker_trees,
            direct_pid,
            lease,
            exit_tx,
        }));
        Ok(exit_rx)
    }
}

impl Broker {
    pub(in crate::machine_broker) fn worker_admission_required(
        &self,
        session: &StartSession,
    ) -> Result<bool> {
        let admissions = &self.args.provider_store.admissions;
        Ok(
            admissions.policy(&session.provider, &session.provider_account_id)?
                == crate::account_admission::AdmissionPolicy::Serialized
                || admissions
                    .query(&session.provider, &session.provider_account_id)?
                    .is_some(),
        )
    }

    fn require_serialized_protocol(&self, session: &StartSession) -> Result<()> {
        let protocol = self
            .controller
            .lock()
            .as_ref()
            .and_then(|controller| controller.outer_machine_protocol);
        if protocol.is_some_and(|protocol| {
            protocol < crate::machine_protocol::SERIALIZED_ACCOUNT_ADMISSION_PROTOCOL_VERSION
        }) {
            let admissions = &self.args.provider_store.admissions;
            ensure!(
                admissions.policy(&session.provider, &session.provider_account_id)?
                    == crate::account_admission::AdmissionPolicy::Concurrent
                    && admissions
                        .query(&session.provider, &session.provider_account_id)?
                        .is_none(),
                "broker_capability_missing"
            );
        }
        Ok(())
    }

    async fn serialized_worker_unit(
        &self,
        session: &StartSession,
        lease: Option<&crate::account_admission::Lease>,
        dispatch_id: Option<uuid::Uuid>,
    ) -> Result<Option<(String, String, uuid::Uuid)>> {
        Ok(
            if lease.is_some() && self.args.spawn_mode == SpawnMode::SystemdUser {
                let unit = format!(
                    "{}.service",
                    worker_unit_name(&self.args.socket, &session.session_id)
                );
                let cgroup =
                    crate::account_admission::worker_unit_cgroup(&self.args.provider_store, &unit)
                        .await
                        .context("containment_unavailable")?;
                let dispatch = dispatch_id.context("serialized worker dispatch id missing")?;
                Some((unit, cgroup, dispatch))
            } else {
                None
            },
        )
    }

    pub(in crate::machine_broker) fn claim_worker_spawn(
        &self,
        session: &StartSession,
    ) -> Result<Option<crate::account_admission::Lease>> {
        self.require_serialized_protocol(session)?;
        self.args.provider_store.admissions.reserve(
            &session.provider,
            &session.provider_account_id,
            crate::machine_protocol::account_admission::HolderKind::Worker,
            &uuid::Uuid::new_v4().to_string(),
            Some(&session.agent_key()),
        )
    }

    pub(in crate::machine_broker) fn claim_worker_replacement(
        &self,
        session: &StartSession,
    ) -> Result<Option<crate::account_admission::Lease>> {
        self.require_serialized_protocol(session)?;
        self.args.provider_store.admissions.replace_worker(
            &session.provider,
            &session.provider_account_id,
            &session.agent_key(),
        )
    }

    pub(in crate::machine_broker) fn claim_worker_ensure(
        &self,
        session: &StartSession,
    ) -> Result<Option<crate::account_admission::Lease>> {
        self.require_serialized_protocol(session)?;
        let admissions = &self.args.provider_store.admissions;
        let Some(holder) = admissions.query(&session.provider, &session.provider_account_id)?
        else {
            return if session.adopt_only {
                Ok(None)
            } else {
                self.claim_worker_spawn(session)
            };
        };
        use crate::machine_protocol::account_admission::{AdmissionState, HolderKind};
        if holder.busy.holder_kind != HolderKind::Worker
            || holder.session_id.as_deref() != Some(&session.session_id)
            || holder.state == AdmissionState::Stopping
        {
            return Err(holder.busy.into());
        }
        if session.adopt_only || self.launching.lock().contains(&session.session_id) {
            return Ok(None);
        }
        let worker = self
            .workers
            .lock()
            .get(&session.session_id)
            .map(|peer| peer.snapshot.clone());
        match worker {
            Some(worker)
                if worker_launch::should_recycle_for_explicit_revive(
                    &worker,
                    &self.desired_generation.lock(),
                ) =>
            {
                self.claim_worker_replacement(session)
            }
            Some(_) => Ok(None),
            // A worker may be about to reconnect to a restarted broker;
            // a declaration is not permission to take or stop its lifetime.
            None => Err(holder.busy.into()),
        }
    }

    pub(in crate::machine_broker) fn reject_admission_command(
        &self,
        session: &str,
        command: String,
        error: &anyhow::Error,
    ) {
        self.send_controller(Frame::CommandAck {
            session_id: session.to_owned(),
            command_id: command,
            accepted: false,
            reason: Some(format!("{error:#}")),
            busy: crate::account_admission::busy(error),
        });
    }

    pub(in crate::machine_broker) fn reject_admission_ensure(
        &self,
        session: &StartSession,
        seq: Option<u64>,
        error: anyhow::Error,
    ) {
        if session.adopt_only {
            self.fence_rejected_adopt_declaration(
                &session.session_id,
                seq.unwrap_or_else(|| self.next_ensure_seq()),
            );
        }
        self.reject_admission_command(
            &session.session_id,
            format!("ensure:{}", session.session_id),
            &error,
        );
    }

    pub(in crate::machine_broker) async fn stop_admission_worker(
        &self,
        ticket: crate::account_admission::StopTicket,
    ) -> Result<()> {
        let session = ticket
            .holder()
            .session_id
            .context("worker holder has no Session")?;
        let gate = self.session_lifecycle_gate(&session);
        let _guard = gate.lock().await;
        self.stop_admission_worker_locked(&session, ticket).await
    }

    pub(in crate::machine_broker) async fn stop_admission_worker_locked(
        &self,
        session: &str,
        ticket: crate::account_admission::StopTicket,
    ) -> Result<()> {
        ensure!(
            ticket.holder().session_id.as_deref() == Some(session),
            "worker stop scope changed"
        );
        self.cancelled_sessions.lock().insert(session.to_owned());
        self.resetting_sessions.lock().remove(session);
        self.replacing.lock().remove(session);
        self.serialized_cutovers.lock().remove(session);
        self.awaiting_reconnect.lock().remove(session);
        self.route_worker(
            session,
            WorkerCommand::Stop {
                command_id: format!("account-admission-stop-{session}"),
            },
        );
        ticket.stop_processes(&self.args.provider_store).await?;
        let deadline = tokio::time::Instant::now() + self.args.worker_ready_timeout;
        while self.launching.lock().contains(session) {
            ensure!(
                tokio::time::Instant::now() < deadline,
                "worker launch cancellation pending"
            );
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        ticket
            .settle_worker_journal(&self.args.provider_store)
            .await?;
        ensure!(
            self.force_recycle_failed_start(session).await,
            "account worker stop unconfirmed"
        );
        self.clear_pending_commands_and_retire_unhanded(session);
        self.mark_dormant_exited_and_invalidate_drain(session);
        self.publish_session_state(session, WorkerState::Exited);
        if !self.permanently_deleted(session) && !self.account_session_stopped(session) {
            self.release_tombstone(session);
        }
        ticket.finish(&self.args.provider_store).await
    }
}

impl DurableStateView {
    pub async fn stop_admission_worker(
        &self,
        ticket: crate::account_admission::StopTicket,
    ) -> Result<()> {
        let broker = self
            .0
            .lock()
            .as_ref()
            .and_then(std::sync::Weak::upgrade)
            .context("machine broker unavailable")?;
        broker.stop_admission_worker(ticket).await
    }
}

pub(in crate::machine_broker) async fn reconcile_admissions(broker: Arc<Broker>) {
    loop {
        if let Err(error) = broker
            .args
            .provider_store
            .admissions
            .reconcile(&broker.args.provider_store)
            .await
        {
            tracing::warn!(%error, "account admission reconciliation incomplete");
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}

impl Broker {
    /// Claim stop authority before entering the lifecycle gate. An Ensure
    /// can reserve between the first lookup and acquiring that gate, so a
    /// ticket-less stop must recheck the durable holder under the gate. Never
    /// acquire a new stop fence while holding the lifecycle guard.
    pub(in crate::machine_broker) async fn lock_worker_stop<'a>(
        &self,
        key: &crate::provider_account::SessionAgentKey,
        account: Option<&crate::provider_account::ProviderAccountId>,
        gate: &'a tokio::sync::Mutex<()>,
    ) -> Result<(
        Option<crate::account_admission::StopTicket>,
        tokio::sync::MutexGuard<'a, ()>,
    )> {
        let guard = gate.lock().await;
        ensure!(
            self.args
                .provider_store
                .current_agent_key(key.session_id())?
                == *key,
            "agent_identity_changed"
        );
        let ticket = match account {
            Some(account) => self.claim_account_stop(key, account)?,
            None => self.args.provider_store.admissions.begin_worker_stop(key)?,
        };
        Ok((ticket, guard))
    }

    pub(in crate::machine_broker) async fn handle_owner_stop(
        self: &Arc<Self>,
        session_id: String,
        command_id: String,
    ) {
        // Serialize permanent deletion with reset and asynchronous target
        // cleanup. Whichever controller command acquires this fence last
        // owns the session lifecycle decision.
        let cleanup_gate = self.session_lifecycle_gate(&session_id);
        let key = match self.args.provider_store.current_agent_key(&session_id) {
            Ok(key) => key,
            Err(error) => {
                self.reject_admission_command(&session_id, command_id, &error);
                return;
            }
        };
        let (ticket, _cleanup_guard) = match self.lock_worker_stop(&key, None, &cleanup_gate).await
        {
            Ok(locked) => locked,
            Err(error) => {
                self.reject_admission_command(&session_id, command_id, &error);
                return;
            }
        };
        if !lease_active(self) {
            return;
        }
        if let Err(error) = self.record_deletion(&session_id).await {
            self.command_rejected(
                &session_id,
                command_id,
                format!("durable Session deletion was not confirmed: {error}"),
            );
            return;
        }
        // The journal commit above is the deletion decision; a record that
        // cannot be dropped is harmless because every reader treats the ID
        // as terminal.
        if let Err(error) = self.end_incarnation(&session_id).await {
            tracing::warn!(session = %session_id, %error,
                "deleted Session's incarnation record was retained");
        }
        let cleanup_command_id = command_id.clone();
        let cleanup_session = self.sessions.lock().get(&session_id).cloned();
        let cleanup_cwd = cleanup_session.as_ref().map(|session| session.cwd.clone());
        if let Some(session) = &cleanup_session {
            self.revoke_cache_protection(session, &session_id, "session_deleted");
        }
        self.resetting_sessions.lock().remove(&session_id);
        {
            // Scoped, not dropped: the guard must not be live across the
            // continuation write below.
            let mut cancelled = self.cancelled_sessions.lock();
            cancelled.insert(session_id.clone());
            self.permanently_deleted_sessions
                .lock()
                .insert(session_id.clone());
            self.dispatched_prompts.lock().retire_session(&session_id);
            self.clear_generation_failures_for_session(&session_id);
            self.clear_deleted_session_state(&session_id);
        }
        // Preserve Antigravity shared-home conversation files until
        // confirmed writer exit and Controller-authoritative refcount GC.
        if let Some(cwd) = cleanup_cwd {
            match crate::session_workspace::capture_cleanup_workspace(
                self.args.worktree_root.for_session(&session_id),
                &session_id,
                Path::new(&cwd),
            ) {
                Ok(workspace) => {
                    match workspace.root_identity() {
                        Ok(root) => {
                            self.record_cleanup_continuation(&session_id, root).await;
                        }
                        Err(error) => tracing::warn!(session = %session_id, %error,
                            "deleted session cleanup will not resume after a Machine restart"),
                    }
                    self.deleted_session_workspaces.lock().insert(
                        session_id.clone(),
                        DeletedWorkspace {
                            workspace,
                            command_id: cleanup_command_id.clone(),
                        },
                    );
                }
                Err(error) => tracing::warn!(session = %session_id, %error,
                    "preserving deleted session artifacts because the worktree could not be captured"),
            }
        }
        if let Some(ticket) = ticket
            && let Err(error) = self.stop_admission_worker_locked(&session_id, ticket).await
        {
            self.arm_direct_worker_stop(&session_id);
            self.arm_deleted_worker_unit_stop(&session_id);
            self.reject_admission_command(&session_id, command_id, &error);
            return;
        }
        if self.workers.lock().contains_key(&session_id) {
            self.route_worker(&session_id, WorkerCommand::Stop { command_id });
        } else {
            self.send_controller(Frame::CommandAck {
                busy: None,
                session_id: session_id.clone(),
                command_id,
                accepted: true,
                reason: None,
            });
            // The IPC peer can disappear before the owned direct process.
            // Deletion must still arm the process-group watchdog.
            self.arm_direct_worker_stop(&session_id);
        }
        self.clear_crashed_drain(&session_id, "session was deleted", true);
        self.arm_deleted_worker_unit_stop(&session_id);
        self.cleanup_deleted_session(&session_id, &cleanup_command_id);
    }
}

fn register_direct_pid(
    direct_workers: &mut Option<parking_lot::MutexGuard<'_, HashMap<String, u32>>>,
    child: &tokio::process::Child,
    session: &str,
) -> Result<Option<u32>> {
    let Some(workers) = direct_workers.as_mut() else {
        return Ok(None);
    };
    let pid = child
        .id()
        .context("direct worker did not expose its process id")?;
    workers.insert(session.to_owned(), pid);
    Ok(Some(pid))
}

struct WorkerReaper {
    child: tokio::process::Child,
    provider_store: Arc<crate::machine_plugins::MachinePluginStore>,
    launch_owner: crate::machine_plugins::session_agents::LaunchOwner,
    session_id: String,
    systemd_unit: Option<String>,
    contained_launch: Option<uuid::Uuid>,
    provider_account: crate::provider_account::ProviderAccountId,
    containment: Option<crate::cgroup::Containment>,
    direct_worker_pids: Arc<Mutex<HashMap<String, u32>>>,
    direct_worker_trees: Arc<Mutex<HashSet<String>>>,
    direct_pid: Option<u32>,
    lease: Option<crate::account_admission::Lease>,
    exit_tx: oneshot::Sender<Result<std::process::ExitStatus>>,
}

async fn reap_admitted_worker(reaper: WorkerReaper) {
    let WorkerReaper {
        mut child,
        provider_store,
        mut launch_owner,
        session_id,
        systemd_unit,
        contained_launch,
        provider_account,
        containment,
        direct_worker_pids,
        direct_worker_trees,
        direct_pid,
        lease,
        exit_tx,
    } = reaper;
    // Taking stdin gives this scope ownership on success, error and
    // cancellation. Dropping an incomplete token refuses startup.
    let mut result = systemd_exit::wait_with_launch_gate(
        &provider_store,
        &session_id,
        systemd_unit.as_deref(),
        contained_launch,
        &mut child,
    )
    .await;
    if let Some(containment) = containment {
        let tree_exit = containment.finish().await;
        if let Err(error) = &tree_exit
            && let Err(wait_error) = &mut result
            && let Some(refusal) = wait_error.downcast_mut::<systemd_exit::GateRefusal>()
        {
            refusal.note_cleanup_failure(format!("worker launcher containment: {error}"));
        }
        let tree_exited = tree_exit.is_ok();
        let recorded = tree_exited
            && result.is_ok()
            && (contained_launch.is_none()
                || direct_pid.is_none()
                || contained_launch.is_some_and(|launch| {
                    provider_store
                        .record_account_worker_exit_current(&session_id, &provider_account, launch)
                        .is_ok()
                }));
        if recorded && direct_pid.is_some() {
            direct_worker_trees.lock().remove(&session_id);
        } else if direct_pid.is_some() {
            tracing::error!(session = %session_id, "retaining Direct worker subtree fence after cleanup failure");
        }
    }
    if let Some(pid) = direct_pid {
        if reap_direct_worker_group(&direct_worker_pids, &session_id, pid).await {
            let mut workers = direct_worker_pids.lock();
            if workers.get(&session_id).copied() == Some(pid) {
                if !direct_worker_trees.lock().contains(&session_id) {
                    launch_owner.exited = true;
                    if let Err(error) = provider_store.persist_agent_launch_owner(&launch_owner) {
                        tracing::error!(%error, "Direct worker exit receipt unconfirmed");
                    }
                }
                workers.remove(&session_id);
            }
        } else {
            tracing::error!(
                session = %session_id,
                pid,
                "retaining direct worker owner fence after process-group cleanup failure"
            );
        }
    }
    match &result {
        Ok(status) => {
            tracing::info!(session = %session_id, %status, "worker process exited")
        }
        Err(error) => {
            tracing::warn!(session = %session_id, error = %format!("{error:#}"), "waiting for worker failed")
        }
    }
    if let Some(lease) = lease {
        lease.finish_worker(&provider_store).await;
    }
    let _ = exit_tx.send(result);
}

impl Broker {
    pub(in crate::machine_broker) async fn recycle_stale_ensure_worker(
        &self,
        session: &StartSession,
        worker: WorkerPeer,
        desired_generation: &str,
    ) {
        // A legacy worker can publish its terminal event and then
        // remain connected forever. Take ownership from a rollout
        // that was waiting for that impossible disconnect.
        self.replacing.lock().remove(&session.session_id);
        self.clear_terminal_exit_state(&session.session_id);
        tracing::warn!(
            session = %session.session_id,
            state = ?worker.snapshot.state,
            generation = %worker.snapshot.generation,
            drain_requested = worker.snapshot.drain_requested,
            desired_generation = %desired_generation,
            "recycling stale worker before session revive"
        );
        let _ = worker.tx.send(Frame::WorkerCommand {
            session_id: session.session_id.clone(),
            command: WorkerCommand::Stop {
                command_id: format!("revive-stop-{}", session.session_id),
            },
        });
        if self.args.spawn_mode == SpawnMode::Direct {
            let workers = Arc::clone(&self.direct_worker_pids);
            let pid = workers.lock().get(&session.session_id).copied();
            if let Some(pid) = pid
                && !enforce_direct_worker_exit(
                    workers,
                    session.session_id.clone(),
                    pid,
                    DIRECT_WORKER_GRACEFUL_STOP_TIMEOUT,
                    DIRECT_WORKER_TERM_TIMEOUT,
                    DIRECT_WORKER_KILL_TIMEOUT,
                )
                .await
            {
                tracing::error!(
                    session = %session.session_id,
                    pid,
                    "stale direct worker remained owned after KILL timeout"
                );
            }
        }
    }
}

pub(in crate::machine_broker) struct SerializedCutover(Option<crate::account_admission::Lease>);

impl SerializedCutover {
    pub(in crate::machine_broker) fn as_ref(&self) -> Option<&crate::account_admission::Lease> {
        self.0.as_ref()
    }
    pub(in crate::machine_broker) fn take(&mut self) -> Option<crate::account_admission::Lease> {
        if let Some(lease) = &self.0 {
            lease.replacement_effected();
        }
        self.0.take()
    }
}

impl Drop for SerializedCutover {
    fn drop(&mut self) {
        if let Some(lease) = &self.0 {
            let _ = lease.abandon_replacement();
        }
    }
}

impl Broker {
    pub(in crate::machine_broker) fn claim_serialized_cutover(
        &self,
        session: &str,
    ) -> Result<SerializedCutover> {
        // Avoid bumping a live worker's fence before startup is complete,
        // or while it is busy or pinned. The atomic Stop guard rechecks this.
        ensure!(
            !self.launching.lock().contains(session),
            "worker launch still in progress"
        );
        let admissions = &self.args.provider_store.admissions;
        let key = self.args.provider_store.current_agent_key(session)?;
        let Some(holder) = admissions.worker_holder(&key)? else {
            return Ok(SerializedCutover(None));
        };
        // Do not hold broker mutexes across admission journal I/O.
        let ready = {
            let workers = self.workers.lock();
            let dispatched = self.dispatched_prompts.lock();
            let launching = self.launching.lock();
            !launching.contains(session)
                && workers.get(session).is_some_and(|worker| {
                    let snap = &worker.snapshot;
                    !worker.crashed_drain_fenced
                        && !dispatched.has_unacked_for_epoch(session, &worker.epoch)
                        && !self.has_crashed_drain_for_epoch(session, &worker.epoch)
                        && snap.drain_requested
                        && snap.current_turn_id.is_none()
                        && snap.pending_prompt_count == 0
                        && snap.pending_permissions.is_empty()
                        && !snap.has_worker_pins()
                        && matches!(snap.state, WorkerState::Running | WorkerState::Draining)
                })
        };
        ensure!(
            ready && !self.replacing.lock().contains_key(session),
            "worker cutover not ready"
        );
        Ok(SerializedCutover(admissions.replace_worker(
            &holder.busy.provider,
            &holder.busy.account_id,
            &key,
        )?))
    }
}

impl Broker {
    pub(in crate::machine_broker) fn claim_account_stop(
        &self,
        key: &crate::provider_account::SessionAgentKey,
        account: &crate::provider_account::ProviderAccountId,
    ) -> Result<Option<crate::account_admission::StopTicket>> {
        let admissions = &self.args.provider_store.admissions;
        if let Some(holder) = admissions.worker_holder(key)? {
            ensure!(
                &holder.busy.account_id == account,
                "account admission stop scope mismatch"
            );
            return admissions.begin_stop(&holder).map(Some);
        }
        Ok(None)
    }

    pub(in crate::machine_broker) fn admit_worker_registration(&self, session: &str) -> Result<()> {
        use crate::machine_protocol::account_admission::AdmissionState;
        let admissions = &self.args.provider_store.admissions;
        let key = self.args.provider_store.current_agent_key(session)?;
        if let Some(holder) = admissions.worker_holder(&key)? {
            ensure!(
                holder.state == AdmissionState::Spawned && !holder.replacing,
                "account worker registration fenced"
            );
        } else if let Some(launch) = self.sessions.lock().get(session).cloned() {
            ensure!(
                admissions.policy(&launch.provider, &launch.provider_account_id)?
                    == crate::account_admission::AdmissionPolicy::Concurrent,
                "serialized worker has no launch reservation"
            );
        }
        Ok(())
    }
}

impl Broker {
    pub(in crate::machine_broker) fn worker_dispatch_admission(
        &self,
        session: &StartSession,
    ) -> Result<Option<crate::account_admission::Lease>> {
        let admissions = &self.args.provider_store.admissions;
        let lease = crate::account_admission::current();
        if let Some(lease) = &lease {
            lease.check_worker(
                &session.provider,
                &session.provider_account_id,
                &session.agent_key(),
            )?;
        } else {
            if let Some(holder) =
                admissions.query(&session.provider, &session.provider_account_id)?
            {
                return Err(holder.busy.into());
            }
            ensure!(
                admissions.policy(&session.provider, &session.provider_account_id)?
                    == crate::account_admission::AdmissionPolicy::Concurrent,
                "serialized worker needs a fresh launch reservation"
            );
        }
        Ok(lease)
    }
}

#[cfg(test)]
mod account_admission_tests {
    use super::*;
    use crate::machine_protocol::account_admission::{AdmissionState, HolderKind};
    use sha2::{Digest as _, Sha256};

    fn fixture() -> (tempfile::TempDir, Arc<Broker>, StartSession) {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(
            crate::machine_plugins::MachinePluginStore::new_for_account_fence_test(dir.path()),
        );
        let launch: StartSession = serde_json::from_value(serde_json::json!({
            "session_id": "serialized-session", "provider": "fixture", "cwd": dir.path(),
            "generation": "test"
        }))
        .unwrap();
        let policy = dir.path().join("provider-auth/account-admissions/policy");
        std::fs::create_dir_all(&policy).unwrap();
        let key = format!("{:x}", Sha256::digest(b"fixture\0default"));
        std::fs::write(
            policy.join(format!("{key}.json")),
            serde_json::to_vec(&serde_json::json!({
                "schema":1, "provider":"fixture", "account_id":"default", "serialized":true
            }))
            .unwrap(),
        )
        .unwrap();
        let broker = Arc::new(Broker::new(MachineBrokerArgs {
            socket: dir.path().join("broker.sock"),
            worker_command: PathBuf::from("false"),
            desired_generation: "test".into(),
            spawn_mode: SpawnMode::Direct,
            worker_environment: BTreeMap::new(),
            provider_store: store,
            worktree_root: dir.path().join("worktrees").into(),
            configured_workspaces: None,
            worker_ready_timeout: Duration::from_secs(2),
            call_context_root: None,
            memory_relay: None,
            host_ipv4_only_egress: None,
        }));
        (dir, broker, launch)
    }

    #[tokio::test]
    async fn account_admission_worker_launch_vs_logout_lock_order_and_pinned_stop() {
        let (_dir, broker, launch) = fixture();
        let admissions = &broker.args.provider_store.admissions;
        let worker = broker.claim_worker_spawn(&launch).unwrap().unwrap();
        let holder = admissions
            .query(&launch.provider, &launch.provider_account_id)
            .unwrap()
            .unwrap();
        // Model a pinned incumbent; owner stop must not use hibernation's
        // background-task refusal. No live process is fabricated by the peer.
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut peer = super::super::super::account_unit::new_registered_peer(
            &launch.session_id,
            "epoch",
            "test",
            None,
            1,
            tx,
            true,
            false,
        );
        peer.snapshot.worker_pinned_background_tasks = Some(1);
        broker
            .workers
            .lock()
            .insert(launch.session_id.clone(), peer);
        broker
            .sessions
            .lock()
            .insert(launch.session_id.clone(), launch.clone());
        let lifecycle = broker.session_lifecycle_gate(&launch.session_id);
        let guard = lifecycle.lock().await;
        // Logout/owner-stop first commits the stop fence, then waits for the
        // lifecycle gate. A launch holding that gate can observe cancellation
        // without waiting on an admission lock held across the await.
        let ticket = admissions.begin_stop(&holder).unwrap();
        assert_eq!(
            admissions
                .query(&launch.provider, &launch.provider_account_id)
                .unwrap()
                .unwrap()
                .state,
            AdmissionState::Stopping
        );
        let stop = broker.stop_admission_worker(ticket);
        tokio::pin!(stop);
        assert!(futures::poll!(&mut stop).is_pending());
        assert!(worker.check().is_err());
        drop(guard);
        drop(worker);
        stop.await.unwrap();
        assert!(matches!(
            rx.try_recv(),
            Ok(Frame::WorkerCommand {
                command: WorkerCommand::Stop { .. },
                ..
            })
        ));
        assert!(
            admissions
                .query(&launch.provider, &launch.provider_account_id)
                .unwrap()
                .is_none()
        );
        assert!(
            admissions
                .reserve(
                    &launch.provider,
                    &launch.provider_account_id,
                    HolderKind::Logout,
                    "logout",
                    None
                )
                .unwrap()
                .is_some()
        );
    }

    #[tokio::test]
    async fn account_admission_replayed_reset_does_not_revoke_incumbent() {
        let (_dir, broker, launch) = fixture();
        let incumbent = broker.claim_worker_spawn(&launch).unwrap().unwrap();
        let admissions = &broker.args.provider_store.admissions;
        let before = admissions
            .worker_holder(&launch.agent_key())
            .unwrap()
            .unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        broker.install_controller(tx);
        broker.record_and_ack_reset_outcome(
            &launch.session_id,
            "reset-replay".into(),
            None,
            true,
            true,
            None,
        );
        while rx.try_recv().is_ok() {}
        broker
            .reset_session_inner(launch.clone(), None, "reset-replay".into(), false)
            .await;
        assert!(incumbent.check().is_ok());
        assert_eq!(
            admissions
                .worker_holder(&launch.agent_key())
                .unwrap()
                .unwrap(),
            before
        );
        assert!(matches!(
            rx.try_recv(),
            Ok(Frame::CommandAck { accepted: true, .. })
        ));
    }

    #[tokio::test]
    async fn account_admission_blocked_cutover_preserves_worker_fence() {
        let (_dir, broker, launch) = fixture();
        let incumbent = broker.claim_worker_spawn(&launch).unwrap().unwrap();
        let admissions = &broker.args.provider_store.admissions;
        let before = admissions
            .worker_holder(&launch.agent_key())
            .unwrap()
            .unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let mut peer = super::super::super::account_unit::new_registered_peer(
            &launch.session_id,
            "epoch",
            "test",
            None,
            1,
            tx,
            true,
            true,
        );
        peer.snapshot.state = WorkerState::Running;
        peer.crashed_drain_fenced = true;
        broker
            .workers
            .lock()
            .insert(launch.session_id.clone(), peer);
        assert_eq!(broker.try_admit_rollout_cutover(&launch.session_id), None);
        assert_eq!(
            admissions
                .worker_holder(&launch.agent_key())
                .unwrap()
                .unwrap(),
            before
        );
        assert!(incumbent.check().is_ok());
        broker
            .workers
            .lock()
            .get_mut(&launch.session_id)
            .unwrap()
            .crashed_drain_fenced = false;
        broker.launching.lock().insert(launch.session_id.clone());
        for state in [WorkerState::Running, WorkerState::Draining] {
            broker
                .workers
                .lock()
                .get_mut(&launch.session_id)
                .unwrap()
                .snapshot
                .state = state;
            assert!(broker.claim_serialized_cutover(&launch.session_id).is_err());
            assert_eq!(broker.try_admit_rollout_cutover(&launch.session_id), None);
            assert_eq!(
                admissions
                    .worker_holder(&launch.agent_key())
                    .unwrap()
                    .unwrap(),
                before
            );
            assert!(incumbent.check().is_ok());
            assert!(rx.try_recv().is_err());
        }
        broker.launching.lock().remove(&launch.session_id);
        broker
            .dispatched_prompts
            .lock()
            .record(&launch.session_id, "prompt", "epoch");
        assert_eq!(broker.try_admit_rollout_cutover(&launch.session_id), None);
        assert_eq!(
            admissions
                .worker_holder(&launch.agent_key())
                .unwrap()
                .unwrap(),
            before
        );
        assert!(incumbent.check().is_ok());
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn account_admission_blocked_reset_drain_preserves_worker_fence() {
        let (_dir, broker, launch) = fixture();
        let incumbent = broker.claim_worker_spawn(&launch).unwrap().unwrap();
        let admissions = &broker.args.provider_store.admissions;
        let before = admissions
            .worker_holder(&launch.agent_key())
            .unwrap()
            .unwrap();
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut peer = super::super::super::account_unit::new_registered_peer(
            &launch.session_id,
            "epoch",
            "test",
            None,
            1,
            tx,
            true,
            true,
        );
        peer.crashed_drain_fenced = true;
        broker
            .workers
            .lock()
            .insert(launch.session_id.clone(), peer);
        // The reset's read-only drain wait must not revoke the live holder.
        let reset =
            broker.reset_session_inner(launch.clone(), None, "reset-blocked-drain".into(), false);
        tokio::pin!(reset);
        assert!(futures::poll!(&mut reset).is_pending());
        tokio::time::advance(Duration::from_secs(3)).await;
        reset.await;
        assert_eq!(
            admissions
                .worker_holder(&launch.agent_key())
                .unwrap()
                .unwrap(),
            before
        );
        assert!(incumbent.check().is_ok());
    }

    #[tokio::test]
    async fn account_admission_discarded_cutover_is_settled_on_disconnect() {
        for already_launching in [false, true] {
            let (_dir, broker, launch) = fixture();
            let predecessor = broker.claim_worker_spawn(&launch).unwrap().unwrap();
            let replacement = broker.claim_worker_replacement(&launch).unwrap().unwrap();
            replacement.replacement_effected();
            drop(predecessor);
            broker
                .serialized_cutovers
                .lock()
                .insert(launch.session_id.clone(), replacement);
            broker
                .replacing
                .lock()
                .insert(launch.session_id.clone(), "old".into());
            if already_launching {
                broker
                    .sessions
                    .lock()
                    .insert(launch.session_id.clone(), launch.clone());
                broker.launching.lock().insert(launch.session_id.clone());
            }
            let (tx, _rx) = mpsc::unbounded_channel();
            let peer = super::super::super::account_unit::new_registered_peer(
                &launch.session_id,
                "epoch",
                "old",
                None,
                1,
                tx,
                true,
                true,
            );
            broker
                .worker_disconnected(launch.session_id.clone(), peer, None)
                .await;
            assert!(
                broker
                    .args
                    .provider_store
                    .admissions
                    .worker_holder(&launch.agent_key())
                    .unwrap()
                    .is_none()
            );
            assert!(
                !broker
                    .serialized_cutovers
                    .lock()
                    .contains_key(&launch.session_id)
            );
        }
    }

    #[tokio::test]
    async fn account_admission_owner_stop_rechecks_holder_after_gate_wait() {
        let (_dir, broker, launch) = fixture();
        let (tx, mut rx) = mpsc::unbounded_channel();
        broker.install_controller(tx);
        let gate = broker.session_lifecycle_gate(&launch.session_id);
        let guard = gate.lock().await;
        let stop = broker.handle_owner_stop(launch.session_id.clone(), "owner-stop".into());
        tokio::pin!(stop);
        assert!(futures::poll!(&mut stop).is_pending());
        // The initial stop lookup found no holder. An Ensure reserves while
        // the stop is blocked on the lifecycle gate.
        let worker = broker.claim_worker_spawn(&launch).unwrap().unwrap();
        drop(guard);
        stop.await;
        assert!(worker.check().is_err());
        assert!(
            broker
                .args
                .provider_store
                .admissions
                .worker_holder(&launch.agent_key())
                .unwrap()
                .is_none()
        );
        assert!(std::iter::from_fn(|| rx.try_recv().ok()).any(|frame| matches!(
            frame, Frame::CommandAck { command_id, accepted: true, .. } if command_id == "owner-stop"
        )));
    }

    #[tokio::test]
    async fn account_admission_account_stop_rechecks_holder_after_gate_wait() {
        let (_dir, broker, mut launch) = fixture();
        launch.provider_account_id = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        broker
            .args
            .provider_store
            .admissions
            .mark_serialized_for_test(&launch.provider, &launch.provider_account_id);
        broker
            .sessions
            .lock()
            .insert(launch.session_id.clone(), launch.clone());
        let (tx, mut rx) = mpsc::unbounded_channel();
        broker.install_controller(tx);
        let gate = broker.session_lifecycle_gate(&launch.session_id);
        let guard = gate.lock().await;
        let stop = broker.quiesce_account_session(
            launch.session_id.clone(),
            "account-stop".into(),
            launch.provider_account_id.clone(),
        );
        tokio::pin!(stop);
        assert!(futures::poll!(&mut stop).is_pending());
        let worker = broker.claim_worker_spawn(&launch).unwrap().unwrap();
        drop(guard);
        stop.await;
        assert!(worker.check().is_err());
        assert!(
            broker
                .args
                .provider_store
                .admissions
                .worker_holder(&launch.agent_key())
                .unwrap()
                .is_none()
        );
        assert!(std::iter::from_fn(|| rx.try_recv().ok()).any(|frame| matches!(
            frame, Frame::CommandAck { command_id, accepted: true, .. } if command_id == "account-stop"
        )));
    }

    #[tokio::test]
    async fn account_admission_reset_session_inner_does_not_self_busy() {
        let (_dir, broker, launch) = fixture();
        let old = broker.claim_worker_spawn(&launch).unwrap().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        broker.install_controller(tx);
        broker
            .sessions
            .lock()
            .insert(launch.session_id.clone(), launch.clone());
        broker
            .reset_session_inner(
                launch.clone(),
                None,
                "reset-account-admission".into(),
                false,
            )
            .await;
        // The replacement admission is handed off before the launch task;
        // the preceding worker's stale fence cannot release it.
        assert!(old.check().is_err());
        drop(old);
        let ensure_id = format!("ensure:{}", launch.session_id);
        tokio::time::timeout(Duration::from_secs(10), async {
            let mut reset_ack = false;
            let mut ensure_ack = false;
            while !reset_ack || !ensure_ack {
                if let Frame::CommandAck {
                    command_id,
                    accepted,
                    reason,
                    busy,
                    ..
                } = rx.recv().await.unwrap()
                {
                    if command_id == "reset-account-admission" {
                        assert!(accepted && busy.is_none(), "{reason:?}");
                        reset_ack = true;
                    } else if command_id == ensure_id {
                        assert!(busy.is_none(), "{reason:?}");
                        assert!(
                            !reason
                                .as_deref()
                                .is_some_and(|reason| reason.contains("account_busy")
                                    || reason.contains("fresh launch reservation")),
                            "{reason:?}"
                        );
                        // The fixture's worker cannot become ready. The
                        // asynchronous launch must actually finish before
                        // the test drops its state directory.
                        if !broker.launching.lock().contains(&launch.session_id) {
                            ensure_ack = true;
                        }
                    }
                }
            }
        })
        .await
        .expect("replacement launch acknowledgement");
        assert!(!broker.launching.lock().contains(&launch.session_id));
    }
}
