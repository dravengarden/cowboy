//! Contained readiness self-probe for Target Machine Stage 4 workflows.
//!
//! Runs a short confined Python script in `cowboy-background.slice`, verifying
//! read-only `/tmp/cowboy-wf/{inputs,bridge,lease}` bind mounts, monotonic
//! boot-scoped lease readability, and authenticated UDS bridge round-trip.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Result, ensure};
use parking_lot::Mutex;

use crate::background_commands::storage::{
    ExtraRoMount, RunnerResultV1, RunnerSpecV1, SCHEMA_VERSION, write_atomic_json,
};
use crate::background_commands::systemd::{
    start_unit, stop_unit, verify_background_slice_configured,
};
use crate::background_commands::validate;
use crate::machine_protocol::background_command::TerminalStatus as BgTerminalStatus;
use crate::machine_protocol::workflow::{RpcRequest, RpcResponse};

use super::Manager;
use super::bridge::WorkflowBridge;
use super::storage::{
    self, CONTAINER_BRIDGE_DIR, CONTAINER_INPUTS_DIR, CONTAINER_LEASE_DIR, resolve_python3,
    unix_ms, workflow_probe_unit_name,
};

#[cfg(target_os = "linux")]
const SELF_PROBE_SCRIPT: &str = r#"
import errno, json, os, socket, struct, sys

for d in ("/tmp/cowboy-wf/inputs", "/tmp/cowboy-wf/bridge", "/tmp/cowboy-wf/lease"):
    try:
        with open(os.path.join(d, "probe-write"), "w") as f:
            f.write("x")
        sys.stderr.write(f"expected read-only mount at {d}\n")
        sys.exit(2)
    except OSError as exc:
        if exc.errno not in (errno.EROFS, errno.EACCES, errno.EPERM):
            raise

with open("/tmp/cowboy-wf/lease/deadline", "r") as f:
    raw_lease = f.read().strip()
boot_id, mono_ms = raw_lease.split(":", 1)
assert boot_id and int(mono_ms) > 0, f"bad monotonic lease: {raw_lease}"

with open("/tmp/cowboy-wf/inputs/meta.json", "r") as f:
    meta = json.load(f)

s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.connect("/tmp/cowboy-wf/bridge/s")
def send_f(obj):
    b = json.dumps(obj).encode("utf-8")
    s.sendall(struct.pack(">I", len(b)) + b)
def recv_f():
    hdr = b""
    while len(hdr) < 4:
        c = s.recv(4 - len(hdr))
        if not c:
            raise RuntimeError("eof")
        hdr += c
    (n,) = struct.unpack(">I", hdr)
    buf = b""
    while len(buf) < n:
        c = s.recv(n - len(buf))
        if not c:
            raise RuntimeError("eof")
        buf += c
    return json.loads(buf.decode("utf-8"))

send_f({"type": "auth", "workflow_id": meta["workflow_id"], "run_incarnation": meta["run_incarnation"], "rpc_token": meta["rpc_token"]})
ack = recv_f()
assert ack.get("ok") is True, f"bad auth ack: {ack}"
send_f({"type": "rpc", "rpc_id": "probe-rpc-1", "request": {"op": "log", "body": "probe-ok"}})
rep = recv_f()
assert rep.get("response", {}).get("kind") == "ok", f"bad reply: {rep}"
s.close()
print("workflow-probe-ok")
"#;

struct ProbeCleanupGuard {
    probe_root: PathBuf,
    bridge_dir: PathBuf,
    bridge: Option<WorkflowBridge>,
}

impl Drop for ProbeCleanupGuard {
    fn drop(&mut self) {
        if let Some(b) = self.bridge.take() {
            b.stop();
        }
        let _ = fs::remove_dir_all(&self.probe_root);
        let _ = fs::remove_dir_all(&self.bridge_dir);
    }
}

impl Manager {
    pub(super) async fn run_self_probe(&self) -> Result<(PathBuf, String)> {
        #[cfg(not(target_os = "linux"))]
        {
            anyhow::bail!("Target-hosted workflows require Linux");
        }
        #[cfg(target_os = "linux")]
        {
            verify_background_slice_configured().await?;
            let (py_path, py_ver) = resolve_python3().await?;

            let probe_id = format!(
                "wf-probe-{}",
                &uuid::Uuid::new_v4().simple().to_string()[..8]
            );
            let probe_root = self.store.root().join("probes").join(&probe_id);
            let inputs_dir = probe_root.join("inputs");
            let lease_dir = probe_root.join("lease");
            let bridge_dir = self.store.bridge_dir(&probe_id)?;
            let mut cleanup = ProbeCleanupGuard {
                probe_root: probe_root.clone(),
                bridge_dir: bridge_dir.clone(),
                bridge: None,
            };
            for d in [&probe_root, &inputs_dir, &lease_dir, &bridge_dir] {
                crate::background_commands::storage::ensure_private_dir(d)?;
            }

            let rpc_token = format!("tok-{}", uuid::Uuid::new_v4().simple());
            let lease_file = lease_dir.join("deadline");
            crate::background_commands::storage::write_atomic_bytes(
                &lease_file,
                storage::format_monotonic_lease_deadline(30_000).as_bytes(),
            )?;

            crate::background_commands::storage::write_atomic_bytes(
                &inputs_dir.join("probe.py"),
                SELF_PROBE_SCRIPT.as_bytes(),
            )?;
            write_atomic_json(
                &inputs_dir.join("meta.json"),
                &serde_json::json!({
                    "workflow_id": probe_id,
                    "run_incarnation": "probe-inc",
                    "rpc_token": rpc_token,
                }),
            )?;

            let unit_name = workflow_probe_unit_name(self.store.namespace_tag(), &probe_id);
            let sock_path = bridge_dir.join(storage::BRIDGE_SOCKET_NAME);
            cleanup.bridge = Some(WorkflowBridge::start(
                &bridge_dir,
                sock_path,
                probe_id.clone(),
                "probe-inc".to_owned(),
                rpc_token,
                unit_name.clone(),
                Arc::new(Mutex::new(HashMap::new())),
                Arc::clone(&self.events_tx),
                Some(Arc::new(|_req: &RpcRequest| RpcResponse::Ok {
                    seq: Some(1),
                })),
            )?);

            let out_path = probe_root.join("probe.out");
            let res_path = probe_root.join("probe.result.json");
            let spec_path = probe_root.join("probe.spec.json");
            let env = validate::build_environment(
                &self.config.extra_environment,
                std::collections::BTreeMap::new(),
            )?;
            let spec = RunnerSpecV1 {
                schema: SCHEMA_VERSION,
                command_id: probe_id.clone(),
                session_id: "workflow-self-probe".to_owned(),
                account_id: String::new(),
                // Use `/tmp` (always mounted fresh and visible inside containment)
                // instead of `probe_root` under `state_dir`, which PID 1 masks.
                workspace_root: PathBuf::from("/tmp"),
                source_path: None,
                cwd: PathBuf::from("/tmp"),
                shell: py_path.clone(),
                command: String::new(),
                environment: env,
                deadline_ms: unix_ms() + 15_000,
                state_dir: self.config.state_dir.clone(),
                machine_tmpdir: self.config.machine_tmpdir.clone(),
                gate_slots_dir: self.config.gate_slots_dir.clone(),
                external_sockets: self.config.external_sockets.clone(),
                output_path: out_path,
                result_path: res_path.clone(),
                test_cgroup_root: None,
                extra_ro_mounts: vec![
                    ExtraRoMount {
                        host_dir: inputs_dir,
                        target_dir: PathBuf::from(CONTAINER_INPUTS_DIR),
                    },
                    ExtraRoMount {
                        host_dir: bridge_dir.clone(),
                        target_dir: PathBuf::from(CONTAINER_BRIDGE_DIR),
                    },
                    ExtraRoMount {
                        host_dir: lease_dir,
                        target_dir: PathBuf::from(CONTAINER_LEASE_DIR),
                    },
                ],
                argv_override: Some(vec![
                    py_path.to_string_lossy().into_owned(),
                    "-u".to_owned(),
                    format!("{CONTAINER_INPUTS_DIR}/probe.py"),
                ]),
                lease_file: Some(lease_file),
            };
            write_atomic_json(&spec_path, &spec)?;

            let started = start_unit(&self.config.runner_binary, &unit_name, &spec_path).await;
            let probe_result = match started {
                Ok(unit) => {
                    let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
                    loop {
                        if res_path.exists() {
                            let bytes = fs::read(&res_path)?;
                            let res: RunnerResultV1 = serde_json::from_slice(&bytes)?;
                            ensure!(
                                res.status == BgTerminalStatus::Completed
                                    && res.exit_code == Some(0),
                                "workflow self-probe failed: status={:?} exit={:?} reason={:?} out={:?}",
                                res.status,
                                res.exit_code,
                                res.reason,
                                res.output_tail
                            );
                            break Ok(());
                        }
                        if tokio::time::Instant::now() >= deadline {
                            let _ = stop_unit(&unit).await;
                            break Err(anyhow::anyhow!("workflow self-probe timed out"));
                        }
                        tokio::time::sleep(Duration::from_millis(100)).await;
                    }
                }
                Err(err) => Err(err),
            };
            drop(cleanup);
            probe_result?;
            Ok((py_path, py_ver))
        }
    }
}
