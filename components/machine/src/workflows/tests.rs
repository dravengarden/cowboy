//! Unit and Linux integration tests for Stage 4 Target-hosted workflows
//! (`storage.rs`, `bridge.rs`, `runtime.py`, and `Manager`).

use std::collections::HashMap;
use std::fs;
use std::process::Stdio;
use std::sync::Arc;

use parking_lot::Mutex;
use serde_json::json;
use tokio::sync::mpsc;

use super::bridge::WorkflowBridge;
use super::storage::{BRIDGE_SOCKET_NAME, ClaimKind, RUNTIME_PY, WorkflowStore, resolve_python3};
use super::{Manager, ManagerConfig, extract_error_sentinel};
use crate::machine_protocol::MachineEvent;
use crate::machine_protocol::workflow::{Command, Response, RpcRequest, RpcResponse};

#[test]
fn extract_error_sentinel_parses_line_and_strips_marker() {
    let raw = "hello\nTraceback...\n__COWBOY_WF_ERROR__:{\"error_line\":7,\"error_message\":\"ValueError: boom\"}\n";
    let (line, msg, cleaned) = extract_error_sentinel(raw);
    assert_eq!(line, Some(7));
    assert_eq!(msg.as_deref(), Some("ValueError: boom"));
    assert_eq!(cleaned, "hello\nTraceback...");
}

#[tokio::test]
async fn stop_before_start_writes_tombstone_and_blocks_late_start() {
    let tmp = tempfile::tempdir().unwrap();
    let mgr = Manager::new(ManagerConfig {
        state_dir: tmp.path().join("state"),
        service_id: "svc-test".to_owned(),
        machine_id: "hawk".to_owned(),
        machine_tmpdir: tmp.path().join("tmp"),
        gate_slots_dir: tmp.path().join("gate"),
        external_sockets: Vec::new(),
        extra_environment: Vec::new(),
        max_concurrent: 4,
        runner_binary: std::env::current_exe().unwrap(),
    })
    .unwrap();
    let wf_id = "wf-tombstone1";
    let stopped = mgr
        .handle_command(
            Command::Stop {
                workflow_id: wf_id.to_owned(),
                reason: "test".to_owned(),
            },
            None,
        )
        .await;
    assert!(matches!(
        stopped,
        Response::Stopped {
            cleanup_confirmed: true,
            terminal: None,
            ..
        }
    ));
    let claim = mgr.store.read_claim(wf_id).unwrap().unwrap();
    assert_eq!(claim.kind, ClaimKind::Tombstone);
}

#[tokio::test]
async fn runtime_py_bridge_ast_tools_parallel_cancel_and_multiturn() {
    let Ok((py_path, _)) = resolve_python3().await else {
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let work_dir = tmp.path().join("work");
    let inputs_dir = tmp.path().join("inputs");
    let bridge_dir = tmp.path().join("bridge");
    fs::create_dir_all(&work_dir).unwrap();
    fs::create_dir_all(&inputs_dir).unwrap();
    fs::create_dir_all(&bridge_dir).unwrap();
    fs::write(work_dir.join("sample.txt"), "hello world\n").unwrap();

    let sock_path = bridge_dir.join(BRIDGE_SOCKET_NAME);
    assert!(
        sock_path.to_string_lossy().len() < 107,
        "bridge socket path must stay under AF_UNIX limit"
    );

    let wf_id = "wf-pytest01".to_owned();
    let inc = "inc-1".to_owned();
    let token = "tok-secret-123".to_owned();
    let seen = Arc::new(Mutex::new(Vec::<String>::new()));
    let seen_cb = Arc::clone(&seen);
    let events_tx = Arc::new(Mutex::new(None::<mpsc::UnboundedSender<MachineEvent>>));

    let bridge = WorkflowBridge::start(
        &bridge_dir,
        sock_path.clone(),
        wf_id.clone(),
        inc.clone(),
        token.clone(),
        String::new(),
        Arc::new(Mutex::new(HashMap::new())),
        events_tx,
        Some(Arc::new(move |req: &RpcRequest| match req {
            RpcRequest::Phase { name } => {
                seen_cb.lock().push(format!("phase:{name}"));
                RpcResponse::Ok { seq: Some(1) }
            }
            RpcRequest::Log { body, .. } => {
                seen_cb.lock().push(format!("log:{body}"));
                RpcResponse::Ok { seq: Some(2) }
            }
            RpcRequest::AgentRun { prompt, .. } => {
                seen_cb.lock().push(format!("agent_run:{prompt}"));
                RpcResponse::AgentTurnOk {
                    agent_id: "wfag-1".to_owned(),
                    result: json!({"reply": prompt}),
                    branch_name: None,
                    head_commit: None,
                }
            }
            RpcRequest::AgentTurn {
                agent_id, prompt, ..
            } => {
                let aid = agent_id.clone().unwrap_or_else(|| "wfag-1".to_owned());
                seen_cb.lock().push(format!(
                    "agent_turn:{}:{prompt}",
                    agent_id.as_deref().unwrap_or("new")
                ));
                RpcResponse::AgentTurnOk {
                    agent_id: aid,
                    result: json!({"reply2": prompt}),
                    branch_name: None,
                    head_commit: None,
                }
            }
            RpcRequest::AgentClose { agent_id, .. } => {
                seen_cb.lock().push(format!("agent_close:{agent_id}"));
                RpcResponse::Ok { seq: None }
            }
            RpcRequest::CancelRpc { target_rpc_id } => {
                seen_cb.lock().push(format!("cancel:{target_rpc_id}"));
                RpcResponse::Ok { seq: None }
            }
            RpcRequest::Trajectory { .. } => RpcResponse::Trajectory {
                steps: vec![json!({"index": 1, "type": "tool", "tool": "ReadFile", "text": "ok"})],
            },
            RpcRequest::CowboyRead { .. } => RpcResponse::CowboyRead {
                output: "ok".to_owned(),
            },
        })),
    )
    .unwrap();

    // Patch INPUTS_DIR and BRIDGE_SOCKET for this non-namespaced unit test.
    let patched_runtime = RUNTIME_PY
        .replace(
            "INPUTS_DIR = \"/tmp/cowboy-wf/inputs\"",
            &format!("INPUTS_DIR = {:?}", inputs_dir.to_string_lossy()),
        )
        .replace(
            "BRIDGE_SOCKET = \"/tmp/cowboy-wf/bridge/s\"",
            &format!("BRIDGE_SOCKET = {:?}", sock_path.to_string_lossy()),
        );
    fs::write(inputs_dir.join("runtime.py"), patched_runtime).unwrap();
    fs::write(
        inputs_dir.join("meta.json"),
        serde_json::to_vec(&json!({
            "workflow_id": wf_id,
            "run_incarnation": inc,
            "rpc_token": token,
            "args": {"x": 21},
            "conversation_id": "sess-parent",
            "step_index": 5,
            "workspaces": [work_dir.to_string_lossy()],
            "trajectory": [{"index": 1, "type": "tool", "tool": "ReadFile", "text": "ok"}],
        }))
        .unwrap(),
    )
    .unwrap();

    let script = r#"
await phase("scan")
await log("starting", args["x"])
steps = await trajectory(types=["tool"])
assert len(steps) == 1 and steps[0].tool == "ReadFile"

# Write without prior ReadFile on existing file must fail with ToolError.
try:
    await call_tool("WriteFile", path="sample.txt", content="nope")
    raise AssertionError("expected read-before-write error")
except ToolError:
    pass

content = await call_tool("ReadFile", path="sample.txt")
assert "hello world" in content
await call_tool("EditFile", path="sample.txt", old_string="world", new_string="cowboy")
assert "hello cowboy" in await call_tool("ReadFile", path="sample.txt")

# Denied interactive tool raises ToolError(denied=True).
try:
    await call_tool("ask_question", question="hi")
    raise AssertionError("expected denied ToolError")
except ToolError as exc:
    assert exc.denied is True

# Multi-turn agent handle + explicit close.
h = agent(role="Tester", workspace="inherit")
r1 = await h("turn-1")
r2 = await h("turn-2")
await h.close()

# Pipeline + trailing expression repr.
vals = await pipeline([1, 2], lambda n: n * args["x"])
{"vals": vals, "r1": r1, "r2": r2, "cid": CONVERSATION_ID, "step": STEP_INDEX}
"#;
    fs::write(inputs_dir.join("script.py"), script).unwrap();

    let output = tokio::process::Command::new(&py_path)
        .arg("-u")
        .arg(inputs_dir.join("runtime.py"))
        .current_dir(&work_dir)
        .stdin(Stdio::null())
        .output()
        .await
        .unwrap();

    bridge.stop();
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        output.status.success(),
        "runtime.py failed: stdout={stdout} stderr={stderr}"
    );
    assert!(stdout.contains("'vals': [21, 42]"), "stdout={stdout}");
    assert!(stdout.contains("'cid': 'sess-parent'"), "stdout={stdout}");

    let events = seen.lock().clone();
    assert!(events.contains(&"phase:scan".to_owned()), "{events:?}");
    assert!(events.contains(&"log:starting 21".to_owned()), "{events:?}");
    assert!(
        events.contains(&"agent_turn:new:turn-1".to_owned()),
        "{events:?}"
    );
    assert!(
        events.contains(&"agent_turn:wfag-1:turn-2".to_owned()),
        "{events:?}"
    );
    assert!(
        events.contains(&"agent_close:wfag-1".to_owned()),
        "{events:?}"
    );
}

#[test]
fn workflow_store_bridge_socket_path_stays_short() {
    let tmp = tempfile::tempdir().unwrap();
    let store = WorkflowStore::open(tmp.path(), "svc-1234567890", "hawk").unwrap();
    let sock = store.bridge_socket_path("wf-abcdef1234567890").unwrap();
    assert!(
        sock.to_string_lossy().len() <= 64,
        "socket path too long: {}",
        sock.display()
    );
}

#[cfg(target_os = "linux")]
#[test]
fn monotonic_lease_fails_closed_on_missing_malformed_or_wrong_boot() {
    use crate::background_commands::runner::{format_monotonic_lease_deadline, lease_is_valid};

    let tmp = tempfile::tempdir().unwrap();
    let missing = tmp.path().join("missing");
    assert!(!lease_is_valid(&missing), "missing lease must fail closed");

    let malformed = tmp.path().join("malformed");
    fs::write(&malformed, "not-a-valid-lease\n").unwrap();
    assert!(
        !lease_is_valid(&malformed),
        "malformed lease must fail closed"
    );

    let wrong_boot = tmp.path().join("wrong_boot");
    fs::write(
        &wrong_boot,
        "00000000-0000-0000-0000-000000000000:999999999999\n",
    )
    .unwrap();
    assert!(
        !lease_is_valid(&wrong_boot),
        "wrong boot_id must fail closed"
    );

    let expired = tmp.path().join("expired");
    fs::write(&expired, format_monotonic_lease_deadline(0)).unwrap();
    assert!(
        !lease_is_valid(&expired),
        "expired monotonic lease must fail closed"
    );

    let valid = tmp.path().join("valid");
    fs::write(&valid, format_monotonic_lease_deadline(60_000)).unwrap();
    assert!(
        lease_is_valid(&valid),
        "fresh monotonic lease must be valid"
    );
}

#[tokio::test]
async fn runtime_py_compiles_statement_ending_scripts_and_enforces_script_path_bounds() {
    let Ok((py_path, _)) = resolve_python3().await else {
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let work_dir = tmp.path().join("work");
    let outside_dir = tmp.path().join("outside");
    let inputs_dir = tmp.path().join("inputs");
    let bridge_dir = tmp.path().join("bridge");
    for d in [&work_dir, &outside_dir, &inputs_dir, &bridge_dir] {
        fs::create_dir_all(d).unwrap();
    }
    fs::write(outside_dir.join("secret.py"), "x = 1\n").unwrap();
    let sock_path = bridge_dir.join(BRIDGE_SOCKET_NAME);
    let bridge = WorkflowBridge::start(
        &bridge_dir,
        sock_path.clone(),
        "wf-stmt01".to_owned(),
        "inc-1".to_owned(),
        "tok-1".to_owned(),
        String::new(),
        Arc::new(Mutex::new(HashMap::new())),
        Arc::new(Mutex::new(None)),
        Some(Arc::new(|_| RpcResponse::Ok { seq: Some(1) })),
    )
    .unwrap();
    let patched_runtime = RUNTIME_PY
        .replace(
            "INPUTS_DIR = \"/tmp/cowboy-wf/inputs\"",
            &format!("INPUTS_DIR = {:?}", inputs_dir.to_string_lossy()),
        )
        .replace(
            "BRIDGE_SOCKET = \"/tmp/cowboy-wf/bridge/s\"",
            &format!("BRIDGE_SOCKET = {:?}", sock_path.to_string_lossy()),
        );
    fs::write(inputs_dir.join("runtime.py"), patched_runtime).unwrap();

    // 1. Multiline script ending in an assignment statement (no trailing Expr) must compile and pass.
    fs::write(
        inputs_dir.join("meta.json"),
        serde_json::to_vec(&json!({
            "workflow_id": "wf-stmt01",
            "run_incarnation": "inc-1",
            "rpc_token": "tok-1",
            "workspaces": [work_dir.to_string_lossy()],
            "workspace_root": work_dir.to_string_lossy(),
            "script_source_mode": "inline",
        }))
        .unwrap(),
    )
    .unwrap();
    fs::write(
        inputs_dir.join("script.py"),
        "a = 1\nb = a + 2\nif b == 3:\n    c = b * 10\n",
    )
    .unwrap();
    let out = tokio::process::Command::new(&py_path)
        .arg("-u")
        .arg(inputs_dir.join("runtime.py"))
        .current_dir(&work_dir)
        .stdin(Stdio::null())
        .output()
        .await
        .unwrap();
    assert!(
        out.status.success(),
        "statement-ending script failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );

    // 2. ScriptPath escaping outside workspace_root must fail closed inside runtime.py.
    fs::write(
        inputs_dir.join("meta.json"),
        serde_json::to_vec(&json!({
            "workflow_id": "wf-stmt01",
            "run_incarnation": "inc-1",
            "rpc_token": "tok-1",
            "workspaces": [work_dir.to_string_lossy()],
            "workspace_root": work_dir.to_string_lossy(),
            "script_source_mode": "path",
            "script_path": outside_dir.join("secret.py").to_string_lossy(),
        }))
        .unwrap(),
    )
    .unwrap();
    let out2 = tokio::process::Command::new(&py_path)
        .arg("-u")
        .arg(inputs_dir.join("runtime.py"))
        .current_dir(&work_dir)
        .stdin(Stdio::null())
        .output()
        .await
        .unwrap();
    bridge.stop();
    assert!(
        !out2.status.success(),
        "escaping script_path must be rejected"
    );
    assert!(
        String::from_utf8_lossy(&out2.stderr).contains("outside authorized workspace"),
        "stderr={}",
        String::from_utf8_lossy(&out2.stderr)
    );
}
