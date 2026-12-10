use super::*;
use crate::machine_protocol::{MachineCommand, MachineEvent, MachineFrame};
use fixtures::{JOURNAL, MACHINE, SERVICE};
use futures::{SinkExt as _, StreamExt as _};
use std::os::unix::{
    fs::{OpenOptionsExt as _, PermissionsExt as _},
    process::CommandExt as _,
};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncReadExt as _;
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::{
    WebSocketStream,
    tungstenite::{Message, protocol::WebSocketConfig},
};

const DEADLINE: Duration = Duration::from_secs(12);
const LOG_BYTES: usize = 128 * 1024;

mod admission;
mod code_connected;
mod connected;
mod diagnostics;
mod installation;
mod installation_connected;
mod machine_installation;
mod product_sync;
mod startup;
pub(super) use admission::run as writer_admission;
pub(super) use connected::run as connected_pair;
pub(super) use installation::run as installation_reader;
pub(super) use installation_connected::run as installation_connected;
pub(super) use machine_installation::run as machine_installation_reader;
pub(super) use startup::run as background_startup;

pub(super) fn private_write(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write as _;
    std::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(path)?
        .write_all(bytes)?;
    Ok(())
}

fn database(root: &Path) -> String {
    format!(
        "sqlite://{}?mode=rwc",
        root.join("controller/store.sqlite3").display()
    )
}

fn row(fixture: &Fixture) -> Option<(String, String)> {
    fixture.document.as_ref().map(|document| {
        (
            document.clone(),
            if fixture.case == Case::ChecksumCorrupt {
                sha256(b"wrong checksum")
            } else {
                sha256(document.as_bytes())
            },
        )
    })
}

pub(super) async fn seed(root: &Path, fixture: &Fixture, ssh_keygen: &Path) -> Result<()> {
    for dir in [
        "controller",
        "machine/plugin-operations",
        "workspace",
        "tmp",
        "tools",
    ] {
        let dir = root.join(dir);
        std::fs::create_dir_all(&dir)?;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
    }
    std::os::unix::fs::symlink(ssh_keygen, root.join("tools/ssh-keygen"))?;
    private_write(&root.join("controller/service-id"), SERVICE.as_bytes())?;
    if let Some(bytes) = &fixture.machine {
        private_write(&root.join("machine").join(JOURNAL), bytes)?;
    }
    let store =
        crate::store::Store::connect(&database(root), root.join("controller/artifacts")).await?;
    store.migrate().await?;
    let pool = sqlx::SqlitePool::connect(&database(root)).await?;
    if let Some((document, checksum)) = row(fixture) {
        sqlx::query("INSERT INTO telemetry_binding_journal (slot, document, document_sha256) VALUES ('telemetry', $1, $2)")
            .bind(document).bind(checksum).execute(&pool).await?;
    }
    pool.close().await;
    Ok(())
}

fn unchanged(root: &Path, fixture: &Fixture) -> Result<()> {
    use rusqlite::OptionalExtension as _;
    let db = rusqlite::Connection::open_with_flags(
        root.join("controller/store.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    let retained: Option<(String, String)> = db.query_row("SELECT document, document_sha256 FROM telemetry_binding_journal WHERE slot='telemetry'", [], |row| Ok((row.get(0)?, row.get(1)?))).optional()?;
    ensure!(retained == row(fixture), "Service journal changed");
    let path = root.join("machine").join(JOURNAL);
    match &fixture.machine {
        Some(bytes) => ensure!(std::fs::read(path)? == *bytes, "Machine journal changed"),
        None => ensure!(
            matches!(path.symlink_metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound),
            "absent Machine journal created"
        ),
    }
    // The populated telemetry fixtures never contain committed Session
    // journals. Writer-capable release provenance must not permit creating them.
    for journal in [
        "machine/session-deletions/deletions.json",
        "machine/session-incarnations/incarnations.json",
    ] {
        ensure!(
            matches!(root.join(journal).symlink_metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound),
            "absent Machine Session journal created"
        );
    }
    Ok(())
}

fn command(executable: &Path, root: &Path) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(executable);
    command
        .env_clear()
        .env("PATH", root.join("tools"))
        .env("LANG", "C.UTF-8")
        .env("RUST_LOG", "info")
        .env("TMPDIR", root.join("tmp"))
        .env("HOME", root)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    command.as_std_mut().process_group(0);
    command
}

struct Running {
    child: tokio::process::Child,
    pid: rustix::process::Pid,
    logs: Arc<parking_lot::Mutex<Vec<u8>>>,
    drain: tokio::task::JoinHandle<()>,
    finished: bool,
}

impl Running {
    async fn terminate(&mut self) -> Result<(), Failure> {
        rustix::process::kill_process_group(self.pid, rustix::process::Signal::TERM)
            .map_err(|_| Failure::Cleanup)?;
        let status = tokio::time::timeout(Duration::from_secs(6), self.child.wait())
            .await
            .map_err(|_| Failure::Cleanup)?
            .map_err(|_| Failure::Cleanup)?;
        if !status.success() {
            return Err(Failure::Cleanup);
        }
        self.finish().await
    }

    fn spawn(command: &mut tokio::process::Command) -> Result<Self, Failure> {
        let mut child = command.spawn().map_err(|_| Failure::Spawn)?;
        let pid = rustix::process::Pid::from_raw(
            i32::try_from(child.id().ok_or(Failure::Spawn)?).map_err(|_| Failure::Spawn)?,
        )
        .ok_or(Failure::Spawn)?;
        let mut stderr = child.stderr.take().ok_or(Failure::Spawn)?;
        let logs = Arc::new(parking_lot::Mutex::new(Vec::new()));
        let captured = logs.clone();
        let drain = tokio::spawn(async move {
            let mut buffer = [0; 4096];
            while let Ok(count) = stderr.read(&mut buffer).await {
                if count == 0 {
                    break;
                }
                let mut logs = captured.lock();
                let remaining = LOG_BYTES.saturating_sub(logs.len());
                logs.extend_from_slice(&buffer[..count.min(remaining)]);
            }
        });
        Ok(Self {
            child,
            pid,
            logs,
            drain,
            finished: false,
        })
    }
    fn log_contains(&self, text: &str) -> bool {
        String::from_utf8_lossy(&self.logs.lock()).contains(text)
    }
    fn kill_group(&self) -> Result<(), Failure> {
        match rustix::process::kill_process_group(self.pid, rustix::process::Signal::KILL) {
            Ok(()) | Err(rustix::io::Errno::SRCH) => Ok(()),
            Err(_) => Err(Failure::Cleanup),
        }
    }
    async fn finish(&mut self) -> Result<(), Failure> {
        self.finish_with_reaper(false).await
    }
    /// Only the private PID-namespace harness opts in, after making its test
    /// process a subreaper. Reap this group's adopted children, never another
    /// concurrently managed process's leader.
    async fn finish_with_reaper(&mut self, reap: bool) -> Result<(), Failure> {
        self.kill_group()?;
        tokio::time::timeout(Duration::from_secs(3), self.child.wait())
            .await
            .map_err(|_| Failure::Cleanup)?
            .map_err(|_| Failure::Cleanup)?;
        tokio::time::timeout(Duration::from_secs(3), &mut self.drain)
            .await
            .map_err(|_| Failure::Cleanup)?
            .map_err(|_| Failure::Cleanup)?;
        if reap {
            tokio::time::timeout(Duration::from_secs(3), async {
                loop {
                    match rustix::process::waitpgid(self.pid, rustix::process::WaitOptions::NOHANG)
                    {
                        Ok(Some(_)) => continue,
                        Ok(None) | Err(rustix::io::Errno::CHILD) => {}
                        Err(_) => return Err(Failure::Cleanup),
                    }
                    if rustix::process::test_kill_process_group(self.pid)
                        == Err(rustix::io::Errno::SRCH)
                    {
                        return Ok(());
                    }
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            })
            .await
            .map_err(|_| Failure::Cleanup)??;
        }
        if rustix::process::test_kill_process_group(self.pid) != Err(rustix::io::Errno::SRCH) {
            return Err(Failure::Cleanup);
        }
        self.finished = true;
        Ok(())
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        if !self.finished {
            let _ = self.kill_group();
        }
        self.drain.abort();
    }
}

pub(super) async fn run(
    artifact: &Artifact,
    fixture: &Fixture,
    root: &Path,
    stderr: &mut Option<String>,
) -> Result<Option<u16>, Failure> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| Failure::Setup)?;
    let address = listener.local_addr().map_err(|_| Failure::Setup)?;
    let mut command = configured_command(artifact, root, address);
    let listener = if artifact.lane == Lane::Controller {
        drop(listener);
        None
    } else {
        Some(listener)
    };
    let mut running = Running::spawn(&mut command)?;
    let result = tokio::time::timeout(DEADLINE, async {
        if fixture.case.corrupt() {
            // A flag error, unrelated crash or timeout is NOT a corrupt-reader pass.
            rejected_startup(&mut running, corruption_marker(artifact.lane, fixture.case)).await?;
            return Ok(None);
        }
        match listener {
            Some(listener) => {
                let protocol = machine(&mut running, listener, fixture, root).await?;
                if artifact.writer_host()
                    && (!writer_ready(&running, "Session deletion journal reader ready")
                        || (artifact.incarnation_writer()
                            && !writer_ready(&running, "Session incarnation namespace ready")))
                {
                    return Err(Failure::MissingReaderFence);
                }
                Ok(Some(protocol))
            }
            None => controller(&mut running, address, fixture)
                .await
                .map(|()| None),
        }
    })
    .await
    .unwrap_or(Err(Failure::Timeout));
    let cleanup = running.finish().await;
    let retained = unchanged(root, fixture).map_err(|_| Failure::EvidenceChanged);
    let result = cleanup.and(retained).and(result);
    if result.is_err() {
        *stderr = Some(diagnostics::redact(&running.logs.lock()));
    }
    result
}

fn writer_ready(running: &Running, marker: &str) -> bool {
    String::from_utf8_lossy(&running.logs.lock())
        .lines()
        .any(|line| line.contains(marker) && line.contains("writer_enabled=true"))
}

#[test]
fn controller_probes_use_only_fixture_public_origin() {
    let root = tempfile::tempdir().unwrap();
    for role in [Role::Active, Role::Rollback, Role::Cold, Role::Supplied] {
        let artifact = Artifact::test_artifact(Lane::Controller, role, false);
        let command = configured_command(&artifact, root.path(), "127.0.0.1:1".parse().unwrap());
        let env: std::collections::BTreeMap<_, _> = command.as_std().get_envs().collect();
        assert_eq!(
            env.get(std::ffi::OsStr::new("MATRIX_PUBLIC_ORIGIN"))
                .unwrap()
                .unwrap(),
            "https://reader-fixture.invalid"
        );
        assert!(!env.contains_key(std::ffi::OsStr::new("COWBOY_PUBLIC_ORIGIN")));
    }
}

async fn rejected_startup(running: &mut Running, marker: &str) -> Result<(), Failure> {
    let status = running
        .child
        .wait()
        .await
        .map_err(|_| Failure::ExitedBeforeReady)?;
    tokio::time::sleep(Duration::from_millis(20)).await;
    if status.code().is_none_or(|code| code == 0) || !running.log_contains(marker) {
        return Err(Failure::UnexpectedReadiness);
    }
    Ok(())
}

fn configured_command(
    artifact: &Artifact,
    root: &Path,
    address: std::net::SocketAddr,
) -> tokio::process::Command {
    let mut command = command(&artifact.executable, root);
    match artifact.lane {
        Lane::Controller => {
            command
                .env("MATRIX_PUBLIC_ORIGIN", "https://reader-fixture.invalid")
                .arg("serve")
                .arg("--bind")
                .arg(address.to_string())
                .arg("--data-dir")
                .arg(root.join("controller"))
                .arg("--database-url")
                .arg(database(root))
                .arg("--workspace-root")
                .arg(root.join("workspace"))
                .arg("--web-root")
                .arg(root.join("no-web"))
                .arg("--telemetry-dir")
                .arg(root.join("controller/telemetry"));
        }
        Lane::Machine => {
            command
                .arg("--controller-url")
                .arg(format!("http://{address}"))
                .arg("--service-id")
                .arg(SERVICE)
                .arg("--machine-id")
                .arg(MACHINE)
                .arg("--display-name")
                .arg("Isolated telemetry reader")
                .arg("--state-dir")
                .arg(root.join("machine"))
                .arg("--socket")
                .arg(root.join("broker.sock"))
                .arg("--spawn-mode")
                .arg("direct")
                // Any unexpected worker dispatch must fail, not start an agent.
                .arg("--worker-command")
                .arg(root.join("no-worker"))
                .arg("--provider-usage-socket")
                .arg(root.join("usage.sock"))
                .arg("--workspace-config")
                .arg(root.join("no-workspace-config"))
                .arg("--workspace")
                .arg(format!("fixture={}", root.join("workspace").display()));
        }
    }
    command
}

fn corruption_marker(lane: Lane, case: Case) -> &'static str {
    match (lane, case) {
        (Lane::Controller, Case::ChecksumCorrupt) => "invalid Service binding checksum or capacity",
        (Lane::Controller, Case::AuditCorrupt) => "invalid binding resolution audit",
        (Lane::Machine, Case::ChecksumCorrupt) => "telemetry binding evidence integrity failure",
        (Lane::Machine, Case::AuditCorrupt) => "invalid Machine binding recovery audit",
        _ => unreachable!("not a corrupt case"),
    }
}

async fn controller(
    running: &mut Running,
    address: std::net::SocketAddr,
    fixture: &Fixture,
) -> Result<(), Failure> {
    controller_admission(running, address, fixture, false).await
}

async fn controller_admission(
    running: &mut Running,
    address: std::net::SocketAddr,
    fixture: &Fixture,
    admitted: bool,
) -> Result<(), Failure> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(250))
        .build()
        .map_err(|_| Failure::Setup)?;
    loop {
        if running
            .child
            .try_wait()
            .map_err(|_| Failure::ExitedBeforeReady)?
            .is_some()
        {
            return Err(Failure::ExitedBeforeReady);
        }
        if client
            .get(format!("http://{address}/healthz"))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
        {
            let managed = if fixture.document.is_some() {
                "managed_namespace=true"
            } else {
                "managed_namespace=false"
            };
            return if running.log_contains("Service telemetry binding reader recovered")
                && running.log_contains(if admitted {
                    "admission_enabled=true"
                } else {
                    "admission_enabled=false"
                })
                && running.log_contains(managed)
            {
                Ok(())
            } else {
                Err(Failure::MissingReaderFence)
            };
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

type Socket = WebSocketStream<TcpStream>;

async fn send(socket: &mut Socket, frame: MachineFrame) -> Result<(), Failure> {
    let json = serde_json::to_string(&frame).map_err(|_| Failure::WrongProtocol)?;
    socket
        .send(Message::Text(json.into()))
        .await
        .map_err(|_| Failure::FrameSend)
}

async fn receive(socket: &mut Socket) -> Result<MachineFrame, Failure> {
    loop {
        match socket.next().await {
            Some(Ok(Message::Text(text))) => {
                return serde_json::from_str(&text).map_err(|_| Failure::FrameDecode);
            }
            Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
            Some(Ok(Message::Binary(_) | Message::Frame(_))) => return Err(Failure::FrameDecode),
            _ => return Err(Failure::ConnectionClosed),
        }
    }
}

async fn connect_machine(
    running: &mut Running,
    listener: TcpListener,
    root: &Path,
) -> Result<(Socket, u16), Failure> {
    connect_machine_at(running, listener, root, 17).await
}

async fn connect_machine_at(
    running: &mut Running,
    listener: TcpListener,
    root: &Path,
    floor: u16,
) -> Result<(Socket, u16), Failure> {
    let stream = tokio::select! {
        connection = listener.accept() => connection.map_err(|_| Failure::WrongProtocol)?.0,
        _ = running.child.wait() => return Err(Failure::ExitedBeforeReady),
    };
    let config = WebSocketConfig::default()
        .max_message_size(Some(256 * 1024))
        .max_frame_size(Some(256 * 1024));
    let mut socket = tokio_tungstenite::accept_async_with_config(stream, Some(config))
        .await
        .map_err(|_| Failure::SocketUpgrade)?;
    let expires = chrono::Utc::now().timestamp_millis() + 30_000;
    send(
        &mut socket,
        MachineFrame::Challenge {
            challenge_id: "isolated-reader-challenge".into(),
            nonce: "isolated-reader-nonce".into(),
            expires_at_ms: expires,
            proof_version: 3,
        },
    )
    .await?;
    let MachineFrame::Hello { hello } = receive(&mut socket).await? else {
        return Err(Failure::UnexpectedHandshake);
    };
    if hello.machine_id != MACHINE
        || hello.min_protocol > floor
        || hello.max_protocol < floor
        || !hello.plugins.is_empty()
    {
        return Err(Failure::WrongProtocol);
    }
    let protocol = if floor >= 19 {
        floor
    } else if hello.max_protocol >= 18 {
        18
    } else {
        17
    };
    let public = std::fs::read_to_string(root.join("machine/identity_ed25519.pub"))
        .map_err(|_| Failure::ChallengeSignature)?;
    let proof = crate::machine_protocol::challenge_proof_v3(
        "isolated-reader-challenge",
        "isolated-reader-nonce",
        expires,
        &hello,
    );
    if hello.challenge_id.as_deref() != Some("isolated-reader-challenge")
        || !crate::machine_auth::verify(
            &public,
            &proof,
            hello
                .challenge_signature
                .as_deref()
                .ok_or(Failure::ChallengeSignature)?,
        )
        .map_err(|_| Failure::ChallengeSignature)?
    {
        return Err(Failure::ChallengeSignature);
    }
    // Unlike production's systemd socket activation, direct-mode listener
    // creation is asynchronous. A stale path from read one is insufficient;
    // require THIS child to announce its bound broker before welcoming it.
    while !running.log_contains("cowboy Machine broker listening") {
        if running
            .child
            .try_wait()
            .map_err(|_| Failure::ExitedBeforeReady)?
            .is_some()
        {
            return Err(Failure::ExitedBeforeReady);
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    send(
        &mut socket,
        MachineFrame::Welcome {
            protocol,
            controller_epoch: 1,
            heartbeat_interval_ms: 1000,
            desired_components: Vec::new(),
        },
    )
    .await?;
    Ok((socket, protocol))
}

async fn machine(
    running: &mut Running,
    listener: TcpListener,
    fixture: &Fixture,
    root: &Path,
) -> Result<u16, Failure> {
    let (mut socket, protocol) = connect_machine(running, listener, root).await?;
    observe_machine(&mut socket, protocol, fixture).await?;
    Ok(protocol)
}

async fn observe_machine(
    socket: &mut Socket,
    protocol: u16,
    fixture: &Fixture,
) -> Result<(), Failure> {
    send(
        socket,
        MachineFrame::Command {
            command: MachineCommand::QueryTelemetryBinding {
                request_id: "binding-read-only".into(),
                step: Box::new(fixture.step.clone()),
            },
        },
    )
    .await?;
    loop {
        match receive(socket).await? {
            MachineFrame::Event {
                event:
                    MachineEvent::TelemetryBindingObservation {
                        request_id,
                        observation,
                    },
            } => {
                if request_id != "binding-read-only" || *observation != fixture.binding {
                    return Err(Failure::WrongObservation);
                }
                break;
            }
            MachineFrame::Heartbeat { .. }
            | MachineFrame::Event {
                event: MachineEvent::Inventory { .. },
            } => {}
            MachineFrame::Event {
                event: MachineEvent::PluginInventory { plugins, .. },
            } if plugins.is_empty() => {}
            _ => return Err(Failure::WrongObservation),
        }
    }
    send(
        socket,
        MachineFrame::Command {
            command: MachineCommand::QueryTelemetryRecovery {
                request_id: "recovery-read-only".into(),
                recovery: Box::new(fixture.recovery.clone()),
            },
        },
    )
    .await?;
    loop {
        match receive(socket).await? {
            MachineFrame::Event {
                event:
                    MachineEvent::TelemetryRecoveryObservation {
                        request_id,
                        observation,
                    },
            } => {
                if request_id != "recovery-read-only" || *observation != fixture.audit {
                    return Err(Failure::WrongObservation);
                }
                break;
            }
            MachineFrame::Heartbeat { .. }
            | MachineFrame::Event {
                event: MachineEvent::Inventory { .. },
            } => {}
            MachineFrame::Event {
                event: MachineEvent::PluginInventory { plugins, .. },
            } if plugins.is_empty() => {}
            _ => return Err(Failure::WrongObservation),
        }
    }
    if protocol >= 18 {
        discover_audit(socket, fixture).await?;
    }
    Ok(())
}

async fn discover_audit(socket: &mut Socket, fixture: &Fixture) -> Result<(), Failure> {
    use crate::machine_protocol::telemetry_recovery::RecoveryObservation;
    use crate::machine_protocol::telemetry_recovery_audit::{
        RecoveryAuditObservation, RecoveryAuditQuery, RecoveryAuditSnapshot,
    };
    let query = RecoveryAuditQuery {
        schema: 1,
        step: fixture.step.clone(),
    };
    let RecoveryObservation::Observed { snapshot } = &fixture.audit else {
        return Err(Failure::Setup);
    };
    let expected = RecoveryAuditObservation::Observed {
        snapshot: Box::new(RecoveryAuditSnapshot {
            query_digest: query.digest().map_err(|_| Failure::Setup)?,
            receipt: snapshot.receipt.clone(),
            binding: snapshot.binding.clone(),
        }),
    };
    send(
        socket,
        MachineFrame::Command {
            command: MachineCommand::QueryTelemetryRecoveryAudit {
                request_id: "audit-discovery-read-only".into(),
                query: Box::new(query),
            },
        },
    )
    .await?;
    loop {
        match receive(socket).await? {
            MachineFrame::Event {
                event:
                    MachineEvent::TelemetryRecoveryAuditObservation {
                        request_id,
                        observation,
                    },
            } if request_id == "audit-discovery-read-only" && *observation == expected => {
                return Ok(());
            }
            MachineFrame::Heartbeat { .. }
            | MachineFrame::Event {
                event: MachineEvent::Inventory { .. },
            } => {}
            MachineFrame::Event {
                event: MachineEvent::PluginInventory { plugins, .. },
            } if plugins.is_empty() => {}
            _ => return Err(Failure::WrongObservation),
        }
    }
}

#[test]
fn child_environment_is_closed_and_cannot_inherit_auth_or_host_paths() {
    let root = Path::new("/tmp/isolated-fixture");
    let command = command(Path::new("/nix/store/example/bin/cowboy"), root);
    let env: std::collections::BTreeMap<_, _> = command
        .as_std()
        .get_envs()
        .map(|(k, v)| (k.to_str().unwrap(), v.unwrap().to_str().unwrap()))
        .collect();
    assert_eq!(
        env.keys().copied().collect::<Vec<_>>(),
        ["HOME", "LANG", "PATH", "RUST_LOG", "TMPDIR"]
    );
    assert_eq!(env["HOME"], "/tmp/isolated-fixture");
    assert_eq!(env["PATH"], "/tmp/isolated-fixture/tools");
    assert_eq!(command.as_std().get_current_dir(), Some(root));
}

const CHILD_TEST: &str = "server::telemetry_binding::resolution::tests::reader_conformance::probe::hanging_child_fixture";

#[test]
#[ignore = "private child of timeout_and_cleanup_reap_only_the_owned_process_group"]
fn hanging_child_fixture() {
    // This is launched through the exact same closed Command builder. Check
    // the ACTUAL environment, not only get_envs()'s explicit overrides.
    let mut names: Vec<_> = std::env::vars_os().map(|(name, _)| name).collect();
    names.sort();
    assert_eq!(
        names,
        ["HOME", "LANG", "PATH", "RUST_LOG", "TMPDIR"].map(std::ffi::OsString::from)
    );
    private_write(
        &std::env::current_dir().unwrap().join("child-ready"),
        b"ready",
    )
    .unwrap();
    loop {
        std::thread::park();
    }
}

#[tokio::test]
async fn timeout_and_cleanup_reap_only_the_owned_process_group() -> Result<()> {
    let root = tempfile::tempdir()?;
    let mut cmd = command(&std::env::current_exe()?, root.path());
    cmd.args(["--ignored", "--exact", CHILD_TEST]);
    let mut child = Running::spawn(&mut cmd).unwrap();
    let ready = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if root.path().join("child-ready").exists() {
                break;
            }
            assert!(
                child.child.try_wait().unwrap().is_none(),
                "closed environment fixture failed"
            );
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    assert!(ready.is_ok());
    assert!(
        tokio::time::timeout(Duration::from_millis(20), child.child.wait())
            .await
            .is_err()
    );
    child.finish().await.unwrap();
    assert_eq!(
        rustix::process::test_kill_process_group(child.pid),
        Err(rustix::io::Errno::SRCH)
    );
    Ok(())
}

#[tokio::test]
async fn evidence_checker_detects_service_tampering_and_machine_namespace_creation() -> Result<()> {
    let fixture = Fixture::all()
        .await?
        .into_iter()
        .find(|fixture| fixture.case == Case::Absent)
        .unwrap();
    let keygen = manifest::ssh_keygen()?;
    for site in [Lane::Controller, Lane::Machine] {
        let root = tempfile::tempdir()?;
        seed(root.path(), &fixture, &keygen.path).await?;
        unchanged(root.path(), &fixture)?;
        match site {
            Lane::Controller => {
                let db = rusqlite::Connection::open(root.path().join("controller/store.sqlite3"))?;
                db.execute("INSERT INTO telemetry_binding_journal (slot, document, document_sha256) VALUES ('telemetry', '{}', ?1)", [sha256(b"wrong checksum")])?;
            }
            Lane::Machine => private_write(&root.path().join("machine").join(JOURNAL), b"{}")?,
        }
        assert!(unchanged(root.path(), &fixture).is_err());
    }
    Ok(())
}

#[tokio::test]
async fn populated_fixtures_reject_session_journal_creation() -> Result<()> {
    let keygen = manifest::ssh_keygen()?;
    for fixture in Fixture::all().await? {
        let root = tempfile::tempdir()?;
        seed(root.path(), &fixture, &keygen.path).await?;
        unchanged(root.path(), &fixture)?;
        for path in [
            "machine/session-deletions/deletions.json",
            "machine/session-incarnations/incarnations.json",
        ] {
            let journal = root.path().join(path);
            std::fs::create_dir_all(journal.parent().unwrap())?;
            private_write(&journal, b"{}")?;
            assert!(unchanged(root.path(), &fixture).is_err());
            std::fs::remove_file(journal)?;
            unchanged(root.path(), &fixture)?;
        }
    }
    Ok(())
}
