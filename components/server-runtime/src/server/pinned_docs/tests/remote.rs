use super::*;
use crate::machine_protocol::{MachineCommand, MachineEvent, session_code};

#[tokio::test]
async fn pinned_docs_protocol70_offline_old_protocol_and_changed_are_unavailable_not_removed() {
    let test = Test::new().await;
    test.write("review.md", "# Original");
    let doc = test
        .create(json!({"source_kind":"workspace_file","path":"review.md"}))
        .await;
    let id = doc_id(&doc);
    test.write("review.md", "Controller path is not a remote worktree");
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let old = test
        .state()
        .machine_control
        .install("hawk".into(), "old".into(), false, 69, tx);
    let unavailable = test.detail(id, false).await;
    assert_eq!(unavailable["state"], "unavailable");
    assert_eq!(unavailable["text"], "# Original");
    assert!(unavailable["diagnostic"].as_str().is_some());
    assert!(rx.try_recv().is_err());
    test.state().machine_control.remove_if_current(&old);
    assert_eq!(test.detail(id, true).await["state"], "unavailable");
    // A Protocol-70 reader reports a changed file. The original Controller
    // path is deliberately present: it must never be used as a fallback.
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let token = test
        .state()
        .machine_control
        .install("hawk".into(), "new".into(), false, 70, tx);
    let read = test.detail(id, false);
    tokio::pin!(read);
    let changed = loop {
        tokio::select! {
            value = &mut read => break value,
            command = rx.recv() => {
                let MachineCommand::AdapterRequest { adapter,payload,request_id,.. } = command.unwrap() else { panic!("unexpected Machine request"); };
                assert_eq!(adapter,session_code::ADAPTER);
                let result = match payload["action"].as_str().unwrap() {
                    "observe" => Ok(json!({"incarnation":"0".repeat(32)})),
                    "verify" => Ok(json!({"current":true})),
                    "read" => {
                        assert_eq!(payload["operation"]["type"],"file");
                        Err("file snapshot changed")
                    }
                    _ => panic!("unexpected request {payload}"),
                };
                reply(test.state(),&token,request_id,result);
            }
        }
    };
    assert_eq!(changed["state"], "unavailable");
    assert_eq!(changed["text"], "# Original");
    assert!(changed["diagnostic"].as_str().unwrap().contains("changed"));
}

fn reply(
    state: &AppState,
    token: &crate::machine_control::ConnectionToken,
    request_id: String,
    result: std::result::Result<Value, &str>,
) {
    let event = match result {
        Ok(payload) => MachineEvent::AdapterResponse {
            request_id,
            accepted: true,
            payload: Some(payload),
            detail: None,
            refusal: None,
        },
        Err(reason) => MachineEvent::AdapterResponse {
            request_id,
            accepted: false,
            payload: None,
            detail: Some(reason.into()),
            refusal: None,
        },
    };
    state.machine_control.record_remote(token, event);
}

#[tokio::test]
async fn pinned_docs_history_deadline_keeps_last_snapshot_and_never_marks_removed() {
    let test = Test::new().await;
    test.init_git();
    test.write(SPEC, "# Original\n");
    test.write(SPEC_TS, &spec_meta("chg-a1b2c3", "Checkpoint", &[]));
    let pin = test
        .create(json!({"source_kind":"vasco_spec","path":SPEC}))
        .await;
    let doc = test
        .store()
        .get_pinned_doc(OWNER_ID, doc_id(&pin))
        .await
        .unwrap()
        .unwrap();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    set_machine_inventory(test.state(), "hawk", "remote", 7).await;
    let token = test
        .state()
        .machine_control
        .install("hawk".into(), "remote".into(), false, 70, tx);
    let observe = workspace::observe(test.state(), &doc, SESSION);
    tokio::pin!(observe);
    let result = loop {
        tokio::select! {
            result = &mut observe => break result,
            command = rx.recv() => {
                let MachineCommand::AdapterRequest { adapter,payload,request_id,.. } = command.unwrap() else { panic!("unexpected Machine request"); };
                assert_eq!(adapter,session_code::ADAPTER);
                let result = match payload["action"].as_str().unwrap() {
                    "observe" => Ok(json!({"incarnation":"1".repeat(32)})),
                    "verify" => Ok(json!({"current":true})),
                    "read" if payload["operation"]["type"] == "file" => Err("file not found"),
                    "read" if payload["operation"]["type"] == "changes" => Ok(json!({"type":"changes","value":{
                        "head":"a".repeat(12),"revision":"fixture","changes":[],"truncated":false,
                        "comparison":null,"default_comparison":null,"comparisons":[]
                    }})),
                    "read" => {
                        assert_eq!(payload["operation"]["type"],"repository");
                        // No history response before the Controller's 10s deadline.
                        tokio::time::pause();
                        tokio::time::advance(std::time::Duration::from_secs(11)).await;
                        tokio::time::resume();
                        continue;
                    }
                    _ => panic!("unexpected request {payload}"),
                };
                reply(test.state(),&token,request_id,result);
            }
        }
    };
    assert!(
        matches!(result, source::Observation::Unavailable(message) if message.contains("timed out"))
    );
}

#[tokio::test]
async fn pinned_docs_upgraded_machine_without_spec_driver_never_scans_workspace() {
    let test = Test::new().await;
    set_machine_inventory(test.state(), "hawk", "strict-remote", 8).await;
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let token =
        test.state()
            .machine_control
            .install("hawk".into(), "strict-remote".into(), false, 70, tx);
    let (status, list) = {
        let path = format!("/api/sessions/{SESSION}/specs");
        let read = test.owner(Method::GET, &path, None);
        tokio::pin!(read);
        loop {
            tokio::select! {
                result = &mut read => break result,
                command = rx.recv() => {
                    let MachineCommand::AdapterRequest { adapter,payload,request_id,.. } = command.unwrap() else { panic!("unexpected Machine request"); };
                    assert_eq!(adapter, session_code::ADAPTER);
                    let result = match payload["action"].as_str().unwrap() {
                        "observe" => Ok(json!({"incarnation":"1".repeat(32)})),
                        "verify" => Ok(json!({"current":true})),
                        _ => panic!("Inactive review driver attempted a workspace read"),
                    };
                    reply(test.state(), &token, request_id, result);
                }
            }
        }
    };
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["available"], false);
    assert_eq!(list["active_changes"], json!([]));
    let meta = test.state().hub.session_info(SESSION).unwrap().meta;
    let list = agent_list(test.state(), &meta).await.unwrap();
    assert_eq!(list["specs"]["active_change_count"], 0);
    assert!(rx.try_recv().is_err());
}
