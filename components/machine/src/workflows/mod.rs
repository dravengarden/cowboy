//! Target Machine Stage 4 workflow runner & RPC relay (`Machine 60+`,
//! `docs/antigravity-stage4-run-workflow-design.md`).
//!
//! Runs each Python workflow inside its own transient systemd user service
//! (`cowboy-wf-<ns_tag>-<workflow_id>.service`) in `cowboy-background.slice`
//! using Stage 1's mandatory `task/` sub-cgroup, host-side pre-exec mount
//! verification, read-only `/tmp/cowboy-wf/{inputs,bridge,lease}` bind mounts,
//! and in-unit relative lease deadline self-fencing.

pub mod bridge;
pub mod storage;

#[cfg(all(test, target_os = "linux"))]
mod tests;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use anyhow::{Context as _, Result, ensure};
use parking_lot::Mutex;
use serde::Deserialize;
use tokio::sync::{Mutex as AsyncMutex, Notify, mpsc};

use crate::background_commands::storage::{
    ExtraRoMount, RunnerResultV1, RunnerSpecV1, SCHEMA_VERSION, sanitize_str, write_atomic_json,
};
use crate::background_commands::systemd::{
    UnitState, query_unit_state, start_unit, stop_unit, verify_background_slice_configured,
};
use crate::background_commands::{TargetContext, validate};
use crate::machine_protocol::MachineEvent;
use crate::machine_protocol::background_command::Scope;
use crate::machine_protocol::background_command::TerminalStatus as BgTerminalStatus;
use crate::machine_protocol::workflow::{
    Capability, Command, DEFAULT_LEASE_TTL_MS, MAX_ARGS_JSON_BYTES, MAX_DESCRIPTION_BYTES,
    MAX_INLINE_SCRIPT_BYTES, MAX_SCRIPT_PATH_FILE_BYTES, ReconcileEntry, Response, RpcRequest,
    RpcResponse, TerminalReport, TerminalStatus, valid_workflow_id,
};
use bridge::{PendingRpcMap, WorkflowBridge};
use storage::{
    CONTAINER_BRIDGE_DIR, CONTAINER_INPUTS_DIR, CONTAINER_LEASE_DIR, ClaimKind, WorkflowManifestV1,
    WorkflowStore, resolve_python3, unix_ms, workflow_probe_unit_name, workflow_unit_name,
};

/// Default Machine-wide concurrent workflow cap matching design §2.6.
pub const DEFAULT_MAX_CONCURRENT_WORKFLOWS: u16 = 4;
const ERROR_SENTINEL: &str = "__COWBOY_WF_ERROR__:";

#[derive(Debug, Clone)]
pub struct ManagerConfig {
    pub state_dir: PathBuf,
    pub service_id: String,
    pub machine_id: String,
    pub machine_tmpdir: PathBuf,
    pub gate_slots_dir: PathBuf,
    pub external_sockets: Vec<PathBuf>,
    pub extra_environment: Vec<String>,
    pub max_concurrent: u16,
    pub runner_binary: PathBuf,
}

struct LiveWorkflow {
    bridge: Option<WorkflowBridge>,
    terminal_notify: Arc<Notify>,
}

struct LiveState {
    jobs: HashMap<String, LiveWorkflow>,
    reserved: HashSet<String>,
}

/// Target Machine workflow runner manager.
pub struct Manager {
    config: ManagerConfig,
    store: WorkflowStore,
    capability: Mutex<Capability>,
    python_path: Mutex<Option<PathBuf>>,
    live: Mutex<LiveState>,
    id_locks: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
    pending_rpcs: PendingRpcMap,
    loops_started: AtomicBool,
    events_tx: Arc<Mutex<Option<mpsc::UnboundedSender<MachineEvent>>>>,
}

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
    int(f.read().strip())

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

impl Manager {
    pub fn new(config: ManagerConfig) -> Result<Arc<Self>> {
        let store = WorkflowStore::open(&config.state_dir, &config.service_id, &config.machine_id)?;
        let cap = Capability {
            ready: false,
            max_concurrent: config.max_concurrent,
            python_version: None,
            detail: Some("workflow self-probe pending".to_owned()),
        };
        Ok(Arc::new(Self {
            config,
            store,
            capability: Mutex::new(cap),
            python_path: Mutex::new(None),
            live: Mutex::new(LiveState {
                jobs: HashMap::new(),
                reserved: HashSet::new(),
            }),
            id_locks: Mutex::new(HashMap::new()),
            pending_rpcs: Arc::new(Mutex::new(HashMap::new())),
            loops_started: AtomicBool::new(false),
            events_tx: Arc::new(Mutex::new(None)),
        }))
    }

    pub fn from_machine_cli(
        state_dir: PathBuf,
        service_id: Option<String>,
        machine_id: String,
        sockets: impl IntoIterator<Item = Option<PathBuf>>,
        extra_environment: Vec<String>,
    ) -> Result<Arc<Self>> {
        let external_sockets = sockets.into_iter().flatten().collect();
        let runner_binary =
            std::env::current_exe().unwrap_or_else(|_| PathBuf::from("cowboy-machine"));
        Self::new(ManagerConfig {
            state_dir,
            service_id: service_id.unwrap_or_else(|| "unassigned".to_owned()),
            machine_id,
            machine_tmpdir: crate::background_commands::ManagerConfig::default_tmpdir(),
            gate_slots_dir: PathBuf::from("/tmp/cowboy-gate-slots"),
            external_sockets,
            extra_environment,
            max_concurrent: DEFAULT_MAX_CONCURRENT_WORKFLOWS,
            runner_binary,
        })
    }

    #[must_use]
    pub fn capability(&self) -> Capability {
        self.capability.lock().clone()
    }

    fn emit_event(&self, event: MachineEvent) {
        if let Some(tx) = self.events_tx.lock().as_ref() {
            let _ = tx.send(event);
        }
    }

    fn lock_for(&self, workflow_id: &str) -> Arc<AsyncMutex<()>> {
        let mut map = self.id_locks.lock();
        Arc::clone(
            map.entry(workflow_id.to_owned())
                .or_insert_with(|| Arc::new(AsyncMutex::new(()))),
        )
    }

    fn try_reserve_slot(&self, workflow_id: &str) -> bool {
        let mut live = self.live.lock();
        if live.jobs.contains_key(workflow_id) || live.reserved.contains(workflow_id) {
            return true;
        }
        if live.jobs.len() + live.reserved.len() >= usize::from(self.config.max_concurrent) {
            return false;
        }
        live.reserved.insert(workflow_id.to_owned());
        true
    }

    fn release_reserved_slot(&self, workflow_id: &str) {
        self.live.lock().reserved.remove(workflow_id);
    }

    /// Attach a Controller connection speaking Machine 60+.
    pub fn attach_controller_connection(
        self: &Arc<Self>,
        protocol: u16,
        events: &mpsc::UnboundedSender<MachineEvent>,
    ) {
        if protocol < crate::machine_protocol::WORKFLOWS_PROTOCOL_VERSION {
            return;
        }
        *self.events_tx.lock() = Some(events.clone());
        let _ = events.send(MachineEvent::WorkflowCapability {
            capability: self.capability(),
            observed_at_ms: unix_ms(),
        });
        if self.loops_started.swap(true, Ordering::AcqRel) {
            return;
        }
        let mgr = Arc::clone(self);
        tokio::spawn(async move {
            mgr.recover_on_startup().await;
            mgr.self_probe_loop().await;
        });
    }

    async fn recover_on_startup(self: &Arc<Self>) {
        let Ok(manifests) = self.store.list_manifests() else {
            return;
        };
        for mut manifest in manifests {
            if manifest.terminal.is_some() {
                continue;
            }
            let wf_id = manifest.workflow_id.clone();
            let state = query_unit_state(&manifest.unit_name)
                .await
                .unwrap_or(UnitState::Inactive);
            if state == UnitState::Active {
                let socket_path = match self.store.bridge_socket_path(&wf_id) {
                    Ok(p) => p,
                    Err(_) => continue,
                };
                let bridge = WorkflowBridge::start(
                    &manifest.bridge_dir,
                    socket_path,
                    wf_id.clone(),
                    manifest.run_incarnation.clone(),
                    manifest.rpc_token.clone(),
                    Arc::clone(&self.pending_rpcs),
                    Arc::clone(&self.events_tx),
                    None,
                )
                .ok();
                let notify = Arc::new(Notify::new());
                self.live.lock().jobs.insert(
                    wf_id.clone(),
                    LiveWorkflow {
                        bridge,
                        terminal_notify: Arc::clone(&notify),
                    },
                );
                let mgr = Arc::clone(self);
                tokio::spawn(async move {
                    mgr.monitor_unit(wf_id).await;
                });
            } else {
                let report = self.import_terminal_report(&mut manifest, state);
                let _ = self.store.write_manifest(&manifest);
                self.emit_event(MachineEvent::WorkflowTerminal {
                    report: Box::new(report),
                });
            }
        }
    }

    async fn self_probe_loop(self: &Arc<Self>) {
        let mut backoff = Duration::from_secs(2);
        loop {
            match self.run_self_probe().await {
                Ok((py_path, py_ver)) => {
                    *self.python_path.lock() = Some(py_path);
                    let cap = Capability {
                        ready: true,
                        max_concurrent: self.config.max_concurrent,
                        python_version: Some(py_ver),
                        detail: None,
                    };
                    *self.capability.lock() = cap.clone();
                    self.emit_event(MachineEvent::WorkflowCapability {
                        capability: cap,
                        observed_at_ms: unix_ms(),
                    });
                    return;
                }
                Err(err) => {
                    let cap = Capability {
                        ready: false,
                        max_concurrent: self.config.max_concurrent,
                        python_version: None,
                        detail: Some(sanitize_str(&format!("{err:#}"))),
                    };
                    *self.capability.lock() = cap.clone();
                    self.emit_event(MachineEvent::WorkflowCapability {
                        capability: cap,
                        observed_at_ms: unix_ms(),
                    });
                    tokio::time::sleep(backoff).await;
                    backoff = (backoff * 2).min(Duration::from_secs(60));
                }
            }
        }
    }

    async fn run_self_probe(&self) -> Result<(PathBuf, String)> {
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
            for d in [&probe_root, &inputs_dir, &lease_dir, &bridge_dir] {
                crate::background_commands::storage::ensure_private_dir(d)?;
            }

            let rpc_token = format!("tok-{}", uuid::Uuid::new_v4().simple());
            let lease_file = lease_dir.join("deadline");
            crate::background_commands::storage::write_atomic_bytes(
                &lease_file,
                format!("{}\n", unix_ms() + 30_000).as_bytes(),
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

            let sock_path = bridge_dir.join(storage::BRIDGE_SOCKET_NAME);
            let probe_bridge = WorkflowBridge::start(
                &bridge_dir,
                sock_path,
                probe_id.clone(),
                "probe-inc".to_owned(),
                rpc_token,
                Arc::new(Mutex::new(HashMap::new())),
                Arc::clone(&self.events_tx),
                Some(Arc::new(|_req: &RpcRequest| RpcResponse::Ok {
                    seq: Some(1),
                })),
            )?;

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
                workspace_root: probe_root.clone(),
                source_path: None,
                cwd: probe_root.clone(),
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

            let unit_name = workflow_probe_unit_name(self.store.namespace_tag(), &probe_id);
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
            probe_bridge.stop();
            let _ = fs::remove_dir_all(&probe_root);
            let _ = fs::remove_dir_all(&bridge_dir);
            probe_result?;
            Ok((py_path, py_ver))
        }
    }

    /// Handle one `MachineCommand::Workflow`.
    pub async fn handle_command(
        self: &Arc<Self>,
        command: Command,
        target: Option<TargetContext>,
    ) -> Response {
        match command {
            Command::Start {
                workflow_id,
                run_incarnation,
                session_id,
                account_id,
                workspace_root,
                source_path,
                cwd,
                script,
                script_path,
                args_json,
                description,
                workspaces,
                conversation_id,
                step_index,
                timeout_ms,
                lease_ttl_ms,
            } => {
                self.handle_start(
                    StartArgs {
                        workflow_id,
                        run_incarnation,
                        session_id,
                        account_id,
                        workspace_root,
                        source_path,
                        cwd,
                        script,
                        script_path,
                        args_json,
                        description,
                        workspaces,
                        conversation_id,
                        step_index,
                        timeout_ms,
                        lease_ttl_ms,
                    },
                    target,
                )
                .await
            }
            Command::Stop { workflow_id, .. } => self.handle_stop(&workflow_id).await,
            Command::StopScope { scope, .. } => self.handle_stop_scope(scope).await,
            Command::Reconcile {
                expected_ids,
                include_all_manifests,
            } => {
                self.handle_reconcile(expected_ids, include_all_manifests)
                    .await
            }
            Command::Purge { workflow_id } => self.handle_purge(&workflow_id).await,
            Command::HeartbeatLease {
                workflow_id,
                run_incarnation,
                lease_ttl_ms,
            } => {
                self.handle_heartbeat_lease(&workflow_id, &run_incarnation, lease_ttl_ms)
                    .await
            }
            Command::RpcReply {
                workflow_id,
                run_incarnation: _,
                rpc_id,
                response,
            } => {
                if let Some(tx) = self.pending_rpcs.lock().remove(&(workflow_id, rpc_id)) {
                    let _ = tx.send(*response);
                }
                Response::Ack
            }
        }
    }

    fn validate_start_preconditions(
        &self,
        args: &StartArgs,
        target: Option<TargetContext>,
    ) -> std::result::Result<(PathBuf, TargetContext), Response> {
        if !valid_workflow_id(&args.workflow_id) {
            return Err(refused(
                "invalid_workflow_id",
                "workflow_id format is invalid",
            ));
        }
        if args.description.len() > MAX_DESCRIPTION_BYTES {
            return Err(refused(
                "description_too_large",
                "description exceeds 512 B",
            ));
        }
        if args.args_json.len() > MAX_ARGS_JSON_BYTES {
            return Err(refused("args_too_large", "args_json exceeds 256 KiB"));
        }
        let cap = self.capability();
        if !cap.ready {
            return Err(refused(
                "workflows_unavailable",
                cap.detail
                    .as_deref()
                    .unwrap_or("Target Machine workflow runner is not ready"),
            ));
        }
        let Some(py_path) = self.python_path.lock().clone() else {
            return Err(refused(
                "workflows_unavailable",
                "python3 path not initialized",
            ));
        };
        let Some(target) = target else {
            return Err(refused(
                "workspace_context_missing",
                "Target workspace context missing",
            ));
        };
        Ok((py_path, target))
    }

    fn validate_and_claim_workflow(
        &self,
        args: &StartArgs,
        target: &TargetContext,
    ) -> std::result::Result<(validate::VerifiedWorkspace, String, i64), Response> {
        let verified = validate::validate_workspace_and_cwd(
            &self.config.state_dir,
            target.bound_workspace.clone(),
            &target.registered_workspaces,
            &target.worktree_roots,
            &args.workspace_root,
            args.source_path.as_deref(),
            args.cwd.as_deref(),
        )
        .map_err(|err| refused("invalid_cwd", &format!("{err:#}")))?;

        let script_source = match (&args.script, &args.script_path) {
            (Some(inline), None) => {
                if inline.len() > MAX_INLINE_SCRIPT_BYTES {
                    return Err(refused("script_too_large", "inline script exceeds 256 KiB"));
                }
                inline.clone()
            }
            (None, Some(path_str)) => load_script_from_path(path_str, &verified.cwd)
                .map_err(|err| refused("invalid_script_path", &format!("{err:#}")))?,
            _ => {
                return Err(refused(
                    "invalid_script",
                    "exactly one of script or script_path must be set",
                ));
            }
        };

        if let Ok(Some(existing)) = self.store.read_claim(&args.workflow_id) {
            return Err(match existing.kind {
                ClaimKind::Tombstone => refused(
                    "workflow_tombstoned",
                    "workflow_id was stopped before start and is tombstoned",
                ),
                ClaimKind::Purged => refused("workflow_purged", "workflow_id was already purged"),
                ClaimKind::Active => {
                    if let Ok(Some(m)) = self.store.read_manifest(&args.workflow_id) {
                        Response::Started {
                            workflow_id: m.workflow_id,
                            run_incarnation: m.run_incarnation,
                            started_at_ms: m.started_at_ms,
                            cwd: verified.cwd.display().to_string(),
                        }
                    } else {
                        refused("workflow_exists", "workflow_id already claimed")
                    }
                }
            });
        }

        if !self.try_reserve_slot(&args.workflow_id) {
            return Err(refused(
                "machine_workflow_limit",
                "Target Machine concurrent workflow limit reached",
            ));
        }

        let now = unix_ms();
        match self
            .store
            .try_claim(&args.workflow_id, ClaimKind::Active, now)
        {
            Ok(true) => Ok((verified, script_source, now)),
            Ok(false) => {
                self.release_reserved_slot(&args.workflow_id);
                Err(refused(
                    "workflow_exists",
                    "workflow_id already claimed concurrently",
                ))
            }
            Err(err) => {
                self.release_reserved_slot(&args.workflow_id);
                Err(refused("storage_error", &format!("{err:#}")))
            }
        }
    }

    async fn handle_start(
        self: &Arc<Self>,
        args: StartArgs,
        target: Option<TargetContext>,
    ) -> Response {
        let (py_path, target) = match self.validate_start_preconditions(&args, target) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        let id_lock = self.lock_for(&args.workflow_id);
        let _guard = id_lock.lock().await;
        let (verified, script_source, now) = match self.validate_and_claim_workflow(&args, &target)
        {
            Ok(v) => v,
            Err(resp) => return resp,
        };

        let env = match validate::build_environment(
            &self.config.extra_environment,
            target.storage_environment,
        ) {
            Ok(e) => e,
            Err(err) => {
                self.release_reserved_slot(&args.workflow_id);
                return refused("env_error", &format!("{err:#}"));
            }
        };

        let rpc_token = format!("wftok-{}", uuid::Uuid::new_v4().simple());
        let (
            inputs_dir,
            lease_file,
            lease_dir,
            bridge_dir,
            sock_path,
            out_path,
            res_path,
            spec_path,
            verified_path,
        ) = match self.prepare_workflow_start_files(&args, &verified, &script_source, &rpc_token) {
            Ok(paths) => paths,
            Err(err) => {
                self.release_reserved_slot(&args.workflow_id);
                return refused("storage_error", &format!("{err:#}"));
            }
        };

        let bridge = match WorkflowBridge::start(
            &bridge_dir,
            sock_path,
            args.workflow_id.clone(),
            args.run_incarnation.clone(),
            rpc_token.clone(),
            Arc::clone(&self.pending_rpcs),
            Arc::clone(&self.events_tx),
            None,
        ) {
            Ok(b) => b,
            Err(err) => {
                self.release_reserved_slot(&args.workflow_id);
                return refused("bridge_error", &format!("{err:#}"));
            }
        };

        let deadline_ms = now.saturating_add(i64::try_from(args.timeout_ms).unwrap_or(1_800_000));
        let unit = workflow_unit_name(self.store.namespace_tag(), &args.workflow_id);
        if let Err(resp) = self.write_workflow_spec_and_manifest(
            &args,
            &verified,
            &py_path,
            env,
            now,
            deadline_ms,
            &unit,
            rpc_token,
            inputs_dir,
            lease_file,
            lease_dir,
            bridge_dir,
            out_path,
            res_path,
            &spec_path,
        ) {
            bridge.stop();
            self.release_reserved_slot(&args.workflow_id);
            return resp;
        }

        if let Err(err) = start_unit(&self.config.runner_binary, &unit, &spec_path).await {
            bridge.stop();
            self.release_reserved_slot(&args.workflow_id);
            let _ = self.store.remove_artifacts(&args.workflow_id);
            return refused("systemd_start_failed", &format!("{err:#}"));
        }

        if let Err(resp) = self
            .await_pre_exec_verification(&unit, &verified_path)
            .await
        {
            bridge.stop();
            self.release_reserved_slot(&args.workflow_id);
            return resp;
        }

        self.register_live_workflow(&args.workflow_id, bridge);

        Response::Started {
            workflow_id: args.workflow_id,
            run_incarnation: args.run_incarnation,
            started_at_ms: now,
            cwd: verified.cwd.display().to_string(),
        }
    }

    #[allow(clippy::type_complexity)]
    fn prepare_workflow_start_files(
        &self,
        args: &StartArgs,
        verified: &validate::VerifiedWorkspace,
        script_source: &str,
        rpc_token: &str,
    ) -> Result<(
        PathBuf,
        PathBuf,
        PathBuf,
        PathBuf,
        PathBuf,
        PathBuf,
        PathBuf,
        PathBuf,
        PathBuf,
    )> {
        let parsed_args: serde_json::Value =
            serde_json::from_str(&args.args_json).unwrap_or_else(|_| serde_json::json!({}));
        let workspaces_list = if args.workspaces.is_empty() {
            vec![verified.workspace_root.display().to_string()]
        } else {
            args.workspaces.clone()
        };
        let meta_json = serde_json::json!({
            "workflow_id": args.workflow_id,
            "run_incarnation": args.run_incarnation,
            "rpc_token": rpc_token,
            "args": parsed_args,
            "conversation_id": args.conversation_id,
            "step_index": args.step_index,
            "workspaces": workspaces_list,
            "script_path": args.script_path,
        });
        let lease_ttl = if args.lease_ttl_ms == 0 {
            DEFAULT_LEASE_TTL_MS
        } else {
            args.lease_ttl_ms
        };
        let inputs_dir = self
            .store
            .write_inputs(&args.workflow_id, script_source, &meta_json)?;
        let lease_file = self
            .store
            .write_lease_deadline(&args.workflow_id, lease_ttl)?;
        let lease_dir = self.store.lease_dir(&args.workflow_id)?;
        let bridge_dir = self.store.bridge_dir(&args.workflow_id)?;
        let sock_path = self.store.bridge_socket_path(&args.workflow_id)?;
        let out_path = self.store.output_path(&args.workflow_id)?;
        let res_path = self.store.result_path(&args.workflow_id)?;
        let spec_path = self.store.spec_path(&args.workflow_id)?;
        let verified_path = self.store.verified_path(&args.workflow_id)?;
        Ok((
            inputs_dir,
            lease_file,
            lease_dir,
            bridge_dir,
            sock_path,
            out_path,
            res_path,
            spec_path,
            verified_path,
        ))
    }

    #[allow(clippy::too_many_arguments)]
    fn write_workflow_spec_and_manifest(
        &self,
        args: &StartArgs,
        verified: &validate::VerifiedWorkspace,
        py_path: &Path,
        env: std::collections::BTreeMap<String, String>,
        now: i64,
        deadline_ms: i64,
        unit: &str,
        rpc_token: String,
        inputs_dir: PathBuf,
        lease_file: PathBuf,
        lease_dir: PathBuf,
        bridge_dir: PathBuf,
        out_path: PathBuf,
        res_path: PathBuf,
        spec_path: &Path,
    ) -> std::result::Result<(), Response> {
        let spec = RunnerSpecV1 {
            schema: SCHEMA_VERSION,
            command_id: args.workflow_id.clone(),
            session_id: args.session_id.clone(),
            account_id: args.account_id.clone(),
            workspace_root: verified.workspace_root.clone(),
            source_path: verified.source_path.clone(),
            cwd: verified.cwd.clone(),
            shell: py_path.to_path_buf(),
            command: String::new(),
            environment: env,
            deadline_ms,
            state_dir: self.config.state_dir.clone(),
            machine_tmpdir: self.config.machine_tmpdir.clone(),
            gate_slots_dir: self.config.gate_slots_dir.clone(),
            external_sockets: self.config.external_sockets.clone(),
            output_path: out_path,
            result_path: res_path,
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
                format!("{CONTAINER_INPUTS_DIR}/runtime.py"),
            ]),
            lease_file: Some(lease_file.clone()),
        };
        if let Err(err) = write_atomic_json(spec_path, &spec) {
            return Err(refused("storage_error", &format!("{err:#}")));
        }
        let manifest = WorkflowManifestV1 {
            schema: SCHEMA_VERSION,
            workflow_id: args.workflow_id.clone(),
            run_incarnation: args.run_incarnation.clone(),
            session_id: args.session_id.clone(),
            account_id: args.account_id.clone(),
            rpc_token,
            unit_name: unit.to_owned(),
            bridge_dir,
            lease_file,
            created_at_ms: now,
            started_at_ms: now,
            deadline_ms,
            terminal: None,
        };
        if let Err(err) = self.store.write_manifest(&manifest) {
            return Err(refused("storage_error", &format!("{err:#}")));
        }
        Ok(())
    }

    async fn await_pre_exec_verification(
        &self,
        unit: &str,
        verified_path: &Path,
    ) -> std::result::Result<(), Response> {
        let verify_deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        loop {
            if let Ok(bytes) = fs::read(verified_path) {
                let text = String::from_utf8_lossy(&bytes);
                if text == "ok" {
                    return Ok(());
                }
                let _ = stop_unit(unit).await;
                return Err(refused("containment_verification_failed", text.trim()));
            }
            if tokio::time::Instant::now() >= verify_deadline {
                let _ = stop_unit(unit).await;
                return Err(refused(
                    "containment_verification_timeout",
                    "timed out awaiting workflow pre-exec containment verification",
                ));
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    fn register_live_workflow(self: &Arc<Self>, workflow_id: &str, bridge: WorkflowBridge) {
        let notify = Arc::new(Notify::new());
        {
            let mut live = self.live.lock();
            live.reserved.remove(workflow_id);
            live.jobs.insert(
                workflow_id.to_owned(),
                LiveWorkflow {
                    bridge: Some(bridge),
                    terminal_notify: notify,
                },
            );
        }
        let mgr = Arc::clone(self);
        let wf_id_bg = workflow_id.to_owned();
        tokio::spawn(async move {
            mgr.monitor_unit(wf_id_bg).await;
        });
    }

    async fn monitor_unit(self: &Arc<Self>, workflow_id: String) {
        let Some(unit_name) = self
            .store
            .read_manifest(&workflow_id)
            .ok()
            .flatten()
            .map(|m| m.unit_name)
        else {
            return;
        };
        let res_path = match self.store.result_path(&workflow_id) {
            Ok(p) => p,
            Err(_) => return,
        };
        loop {
            let state = query_unit_state(&unit_name)
                .await
                .unwrap_or(UnitState::Inactive);
            if state != UnitState::Active || res_path.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        let id_lock = self.lock_for(&workflow_id);
        let _guard = id_lock.lock().await;
        let Ok(Some(mut manifest)) = self.store.read_manifest(&workflow_id) else {
            return;
        };
        if manifest.terminal.is_some() {
            return;
        }
        let state = query_unit_state(&manifest.unit_name)
            .await
            .unwrap_or(UnitState::Inactive);
        let report = self.import_terminal_report(&mut manifest, state);
        let _ = self.store.write_manifest(&manifest);
        self.teardown_live_entry(&workflow_id);
        self.emit_event(MachineEvent::WorkflowTerminal {
            report: Box::new(report),
        });
    }

    async fn handle_stop(&self, workflow_id: &str) -> Response {
        if !valid_workflow_id(workflow_id) {
            return refused("invalid_workflow_id", "workflow_id format is invalid");
        }
        let id_lock = self.lock_for(workflow_id);
        let _guard = id_lock.lock().await;

        let existing_manifest = self.store.read_manifest(workflow_id).ok().flatten();
        let Some(mut manifest) = existing_manifest else {
            // Stop-before-Start fence: atomically write Tombstone claim BEFORE
            // confirming cleanup so a racing late Start is always refused.
            let _ = self
                .store
                .try_claim(workflow_id, ClaimKind::Tombstone, unix_ms());
            return Response::Stopped {
                workflow_id: workflow_id.to_owned(),
                cleanup_confirmed: true,
                terminal: None,
            };
        };

        if let Some(term) = manifest.terminal.clone() {
            self.teardown_live_entry(workflow_id);
            return Response::Stopped {
                workflow_id: workflow_id.to_owned(),
                cleanup_confirmed: term.cleanup_confirmed,
                terminal: Some(Box::new(term)),
            };
        }

        let _ = stop_unit(&manifest.unit_name).await;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
        let state = loop {
            let st = query_unit_state(&manifest.unit_name)
                .await
                .unwrap_or(UnitState::Inactive);
            if st != UnitState::Active || tokio::time::Instant::now() >= deadline {
                break st;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        };
        let mut report = self.import_terminal_report(&mut manifest, state);
        if state != UnitState::Active {
            report.cleanup_confirmed = true;
            manifest.terminal = Some(report.clone());
        }
        let _ = self.store.write_manifest(&manifest);
        self.teardown_live_entry(workflow_id);
        self.emit_event(MachineEvent::WorkflowTerminal {
            report: Box::new(report.clone()),
        });
        Response::Stopped {
            workflow_id: workflow_id.to_owned(),
            cleanup_confirmed: report.cleanup_confirmed,
            terminal: Some(Box::new(report)),
        }
    }

    async fn handle_stop_scope(&self, scope: Scope) -> Response {
        let manifests = match self.store.list_manifests() {
            Ok(m) => m,
            Err(err) => return refused("storage_error", &format!("{err:#}")),
        };
        let mut stopped_ids = Vec::new();
        let mut all_confirmed = true;
        for m in manifests {
            if m.terminal.is_some() {
                continue;
            }
            let matches = match &scope {
                Scope::Session(session_id) => m.session_id == *session_id,
                Scope::Account(account_id) => m.account_id == *account_id,
            };
            if !matches {
                continue;
            }
            match self.handle_stop(&m.workflow_id).await {
                Response::Stopped {
                    workflow_id,
                    cleanup_confirmed,
                    ..
                } => {
                    stopped_ids.push(workflow_id);
                    all_confirmed &= cleanup_confirmed;
                }
                _ => {
                    all_confirmed = false;
                }
            }
        }
        Response::ScopeStopped {
            stopped_ids,
            all_confirmed,
        }
    }

    async fn handle_reconcile(
        &self,
        expected_ids: Vec<String>,
        include_all_manifests: bool,
    ) -> Response {
        let mut entries = Vec::with_capacity(expected_ids.len());
        for wf_id in expected_ids {
            if !valid_workflow_id(&wf_id) {
                continue;
            }
            let id_lock = self.lock_for(&wf_id);
            let _guard = id_lock.lock().await;
            entries.push(self.reconcile_one(&wf_id).await);
        }
        let mut all_manifests = Vec::new();
        if include_all_manifests && let Ok(manifests) = self.store.list_manifests() {
            for m in manifests {
                all_manifests.push(self.entry_for_manifest(&m).await);
            }
        }
        Response::Reconciled {
            entries,
            all_manifests,
        }
    }

    async fn reconcile_one(&self, workflow_id: &str) -> ReconcileEntry {
        if let Ok(Some(mut manifest)) = self.store.read_manifest(workflow_id) {
            if let Some(term) = manifest.terminal {
                return ReconcileEntry::Terminal(Box::new(term));
            }
            let state = query_unit_state(&manifest.unit_name)
                .await
                .unwrap_or(UnitState::Inactive);
            if state == UnitState::Active {
                let output_total_bytes = self
                    .store
                    .output_path(workflow_id)
                    .ok()
                    .and_then(|p| fs::metadata(p).ok())
                    .map_or(0, |m| m.len());
                return ReconcileEntry::Running {
                    workflow_id: manifest.workflow_id,
                    run_incarnation: manifest.run_incarnation,
                    session_id: manifest.session_id,
                    started_at_ms: manifest.started_at_ms,
                    output_total_bytes,
                };
            }
            let report = self.import_terminal_report(&mut manifest, state);
            let _ = self.store.write_manifest(&manifest);
            self.teardown_live_entry(workflow_id);
            return ReconcileEntry::Terminal(Box::new(report));
        }
        let _ = self
            .store
            .try_claim(workflow_id, ClaimKind::Tombstone, unix_ms());
        ReconcileEntry::NotFoundTombstoned {
            workflow_id: workflow_id.to_owned(),
        }
    }

    async fn entry_for_manifest(&self, manifest: &WorkflowManifestV1) -> ReconcileEntry {
        if let Some(term) = &manifest.terminal {
            return ReconcileEntry::Terminal(Box::new(term.clone()));
        }
        let state = query_unit_state(&manifest.unit_name)
            .await
            .unwrap_or(UnitState::Inactive);
        if state == UnitState::Active {
            let output_total_bytes = self
                .store
                .output_path(&manifest.workflow_id)
                .ok()
                .and_then(|p| fs::metadata(p).ok())
                .map_or(0, |m| m.len());
            ReconcileEntry::Running {
                workflow_id: manifest.workflow_id.clone(),
                run_incarnation: manifest.run_incarnation.clone(),
                session_id: manifest.session_id.clone(),
                started_at_ms: manifest.started_at_ms,
                output_total_bytes,
            }
        } else {
            let mut copy = manifest.clone();
            let report = self.import_terminal_report(&mut copy, state);
            let _ = self.store.write_manifest(&copy);
            ReconcileEntry::Terminal(Box::new(report))
        }
    }

    async fn handle_purge(&self, workflow_id: &str) -> Response {
        if !valid_workflow_id(workflow_id) {
            return refused("invalid_workflow_id", "workflow_id format is invalid");
        }
        let id_lock = self.lock_for(workflow_id);
        let _guard = id_lock.lock().await;
        if let Ok(Some(m)) = self.store.read_manifest(workflow_id)
            && m.terminal.is_none()
        {
            return refused("workflow_active", "cannot purge an active workflow");
        }
        self.teardown_live_entry(workflow_id);
        let _ = self.store.remove_artifacts(workflow_id);
        let _ = self
            .store
            .write_claim_overwrite(workflow_id, ClaimKind::Purged, unix_ms());
        Response::Purged {
            workflow_id: workflow_id.to_owned(),
        }
    }

    async fn handle_heartbeat_lease(
        &self,
        workflow_id: &str,
        run_incarnation: &str,
        lease_ttl_ms: u64,
    ) -> Response {
        if !valid_workflow_id(workflow_id) {
            return refused("invalid_workflow_id", "workflow_id format is invalid");
        }
        let Ok(Some(manifest)) = self.store.read_manifest(workflow_id) else {
            return refused("workflow_not_found", "workflow manifest not found");
        };
        if manifest.run_incarnation != run_incarnation || manifest.terminal.is_some() {
            return refused("workflow_incarnation_mismatch", "workflow is not running");
        }
        let ttl = if lease_ttl_ms == 0 {
            DEFAULT_LEASE_TTL_MS
        } else {
            lease_ttl_ms
        };
        if let Err(err) = self.store.write_lease_deadline(workflow_id, ttl) {
            return refused("lease_write_failed", &format!("{err:#}"));
        }
        Response::LeaseRenewed {
            workflow_id: workflow_id.to_owned(),
        }
    }

    fn teardown_live_entry(&self, workflow_id: &str) {
        let removed = self.live.lock().jobs.remove(workflow_id);
        if let Some(mut live) = removed {
            live.terminal_notify.notify_waiters();
            if let Some(b) = live.bridge.take() {
                b.stop();
            }
        }
        // Fail any orphaned pending RPC waiters for this workflow.
        let mut pending = self.pending_rpcs.lock();
        let keys: Vec<(String, String)> = pending
            .keys()
            .filter(|(wf, _)| wf == workflow_id)
            .cloned()
            .collect();
        for key in keys {
            if let Some(tx) = pending.remove(&key) {
                let _ = tx.send(RpcResponse::Error {
                    code: "workflow_stopped".to_owned(),
                    message: "workflow terminated".to_owned(),
                    denied: false,
                });
            }
        }
    }

    fn import_terminal_report(
        &self,
        manifest: &mut WorkflowManifestV1,
        unit_state: UnitState,
    ) -> TerminalReport {
        if let Some(existing) = manifest.terminal.clone() {
            return existing;
        }
        let parsed = self
            .store
            .result_path(&manifest.workflow_id)
            .ok()
            .and_then(|p| fs::read(p).ok())
            .and_then(|bytes| serde_json::from_slice::<RunnerResultV1>(&bytes).ok());

        let report = if let Some(res) = parsed {
            let (error_line, error_message, cleaned_tail) =
                extract_error_sentinel(&res.output_tail);
            let status = match res.status {
                BgTerminalStatus::Completed => TerminalStatus::Completed,
                BgTerminalStatus::Failed => TerminalStatus::Failed,
                BgTerminalStatus::Expired => TerminalStatus::Expired,
                BgTerminalStatus::Stopped => TerminalStatus::Stopped,
                BgTerminalStatus::Interrupted => TerminalStatus::Interrupted,
            };
            TerminalReport {
                workflow_id: manifest.workflow_id.clone(),
                run_incarnation: manifest.run_incarnation.clone(),
                session_id: manifest.session_id.clone(),
                status,
                exit_code: res.exit_code,
                error_line,
                error_message: error_message.or_else(|| res.reason.clone()),
                reason: res.reason,
                cleanup_confirmed: res.cleanup_confirmed && unit_state != UnitState::Active,
                output_tail: cleaned_tail,
                output_total_bytes: res.output_total_bytes,
                output_truncated: res.output_truncated,
                finished_at_ms: res.finished_at_ms,
            }
        } else {
            let (status, reason) = match unit_state {
                UnitState::FailedOom => (TerminalStatus::Failed, Some("oom_killed".to_owned())),
                _ => (
                    TerminalStatus::Interrupted,
                    Some("workflow unit exited without terminal result".to_owned()),
                ),
            };
            TerminalReport {
                workflow_id: manifest.workflow_id.clone(),
                run_incarnation: manifest.run_incarnation.clone(),
                session_id: manifest.session_id.clone(),
                status,
                exit_code: None,
                error_line: None,
                error_message: reason.clone(),
                reason,
                cleanup_confirmed: unit_state != UnitState::Active,
                output_tail: String::new(),
                output_total_bytes: 0,
                output_truncated: false,
                finished_at_ms: unix_ms(),
            }
        };
        manifest.terminal = Some(report.clone());
        report
    }
}

struct StartArgs {
    workflow_id: String,
    run_incarnation: String,
    session_id: String,
    account_id: String,
    workspace_root: String,
    source_path: Option<String>,
    cwd: Option<String>,
    script: Option<String>,
    script_path: Option<String>,
    args_json: String,
    description: String,
    workspaces: Vec<String>,
    conversation_id: String,
    step_index: i64,
    timeout_ms: u64,
    lease_ttl_ms: u64,
}

#[derive(Deserialize)]
struct ErrorSentinelPayload {
    error_line: Option<i32>,
    error_message: Option<String>,
}

pub(crate) fn extract_error_sentinel(output: &str) -> (Option<i32>, Option<String>, String) {
    let mut error_line = None;
    let mut error_message = None;
    let mut kept_lines = Vec::new();
    for line in output.lines() {
        if let Some(rest) = line.strip_prefix(ERROR_SENTINEL)
            && let Ok(parsed) = serde_json::from_str::<ErrorSentinelPayload>(rest.trim())
        {
            error_line = parsed.error_line;
            error_message = parsed.error_message;
            continue;
        }
        kept_lines.push(line);
    }
    (
        error_line,
        error_message,
        sanitize_str(&kept_lines.join("\n")),
    )
}

fn load_script_from_path(raw_path: &str, cwd: &Path) -> Result<String> {
    let candidate = Path::new(raw_path);
    let resolved = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        cwd.join(candidate)
    };
    let canonical = fs::canonicalize(&resolved)
        .with_context(|| format!("canonicalizing script_path {}", resolved.display()))?;
    let meta = fs::metadata(&canonical)?;
    ensure!(meta.is_file(), "script_path must point to a regular file");
    ensure!(
        usize::try_from(meta.len()).unwrap_or(usize::MAX) <= MAX_SCRIPT_PATH_FILE_BYTES,
        "script_path exceeds 512 KiB limit"
    );
    fs::read_to_string(&canonical)
        .with_context(|| format!("reading script_path {}", canonical.display()))
}

fn refused(code: &str, message: &str) -> Response {
    Response::Refused {
        code: code.to_owned(),
        message: sanitize_str(message),
    }
}
