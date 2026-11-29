//! Teardown of a worker whose Provider runs in the account sandbox: the
//! worker counts as stopped only after the daemon confirms that no unit of
//! its session remains. The worker's snapshot names its unit when it is
//! known; the session's durable launch record covers a worker that was lost
//! before (or without) reporting one.

use super::*;

pub(super) struct PendingCoreCommandGuard {
    pub(super) broker: Arc<super::Broker>,
    pub(super) session_id: Option<String>,
    /// Prompt `(session_id, command_id)` counted in `queued_core_prompts`
    /// through routing/discard until this guard drops (R7-M2).
    pub(super) core_prompt: Option<(String, String)>,
}

impl Drop for PendingCoreCommandGuard {
    fn drop(&mut self) {
        if let Some((sid, cid)) = self.core_prompt.take() {
            self.broker.retire_core_queue_copy(&sid, &cid);
        }
        if let Some(session_id) = self.session_id.take() {
            let mut pending = self.broker.pending_core_commands.lock();
            if let Some(count) = pending.get_mut(&session_id) {
                *count = count.saturating_sub(1);
                if *count == 0 {
                    pending.remove(&session_id);
                }
            }
        }
    }
}

impl Broker {
    /// Drop queued worker commands for `session_id` and retire any unhanded
    /// prompt ingress records that have no remaining copy in the core queue.
    /// Canonical lock order: `pending_commands -> dispatched_prompts`.
    pub(super) fn clear_pending_commands_and_retire_unhanded(&self, session_id: &str) {
        let mut pending = self.pending_commands.lock();
        let Some(queue) = pending.remove(session_id) else {
            return;
        };
        let mut dispatched = self.dispatched_prompts.lock();
        for cmd in queue {
            if let WorkerCommand::Prompt { command_id, .. } = cmd
                && dispatched.queued_core_prompts_count(session_id, &command_id) == 0
            {
                dispatched.retire_if_unhanded(session_id, &command_id);
            }
        }
    }

    pub(super) fn retire_core_queue_copy(&self, session_id: &str, command_id: &str) {
        let pending = self.pending_commands.lock();
        let queued_worker = pending.get(session_id).is_some_and(|queue| {
            queue.iter().any(|cmd| {
                matches!(
                    cmd,
                    WorkerCommand::Prompt {
                        command_id: queued_id,
                        ..
                    } if queued_id == command_id
                )
            })
        });
        let mut dispatched = self.dispatched_prompts.lock();
        let remaining_core = dispatched.dec_core_queue(session_id, command_id);
        if remaining_core == 0 && !queued_worker {
            dispatched.retire_if_unhanded(session_id, command_id);
        }
    }

    pub(super) fn has_pending_core_command(&self, session_id: &str) -> bool {
        self.pending_core_commands
            .lock()
            .get(session_id)
            .copied()
            .unwrap_or(0)
            > 0
    }

    /// `true` when the daemon confirmed every account unit of the session
    /// gone (stopping any a lost worker left behind), or it has none.
    pub(super) async fn confirm_account_unit_gone(&self, session_id: &str) -> bool {
        let unit = self
            .workers
            .lock()
            .get(session_id)
            .and_then(|worker| worker.snapshot.account_unit.clone())
            .map(|unit| unit.unit);
        let store = Arc::clone(&self.args.provider_store);
        let session = session_id.to_owned();
        let confirmed = tokio::task::spawn_blocking(move || {
            if let Some(unit) = &unit {
                store.confirm_account_unit_gone(unit)?;
            }
            store.confirm_session_account_units_gone(&session)
        })
        .await;
        match confirmed {
            Ok(Ok(())) => true,
            outcome => {
                tracing::error!(
                    session = session_id,
                    ?outcome,
                    "account sandbox unit stop unconfirmed"
                );
                false
            }
        }
    }

    pub(super) async fn handle_readmit_account_session(
        self: &Arc<Self>,
        session: StartSession,
        binding: crate::provider_account::PreparedBinding,
        command_id: String,
    ) {
        let session_id = session.session_id.clone();
        let result = self.readmit_account_session(session, &binding).await;
        self.send_controller(Frame::CommandAck {
            session_id,
            command_id,
            accepted: result.is_ok(),
            reason: result.err().map(|error| error.to_string()),
        });
    }
    pub(super) fn revoke_cache_protection(
        &self,
        session: &StartSession,
        session_id: &str,
        reason: &'static str,
    ) {
        let configuration = session.provider_behavior.as_ref().map_or_else(
            || crate::provider_behavior::legacy_behavior(&session.provider).configuration,
            |behavior| behavior.configuration.clone(),
        );
        if !crate::deepseek_cache::supported_behavior(&configuration) {
            return;
        }
        #[cfg(test)]
        self.revoked_cache_protection
            .lock()
            .push((session_id.to_owned(), reason));
        let provider = session.provider.clone();
        let session_id = session_id.to_owned();
        tokio::spawn(async move {
            if let Err(error) =
                crate::deepseek_cache::revoke_local_snapshot(&configuration, &session_id).await
            {
                tracing::warn!(
                    provider,
                    session = %session_id,
                    reason,
                    %error,
                    "failed to revoke DeepSeek cache-protection snapshot"
                );
            } else {
                tracing::debug!(
                    provider,
                    session = %session_id,
                    reason,
                    "revoked DeepSeek cache-protection snapshot"
                );
            }
        });
    }
}

/// Why a live worker cannot hibernate now, if anything would be lost.
pub(super) fn hibernation_refusal(worker: &WorkerSnapshot) -> Option<&'static str> {
    if worker.state != WorkerState::Running || worker.current_turn_id.is_some() {
        Some("session is busy")
    } else if !worker.pending_permissions.is_empty() {
        Some("session is waiting for a permission decision")
    } else if worker.background_tasks.unwrap_or(0) > 0 {
        Some("session has background work in progress")
    } else if worker.pending_prompt_count > 0 {
        Some("session has a queued prompt")
    } else {
        None
    }
}

pub(super) fn cutover_concurrency() -> usize {
    std::thread::available_parallelism()
        .map_or(4, std::num::NonZeroUsize::get)
        .div_ceil(2)
        .clamp(2, 8)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn new_registered_peer(
    session_id: &str,
    epoch: &str,
    generation: &str,
    executable: Option<String>,
    connection_id: u64,
    tx: mpsc::UnboundedSender<Frame>,
    welcomed: bool,
    drain_requested: bool,
) -> WorkerPeer {
    WorkerPeer {
        connection_id,
        epoch: epoch.to_owned(),
        tx,
        snapshot: WorkerSnapshot {
            session_id: session_id.to_owned(),
            worker_epoch: epoch.to_owned(),
            generation: generation.to_owned(),
            executable,
            launch: None,
            state: crate::runtime_wire::WorkerState::Starting,
            agent_session_id: None,
            native_thread_materialized: None,
            current_turn_id: None,
            supports_current_turn: false,
            delivery_controls: crate::runtime_wire::DeliveryControls::default(),
            wrap_up_steering: false,
            supports_subagent_cancel: false,
            last_runtime_seq: 0,
            pending_permissions: Vec::new(),
            config_options: None,
            context_used: None,
            context_size: None,
            pending_prompt_count: 0,
            drain_requested,
            exit_detail: None,
            background_tasks: None,
            native_cycle_id: None,
            native_cycle_active: false,
            incarnation: None,
            account_unit: None,
            uncertain_effect: None,
            crashed_drain_active: false,
        },
        acked_runtime_seq: 0,
        earliest_unacked_seq: None,
        highest_runtime_seq: 0,
        replay_gate: None,
        welcomed,
        replay_deferred: false,
        last_seen: Instant::now(),
        receive_probe: None,
        liveness: None,
        negotiated_protocol: 0,
        raw_wrap_up_steering: false,
        hint_tx: None,
        diag_reply_tx: None,
        last_hinted_target: None,
        crashed_drain_fenced: false,
        peer_pid: None,
    }
}

pub(super) fn enqueue_pending_prompt(
    pending: &mut HashMap<String, VecDeque<WorkerCommand>>,
    session_id: &str,
    command_id: &str,
    command: WorkerCommand,
) -> Option<(String, String)> {
    let queue = pending.entry(session_id.to_owned()).or_default();
    if !queue
        .iter()
        .any(|queued| super::worker_command_id(queued) == Some(command_id))
    {
        queue.push_back(command);
    }
    None
}

pub(super) fn evicted_command_digest(command_id: &str) -> [u8; 16] {
    use sha2::Digest as _;
    let hash = sha2::Sha256::digest(command_id.as_bytes());
    let mut out = [0_u8; 16];
    out.copy_from_slice(&hash[..16]);
    out
}

/// Sanitize a worker snapshot for the currently attached Controller using exact
/// `(controller_outer_protocol, controller_runtime_protocol, worker_protocol)`
/// and broker-verified provider identity (fails closed if provider is missing).
pub(super) fn sanitize_snapshot_for_controller(
    snapshot: &mut WorkerSnapshot,
    raw_wrap_up: bool,
    worker_protocol: u16,
    controller_outer_protocol: Option<u16>,
    controller_runtime_protocol: u16,
    declared_provider: Option<&str>,
) {
    let provider = snapshot
        .launch
        .as_ref()
        .map(|launch| launch.provider.as_str())
        .or(declared_provider);
    crate::wrap_up::clamp_delivery_capabilities_for_provider(
        provider,
        &mut snapshot.supports_current_turn,
        &mut snapshot.delivery_controls.next_checkpoint,
    );
    let min_runtime_protocol = worker_protocol.min(controller_runtime_protocol);
    snapshot.wrap_up_steering = crate::wrap_up::effective_wrap_up_steering(
        provider,
        raw_wrap_up,
        controller_outer_protocol,
        min_runtime_protocol,
        true,
    );
}

pub(super) fn crashed_or_draining_prompt_refusal(
    worker: &WorkerPeer,
    expected_epoch: Option<&str>,
) -> Option<&'static str> {
    if worker.crashed_drain_fenced {
        return Some("unhanded: crashed worker is draining; retry on replacement");
    }
    if worker.snapshot.drain_requested
        && worker.snapshot.state == crate::runtime_wire::WorkerState::Crashed
    {
        return Some("unhanded: crashed worker is draining for rollout; retry on replacement");
    }
    if worker.snapshot.drain_requested && expected_epoch.is_some_and(|exp| exp != worker.epoch) {
        return Some("unhanded: worker epoch changed before prompt admission");
    }
    None
}

pub(super) fn is_departing_cleanup_command(command: &crate::execution_protocol::Command) -> bool {
    match command {
        crate::execution_protocol::Command::Invoke { invocation, .. } => {
            matches!(
                invocation.method.as_str(),
                "process/terminate"
                    | "process/read"
                    | crate::execution_host::user_mcp::USER_MCP_STOP_METHOD
            )
        }
        crate::execution_protocol::Command::Observe { .. }
        | crate::execution_protocol::Command::Events { .. } => true,
        crate::execution_protocol::Command::Describe
        | crate::execution_protocol::Command::Shutdown => false,
    }
}

pub(super) fn departing_cleanup_allows(
    broker: &super::Broker,
    session_id: &str,
    epoch: &str,
    request: &crate::execution_protocol::RuntimeRequest,
) -> bool {
    is_departing_cleanup_command(&request.command)
        && broker
            .departing_cleanup
            .lock()
            .get(session_id)
            .is_some_and(|entry| entry.epoch == epoch && entry.binding == request.binding)
}

pub(super) fn backfill_departing_launch(broker: &super::Broker, snapshot: &mut WorkerSnapshot) {
    if snapshot.launch.is_some()
        || !snapshot.has_connected_owner()
        || snapshot.state == crate::runtime_wire::WorkerState::Crashed
        || snapshot.exit_detail.is_some()
    {
        return;
    }
    let departing = broker.departing_cleanup.lock();
    if let Some(launch) = departing
        .get(&snapshot.session_id)
        .filter(|entry| entry.epoch == snapshot.worker_epoch)
        .and_then(|entry| entry.launch.clone())
    {
        snapshot.launch = Some(launch);
    }
}

pub(super) fn annotate_departing_snapshot_locked(
    departing: &std::collections::HashMap<String, super::wrap_up::DepartingCleanup>,
    snapshot: &mut WorkerSnapshot,
) {
    if !snapshot.has_connected_owner()
        || snapshot.state == crate::runtime_wire::WorkerState::Crashed
        || snapshot.exit_detail.is_some()
    {
        return;
    }
    let Some(entry) = departing
        .get(&snapshot.session_id)
        .filter(|entry| entry.epoch == snapshot.worker_epoch)
    else {
        return;
    };
    if snapshot.launch.is_none()
        && let Some(launch) = entry.launch.clone()
    {
        snapshot.launch = Some(launch);
    }
    snapshot.state = crate::runtime_wire::WorkerState::Exited;
    snapshot.exit_detail = None;
}

pub(super) fn annotate_departing_snapshot(broker: &super::Broker, snapshot: &mut WorkerSnapshot) {
    let departing = broker.departing_cleanup.lock();
    annotate_departing_snapshot_locked(&departing, snapshot);
}

impl Broker {
    /// Release a departing-cleanup guard after an unconfirmed stop and
    /// republish the still-live worker's un-annotated snapshot so Controller
    /// restores `Running` (and clears broker-observed departing authority)
    /// strictly before receiving the rejection `CommandAck`.
    pub(super) fn release_departing_cleanup_and_republish(
        &self,
        guard: &mut Option<super::wrap_up::DepartingCleanupGuard>,
    ) {
        let Some(guard) = guard.take() else {
            return;
        };
        let session_id = guard.session_id.clone();
        let epoch = guard.epoch.clone();
        drop(guard);
        let mut snapshot = self
            .workers
            .lock()
            .get(&session_id)
            .filter(|worker| worker.epoch == epoch)
            .map(|worker| worker.snapshot.clone());
        if let Some(snapshot) = snapshot.as_mut()
            && snapshot.launch.is_none()
        {
            snapshot.launch = self.sessions.lock().get(&session_id).cloned();
        }
        if let Some(snapshot) = snapshot {
            self.send_controller(Frame::Snapshot {
                worker: Box::new(snapshot),
            });
        }
    }
}

/// Remove any queued prompt matching `command_id` on a definitive refusal;
/// returns `true` when at least one entry was removed while the session has a
/// connected `Crashed` worker so the caller refreshes Controller's queue count (R11-H6, R12-M5).
pub(super) fn purge_queued_prompt_on_refusal(
    pending: &mut std::collections::HashMap<String, std::collections::VecDeque<WorkerCommand>>,
    workers: &std::collections::HashMap<String, WorkerPeer>,
    session_id: &str,
    command_id: &str,
) -> bool {
    let Some(queue) = pending.get_mut(session_id) else {
        return false;
    };
    let before = queue.len();
    queue.retain(
        |cmd| !matches!(cmd, WorkerCommand::Prompt { command_id: qid, .. } if qid == command_id),
    );
    let removed = queue.len() < before;
    if queue.is_empty() {
        pending.remove(session_id);
    }
    removed
        && workers
            .get(session_id)
            .is_some_and(|w| w.snapshot.state == crate::runtime_wire::WorkerState::Crashed)
}

pub(super) fn sanitize_capability_event(
    update: &mut serde_json::Value,
    raw_wrap_up: bool,
    worker_protocol: u16,
    controller_outer_protocol: Option<u16>,
    controller_runtime_protocol: u16,
    declared_provider: Option<&str>,
) {
    let eff = crate::wrap_up::effective_wrap_up_steering(
        declared_provider,
        raw_wrap_up,
        controller_outer_protocol,
        worker_protocol.min(controller_runtime_protocol),
        true,
    );
    if let Some(obj) = update.as_object_mut() {
        if declared_provider.is_none_or(crate::wrap_up::is_antigravity_provider) {
            obj.insert("currentTurn".into(), serde_json::Value::Bool(false));
            obj.insert("nextCheckpoint".into(), serde_json::Value::Bool(false));
        }
        obj.insert("wrapUpSteering".into(), serde_json::Value::Bool(eff));
    }
}
