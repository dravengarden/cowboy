//! Waiting is disposable; the idempotent account stop remains queued after a
//! lost observer. A matching broker acknowledgement confirms its stop contract,
//! not a portable proof that every descendant exited (Direct mode is leader-only).
#![allow(dead_code)] // Account-wide revocation admission remains gated.

use super::{Arc, CoreCommand, Duration, RemoteRuntime, Shared};
use crate::provider_account::ProviderAccountId;
use anyhow::Result;
use tokio::sync::oneshot;

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Stopped,
    Refused(String),
    Unconfirmed,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ReadmissionOutcome {
    Admitted,
    Refused(String),
    Unconfirmed,
}

pub struct PendingReadmission(PendingStop);

impl PendingReadmission {
    pub async fn wait(self, timeout: Duration) -> ReadmissionOutcome {
        match self.0.wait(timeout).await {
            Outcome::Stopped => ReadmissionOutcome::Admitted,
            Outcome::Refused(reason) => ReadmissionOutcome::Refused(reason),
            Outcome::Unconfirmed => ReadmissionOutcome::Unconfirmed,
        }
    }
}

pub(super) struct Waiter {
    token: uuid::Uuid,
    sender: oneshot::Sender<Outcome>,
}

pub struct PendingStop {
    shared: Arc<Shared>,
    command_id: String,
    token: uuid::Uuid,
    receiver: oneshot::Receiver<Outcome>,
}

impl PendingStop {
    pub async fn wait(mut self, timeout: Duration) -> Outcome {
        match tokio::time::timeout(timeout, &mut self.receiver).await {
            Ok(Ok(outcome)) => outcome,
            _ => Outcome::Unconfirmed,
        }
    }
}

impl Drop for PendingStop {
    fn drop(&mut self) {
        let mut waiters = self.shared.account_stops.lock();
        if waiters
            .get(&self.command_id)
            .is_some_and(|waiter| waiter.token == self.token)
        {
            waiters.remove(&self.command_id);
        }
        // Do not withdraw an already queued stop or claim that it completed.
    }
}

impl RemoteRuntime {
    /// Caller must verify the committed migration and current session authority.
    /// An admitted result means no process was started by this operation.
    pub fn readmit_account_session(
        &self,
        mut session: crate::runtime_wire::StartSession,
        binding: crate::provider_account::PreparedBinding,
    ) -> Result<PendingReadmission> {
        anyhow::ensure!(
            self.connected() && command_supported_for_readmission(&session, &binding),
            "invalid_readmission_scope"
        );
        session.adopt_only = true;
        if session.generation.is_empty() {
            session
                .generation
                .clone_from(&self.shared.desired_generation);
        }
        let command_id = crate::provider_account::account_stop_command_id(
            &format!("readmission:{}", binding.operation),
            &session.session_id,
            &session.provider_account_id,
        );
        let mut waiters = self.shared.account_stops.lock();
        anyhow::ensure!(
            !waiters.contains_key(&command_id),
            "readmission_observer_exists"
        );
        let (sender, receiver) = oneshot::channel();
        let token = uuid::Uuid::new_v4();
        waiters.insert(command_id.clone(), Waiter { token, sender });
        self.queue(
            command_id.clone(),
            CoreCommand::ReadmitAccountSession {
                session: Box::new(session),
                binding: Box::new(binding),
                command_id: command_id.clone(),
            },
        );
        Ok(PendingReadmission(PendingStop {
            shared: self.shared.clone(),
            command_id,
            token,
            receiver,
        }))
    }
    pub fn account_stop_connection(&self) -> Option<u64> {
        self.connected().then(|| {
            self.shared
                .account_stop_epoch
                .load(std::sync::atomic::Ordering::Acquire)
        })
    }
    #[cfg(any(test, feature = "test-support"))]
    pub fn for_account_stop_test(key: String) -> Arc<Self> {
        let mut runtime = Self::for_test(super::Hub::new(), Vec::new());
        let runtime_mut = Arc::get_mut(&mut runtime).unwrap();
        Arc::get_mut(&mut runtime_mut.shared)
            .unwrap()
            .auth_recipient_key = Some(key);
        runtime.connect_for_test();
        runtime
    }

    pub fn account_stop_recipient(&self) -> Option<String> {
        self.shared
            .auth_recipient_key
            .as_ref()
            .map(|key| crate::digest::hex_sha256(key.as_bytes()))
    }

    /// The caller must authorize the durable revocation operation and exact
    /// enrolled Machine before invoking this transport primitive. Its result
    /// is process-stop evidence only, never native logout or credential cleanup.
    pub fn quiesce_account_session(
        &self,
        operation: &str,
        session_id: &str,
        account_id: &ProviderAccountId,
    ) -> Result<PendingStop> {
        anyhow::ensure!(!account_id.is_default(), "named_account_required");
        anyhow::ensure!(
            !operation.is_empty()
                && operation.len() <= 512
                && !session_id.is_empty()
                && session_id.len() <= 512,
            "invalid_stop_scope"
        );
        let command_id =
            crate::provider_account::account_stop_command_id(operation, session_id, account_id);
        let mut waiters = self.shared.account_stops.lock();
        anyhow::ensure!(!waiters.contains_key(&command_id), "stop_observer_exists");
        let (sender, receiver) = oneshot::channel();
        let token = uuid::Uuid::new_v4();
        waiters.insert(command_id.clone(), Waiter { token, sender });
        self.queue(
            command_id.clone(),
            CoreCommand::QuiesceAccountSession {
                session_id: session_id.into(),
                command_id: command_id.clone(),
                account_id: account_id.clone(),
            },
        );
        Ok(PendingStop {
            shared: self.shared.clone(),
            command_id,
            token,
            receiver,
        })
    }
}

/// Stops still reach the Machine for a session the Hub cannot project: an
/// account revocation must fence a named session that never became launchable.
pub(super) fn delivered_without_projection(command: &CoreCommand) -> bool {
    matches!(
        command,
        CoreCommand::StopSession { .. }
            | CoreCommand::Cancel { .. }
            | CoreCommand::QuiesceAccountSession { .. }
            | CoreCommand::DrainCrashedWorker { .. }
    )
}

fn command_supported_for_readmission(
    session: &crate::runtime_wire::StartSession,
    binding: &crate::provider_account::PreparedBinding,
) -> bool {
    !session.provider_account_id.is_default()
        && crate::managed_calls::valid_id(&binding.operation)
        && session.session_id == binding.stopped.request.session_id
        && session.provider_account_id == binding.stopped.request.account_id
        && session.provider_account_id == binding.target.account_id
        && session.provider == binding.target.provider_id
        && session.provider_version == binding.target.provider_version
        && session.provider_generation_digest == binding.target.generation_digest
        && session.provider_auth_generation == Some(binding.target.generation)
        && (session.agent_session_id.is_none()
            || crate::account_controls::keeps_conversation_across_sign_ins(&session.provider))
}

pub(super) async fn acknowledge(
    shared: &Shared,
    command_id: &str,
    command: Option<&CoreCommand>,
    accepted: bool,
    reason: Option<&str>,
) {
    if !matches!(
        command,
        Some(CoreCommand::QuiesceAccountSession { .. } | CoreCommand::ReadmitAccountSession { .. })
    ) {
        return;
    }
    if accepted
        && let Some(CoreCommand::QuiesceAccountSession {
            session_id,
            account_id,
            ..
        }) = command
    {
        // Dormant quiesce during account revocation cannot project through
        // named-account snapshot admission once credentials are disabled;
        // recheck Machine and account scope BEFORE touching bookkeeping, then
        // retire any stale cached worker for that quiesced account and project
        // `Exited` while preserving any verified newer owner (R22-M4, R23-M3).
        // A registration or admitted observation already in the account
        // transaction order must publish before this terminal stop ACK.
        let _order = shared.hub.pending_commit_lock(session_id).await;
        let fence = shared.projection_fence.lock();
        if !*fence {
            let _proj = shared.hub.runtime_projection_guard();
            if shared.hub.accepts_runtime_projection(session_id)
                && let Some(info) = shared.hub.session_info(session_id)
                && info.meta.provider_account_id == *account_id
                && shared
                    .machine_id
                    .as_deref()
                    .is_none_or(|machine| info.meta.machine_id == machine)
            {
                let mut workers = shared.workers.lock();
                // QuiesceAccountSession stops every worker for `account_id` on
                // this Machine in TCP frame order. Preserve a cached worker only
                // with verified launch evidence of a different account; an
                // auth-generation mismatch on the same account can describe an
                // older cached worker and must still retire (R24-M3).
                let has_verified_successor = workers.get(session_id).is_some_and(|worker| {
                    worker.has_connected_owner()
                        && worker
                            .launch
                            .as_ref()
                            .is_some_and(|launch| launch.provider_account_id != *account_id)
                });
                if !has_verified_successor {
                    workers.remove(session_id);
                    drop(workers);
                    shared.crashed_worker_sightings.lock().remove(session_id);
                    shared.draining_crashed_epochs.lock().remove(session_id);
                    if info.meta.status != crate::core::Status::Exited {
                        shared.hub.set_status(
                            session_id,
                            crate::core::Status::Exited,
                            Some("account worker stopped".to_owned()),
                        );
                    }
                }
            }
        }
    }
    if let Some(waiter) = shared.account_stops.lock().remove(command_id) {
        let outcome = if accepted {
            Outcome::Stopped
        } else {
            Outcome::Refused(reason.unwrap_or("account stop refused").to_owned())
        };
        let _ = waiter.sender.send(outcome);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::Hub;
    use crate::runtime_wire::Frame;

    async fn ack(runtime: &RemoteRuntime, command: &str, session: &str, accepted: bool) {
        super::super::handle_frame(
            &runtime.shared,
            Frame::CommandAck {
                busy: None,
                session_id: session.into(),
                command_id: command.into(),
                accepted,
                reason: (!accepted).then(|| "still running".into()),
            },
            &mut Vec::new(),
        )
        .await
        .unwrap();
    }

    fn account() -> ProviderAccountId {
        uuid::Uuid::new_v4().to_string().try_into().unwrap()
    }

    #[tokio::test]
    async fn readmission_requires_scoped_ack_and_does_not_queue_ensure() {
        let runtime = RemoteRuntime::for_account_stop_test("fixture".into());
        let id = account();
        let session: crate::runtime_wire::StartSession = serde_json::from_value(serde_json::json!({
            "session_id":"s", "provider":"claude-code", "provider_account_id":id,
            "provider_version":"1", "provider_generation_digest":"digest", "provider_auth_generation":2,
            "cwd":"/fixture", "generation":"worker"
        })).unwrap();
        let binding: crate::provider_account::PreparedBinding = serde_json::from_value(serde_json::json!({
            "operation":"move", "stopped":{"request":{"session_id":"s","account_id":id,"stop_command_id":"stop"},"launch_id":uuid::Uuid::new_v4()},
            "target":{"account_id":id,"provider_id":"claude-code","request_id":"login","generation":2,
                "method":"native","provider_version":"1","generation_digest":"digest","auth_contract_fingerprint":"fixture",
                "identity":{"authority":"fixture","subject":"private","tenant":null}}
        })).unwrap();
        let pending = runtime
            .readmit_account_session(session.clone(), binding.clone())
            .unwrap();
        let command = pending.0.command_id.clone();
        assert!(
            runtime
                .readmit_account_session(session.clone(), binding.clone())
                .is_err()
        );
        ack(&runtime, &command, "wrong", true).await;
        assert!(runtime.shared.pending.lock().contains_key(&command));
        assert!(
            matches!(&runtime.shared.pending.lock()[&command], CoreCommand::ReadmitAccountSession { session, .. } if session.adopt_only)
        );
        ack(&runtime, &command, "s", true).await;
        assert_eq!(
            pending.wait(Duration::ZERO).await,
            ReadmissionOutcome::Admitted
        );
        assert!(runtime.shared.pending.lock().is_empty());
        let pending = runtime.readmit_account_session(session, binding).unwrap();
        assert_eq!(
            pending.wait(Duration::ZERO).await,
            ReadmissionOutcome::Unconfirmed
        );
        assert_eq!(runtime.shared.pending.lock().len(), 1);
    }

    #[tokio::test]
    async fn stop_requires_exact_ack_and_retains_pending_after_wrong_session() {
        let runtime = RemoteRuntime::for_test(Hub::new(), Vec::new());
        let account = account();
        assert!(
            runtime
                .quiesce_account_session("op", "s", &ProviderAccountId::default())
                .is_err()
        );
        let pending = runtime
            .quiesce_account_session("op", "s", &account)
            .unwrap();
        let id = pending.command_id.clone();
        assert!(
            runtime
                .quiesce_account_session("op", "s", &account)
                .is_err()
        );
        ack(&runtime, &id, "other-session", true).await;
        assert!(runtime.shared.pending.lock().contains_key(&id));
        assert!(runtime.shared.account_stops.lock().contains_key(&id));
        ack(&runtime, &id, "s", true).await;
        assert_eq!(pending.wait(Duration::ZERO).await, Outcome::Stopped);
        assert!(!runtime.shared.pending.lock().contains_key(&id));
        assert!(runtime.shared.account_stops.lock().is_empty());
    }

    /// Diagnostic for the phase-2b cutover: a reservation held by A blocks
    /// the actual connection pump, including B's otherwise healthy event.
    /// This is deliberately NOT an acceptance test for shipping the change.
    #[tokio::test]
    async fn phase2b_reservation_stalls_unrelated_frame_in_real_connection_pump() {
        let hub = Hub::new();
        hub.create_local_session(
            "healthy-b".into(),
            "codex".into(),
            "/tmp".into(),
            "healthy".into(),
            crate::core::SessionOrigin::Api,
            false,
        );
        let runtime = RemoteRuntime::for_test(hub.clone(), Vec::new());
        let account = account();
        let reservation = hub.reserve_session_creation("s").await.unwrap();
        let pending = runtime
            .quiesce_account_session("op", "s", &account)
            .unwrap();
        let id = pending.command_id.clone();
        let buffered = vec![
            Frame::CommandAck {
                busy: None,
                session_id: "s".into(),
                command_id: id.clone(),
                accepted: true,
                reason: None,
            },
            Frame::WorkerEvent {
                session_id: "healthy-b".into(),
                worker_epoch: "b-epoch".into(),
                runtime_seq: 1,
                event: crate::runtime_wire::RuntimeEvent::TurnEnded {
                    turn_id: "b-turn".into(),
                    stop_reason: "end_turn".into(),
                    usage: None,
                },
                diagnostics: Vec::new(),
            },
        ];
        let (controller, broker) = tokio::net::UnixStream::pair().unwrap();
        let (reader, writer) = controller.into_split();
        let (reader_broker, _writer_broker) = broker.into_split();
        let (_notify_tx, mut notify_rx) = tokio::sync::mpsc::unbounded_channel();
        let mut pump = Box::pin(super::super::connected(
            &runtime.shared,
            super::super::FrameReader::new(reader),
            writer,
            buffered,
            &mut notify_rx,
        ));
        // The real handler consumes the command before entering account_stop.
        // This barrier proves the pump reached the first of the two frames.
        tokio::time::timeout(Duration::from_secs(2), async {
            tokio::select! {
                result = &mut pump => panic!("connection ended: {result:?}"),
                () = async { while runtime.shared.pending.lock().contains_key(&id) {
                    tokio::task::yield_now().await;
                }} => {}
            }
        })
        .await
        .unwrap();
        let b_turns = || {
            hub.history_page("healthy-b", u64::MAX)
                .unwrap()
                .0
                .iter()
                .filter(|env| matches!(env.event, crate::core::Event::TurnEnd { .. }))
                .count()
        };
        assert_eq!(b_turns(), 0, "B is blocked behind A's reservation");
        let proof = reservation.consume();
        assert!(proof.current(&hub));
        let mut meta: crate::core::SessionMeta = serde_json::from_value(serde_json::json!({
            "id":"s", "provider":"claude-code", "provider_account_id":account,
            "machine_id":"hawk", "workspace_id":"project", "cwd":"/fixture", "title":"new", "status":"starting",
            "owner_user_id":"0123456789abcdef0123456789abcdef",
            "provider_auth_generation":1, "provider_version":"1.0.0", "provider_generation_digest":"sha256:fixture"
        })).unwrap();
        meta.provider_behavior = Some(crate::provider::legacy_behavior("claude-code"));
        assert!(hub.project_persisted_session(meta));
        drop(proof);
        let mut broker_reader = super::super::FrameReader::new(reader_broker);
        tokio::time::timeout(Duration::from_secs(2), async {
            tokio::select! {
                result = &mut pump => panic!("connection ended: {result:?}"),
                () = async { loop {
                    if matches!(broker_reader.next().await.unwrap().unwrap(),
                        Frame::Ack { session_id, runtime_seq: 1, .. } if session_id == "healthy-b") { break; }
                }} => {}
            }
        }).await.unwrap();
        assert_eq!(b_turns(), 1);
        assert_eq!(hub.status("s"), Some(crate::core::Status::Exited));
        assert_eq!(pending.wait(Duration::ZERO).await, Outcome::Stopped);
    }

    #[tokio::test]
    async fn observer_timeout_and_drop_retain_one_idempotent_stop() {
        let runtime = RemoteRuntime::for_test(Hub::new(), Vec::new());
        let account = account();
        let pending = runtime
            .quiesce_account_session("op", "s", &account)
            .unwrap();
        let id = pending.command_id.clone();
        assert_eq!(pending.wait(Duration::ZERO).await, Outcome::Unconfirmed);
        assert!(runtime.shared.account_stops.lock().is_empty());
        let retry = runtime
            .quiesce_account_session("op", "s", &account)
            .unwrap();
        assert_eq!(retry.command_id, id);
        assert_eq!(runtime.shared.pending.lock().len(), 1);
        drop(retry);
        assert!(runtime.shared.account_stops.lock().is_empty());
        assert!(runtime.shared.pending.lock().contains_key(&id));
        let retry = runtime
            .quiesce_account_session("op", "s", &account)
            .unwrap();
        ack(&runtime, &id, "s", false).await;
        assert_eq!(
            retry.wait(Duration::ZERO).await,
            Outcome::Refused("still running".into())
        );
    }

    #[tokio::test]
    async fn completed_observer_cannot_remove_a_new_observer_for_the_same_stop() {
        let runtime = RemoteRuntime::for_test(Hub::new(), Vec::new());
        let account = account();
        let first = runtime
            .quiesce_account_session("op", "s", &account)
            .unwrap();
        let id = first.command_id.clone();
        ack(&runtime, &id, "s", true).await;
        let retry = runtime
            .quiesce_account_session("op", "s", &account)
            .unwrap();
        drop(first);
        assert!(runtime.shared.account_stops.lock().contains_key(&id));
        ack(&runtime, &id, "s", true).await;
        assert_eq!(retry.wait(Duration::ZERO).await, Outcome::Stopped);
    }

    #[tokio::test]
    async fn old_broker_refusal_is_not_stop_evidence() {
        let runtime = RemoteRuntime::for_test(Hub::new(), Vec::new());
        runtime
            .shared
            .protocol
            .store(2, std::sync::atomic::Ordering::Release);
        let pending = runtime
            .quiesce_account_session("op", "s", &account())
            .unwrap();
        let mut bytes = Vec::new();
        super::super::send_pending(&runtime.shared, &mut bytes)
            .await
            .unwrap();
        assert!(bytes.is_empty());
        assert!(matches!(
            pending.wait(Duration::ZERO).await,
            Outcome::Refused(_)
        ));
    }
    #[tokio::test]
    async fn accepted_quiesce_ack_retires_stale_cached_worker_and_projects_exited() {
        let id = account();
        let mut meta: crate::core::SessionMeta = serde_json::from_value(serde_json::json!({
            "id": "s-quiesce-stale",
            "provider": "claude-code",
            "machine_id": "hawk",
            "workspace_id": "project",
            "cwd": "/tmp",
            "title": "named",
            "status": "crashed",
            "owner_user_id": "0123456789abcdef0123456789abcdef",
            "provider_account_id": id,
            "provider_auth_generation": 1,
            "provider_version": "1.0.0",
            "provider_generation_digest": "sha256:fixture"
        }))
        .unwrap();
        meta.provider_behavior = Some(crate::provider::legacy_behavior("claude-code"));
        let hub = Hub::new();
        hub.project_persisted_session(meta);
        let runtime = RemoteRuntime::for_test(hub.clone(), Vec::new());
        runtime.connect_for_test();
        let stale: crate::runtime_wire::WorkerSnapshot =
            serde_json::from_value(serde_json::json!({
                "session_id": "s-quiesce-stale",
                "worker_epoch": "101-stale",
                "generation": "gen-1",
                "state": "crashed",
                "launch": {
                    "session_id": "s-quiesce-stale",
                    "provider": "claude-code",
                    "cwd": "/tmp",
                    "generation": "gen-1",
                    "provider_account_id": id,
                    "provider_auth_generation": 1
                }
            }))
            .unwrap();
        runtime
            .shared
            .workers
            .lock()
            .insert("s-quiesce-stale".into(), stale);
        let pending = runtime
            .quiesce_account_session("revoke-r23", "s-quiesce-stale", &id)
            .unwrap();
        let cmd_id = pending.command_id.clone();
        ack(&runtime, &cmd_id, "s-quiesce-stale", true).await;
        assert_eq!(pending.wait(Duration::from_secs(1)).await, Outcome::Stopped);
        assert!(
            !runtime
                .shared
                .workers
                .lock()
                .contains_key("s-quiesce-stale"),
            "confirmed quiesce must retire stale cached worker for the quiesced account (R23-M3)"
        );
        assert_eq!(
            hub.session_info("s-quiesce-stale").unwrap().meta.status,
            crate::core::Status::Exited,
            "confirmed quiesce must project Exited even when disabled account filters snapshots (R23-M3)"
        );
    }

    #[tokio::test]
    async fn accepted_quiesce_ack_projects_exited_from_running_and_retires_older_auth_gen_worker() {
        let id = account();
        let mut meta: crate::core::SessionMeta = serde_json::from_value(serde_json::json!({
            "id": "s-quiesce-live",
            "provider": "claude-code",
            "machine_id": "hawk",
            "workspace_id": "project",
            "cwd": "/tmp",
            "title": "named",
            "status": "busy",
            "owner_user_id": "0123456789abcdef0123456789abcdef",
            "provider_account_id": id,
            "provider_auth_generation": 2,
            "provider_version": "1.0.0",
            "provider_generation_digest": "sha256:fixture"
        }))
        .unwrap();
        meta.provider_behavior = Some(crate::provider::legacy_behavior("claude-code"));
        let hub = Hub::new();
        hub.project_persisted_session(meta);
        let runtime = RemoteRuntime::for_test(hub.clone(), Vec::new());
        runtime.connect_for_test();
        let older_gen_worker: crate::runtime_wire::WorkerSnapshot =
            serde_json::from_value(serde_json::json!({
                "session_id": "s-quiesce-live",
                "worker_epoch": "201-old-gen",
                "generation": "gen-1",
                "state": "busy",
                "launch": {
                    "session_id": "s-quiesce-live",
                    "provider": "claude-code",
                    "cwd": "/tmp",
                    "generation": "gen-1",
                    "provider_account_id": id,
                    "provider_auth_generation": 1
                }
            }))
            .unwrap();
        runtime
            .shared
            .workers
            .lock()
            .insert("s-quiesce-live".into(), older_gen_worker);
        let pending = runtime
            .quiesce_account_session("revoke-r24", "s-quiesce-live", &id)
            .unwrap();
        let cmd_id = pending.command_id.clone();
        ack(&runtime, &cmd_id, "s-quiesce-live", true).await;
        assert_eq!(pending.wait(Duration::from_secs(1)).await, Outcome::Stopped);
        assert!(
            !runtime.shared.workers.lock().contains_key("s-quiesce-live"),
            "older auth-generation cached worker on quiesced account must retire (R24-M3)"
        );
        assert_eq!(
            hub.session_info("s-quiesce-live").unwrap().meta.status,
            crate::core::Status::Exited,
            "confirmed quiesce must project Exited from live Busy/Running status (R24-M3)"
        );
    }
}
