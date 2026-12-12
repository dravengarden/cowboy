use super::*;
use crate::core::SessionMeta;
use crate::machine_control::ConnectionToken;
use crate::machine_protocol::{MachineCommand, MachineEvent};
use crate::managed_calls::lifecycle::State;
use crate::store::Store;
use tokio::sync::mpsc;
use tokio::time::Instant;

const OWNER_TURN: i64 = 7;

struct Fixture {
    _dir: tempfile::TempDir,
    store: Store,
    ledger: Ledger,
    parent: SessionMeta,
    control: MachineControl,
    connection: ConnectionToken,
    commands: mpsc::UnboundedReceiver<MachineCommand>,
}

impl Fixture {
    async fn new(protocol: u16) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", dir.path().into())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        store
            .execute_for_test(
                "INSERT INTO machines(id, display_name, connection_mode, platform, architecture, status) VALUES ('ovh', 'OVH', 'outbound_wss', 'linux', 'x86_64', 'offline')",
            )
            .await
            .unwrap();
        // A split parent: the snapshot comes from Hawk, not the OVH runtime.
        let mut parent: SessionMeta = serde_json::from_value(json!({
            "id":"parent-1", "provider":"claude-code", "machine_id":"ovh",
            "workspace_id":"cowboy", "cwd":"/runtime/session", "title":"Parent",
            "status":"running", "provider_version":"1.0.0",
            "provider_generation_digest":"generation"
        }))
        .unwrap();
        let binding = crate::execution_environment::fixture();
        let mut behavior = crate::provider::legacy_behavior("claude-code");
        behavior.execution = Some(cowboy_provider_sdk::ExecutionBehavior::JsonrpcV1 {
            executor_digests: [binding.decode().unwrap().environment.executor_digest].into(),
        });
        parent.provider_behavior = Some(behavior);
        parent.execution_binding = Some(binding);
        store.insert_session(&parent).await.unwrap();
        let ledger = Ledger::for_parent(store.clone(), "service-test", &parent).unwrap();
        let control = MachineControl::default();
        let (tx, commands) = mpsc::unbounded_channel();
        let connection = control.install("hawk".into(), "epoch".into(), false, protocol, tx);
        Self {
            _dir: dir,
            store,
            ledger,
            parent,
            control,
            connection,
            commands,
        }
    }

    fn choice() -> Choice {
        Choice {
            owner_turn: Some(OWNER_TURN),
            ..Choice::explicit()
        }
    }

    async fn submit(&self, request: &Request) -> Result<Record, AdmitError> {
        admit(
            &self.control,
            &self.parent,
            &self.ledger,
            "codex",
            request,
            ("call-1", "child-1"),
            &Self::choice(),
        )
        .await
    }

    async fn submit_with_peer(
        &mut self,
        request: &Request,
        response: Option<execution::Response>,
    ) -> Result<Record, AdmitError> {
        let choice = Self::choice();
        let submission = admit(
            &self.control,
            &self.parent,
            &self.ledger,
            "codex",
            request,
            ("call-1", "child-1"),
            &choice,
        );
        let peer = async {
            let Some(MachineCommand::Execution {
                request_id,
                request: wire,
            }) = self.commands.recv().await
            else {
                panic!("expected a preflight request");
            };
            assert_eq!(wire.service_id, "service-test");
            assert_eq!(wire.machine_id, "hawk");
            let execution::Action::PreflightManagedRound { preflight } = wire.action else {
                panic!("expected preflight, not snapshot preparation");
            };
            assert_eq!(preflight.cwd, "/tasks/cowboy");
            assert_eq!(preflight.root, request.context.root);
            assert_eq!(preflight.base, request.labels.get(review::BASE).cloned());
            assert_eq!(preflight.files, request.context.files);
            assert_eq!(preflight.review, request.purpose.is_review());
            // Even receipt of the probe itself does not admit the call.
            assert!(
                self.ledger
                    .observe(&request.request_id)
                    .await
                    .unwrap()
                    .is_none()
            );
            if let Some(response) = response {
                self.control.record_remote(
                    &self.connection,
                    MachineEvent::ExecutionResponse {
                        request_id,
                        response: Box::new(response),
                    },
                );
            }
        };
        tokio::time::timeout(Duration::from_secs(10), async {
            tokio::join!(submission, peer).0
        })
        .await
        .expect("admission must finish within the preflight budget")
    }

    async fn turn_count(&self) -> u64 {
        self.store
            .managed_call_turn_count("parent-1", OWNER_TURN)
            .await
            .unwrap()
    }
}

fn review_request() -> Request {
    Request::parse(
        json!({
            "schema":1, "request_id":"review-1", "purpose":"design_review",
            "instruction":"Review the design",
            "context":{"scope":"current-worktree","root":"/tasks/design"},
            "access":"read-only", "conversation":{"mode":"fresh"},
            "labels":{"review_task":"design","review_base":"a".repeat(40),"review_reuse":"false"},
            "output":{"format":"json_schema","schema":review::output_schema()}
        })
        .to_string()
        .as_bytes(),
    )
    .unwrap()
}

#[tokio::test]
async fn refused_preflight_writes_no_row_and_does_not_spend_the_owner_turn() {
    let mut fixture = Fixture::new(MANAGED_PREFLIGHT_PROTOCOL_VERSION).await;
    let request = review_request();
    let Err(AdmitError::Preflight(refusal)) = fixture
        .submit_with_peer(
            &request,
            Some(execution::Response::ManagedRoundPreflight {
                refused: Some("base_not_found".into()),
            }),
        )
        .await
    else {
        panic!("expected invalid input refusal");
    };
    assert_eq!(
        refusal["error"],
        json!({
            "code":"invalid_input", "admission":"not_submitted", "detail":"base_not_found",
            "hint":"resolve base with git rev-parse in this worktree and pass the full SHA"
        })
    );
    assert!(
        fixture
            .ledger
            .observe(&request.request_id)
            .await
            .unwrap()
            .is_none()
    );
    assert!(fixture.ledger.list(None).await.unwrap().is_empty());
    assert_eq!(fixture.turn_count().await, 0);
    // The refused request id is still available for a corrected round.
    let mut corrected = request.clone();
    corrected.context.files.push("plan.md".into());
    let record = fixture
        .submit_with_peer(
            &corrected,
            Some(execution::Response::ManagedRoundPreflight { refused: None }),
        )
        .await
        .unwrap();
    assert_eq!(record.state, State::Queued);
    assert_eq!(fixture.turn_count().await, 1);
}

#[tokio::test]
async fn older_machine_skips_preflight_and_admits_normally() {
    let mut fixture = Fixture::new(MANAGED_PREFLIGHT_PROTOCOL_VERSION - 1).await;
    let request = review_request();
    let record = fixture.submit(&request).await.unwrap();
    assert_eq!(record.state, State::Queued);
    assert!(fixture.commands.try_recv().is_err());
    assert_eq!(fixture.turn_count().await, 1);
}

#[tokio::test]
async fn preflight_timeout_falls_back_to_the_authoritative_snapshot() {
    let mut fixture = Fixture::new(MANAGED_PREFLIGHT_PROTOCOL_VERSION).await;
    let start = Instant::now();
    let record = fixture
        .submit_with_peer(&review_request(), None)
        .await
        .unwrap();
    assert!(start.elapsed() >= DEADLINE);
    assert_eq!(record.state, State::Queued);
    assert_eq!(fixture.turn_count().await, 1);
}

#[tokio::test]
async fn transport_error_does_not_refuse_admission() {
    let mut fixture = Fixture::new(MANAGED_PREFLIGHT_PROTOCOL_VERSION).await;
    fixture.commands.close();
    let record = fixture.submit(&review_request()).await.unwrap();
    assert_eq!(record.state, State::Queued);
    assert_eq!(fixture.turn_count().await, 1);
}

#[tokio::test]
async fn image_and_history_rounds_skip_worktree_preflight() {
    let mut fixture = Fixture::new(MANAGED_PREFLIGHT_PROTOCOL_VERSION).await;
    for (purpose, sessions) in [
        ("image_generate", json!([])),
        ("analysis", json!([{"session_id":"other-session"}])),
    ] {
        let request = Request::parse(
            json!({
                "schema":1, "request_id":"r-1", "purpose":purpose,
                "instruction":"Do the task",
                "context":{"scope":"current-worktree","sessions":sessions},
                "access":"read-only", "conversation":{"mode":"fresh"}
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap();
        assert!(matches!(
            probe(&fixture.control, fixture.ledger.placement(), &request).await,
            Outcome::Skipped(_)
        ));
        assert!(fixture.commands.try_recv().is_err());
    }
}
