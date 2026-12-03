//! Per-workflow Unix domain socket bridge (`/run/user/<uid>/cw/<wf_short>/s`)
//! with `SO_PEERCRED` + constant-time `rpc_token` authentication, safe `lstat`
//! rebind on restart, 2 MiB framing, and separate 16-slot control vs non-control
//! concurrency lanes.

use std::collections::HashMap;
use std::fs;
use std::os::unix::fs::{FileTypeExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context as _, Result, ensure};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::{Semaphore, mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::background_commands::storage::ensure_private_dir;
use crate::machine_protocol::MachineEvent;
use crate::machine_protocol::workflow::{MAX_RPC_FRAME_BYTES, RpcRequest, RpcResponse};

const MAX_INFLIGHT_CONTROL_RPCS: usize = 16;
const MAX_INFLIGHT_NON_CONTROL_RPCS: usize = 16;
const MAX_CONCURRENT_PEERS: usize = 16;
const MAX_BUFFERED_BRIDGE_BYTES: usize = 4 * 1024 * 1024;
const FRAME_IO_TIMEOUT: Duration = Duration::from_secs(15);
const CONTROL_RPC_WAIT_TIMEOUT: Duration = Duration::from_secs(60);
const AGENT_RPC_WAIT_TIMEOUT: Duration = Duration::from_secs(14_400);

pub type PendingRpcKey = (String, String, String);
pub type PendingRpcMap = Arc<Mutex<HashMap<PendingRpcKey, Vec<oneshot::Sender<RpcResponse>>>>>;

/// Fail all in-flight RPC waiters with a retryable disconnect error when the
/// Controller WebSocket reconnects or drops so Python retries idempotently.
pub fn fail_pending_rpcs_on_disconnect(pending_rpcs: &PendingRpcMap) {
    let drained: Vec<_> = {
        let mut map = pending_rpcs.lock();
        map.drain().collect()
    };
    for (_key, waiters) in drained {
        for tx in waiters {
            let _ = tx.send(RpcResponse::Error {
                code: "controller_disconnected".to_owned(),
                message: "Controller connection reset; retry idempotently".to_owned(),
                denied: false,
            });
        }
    }
}

/// Optional synchronous reply hook used by the readiness self-probe.
pub type ProbeReplyHook = Arc<dyn Fn(&RpcRequest) -> RpcResponse + Send + Sync>;

/// Handle for a running per-workflow AF_UNIX bridge listener.
pub struct WorkflowBridge {
    socket_path: PathBuf,
    task: JoinHandle<()>,
}

impl WorkflowBridge {
    /// Bind `/run/user/<uid>/cw/<wf_short>/s` safely (using `lstat` before
    /// unlinking any stale socket) and start serving authenticated RPCs.
    #[allow(clippy::too_many_arguments)]
    pub fn start(
        bridge_dir: &Path,
        socket_path: PathBuf,
        workflow_id: String,
        run_incarnation: String,
        rpc_token: String,
        expected_unit_name: String,
        pending_rpcs: PendingRpcMap,
        events_tx: Arc<Mutex<Option<mpsc::UnboundedSender<MachineEvent>>>>,
        probe_reply: Option<ProbeReplyHook>,
    ) -> Result<Self> {
        ensure_private_dir(bridge_dir)?;
        safe_remove_stale_socket(&socket_path)?;
        let listener = UnixListener::bind(&socket_path)
            .with_context(|| format!("binding workflow bridge {}", socket_path.display()))?;
        fs::set_permissions(&socket_path, fs::Permissions::from_mode(0o600))
            .with_context(|| format!("chmod 0600 {}", socket_path.display()))?;

        let ctx = Arc::new(BridgeCtx {
            workflow_id,
            run_incarnation,
            rpc_token,
            expected_unit_name,
            pending_rpcs,
            events_tx,
            probe_reply,
            peer_sem: Arc::new(Semaphore::new(MAX_CONCURRENT_PEERS)),
            mem_sem: Arc::new(Semaphore::new(MAX_BUFFERED_BRIDGE_BYTES)),
            control_sem: Arc::new(Semaphore::new(MAX_INFLIGHT_CONTROL_RPCS)),
            non_control_sem: Arc::new(Semaphore::new(MAX_INFLIGHT_NON_CONTROL_RPCS)),
        });
        let task = tokio::spawn(async move {
            accept_loop(listener, ctx).await;
        });
        Ok(Self { socket_path, task })
    }

    pub fn stop(self) {
        self.task.abort();
        let _ = safe_remove_stale_socket(&self.socket_path);
    }
}

struct BridgeCtx {
    workflow_id: String,
    run_incarnation: String,
    rpc_token: String,
    expected_unit_name: String,
    pending_rpcs: PendingRpcMap,
    events_tx: Arc<Mutex<Option<mpsc::UnboundedSender<MachineEvent>>>>,
    probe_reply: Option<ProbeReplyHook>,
    peer_sem: Arc<Semaphore>,
    mem_sem: Arc<Semaphore>,
    control_sem: Arc<Semaphore>,
    non_control_sem: Arc<Semaphore>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
#[allow(clippy::large_enum_variant)]
enum InboundFrame {
    Auth {
        workflow_id: String,
        run_incarnation: String,
        rpc_token: String,
    },
    Rpc {
        rpc_id: String,
        request: RpcRequest,
    },
}

#[derive(Debug, Serialize)]
struct AuthAck {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Debug, Serialize)]
struct OutboundReply<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    rpc_id: &'a str,
    response: &'a RpcResponse,
}

fn safe_remove_stale_socket(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            ensure!(
                meta.file_type().is_socket(),
                "refusing to unlink non-socket path {}",
                path.display()
            );
            fs::remove_file(path)
                .with_context(|| format!("unlinking stale socket {}", path.display()))?;
            Ok(())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err).with_context(|| format!("lstat {}", path.display())),
    }
}

fn ct_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn is_control_rpc(req: &RpcRequest) -> bool {
    req.is_control_lane()
}

async fn read_frame<R: tokio::io::AsyncRead + Unpin>(
    reader: &mut R,
    mem_sem: &Arc<Semaphore>,
    deadline_first_byte: Option<Duration>,
) -> Result<(Vec<u8>, tokio::sync::OwnedSemaphorePermit)> {
    let mut first = [0u8; 1];
    if let Some(d) = deadline_first_byte {
        tokio::time::timeout(d, reader.read_exact(&mut first))
            .await
            .context("timed out waiting for frame header")??;
    } else {
        reader.read_exact(&mut first).await?;
    }
    let mut rest = [0u8; 3];
    tokio::time::timeout(FRAME_IO_TIMEOUT, reader.read_exact(&mut rest))
        .await
        .context("timed out reading frame length")??;
    let len_buf = [first[0], rest[0], rest[1], rest[2]];
    let len = u32::from_be_bytes(len_buf) as usize;
    ensure!(
        len > 0 && len <= MAX_RPC_FRAME_BYTES,
        "invalid workflow bridge frame length {len}"
    );
    let mem_permit = tokio::time::timeout(
        FRAME_IO_TIMEOUT,
        Arc::clone(mem_sem).acquire_many_owned(u32::try_from(len)?),
    )
    .await
    .context("timed out waiting for bridge memory budget")?
    .context("bridge memory semaphore closed")?;
    let mut body = vec![0u8; len];
    tokio::time::timeout(FRAME_IO_TIMEOUT, reader.read_exact(&mut body))
        .await
        .context("timed out reading frame body")??;
    Ok((body, mem_permit))
}

async fn write_frame<W: tokio::io::AsyncWrite + Unpin>(
    writer: &mut W,
    value: &impl Serialize,
) -> Result<()> {
    let payload = serde_json::to_vec(value)?;
    ensure!(
        payload.len() <= MAX_RPC_FRAME_BYTES,
        "outbound workflow bridge frame exceeds 2 MiB"
    );
    let len = u32::try_from(payload.len())?;
    tokio::time::timeout(FRAME_IO_TIMEOUT, async {
        writer.write_all(&len.to_be_bytes()).await?;
        writer.write_all(&payload).await?;
        writer.flush().await
    })
    .await
    .context("timed out writing workflow bridge frame")??;
    Ok(())
}

async fn accept_loop(listener: UnixListener, ctx: Arc<BridgeCtx>) {
    loop {
        let Ok(peer_permit) = Arc::clone(&ctx.peer_sem).acquire_owned().await else {
            break;
        };
        let Ok((stream, _)) = listener.accept().await else {
            break;
        };
        let conn_ctx = Arc::clone(&ctx);
        tokio::spawn(async move {
            let _peer_permit = peer_permit;
            let _ = handle_connection(stream, conn_ctx).await;
        });
    }
}

#[cfg(target_os = "linux")]
fn verify_peer_credentials(stream: &UnixStream, expected_unit_name: &str) -> Result<()> {
    let own_uid = rustix::process::getuid().as_raw();
    let cred = stream.peer_cred().context("reading SO_PEERCRED")?;
    ensure!(
        cred.uid() == own_uid,
        "workflow bridge peer uid {} != own uid {}",
        cred.uid(),
        own_uid
    );
    if !expected_unit_name.is_empty() {
        let pid = cred.pid().context("missing SO_PEERCRED pid")?;
        let cgroup_path = format!("/proc/{pid}/cgroup");
        let cgroup =
            fs::read_to_string(&cgroup_path).with_context(|| format!("reading {cgroup_path}"))?;
        ensure!(
            cgroup.contains(expected_unit_name),
            "workflow bridge peer pid {pid} is not in expected unit cgroup {expected_unit_name}"
        );
    }
    Ok(())
}

async fn handle_connection(stream: UnixStream, ctx: Arc<BridgeCtx>) -> Result<()> {
    #[cfg(target_os = "linux")]
    verify_peer_credentials(&stream, &ctx.expected_unit_name)?;

    let (mut reader, writer) = stream.into_split();
    let writer = Arc::new(tokio::sync::Mutex::new(writer));

    let (auth_bytes, auth_mem) =
        read_frame(&mut reader, &ctx.mem_sem, Some(Duration::from_secs(5))).await?;
    let auth: InboundFrame =
        serde_json::from_slice(&auth_bytes).context("parsing workflow bridge auth frame")?;
    drop(auth_bytes);
    drop(auth_mem);

    let authed = match auth {
        InboundFrame::Auth {
            workflow_id,
            run_incarnation,
            rpc_token,
        } => {
            workflow_id == ctx.workflow_id
                && run_incarnation == ctx.run_incarnation
                && ct_eq(&rpc_token, &ctx.rpc_token)
        }
        InboundFrame::Rpc { .. } => false,
    };
    {
        let mut w = writer.lock().await;
        if !authed {
            let _ = write_frame(
                &mut *w,
                &AuthAck {
                    ok: false,
                    error: Some("unauthorized".to_owned()),
                },
            )
            .await;
            return Ok(());
        }
        write_frame(
            &mut *w,
            &AuthAck {
                ok: true,
                error: None,
            },
        )
        .await?;
    }

    loop {
        let (body, body_mem) = match read_frame(&mut reader, &ctx.mem_sem, None).await {
            Ok(v) => v,
            Err(_) => break,
        };
        let frame: InboundFrame = match serde_json::from_slice(&body) {
            Ok(f) => f,
            Err(_) => break,
        };
        drop(body);
        drop(body_mem);
        let InboundFrame::Rpc { rpc_id, request } = frame else {
            continue;
        };
        if rpc_id.is_empty() || rpc_id.len() > 128 {
            continue;
        }
        let sem = if is_control_rpc(&request) {
            Arc::clone(&ctx.control_sem)
        } else {
            Arc::clone(&ctx.non_control_sem)
        };
        let permit = match sem.try_acquire_owned() {
            Ok(p) => p,
            Err(_) => {
                let reply = RpcResponse::Error {
                    code: "bridge_inflight_limit".to_owned(),
                    message: "too many concurrent in-flight workflow RPCs".to_owned(),
                    denied: false,
                };
                let mut w = writer.lock().await;
                let _ = write_frame(
                    &mut *w,
                    &OutboundReply {
                        kind: "reply",
                        rpc_id: &rpc_id,
                        response: &reply,
                    },
                )
                .await;
                continue;
            }
        };
        let call_ctx = Arc::clone(&ctx);
        let call_writer = Arc::clone(&writer);
        tokio::spawn(async move {
            let _permit = permit;
            let response = dispatch_one_rpc(&call_ctx, &rpc_id, request).await;
            let mut w = call_writer.lock().await;
            let _ = write_frame(
                &mut *w,
                &OutboundReply {
                    kind: "reply",
                    rpc_id: &rpc_id,
                    response: &response,
                },
            )
            .await;
        });
    }
    Ok(())
}

async fn dispatch_one_rpc(ctx: &BridgeCtx, rpc_id: &str, request: RpcRequest) -> RpcResponse {
    if let Some(probe_fn) = &ctx.probe_reply {
        return probe_fn(&request);
    }
    let wait_timeout = match &request {
        RpcRequest::AgentRun { .. } | RpcRequest::AgentTurn { .. } => AGENT_RPC_WAIT_TIMEOUT,
        _ => CONTROL_RPC_WAIT_TIMEOUT,
    };
    let key = (
        ctx.workflow_id.clone(),
        ctx.run_incarnation.clone(),
        rpc_id.to_owned(),
    );
    let (tx, rx) = oneshot::channel();
    let already_in_flight = {
        let mut map = ctx.pending_rpcs.lock();
        if let Some(waiters) = map.get_mut(&key) {
            waiters.push(tx);
            true
        } else {
            map.insert(key.clone(), vec![tx]);
            false
        }
    };

    if !already_in_flight {
        let sent = {
            let guard = ctx.events_tx.lock();
            if let Some(events) = guard.as_ref() {
                events
                    .send(MachineEvent::WorkflowRpc {
                        workflow_id: ctx.workflow_id.clone(),
                        run_incarnation: ctx.run_incarnation.clone(),
                        rpc_id: rpc_id.to_owned(),
                        request: Box::new(request),
                    })
                    .is_ok()
            } else {
                false
            }
        };
        if !sent {
            let waiters = ctx.pending_rpcs.lock().remove(&key).unwrap_or_default();
            let err_resp = RpcResponse::Error {
                code: "controller_disconnected".to_owned(),
                message: "Controller connection is temporarily unavailable".to_owned(),
                denied: false,
            };
            for w in waiters {
                let _ = w.send(err_resp.clone());
            }
            return err_resp;
        }
    }

    match tokio::time::timeout(wait_timeout, rx).await {
        Ok(Ok(resp)) => resp,
        Ok(Err(_)) => RpcResponse::Error {
            code: "controller_disconnected".to_owned(),
            message: "workflow RPC waiter interrupted; retry idempotently".to_owned(),
            denied: false,
        },
        Err(_) => {
            ctx.pending_rpcs.lock().remove(&key);
            RpcResponse::Error {
                code: "rpc_timeout".to_owned(),
                message: "workflow RPC timed out waiting for Controller reply".to_owned(),
                denied: false,
            }
        }
    }
}
