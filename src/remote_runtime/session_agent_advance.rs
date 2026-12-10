//! Recoverable Controller-to-Machine advance driver. S1 invokes it only from
//! the test harness; no user-facing RPC or background job starts an advance.
use crate::{
    core::Hub,
    machine_control::{AgentRequest, MachineControl},
    machine_protocol::{
        SESSION_AGENTS_PROTOCOL_VERSION,
        session_agents::{self, Outcome},
    },
    model::SessionMeta,
    session_agent_key::SessionAgentKey,
    store::{
        Store,
        session_agents::advance::{AdvanceRecord, AgentRef, Target},
    },
};
use anyhow::{Context as _, Result, ensure};

/// Lifecycle admission is supplied by Supervisor without making the runtime
/// transport depend on the lifecycle implementation.
pub trait AgentAdvanceAdmission: Sync {
    fn reserve_session_agent_advance(&self, session: &str, op: &str)
    -> Result<SessionMeta, String>;
}

pub struct AgentAdvanceDriver<'a> {
    pub hub: &'a Hub,
    pub supervisor: &'a dyn AgentAdvanceAdmission,
    pub store: &'a Store,
    pub machine: &'a MachineControl,
}

pub enum AgentAdvanceAction {
    Begin {
        target: Box<Target>,
        execution_jsonrpc: bool,
    },
    Resume,
    Abort,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentAdvanceResult {
    Committed,
    Aborted,
}

fn reference(meta: &SessionMeta) -> AgentRef {
    AgentRef {
        agent_no: meta.active_agent_no,
        provider: meta.provider.clone(),
        provider_account_id: meta.provider_account_id.as_str().into(),
    }
}

fn wire(reference: &AgentRef) -> Result<session_agents::AgentRef> {
    Ok(session_agents::AgentRef {
        agent_no: reference.agent_no,
        provider: reference.provider.clone(),
        provider_account_id: reference
            .provider_account_id
            .parse()
            .map_err(anyhow::Error::msg)?,
    })
}

async fn flush(hub: &Hub) -> Result<()> {
    if hub.has_store_writer() {
        let rx = hub
            .store_barrier()
            .context("advance store barrier unavailable")?;
        let ack = tokio::time::timeout(std::time::Duration::from_secs(10), rx)
            .await??
            .map_err(anyhow::Error::msg)?;
        ensure!(ack, "advance store barrier unconfirmed");
    }
    Ok(())
}

/// Placement belongs to the session. In particular, this method never emits
/// an execution Close request; a split keeper must remain alive across agents.
pub fn retain_split_binding(
    meta: &SessionMeta,
    target: &mut Target,
    execution_jsonrpc: bool,
) -> Result<bool> {
    let Some(record) = &meta.execution_binding else {
        return Ok(false);
    };
    let Ok(binding) = record.decode() else {
        return Ok(false);
    };
    let behavior: cowboy_provider_sdk::ProviderBehaviorContract =
        serde_json::from_value(target.behavior.clone().context("target behavior missing")?)?;
    ensure!(
        execution_jsonrpc
            && behavior
                .execution
                .as_ref()
                .is_some_and(|execution| execution.accepts(
                    binding.environment.protocol,
                    &binding.environment.executor_digest
                )),
        "target Provider cannot accept the split execution binding"
    );
    target.binding = Some(record.record().clone());
    Ok(true)
}

impl AgentAdvanceDriver<'_> {
    async fn prepare_target(
        &self,
        meta: &SessionMeta,
        target: &mut Target,
        execution_jsonrpc: bool,
    ) -> Result<()> {
        ensure!(
            target.identity.agent_no > 0 && target.identity.agent_no != meta.active_agent_no,
            "invalid target agent identity"
        );
        let target_account = wire(&target.identity)?.provider_account_id;
        if retain_split_binding(meta, target, execution_jsonrpc)? {
            return Ok(());
        }
        if let Some(record) = &meta.execution_binding {
            let binding = record
                .colocated()
                .context("unrecognized advance placement")?;
            target.binding = if target.identity.provider == "antigravity" {
                Some(serde_json::to_value(
                    binding
                        .rebind_account(&target_account)
                        .map_err(anyhow::Error::msg)?,
                )?)
            } else {
                None
            };
            return Ok(());
        }
        if let Some(value) = target.binding.clone() {
            let record = crate::execution_environment::ExecutionBinding::from_record(value);
            if let Some(pending) = record.colocated_pending() {
                ensure!(
                    target.identity.provider == "antigravity"
                        && pending.session_id == meta.id
                        && pending.machine_id == meta.machine_id
                        && meta.workspace_id.as_deref() == Some(&pending.workspace_id)
                        && meta.workspace_source_path.as_deref() == Some(&pending.source_path)
                        && pending.account_id == target_account,
                    "colocated advance intent scope mismatch"
                );
                let binding = self
                    .machine
                    .attest_existing_colocated(&meta.machine_id, pending, meta.cwd.clone(), true)
                    .await
                    .map_err(anyhow::Error::msg)?;
                ensure!(
                    binding.accepts_launch(
                        &target.identity.provider,
                        &meta.id,
                        &target_account,
                        &meta.cwd
                    ),
                    "colocated advance receipt mismatch"
                );
                target.binding = Some(serde_json::to_value(binding)?);
            } else {
                let binding = record
                    .colocated()
                    .context("unrecognized advance target placement")?;
                ensure!(
                    binding.accepts_launch(
                        &target.identity.provider,
                        &meta.id,
                        &target_account,
                        &meta.cwd
                    ),
                    "retained colocated binding mismatch"
                );
            }
        }
        Ok(())
    }

    /// Re-enter using the original operation ID after disconnect or restart.
    /// A failed await keeps the Hub reservation; only a terminal durable
    /// phase releases it. A read-only Machine query is never abort authority.
    pub async fn drive(
        &self,
        session: &str,
        operation: &str,
        action: AgentAdvanceAction,
    ) -> Result<AgentAdvanceResult> {
        let gate = self.hub.agent_advance_gate(session);
        let _guard = gate.lock().await;
        self.hub
            .ensure_resident(session, "session_agent_advance")
            .await?;
        let meta = self
            .supervisor
            .reserve_session_agent_advance(session, operation)
            .map_err(anyhow::Error::msg)?;
        let mut record = self.store.load_agent_advance(session, operation).await?;
        if let (Some(record), AgentAdvanceAction::Begin { target, .. }) = (&record, &action) {
            ensure!(
                record.target.identity == target.identity,
                "advance operation reused with another target"
            );
        }
        let abort = matches!(action, AgentAdvanceAction::Abort);
        if record.is_none() {
            let AgentAdvanceAction::Begin {
                mut target,
                execution_jsonrpc,
            } = action
            else {
                self.hub.release_agent_advance(session, operation);
                anyhow::bail!("advance plan not found");
            };
            let plan = async {
                ensure!(
                    self.machine
                        .machine_supports(&meta.machine_id, SESSION_AGENTS_PROTOCOL_VERSION),
                    "machine_runtime_upgrade_required"
                );
                self.prepare_target(&meta, &mut target, execution_jsonrpc)
                    .await?;
                flush(self.hub).await?;
                let from = reference(&meta);
                let key = SessionAgentKey::new(session, from.agent_no);
                self.store
                    .plan_agent_advance_target(&key, operation, &from, &target)
                    .await
            }
            .await;
            if let Err(error) = plan {
                // The store transaction might have committed before its
                // response failed. Preserve the reservation if it did.
                if self
                    .store
                    .load_agent_advance(session, operation)
                    .await
                    .is_ok_and(|row| row.is_none())
                {
                    self.hub.release_agent_advance(session, operation);
                }
                return Err(error);
            }
            record = self.store.load_agent_advance(session, operation).await?;
        }
        let record = record.context("advance plan disappeared")?;
        let result = self
            .resume(session, operation, &meta.machine_id, record, abort)
            .await?;
        self.hub.release_agent_advance(session, operation);
        Ok(result)
    }

    async fn resume(
        &self,
        session: &str,
        operation: &str,
        machine: &str,
        mut record: AdvanceRecord,
        abort: bool,
    ) -> Result<AgentAdvanceResult> {
        let key = SessionAgentKey::new(session, record.from.agent_no);
        loop {
            match record.phase.as_str() {
                "planned" => {
                    let phase = if abort { "aborted" } else { "stop_requested" };
                    self.store
                        .phase_agent_advance(&key, operation, "planned", phase, None)
                        .await?;
                }
                "stop_requested" if abort => {
                    self.store
                        .phase_agent_advance(
                            &key,
                            operation,
                            "stop_requested",
                            "abort_requested",
                            None,
                        )
                        .await?;
                }
                "stop_requested" | "abort_requested" => {
                    let request = if record.phase == "stop_requested" {
                        AgentRequest::Advance {
                            session_id: session.into(),
                            operation_id: operation.into(),
                            from: wire(&record.from)?,
                            to: wire(&record.target.identity)?,
                        }
                    } else {
                        AgentRequest::Abort {
                            session_id: session.into(),
                            operation_id: operation.into(),
                        }
                    };
                    let response = self
                        .machine
                        .session_agent_request(machine, request)
                        .await
                        .map_err(anyhow::Error::msg)?;
                    match response {
                        Outcome::Advanced { receipt } | Outcome::AlreadyAdvanced { receipt } => {
                            self.store
                                .record_machine_agent_advance(
                                    &key,
                                    operation,
                                    &record.phase,
                                    &receipt,
                                )
                                .await?;
                        }
                        Outcome::Aborted if record.phase == "abort_requested" => {
                            self.store
                                .phase_agent_advance(
                                    &key,
                                    operation,
                                    "abort_requested",
                                    "aborted",
                                    None,
                                )
                                .await?;
                        }
                        Outcome::Refused {
                            pre_effect: true, ..
                        } if record.phase == "stop_requested" => {
                            self.store
                                .phase_agent_advance(
                                    &key,
                                    operation,
                                    "stop_requested",
                                    "abort_requested",
                                    None,
                                )
                                .await?;
                        }
                        other => anyhow::bail!("advance Machine outcome unresolved: {other:?}"),
                    }
                }
                "machine_advanced" => {
                    flush(self.hub).await?;
                    self.store
                        .commit_agent_advance(&key, operation, &record.target)
                        .await?;
                }
                "committed" => {
                    self.install_commit(session, &record).await?;
                    return Ok(AgentAdvanceResult::Committed);
                }
                "aborted" => return Ok(AgentAdvanceResult::Aborted),
                phase => anyhow::bail!("invalid advance phase {phase}"),
            }
            record = self
                .store
                .load_agent_advance(session, operation)
                .await?
                .context("advance record disappeared")?;
        }
    }

    async fn install_commit(&self, session: &str, record: &AdvanceRecord) -> Result<()> {
        if self
            .hub
            .session_info(session)
            .is_some_and(|info| info.meta.active_agent_no == record.target.identity.agent_no)
        {
            return Ok(());
        }
        let row = self
            .store
            .load_restore_index()
            .await?
            .into_iter()
            .find(|row| row.meta.id == session)
            .context("committed advance session missing")?;
        ensure!(
            row.meta.active_agent_no == record.target.identity.agent_no,
            "committed advance target changed"
        );
        let tail = self
            .store
            .load_restore_tail(session, row.event_count)
            .await?;
        let marker = tail.events.into_iter().rev().find(|event| {
            matches!(&event.event, crate::core::Event::Update { update }
                if update["sessionUpdate"].as_str() == Some(crate::context_rollover::AGENT_SWITCH_UPDATE)
                    && update["toAgent"].as_u64() == Some(u64::from(record.target.identity.agent_no)))
        }).context("committed advance marker missing")?;
        self.hub
            .apply_committed_agent_advance(record.from.agent_no, row, marker)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{RestoredSession, Status};
    use crate::machine_protocol::{MachineCommand, MachineEvent};
    use crate::supervisor::Supervisor;
    use std::path::Path;
    use tokio::sync::mpsc;

    async fn store_at(root: &Path) -> Store {
        let db = format!("sqlite://{}", root.join("advance.db").display());
        let store = Store::connect(&db, root.join("artifacts")).await.unwrap();
        store.migrate().await.unwrap();
        store
    }

    async fn seed(store: &Store) {
        let mut meta = crate::store::fixtures::session("fixture");
        meta.status = Status::Exited;
        store.insert_session(&meta).await.unwrap();
        store
            .update_agent_session_id("fixture", Some("native-one"))
            .await
            .unwrap();
    }

    async fn restored(store: &Store, root: &Path) -> (Hub, Supervisor) {
        let mut rows = store.load_restore_index().await.unwrap();
        let row = rows.pop().unwrap();
        let tail = store
            .load_restore_tail(&row.meta.id, row.event_count)
            .await
            .unwrap();
        let hub = Hub::new();
        hub.restore_reconciling_runtime(vec![RestoredSession {
            meta: row.meta,
            log: tail.events,
            reached_start: tail.reached_start,
            event_count: row.event_count,
            next_seq: row.next_seq,
            queue: row.queue,
            drafts: row.drafts,
            config_options: row.config_options,
            config_preferences: row.config_preferences,
            mobile_review_state: row.mobile_review_state,
            folder_id: row.folder_id,
            last_event_at_ms: row.last_event_at_ms,
        }]);
        let runtime = super::super::RemoteRuntime::for_test(hub.clone(), vec![]);
        let router = crate::runtime_router::RuntimeRouter::new();
        router.install("hawk".into(), runtime);
        let supervisor = Supervisor::new(hub.clone(), root.to_path_buf(), 0, router);
        (hub, supervisor)
    }

    fn target() -> Target {
        Target {
            identity: AgentRef {
                agent_no: 2,
                provider: "claude-code".into(),
                provider_account_id: "default".into(),
            },
            version: "fixture".into(),
            digest: "fixture-digest".into(),
            auth_generation: None,
            behavior: None,
            preferences: serde_json::json!({}),
            binding: None,
            native: None,
        }
    }

    fn begin() -> AgentAdvanceAction {
        AgentAdvanceAction::Begin {
            target: Box::new(target()),
            execution_jsonrpc: false,
        }
    }

    fn install(
        control: &MachineControl,
    ) -> (
        crate::machine_control::ConnectionToken,
        mpsc::UnboundedReceiver<MachineCommand>,
    ) {
        let (tx, rx) = mpsc::unbounded_channel();
        (
            control.install(
                "hawk".into(),
                "machine-fixture".into(),
                false,
                SESSION_AGENTS_PROTOCOL_VERSION,
                tx,
            ),
            rx,
        )
    }

    fn advance_receipt(command: MachineCommand) -> (String, session_agents::AdvanceReceipt) {
        let MachineCommand::AdvanceSessionAgent {
            request_id,
            session_id,
            operation_id,
            from,
            to,
        } = command
        else {
            panic!("expected advance command");
        };
        assert_eq!(session_id, "fixture");
        (
            request_id,
            session_agents::AdvanceReceipt {
                operation_id,
                from,
                to,
                from_exit: session_agents::ExitProof {
                    tree_exited: true,
                    stops_settled: true,
                    admission_released: true,
                },
            },
        )
    }

    fn reply(
        control: &MachineControl,
        connection: &crate::machine_control::ConnectionToken,
        request_id: String,
        outcome: Outcome,
    ) {
        control.record_remote(
            connection,
            MachineEvent::AdapterResponse {
                request_id,
                accepted: true,
                payload: Some(serde_json::to_value(outcome).unwrap()),
                detail: None,
                refusal: None,
            },
        );
    }

    #[tokio::test]
    async fn harness_advances_a_dormant_session_end_to_end() {
        let root = tempfile::tempdir().unwrap();
        let store = store_at(root.path()).await;
        seed(&store).await;
        let (hub, supervisor) = restored(&store, root.path()).await;
        let machine = MachineControl::default();
        let (connection, mut commands) = install(&machine);
        let driver = AgentAdvanceDriver {
            hub: &hub,
            supervisor: &supervisor,
            store: &store,
            machine: &machine,
        };
        let (result, ()) = tokio::join!(driver.drive("fixture", "op", begin()), async {
            let (id, receipt) = advance_receipt(commands.recv().await.unwrap());
            assert_eq!(
                store
                    .load_agent_advance("fixture", "op")
                    .await
                    .unwrap()
                    .unwrap()
                    .phase,
                "stop_requested"
            );
            assert!(hub.agent_advance_reserved("fixture"));
            reply(&machine, &connection, id, Outcome::Advanced { receipt });
        });
        assert_eq!(result.unwrap(), AgentAdvanceResult::Committed);
        assert_eq!(hub.session_info("fixture").unwrap().meta.active_agent_no, 2);
        assert_eq!(
            store.load_restore_index().await.unwrap()[0]
                .meta
                .active_agent_no,
            2
        );
        assert!(!hub.agent_advance_reserved("fixture"));
        let log = hub.snapshot("fixture").unwrap().0;
        assert!(log.iter().any(|entry| matches!(&entry.event, crate::core::Event::Update { update } if update["sessionUpdate"] == crate::context_rollover::AGENT_SWITCH_UPDATE)));
        assert_eq!(
            driver
                .drive("fixture", "op", AgentAdvanceAction::Resume)
                .await
                .unwrap(),
            AgentAdvanceResult::Committed
        );
    }

    #[tokio::test]
    async fn advance_recovers_after_disconnect_and_either_restart() {
        let root = tempfile::tempdir().unwrap();
        let store = store_at(root.path()).await;
        seed(&store).await;
        let (hub, supervisor) = restored(&store, root.path()).await;
        let machine = MachineControl::default();
        let (_connection, mut commands) = install(&machine);
        let driver = AgentAdvanceDriver {
            hub: &hub,
            supervisor: &supervisor,
            store: &store,
            machine: &machine,
        };
        let receipt_path = root.path().join("machine-receipt.json");
        let (result, ()) = tokio::join!(driver.drive("fixture", "op", begin()), async {
            let (_, receipt) = advance_receipt(commands.recv().await.unwrap());
            std::fs::write(&receipt_path, serde_json::to_vec(&receipt).unwrap()).unwrap();
            machine.disconnect("hawk");
        });
        assert!(result.is_err());
        assert_eq!(
            store
                .load_agent_advance("fixture", "op")
                .await
                .unwrap()
                .unwrap()
                .phase,
            "stop_requested"
        );
        assert!(hub.agent_advance_reserved("fixture"));
        drop(supervisor);
        drop(hub);
        drop(store);

        // The restarted Controller has only durable plan and the restarted
        // Machine has only its receipt. Abort must converge forward when the
        // first response was lost after Machine commit.
        let store = store_at(root.path()).await;
        let (hub, supervisor) = restored(&store, root.path()).await;
        let machine = MachineControl::default();
        let (connection, mut commands) = install(&machine);
        let driver = AgentAdvanceDriver {
            hub: &hub,
            supervisor: &supervisor,
            store: &store,
            machine: &machine,
        };
        let (result, ()) = tokio::join!(
            driver.drive("fixture", "op", AgentAdvanceAction::Abort),
            async {
                let MachineCommand::AbortSessionAgentAdvance {
                    request_id,
                    session_id,
                    operation_id,
                } = commands.recv().await.unwrap()
                else {
                    panic!("expected durable abort");
                };
                assert_eq!(
                    (session_id.as_str(), operation_id.as_str()),
                    ("fixture", "op")
                );
                let receipt =
                    serde_json::from_slice(&std::fs::read(receipt_path).unwrap()).unwrap();
                reply(
                    &machine,
                    &connection,
                    request_id,
                    Outcome::AlreadyAdvanced { receipt },
                );
            }
        );
        assert_eq!(result.unwrap(), AgentAdvanceResult::Committed);
        assert_eq!(hub.session_info("fixture").unwrap().meta.active_agent_no, 2);
        let row = store
            .load_agent_advance("fixture", "op")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(row.phase, "committed");
        assert!(row.receipt.unwrap().get("machine_receipt").is_some());
    }
}
