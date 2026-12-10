use super::*;

impl Broker {
    /// Release an idle session's worker without deleting the session. Unlike
    /// [`Self::reset_session`] nothing relaunches: the declaration is dropped
    /// and the Controller's next `EnsureSession` resumes the retained native
    /// thread, exactly as after a Machine restart. A turn, a permission prompt
    /// or native background work refuses, because stopping would lose it.
    pub(in crate::machine_broker) async fn hibernate_session(
        self: &Arc<Self>,
        session_id: String,
        command_id: String,
        expected_worker_epoch: Option<String>,
    ) {
        // Cancel an earlier best-effort pass before waiting for its gate.
        self.cargo_hibernation_seq.fetch_add(1, Ordering::AcqRel);
        let cleanup_gate = self.session_lifecycle_gate(&session_id);
        let _cleanup_guard = cleanup_gate.lock().await;
        if self.account_session_stopped(&session_id) || self.permanently_deleted(&session_id) {
            self.command_rejected(
                &session_id,
                command_id,
                "account session is quiesced or deleted; nothing to hibernate".into(),
            );
            return;
        }
        let (mut snapshot, idle_since) =
            match self.reserve_hibernation(&session_id, expected_worker_epoch.as_deref()) {
                Ok(snapshot) => snapshot,
                Err(reason) => {
                    self.command_rejected(&session_id, command_id, reason.to_owned());
                    return;
                }
            };
        // Retain narrowly scoped target cleanup while the hibernating worker stops.
        let mut departing_cleanup = wrap_up::capture_departing_cleanup(self, &session_id);
        let released = self.sessions.lock().remove(&session_id);
        let cargo =
            self.capture_hibernating_cargo(&session_id, released.as_ref(), &snapshot, idle_since);
        self.awaiting_reconnect.lock().remove(&session_id);
        self.clear_terminal_exit_state(&session_id);
        self.unpin_fallback(&session_id);
        if !self.force_recycle_failed_start(&session_id).await {
            if let Some(session) = released {
                self.sessions.lock().insert(session_id.clone(), session);
            }
            self.release_departing_cleanup_and_republish(&mut departing_cleanup);
            // Retain the launch fence and worker ownership for reconciliation.
            self.command_rejected(
                &session_id,
                command_id,
                "worker stop is unconfirmed; retry hibernation after reconciliation".into(),
            );
            return;
        }
        // Only revoke the gateway replay snapshot after the worker stop is confirmed,
        // so a failed hibernation never drops protection for a still-running worker.
        if let Some(session) = &released {
            self.revoke_cache_protection(session, &session_id, "session_hibernated");
        }
        self.clear_pending_commands_and_retire_unhanded(&session_id);
        self.release_tombstone(&session_id);
        self.session_states.lock().remove(&session_id);
        snapshot.state = WorkerState::Exited;
        snapshot.exit_detail = Some("hibernated".to_owned());
        snapshot.background_tasks = Some(0);
        snapshot.worker_pinned_background_tasks = Some(0);
        tracing::info!(session = %session_id, "session hibernated");
        self.send_controller(Frame::Snapshot {
            worker: Box::new(snapshot),
        });
        self.send_controller(Frame::CommandAck {
            busy: None,
            session_id: session_id.clone(),
            command_id,
            accepted: true,
            reason: None,
        });
        let hibernation = self.cargo_hibernation_seq.fetch_add(1, Ordering::AcqRel) + 1;
        let ensure = self.ensure_ingress_seq.load(Ordering::Acquire);
        drop(_cleanup_guard);
        if let Some(workspace) = cargo {
            self.schedule_hibernated_cargo(session_id, workspace, hibernation, ensure);
        }
    }
}
