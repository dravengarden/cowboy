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

    /// Monotonic ingress sequence for `EnsureSession` frames so an earlier
    /// queued declaration can never clear a later overflowed adopt-only fence.
    pub(super) fn next_ensure_seq(&self) -> u64 {
        self.ensure_ingress_seq.fetch_add(1, Ordering::AcqRel)
    }

    /// Record that an adopt-only replacement declaration at `seq` was rejected
    /// (or refused on core queue overflow). Completely separate from
    /// `reset_fenced_sessions` so unrelated worker-generation rollouts are
    /// never stranded (R2-H5, R2-M5).
    pub(super) fn fence_rejected_adopt_declaration(&self, session_id: &str, seq: u64) {
        let mut rejected = self.rejected_adopt_declarations.lock();
        let entry = rejected.entry(session_id.to_owned()).or_insert(seq);
        if *entry < seq {
            *entry = seq;
        }
    }

    /// Clear a rejected adopt-only declaration fence once a later valid
    /// `EnsureSession` (`seq >= fenced_seq`) is accepted.
    pub(super) fn clear_rejected_adopt_declaration(&self, session_id: &str, seq: Option<u64>) {
        let Some(seq) = seq else {
            return;
        };
        let mut rejected = self.rejected_adopt_declarations.lock();
        if rejected
            .get(session_id)
            .is_some_and(|&fenced| fenced <= seq)
        {
            rejected.remove(session_id);
        }
    }

    /// Synchronously fence an adopt-only replacement declaration that overflowed
    /// the broker core command queue before any subsequent frame is read (R2-H5).
    pub(super) fn fence_overflow_adopt_declaration(
        &self,
        command: &CoreCommand,
        ensure_seq: Option<u64>,
    ) {
        if let CoreCommand::EnsureSession { session } = command
            && session.adopt_only
            && !self.permanently_deleted(&session.session_id)
        {
            self.fence_rejected_adopt_declaration(
                &session.session_id,
                ensure_seq.unwrap_or_else(|| self.next_ensure_seq()),
            );
        }
    }

    pub(super) fn is_adopt_declaration_rejected(&self, session_id: &str) -> bool {
        self.rejected_adopt_declarations
            .lock()
            .contains_key(session_id)
    }

    /// Reject an `EnsureSession` declaration. When `adopt_only` is set (a
    /// replacement declaration paired with a pipelined `StopSession("reset-...")`),
    /// fence any immediately following reset until a valid declaration is
    /// accepted so a rejected declaration can never recycle a healthy worker
    /// onto its previous cached declaration.
    pub(super) fn reject_ensure(
        &self,
        session_id: &str,
        adopt_only: bool,
        ensure_seq: Option<u64>,
        reason: String,
    ) {
        if adopt_only && !self.permanently_deleted(session_id) {
            let seq = ensure_seq.unwrap_or_else(|| self.next_ensure_seq());
            self.fence_rejected_adopt_declaration(session_id, seq);
        }
        self.command_rejected(session_id, format!("ensure:{session_id}"), reason);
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
        self.rejected_adopt_declarations.lock().remove(session_id);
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
    pub(super) fn redeclare_reset_fenced(
        &self,
        session: &StartSession,
        ensure_seq: Option<u64>,
    ) -> bool {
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
        self.clear_rejected_adopt_declaration(id, ensure_seq);
        tracing::info!(
            session = %id,
            provider_version = %declared.provider_version,
            "stored the next reset's declaration while a failed reset fences the session"
        );
        true
    }

    pub(super) async fn admit_ensure_account_binding(
        &self,
        session: &StartSession,
        require_active_lease: bool,
        ensure_seq: Option<u64>,
    ) -> bool {
        if self.account_session_stopped(&session.session_id) {
            self.reject_ensure(
                &session.session_id,
                session.adopt_only,
                ensure_seq,
                "account session is quiesced".into(),
            );
            return false;
        }
        if let Err(error) = self
            .args
            .provider_store
            .ensure_no_native_purge_active(&session.provider_account_id)
        {
            self.reject_ensure(
                &session.session_id,
                session.adopt_only,
                ensure_seq,
                error.to_string(),
            );
            return false;
        }
        if !self
            .account_binding_matches(session, session.adopt_only)
            .await
        {
            self.reject_ensure(
                &session.session_id,
                session.adopt_only,
                ensure_seq,
                "session subscription cannot change through worker adoption".into(),
            );
            return false;
        }
        !require_active_lease || lease_active(self)
    }

    pub(super) fn clear_deleted_session_state(&self, session_id: &str) {
        self.sessions.lock().remove(session_id);
        self.rejected_adopt_declarations.lock().remove(session_id);
        self.awaiting_reconnect.lock().remove(session_id);
        self.session_states.lock().remove(session_id);
        self.pending_commands.lock().remove(session_id);
        self.startup_failures.lock().remove(session_id);
        self.unpin_fallback(session_id);
    }

    /// Resolve the session declaration for an incoming `StopSession("reset-...")`.
    /// Rejects deleted sessions, failed-reset fences, and rejected adopt-only
    /// declarations (emitting `RESET_REFUSED_BEFORE_EFFECT_REASON` when the
    /// incumbent worker was untouched so Controller can perform a guarded
    /// rollback; R2-H5, R2-M4).
    pub(super) fn declared_session_for_reset(
        &self,
        session_id: &str,
        command_id: &str,
    ) -> Option<StartSession> {
        if self.refuse_deleted_reset(session_id, command_id) {
            return None;
        }
        let declared = self.sessions.lock().get(session_id).cloned();
        if self.reset_awaits_declaration(session_id) {
            self.command_rejected(
                session_id,
                command_id.to_owned(),
                "reset session metadata was not declared".to_owned(),
            );
            return None;
        }
        if self.is_adopt_declaration_rejected(session_id) {
            self.command_rejected(
                session_id,
                command_id.to_owned(),
                crate::runtime_wire::RESET_REFUSED_BEFORE_EFFECT_REASON.to_owned(),
            );
            return None;
        }
        let Some(session) = declared else {
            self.command_rejected(
                session_id,
                command_id.to_owned(),
                "reset session metadata was not declared".to_owned(),
            );
            return None;
        };
        Some(session)
    }
}
