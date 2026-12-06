use super::*;
use crate::machine_protocol::{MachineCommand, MachineEvent, session_code};
use std::collections::VecDeque;
use tokio::sync::mpsc;

const REMOTE_ROOT: &str = "/machine-only/session-workspace";
const INCARNATION: &str = "0123456789abcdef0123456789abcdef";

struct Exchange {
    operation: Value,
    result: Result<Value, &'static str>,
}

fn success(operation: Value, response: Value) -> Exchange {
    Exchange {
        operation,
        result: Ok(response),
    }
}

fn refusal(operation: Value, reason: &'static str) -> Exchange {
    Exchange {
        operation,
        result: Err(reason),
    }
}

struct Machine {
    fixture: Fixture,
    connection: crate::machine_control::ConnectionToken,
    commands: mpsc::UnboundedReceiver<MachineCommand>,
}

impl Machine {
    fn new() -> Self {
        let fixture = Fixture::new();
        fixture.register("remote", REMOTE_ROOT);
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

    async fn get(&mut self, query: &str, exchanges: Vec<Exchange>) -> (StatusCode, Value) {
        let mut exchanges = VecDeque::from(exchanges);
        let mut read = Box::pin(self.fixture.router().oneshot(request(query)));
        loop {
            tokio::select! {
                response = &mut read => {
                    assert!(exchanges.is_empty(), "expected Machine reads not sent");
                    return json_response(response.unwrap()).await;
                }
                command = self.commands.recv() => {
                    let MachineCommand::AdapterRequest {
                        adapter, payload, request_id, workspace_incarnation,
                    } = command.expect("Machine stream") else {
                        panic!("unexpected Machine command")
                    };
                    assert_eq!(adapter, session_code::ADAPTER);
                    assert!(workspace_incarnation.is_none());
                    assert_eq!(payload["root"], REMOTE_ROOT);
                    let result = match payload["action"].as_str().unwrap() {
                        "observe" => Ok(json!({"incarnation": INCARNATION})),
                        "verify" => {
                            assert_eq!(payload["incarnation"], INCARNATION);
                            Ok(json!({"current": true}))
                        }
                        "read" => {
                            assert_eq!(payload["incarnation"], INCARNATION);
                            let exchange = exchanges.pop_front().expect("unexpected Code read");
                            assert_eq!(payload["operation"], exchange.operation);
                            exchange.result
                        }
                        action => panic!("unexpected Session Code action {action}"),
                    };
                    let event = match result {
                        Ok(payload) => MachineEvent::AdapterResponse {
                            request_id, accepted: true, payload: Some(payload),
                            detail: None, refusal: None,
                        },
                        Err(reason) => MachineEvent::AdapterResponse {
                            request_id, accepted: false, payload: None,
                            detail: Some(reason.into()), refusal: None,
                        },
                    };
                    self.fixture.state.machine_control.record_remote(&self.connection, event);
                }
            }
        }
    }
}

fn directory(path: &str) -> Value {
    json!({"type":"directory", "path":path, "limit":TREE_LIMIT})
}

fn text_operation(path: &str, cursor: Option<&str>) -> Value {
    json!({"type":"file", "path":path, "cursor":cursor})
}

fn text_page(path: &str, text: &str, size: u64, cursor: Option<&str>) -> Value {
    json!({"type":"file", "value":{
        "path":path, "text":text, "size":size, "revision":"a".repeat(64),
        "truncated":cursor.is_some(), "next_cursor":cursor, "limited":false
    }})
}

#[tokio::test]
async fn protocol70_tree_does_not_invent_metadata_or_follow_projections() {
    let mut machine = Machine::new();
    let entry = |name: &str, path: &str, is_directory: bool| json!({"name": name, "path": path, "is_directory": is_directory, "ignored":false});
    let (status, tree) = machine
        .get(
            "tree?root=artifact",
            vec![success(
                directory("artifact"),
                json!({
                    "type":"directory","value":{"truncated":true,"entries":[
                        entry("notes.md","artifact/notes.md",false),
                        entry("evidence","artifact/evidence",true),
                        entry("wrong.md","unrelated/wrong.md",false),
                        entry("..","artifact/..",true)
                    ]}
                }),
            )],
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(tree["total_count"], Value::Null);
    assert_eq!(tree["truncated"], true);
    assert_eq!(tree["entries"].as_array().unwrap().len(), 2);
    assert_eq!(
        tree["entries"][0],
        json!({
            "name":"evidence","path":"artifact/evidence","kind":"dir","size":null,
            "mtime_ms":null,"mime_hint":null
        })
    );
    assert_eq!(
        tree["entries"][1],
        json!({
            "name":"notes.md","path":"artifact/notes.md","kind":"file","size":null,
            "mtime_ms":null,"mime_hint":"text/markdown"
        })
    );
    let (_, root) = machine
        .get(
            "tree?root=",
            vec![success(
                directory(""),
                json!({"type":"directory","value":{
                    "truncated":false,"entries":[
                        entry("projects","projects",true),
                        entry("work-items","work-items",true)
                    ]
                }}),
            )],
        )
        .await;
    assert_eq!(root["entries"].as_array().unwrap().len(), 1);
    assert_eq!(root["entries"][0]["path"], "work-items");
    for query in [
        "tree?root=projects",
        "tree?root=projects%2Fexample",
        "file?path=projects%2Fexample%2Fnotes.md",
        "file?path=.%2Fprojects%2Fexample%2Finternal.md",
    ] {
        let (status, error) = machine.get(query, vec![]).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{query}");
        assert_eq!(error["code"], "remote_projection_unavailable");
    }
    for query in [
        "tree?root=..%2Fprojects",
        "file?path=%2Fmachine-only%2Foutside.md",
        "file?path=artifact%2F..%2Foutside.md",
    ] {
        assert_eq!(machine.get(query, vec![]).await.0, StatusCode::BAD_REQUEST);
    }
}

#[tokio::test]
async fn protocol70_file_pages_join_one_bounded_revision() {
    let mut machine = Machine::new();
    let path = "artifact/outbox.log";
    let cursor = format!("{}:4", "a".repeat(64));
    let (status, file) = machine
        .get(
            "file?path=artifact%2Foutbox.log&max_bytes=10",
            vec![
                success(
                    text_operation(path, None),
                    text_page(path, "one\n", 8, Some(&cursor)),
                ),
                success(
                    text_operation(path, Some(&cursor)),
                    text_page(path, "two\n", 8, None),
                ),
            ],
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(file["text"], "one\ntwo\n");
    assert_eq!(file["size"], 8);
    assert_eq!(file["mtime_ms"], Value::Null);
    assert_eq!(file["encoding"], "utf8");
    assert_eq!(file["truncated"], false);
    let (_, truncated) = machine
        .get(
            "file?path=artifact%2Foutbox.log&max_bytes=3",
            vec![success(
                text_operation(path, None),
                text_page(path, "one\n", 8, Some(&cursor)),
            )],
        )
        .await;
    assert_eq!(truncated["encoding"], "binary");
    assert_eq!(truncated["truncated"], true);
    assert_eq!(truncated["size"], 8);
    assert!(truncated.get("text").is_none());
    let mut changed = text_page(path, "two\n", 8, None);
    changed["value"]["revision"] = json!("b".repeat(64));
    let (status, _) = machine
        .get(
            "file?path=artifact%2Foutbox.log",
            vec![
                success(
                    text_operation(path, None),
                    text_page(path, "one\n", 8, Some(&cursor)),
                ),
                success(text_operation(path, Some(&cursor)), changed),
            ],
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, binary) = machine
        .get(
            "file?path=artifact%2Foutbox.log",
            vec![
                success(
                    text_operation(path, None),
                    text_page(path, "one\n", 8, Some(&cursor)),
                ),
                refusal(text_operation(path, Some(&cursor)), "file is not UTF-8"),
            ],
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(binary["encoding"], "binary");
    assert_eq!(binary["size"], 8);
    assert!(binary.get("text").is_none());
}

#[tokio::test]
async fn protocol70_images_and_binary_markers_respect_http_cap() {
    let mut machine = Machine::new();
    let raw_operation = json!({"type":"file_raw","path":"artifact/image.png"});
    let raw_document = json!({"type":"file_raw","value":{
        "path":"artifact/image.png","revision":"a".repeat(64),
        "media_type":"image/png","bytes":"AAEC","size":3
    }});
    let (status, image) = machine
        .get(
            "file?path=artifact%2Fimage.png&max_bytes=3",
            vec![success(raw_operation.clone(), raw_document.clone())],
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(image["encoding"], "base64");
    assert_eq!(image["base64"], "AAEC");
    assert_eq!(image["mime_hint"], "image/png");
    let (_, truncated) = machine
        .get(
            "file?path=artifact%2Fimage.png&max_bytes=2",
            vec![success(raw_operation.clone(), raw_document)],
        )
        .await;
    assert_eq!(truncated["encoding"], "binary");
    assert_eq!(truncated["truncated"], true);
    assert_eq!(truncated["size"], 3);
    let (_, too_large) = machine
        .get(
            "file?path=artifact%2Fimage.png",
            vec![refusal(raw_operation, "file too large")],
        )
        .await;
    assert_eq!(too_large["encoding"], "binary");
    assert_eq!(too_large["truncated"], true);
    assert_eq!(too_large["size"], Value::Null);
    for reason in ["binary file", "file is not UTF-8"] {
        let (status, binary) = machine
            .get(
                "file?path=artifact%2Fcapture.bin",
                vec![refusal(
                    text_operation("artifact/capture.bin", None),
                    reason,
                )],
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(binary["encoding"], "binary");
        assert_eq!(binary["size"], Value::Null);
        assert_eq!(binary["truncated"], false);
        assert!(binary.get("base64").is_none());
    }
}

#[tokio::test]
async fn protocol70_errors_do_not_turn_unavailable_or_deleted_files_into_binary() {
    let mut machine = Machine::new();
    for (reason, status) in [
        ("file not found", StatusCode::NOT_FOUND),
        (
            "No such file or directory (os error 2)",
            StatusCode::NOT_FOUND,
        ),
        ("file snapshot changed", StatusCode::CONFLICT),
        ("Machine adapter request timed out", StatusCode::BAD_GATEWAY),
    ] {
        let (actual, error) = machine
            .get(
                "file?path=artifact%2Fgone.md",
                vec![refusal(text_operation("artifact/gone.md", None), reason)],
            )
            .await;
        assert_eq!(actual, status);
        assert!(error.get("encoding").is_none());
    }
    let (status, _) = machine
        .get(
            "tree?root=gone",
            vec![refusal(directory("gone"), "directory not found")],
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
