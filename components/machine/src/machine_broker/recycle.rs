//! Stopping a session's previous worker before a reset or hibernation
//! replaces it, and the fence a reset leaves when that stop is unconfirmed.

use super::*;

impl Broker {
    pub(super) async fn force_recycle_failed_start(&self, session_id: &str) -> bool {
        self.route_worker(
            session_id,
            WorkerCommand::Stop {
                command_id: format!("failed-start-stop-{session_id}"),
            },
        );
        if self.args.spawn_mode == SpawnMode::SystemdUser {
            let unit = format!(
                "{}.service",
                worker_unit_name(&self.args.socket, session_id)
            );
            // Never stop a named unit whose incarnation has changed.
            let stop_allowed = match systemd_exit::stop_allowed(
                &self.args.provider_store,
                session_id,
                &unit,
            )
            .await
            {
                Ok(allowed) => allowed,
                Err(error) => {
                    tracing::warn!(session = session_id, %error, "systemd stop identity unconfirmed");
                    return false;
                }
            };
            let mut command = Command::new("systemctl");
            command.kill_on_drop(true);
            command.args([
                "--user",
                "stop",
                &worker_unit_name(&self.args.socket, session_id),
            ]);
            let stopped = !stop_allowed
                || matches!(tokio::time::timeout(Duration::from_secs(30), command.status()).await, Ok(Ok(status)) if status.success());
            // Collected default workers have no account journal. Their exact
            // unit's observed absence can recover a failed stop; named workers
            // still require their durable, incarnation-scoped tree proof.
            let confirmed =
                systemd_exit::confirm_recycled(&self.args.provider_store, session_id, &unit)
                    .await
                    .is_ok();
            if !stopped && !confirmed {
                tracing::error!(
                    session = session_id,
                    "worker systemd stop was not confirmed"
                );
                self.cancelled_sessions.lock().insert(session_id.to_owned());
                return false;
            }
        } else {
            let workers = Arc::clone(&self.direct_worker_pids);
            let pid = workers.lock().get(session_id).copied();
            if let Some(pid) = pid
                && !enforce_direct_worker_exit(
                    workers,
                    session_id.to_owned(),
                    pid,
                    DIRECT_WORKER_GRACEFUL_STOP_TIMEOUT,
                    DIRECT_WORKER_TERM_TIMEOUT,
                    DIRECT_WORKER_KILL_TIMEOUT,
                )
                .await
            {
                tracing::error!(session = %session_id, pid, "failed-start direct worker remained owned after KILL timeout");
                self.cancelled_sessions.lock().insert(session_id.to_owned());
                return false;
            }
        }
        // A live Direct worker first gets its existing graceful/TERM/KILL
        // ladder. Durable containment then finishes descendants or recovers an
        // orphan after a Machine crash, when the PID map is no longer present.
        if let Err(error) = self
            .args
            .provider_store
            .terminate_account_worker_tree(session_id)
            .await
        {
            tracing::error!(session = session_id, %error, "durable worker containment stop unconfirmed");
            self.cancelled_sessions.lock().insert(session_id.to_owned());
            return false;
        }
        if !self.confirm_account_unit_gone(session_id).await {
            self.cancelled_sessions.lock().insert(session_id.to_owned());
            return false;
        }
        if self.direct_worker_trees.lock().contains(session_id) {
            tracing::error!(
                session = session_id,
                "direct worker subtree exit remains unconfirmed"
            );
            return false;
        }
        if let Err(error) = self
            .args
            .provider_store
            .reconcile_account_worker_boot(session_id)
        {
            tracing::error!(session = session_id, %error, "worker boot evidence unconfirmed");
            return false;
        }
        match self.args.provider_store.account_worker_exit(session_id) {
            Ok(Some(receipt)) if !receipt.tree_exited => return false,
            Err(error) => {
                tracing::error!(session = session_id, %error, "worker exit journal unconfirmed");
                return false;
            }
            Ok(_) => (), // Legacy workers have no tree proof; their ACK remains leader-only.
        }
        // Only confirmed process termination permits removing its IPC owner.
        // An existing lifecycle fence belongs to the caller, not this helper.
        self.workers.lock().remove(session_id);
        true
    }

    /// Keep a reset's tombstone after its old worker stop stayed unconfirmed,
    /// but let the Controller's next adopt-only declaration (sent ahead of its
    /// next reset) replace the restored one. After an unconfirmed stop no
    /// reset runs until it arrives (`await_declaration`): the stop may stay
    /// unconfirmed past the Controller's own declaration, and relaunching the
    /// superseded one, e.g. an old Provider release, must wait for the next.
    pub(super) fn fence_failed_reset(&self, session_id: &str, await_declaration: bool) {
        self.reset_fenced_sessions
            .lock()
            .insert(session_id.to_owned(), !await_declaration);
    }

    /// Whether a failed reset fences `session_id` and the Controller has not
    /// declared the next reset's session since.
    pub(super) fn reset_awaits_declaration(&self, session_id: &str) -> bool {
        self.reset_fenced_sessions.lock().get(session_id) == Some(&false)
    }

    /// Drop the session's lifecycle tombstone and any failed-reset fence: the
    /// operation that set them has confirmed its stop or been superseded.
    pub(super) fn release_tombstone(&self, session_id: &str) {
        self.cancelled_sessions.lock().remove(session_id);
        self.reset_fenced_sessions.lock().remove(session_id);
    }

    pub(super) fn permanently_deleted(&self, session_id: &str) -> bool {
        self.permanently_deleted_sessions
            .lock()
            .contains(session_id)
    }

    /// Refuse a reset of a permanently deleted session. A reader-only journal
    /// lacks the in-memory deletion, so a delayed reset must never revive it.
    pub(super) fn refuse_deleted_reset(&self, session_id: &str, command_id: &str) -> bool {
        let deleted = self.permanently_deleted(session_id);
        if deleted {
            let reason = "session was deleted; reset was not admitted".to_owned();
            self.command_rejected(session_id, command_id.to_owned(), reason);
        }
        deleted
    }

    /// Store `session` as the declaration of a session that a failed reset
    /// still fences, without adopting a worker or launching one. `false` when
    /// it is not adopt-only, would move the session's placement, or the
    /// tombstone belongs to a deletion.
    pub(super) fn redeclare_reset_fenced(&self, session: &StartSession) -> bool {
        let id = &session.session_id;
        if !session.adopt_only || self.mcp_launch_adoption_changed(session) {
            return false;
        }
        {
            // Canonical order: `cancelled_sessions -> permanently_deleted_sessions`.
            let cancelled = self.cancelled_sessions.lock();
            let deleted = self.permanently_deleted_sessions.lock();
            if !cancelled.contains(id)
                || deleted.contains(id)
                || !self.reset_fenced_sessions.lock().contains_key(id)
            {
                return false;
            }
        }
        let mut declared = session.clone();
        declared.adopt_only = false;
        mcp_launch::declare(&mut self.sessions.lock(), &mut declared, true);
        if let Some(redeclared) = self.reset_fenced_sessions.lock().get_mut(id) {
            *redeclared = true;
        }
        tracing::info!(
            session = %id,
            provider_version = %declared.provider_version,
            "stored the next reset's declaration while a failed reset fences the session"
        );
        true
    }

    pub(super) fn dormant_exit_detail(
        state: WorkerState,
        session_id: &str,
        failures: &HashMap<String, String>,
        terminal_exits: &HashMap<String, String>,
    ) -> Option<String> {
        match state {
            WorkerState::Crashed => failures.get(session_id).cloned(),
            WorkerState::Exited => terminal_exits.get(session_id).cloned(),
            _ => None,
        }
    }

    pub(super) fn clear_terminal_exit_state(&self, session_id: &str) {
        self.startup_failures.lock().remove(session_id);
        self.terminal_exits.lock().remove(session_id);
    }

    pub(super) fn collect_live_worker_snapshots(
        &self,
        sessions: &HashMap<String, StartSession>,
        pending_prompts: &HashMap<String, u64>,
    ) -> Vec<WorkerSnapshot> {
        let workers = self.workers.lock();
        let dispatched = self.dispatched_prompts.lock();
        workers
            .values()
            .map(|worker| {
                let mut snapshot = worker.snapshot.clone();
                let unacked =
                    dispatched.count_unacked_for_epoch(&snapshot.session_id, &worker.epoch);
                snapshot.pending_prompt_count =
                    snapshot.pending_prompt_count.max(unacked).saturating_add(
                        pending_prompts
                            .get(&snapshot.session_id)
                            .copied()
                            .unwrap_or(0),
                    );
                if snapshot.launch.is_none() {
                    snapshot.launch = sessions.get(&snapshot.session_id).cloned();
                }
                snapshot.crashed_drain_active =
                    self.has_crashed_drain_for_epoch(&snapshot.session_id, &worker.epoch);
                snapshot
            })
            .collect()
    }

    pub(super) fn apply_same_epoch_reconnect(
        replaced: Option<&WorkerPeer>,
        epoch: &str,
        current: &mut WorkerPeer,
    ) -> (Option<u32>, Option<WorkerState>) {
        let Some(old) = replaced.filter(|old| old.epoch == epoch) else {
            return (None, None);
        };
        Self::carry_same_epoch_peer_state(old, current);
        let restored_state = (old.validated_terminal_detail.is_some()
            || old.snapshot.state == WorkerState::Exited)
            .then_some(old.snapshot.state);
        (old.peer_pid, restored_state)
    }

    pub(super) fn apply_turn_started_event(
        &self,
        session_id: &str,
        worker: &mut WorkerPeer,
        runtime_seq: u64,
        turn_id: &str,
        command_id: &str,
    ) {
        worker.snapshot.state = WorkerState::Busy;
        worker.snapshot.exit_detail = None;
        worker.validated_terminal_detail = None;
        worker.snapshot.current_turn_id = Some(turn_id.to_owned());
        worker.snapshot.native_cycle_id = None;
        self.dispatched_prompts
            .lock()
            .mark_acked(session_id, command_id);
        Self::note_broker_prompt_event_retired(worker, runtime_seq);
    }

    pub(super) fn reconcile_worker_snapshot_fields(
        worker: &mut WorkerPeer,
        snapshot: &mut WorkerSnapshot,
    ) {
        if snapshot.last_runtime_seq >= worker.pending_prompt_watermark_seq {
            worker.pending_prompt_watermark_seq = snapshot.last_runtime_seq;
        } else {
            snapshot.pending_prompt_count = worker.snapshot.pending_prompt_count;
        }
        snapshot.exit_detail = None;
        if let Some((term_seq, term_state, ref detail)) = worker.validated_terminal_detail {
            if snapshot.last_runtime_seq <= term_seq {
                snapshot.state = term_state;
                snapshot.exit_detail = Some(detail.clone());
                snapshot.last_runtime_seq = snapshot.last_runtime_seq.max(term_seq);
            } else if snapshot.state == term_state {
                snapshot.exit_detail = Some(detail.clone());
            } else {
                worker.validated_terminal_detail = None;
            }
        }
    }

    pub(super) fn carry_same_epoch_peer_state(old: &WorkerPeer, new_peer: &mut WorkerPeer) {
        new_peer.pending_prompt_watermark_seq = old.pending_prompt_watermark_seq;
        new_peer.snapshot.pending_prompt_count = old.snapshot.pending_prompt_count;
        new_peer.validated_terminal_detail = old.validated_terminal_detail.clone();
        if old.validated_terminal_detail.is_some() || old.snapshot.state == WorkerState::Exited {
            new_peer.snapshot.state = old.snapshot.state;
            new_peer.snapshot.exit_detail = old.snapshot.exit_detail.clone();
            new_peer.snapshot.last_runtime_seq = old.snapshot.last_runtime_seq;
        }
    }

    pub(super) fn note_broker_prompt_event_retired(worker: &mut WorkerPeer, runtime_seq: u64) {
        if runtime_seq > worker.pending_prompt_watermark_seq {
            worker.pending_prompt_watermark_seq = runtime_seq;
            worker.snapshot.pending_prompt_count =
                worker.snapshot.pending_prompt_count.saturating_sub(1);
        }
    }

    pub(super) fn finalize_unreplaced_disconnect(
        &self,
        session_id: String,
        peer: WorkerPeer,
        exit_detail: Option<String>,
    ) {
        let mut snapshot = peer.snapshot;
        let clean_exit = exit_detail.is_none() && snapshot.state == WorkerState::Exited;
        snapshot.current_turn_id = None;
        snapshot.pending_permissions.clear();
        snapshot.pending_prompt_count = 0;
        snapshot.native_cycle_active = false;
        snapshot.native_cycle_id = None;
        if clean_exit {
            snapshot.state = WorkerState::Exited;
            let detail = snapshot.exit_detail.clone().or_else(|| {
                peer.validated_terminal_detail
                    .and_then(|(_, st, text)| (st == WorkerState::Exited).then_some(text))
            });
            snapshot.exit_detail = detail.clone();
            if let Some(detail) = detail {
                self.terminal_exits
                    .lock()
                    .insert(session_id.clone(), detail);
            } else {
                self.terminal_exits.lock().remove(&session_id);
            }
            self.startup_failures.lock().remove(&session_id);
            self.session_states
                .lock()
                .insert(session_id, WorkerState::Exited);
        } else {
            snapshot.state = WorkerState::Crashed;
            snapshot.exit_detail = exit_detail;
            self.terminal_exits.lock().remove(&session_id);
            self.session_states
                .lock()
                .insert(session_id, WorkerState::Crashed);
        }
        self.send_controller(Frame::Snapshot {
            worker: Box::new(snapshot),
        });
    }

    pub(super) fn finish_worker_registration(
        &self,
        session_id: String,
        orphaned_crashed_drains: Vec<(String, String)>,
        restored_state: Option<WorkerState>,
    ) {
        for (sid, cid) in orphaned_crashed_drains {
            self.command_rejected(
                &sid,
                cid,
                "crashed worker replaced before drain completed".into(),
            );
        }
        if !self.cancelled_sessions.lock().contains(&session_id) {
            self.session_states
                .lock()
                .insert(session_id, restored_state.unwrap_or(WorkerState::Starting));
        }
    }
}
