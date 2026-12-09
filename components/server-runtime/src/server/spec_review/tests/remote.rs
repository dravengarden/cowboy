use super::*;
use crate::machine_protocol::{MachineCommand, MachineEvent, session_code};
use std::collections::VecDeque;
use tokio::sync::mpsc;

const ROOT: &str = "/machine-only/spec-session";
const INCARNATION: &str = "0123456789abcdef0123456789abcdef";

struct Exchange(Value, Result<Value, &'static str>);

fn reply(operation: Value, value: Value) -> Exchange {
    Exchange(operation, Ok(value))
}

struct Machine {
    fixture: Fixture,
    connection: crate::machine_control::ConnectionToken,
    commands: mpsc::UnboundedReceiver<MachineCommand>,
}

impl Machine {
    fn new() -> Self {
        let fixture = Fixture::without_vasco();
        fixture.register("remote", ROOT);
        let (tx, commands) = mpsc::unbounded_channel();
        let connection =
            fixture
                .state
                .machine_control
                .install("remote".into(), "epoch".into(), false, 70, tx);
        Self {
            fixture,
            connection,
            commands,
        }
    }

    async fn get(&mut self, suffix: &str, exchanges: Vec<Exchange>) -> (StatusCode, Value) {
        let mut exchanges = VecDeque::from(exchanges);
        let mut read = Box::pin(self.fixture.router().oneshot(request(suffix)));
        loop {
            tokio::select! {
                response = &mut read => {
                    let response = response.unwrap();
                    assert!(exchanges.is_empty(), "expected Code operations not sent; HTTP {}", response.status());
                    return json_response(response).await;
                }
                command = self.commands.recv() => {
                    let MachineCommand::AdapterRequest { adapter, payload, request_id, workspace_incarnation } = command.expect("Machine stream") else {
                        panic!("unexpected Machine command");
                    };
                    assert_eq!(adapter, session_code::ADAPTER);
                    assert!(workspace_incarnation.is_none());
                    assert_eq!(payload["root"], ROOT);
                    let result = match payload["action"].as_str().unwrap() {
                        "observe" => Ok(json!({"incarnation":INCARNATION})),
                        "verify" => {
                            assert_eq!(payload["incarnation"], INCARNATION);
                            Ok(json!({"current":true}))
                        }
                        "read" => {
                            assert_eq!(payload["incarnation"], INCARNATION);
                            let Exchange(operation, result) = exchanges.pop_front().expect("unexpected Code read");
                            assert_eq!(payload["operation"], operation);
                            result
                        }
                        action => panic!("unexpected root action {action}"),
                    };
                    let event = match result {
                        Ok(payload) => MachineEvent::AdapterResponse {
                            request_id, accepted: true, payload: Some(payload), detail: None, refusal: None
                        },
                        Err(reason) => MachineEvent::AdapterResponse {
                            request_id, accepted: false, payload: None, detail: Some(reason.into()), refusal: None
                        },
                    };
                    self.fixture.state.machine_control.record_remote(&self.connection, event);
                }
            }
        }
    }
}

fn file_page(
    path: &str,
    cursor: Option<&str>,
    text: &str,
    size: u64,
    next: Option<&str>,
) -> Exchange {
    reply(
        json!({"type":"file","path":path,"cursor":cursor}),
        json!({"type":"file","value":{
            "path":path,"text":text,"size":size,"revision":"a".repeat(64),
            "truncated":next.is_some(),"next_cursor":next,"limited":false
        }}),
    )
}

fn file_blob(path: &str, oid: &str) -> Exchange {
    reply(
        json!({"type":"file_blob","path":path}),
        json!({"type":"file_blob","value":{"path":path,"oid":oid}}),
    )
}

fn blob(oid: &str, text: &str) -> Exchange {
    reply(
        json!({"type":"blob","oid":oid}),
        json!({"type":"blob","value":{"oid":oid,"text":text}}),
    )
}

#[tokio::test]
async fn protocol70_file_snapshot_and_blob_never_use_controller_paths() {
    let mut machine = Machine::new();
    let path = "specs/domains/guide.md";
    let cursor = format!("{}:4", "a".repeat(64));
    let oid = "b".repeat(40);
    let (status, file) = machine
        .get(
            &file_query(path),
            vec![
                file_page(path, None, "one\n", 8, Some(&cursor)),
                file_page(path, Some(&cursor), "two\n", 8, None),
                file_blob(path, &oid),
                file_page(path, None, "one\n", 8, Some(&cursor)),
            ],
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(file["text"], "one\ntwo\n");
    assert_eq!(file["truncated"], false);
    assert_eq!(file["blob_oid"], oid);
    let (status, old) = machine
        .get(&format!("/blob/{oid}"), vec![blob(&oid, "approved\n")])
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(old["text"], "approved\n");
    let (status, _) = machine
        .get(
            &file_query(path),
            vec![
                file_page(path, None, "one\n", 4, None),
                file_blob(path, &oid),
                file_page(path, None, "two\n", 4, None),
            ],
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, capped) = machine
        .get(
            &file_query(path),
            vec![file_page(
                path,
                None,
                "one\n",
                read::MAX_FILE_BYTES as u64 + 1,
                Some(&cursor),
            )],
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(capped["truncated"], true);
    assert_eq!(capped["digest"], Value::Null);
    assert_eq!(capped["blob_oid"], Value::Null);
}

fn close_diff(commit: &str, path: &str, before: &str) -> Exchange {
    reply(
        json!({"type":"commit_diff","oid":commit,"path":path}),
        json!({"type":"commit_diff","value":{
            "path":path,
            "text":format!("diff --git a/{path} b/{path}\ndeleted file mode 100644\nindex {before}..0000000\n--- a/{path}\n+++ /dev/null\n"),
            "added":0,"removed":1,"truncated":false
        }}),
    )
}

#[tokio::test]
async fn protocol70_closed_snapshot_composes_repository_commit_and_blob_reads() {
    let mut machine = Machine::new();
    assert_eq!(machine.fixture.pin(Some(ID)).await.0, StatusCode::OK);
    let commit = "1".repeat(40);
    let parent = "2".repeat(40);
    let (status, response) = machine.get("", vec![
        Exchange(json!({"type":"directory","path":"specs","limit":read::TREE_LIMIT}), Err("directory not found")),
        reply(json!({"type":"repository"}), json!({"type":"repository","value":{
            "historyTruncated":false,
            "commits":[{"oid":commit,"parents":[parent],"author":"Test","authoredAt":"2026-12-09T00:00:00Z","subject":"Close","decorations":[]}],
            "worktrees":[{"path":ROOT,"head":commit,"branch":"refs/heads/topic","bare":false,"detached":false,"locked":null,"prunable":null,"current":true}]
        }})),
        reply(json!({"type":"commit","oid":commit}), json!({"type":"commit","value":{
            "oid":commit,"parents":[parent],"author":"Test","authorEmail":"test@example.invalid","authoredAt":"2026-12-09T00:00:00Z",
            "message":"Close\n\nVasco-Closed: chg-a1b2c3","filesTruncated":false,
            "files":[{"path":MD,"oldPath":null,"status":"deleted"},{"path":TS,"oldPath":null,"status":"deleted"}]
        }})),
        close_diff(&commit, MD, "aaaabbb"),
        blob("aaaabbb", "# Archived\r\n"),
        close_diff(&commit, TS, "bbbbccc"),
        blob("bbbbccc", "archived metadata"),
    ]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        response["closed_snapshot"],
        json!({
            "chg_id":ID,"commit_sha":commit,"spec_md":"# Archived\r\n","spec_ts":"archived metadata"
        })
    );
}
