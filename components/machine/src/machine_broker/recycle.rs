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

    /// Reject an `EnsureSession` declaration. When `adopt_only` is set (a
    /// replacement declaration paired with a pipelined `StopSession("reset-...")`),
    /// fence any immediately following reset until a valid declaration is
    /// accepted so a rejected declaration can never recycle a healthy worker
    /// onto its previous cached declaration.
    pub(super) fn reject_ensure(&self, session_id: &str, adopt_only: bool, reason: String) {
        if adopt_only && !self.permanently_deleted(session_id) {
            self.fence_failed_reset(session_id, true);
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
}
