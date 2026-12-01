//! Contained read-program execution: prefers `blitz-sandbox` (`workerd` +
//! `esbuild` + `blitz-supervisor` with seccomp-BPF, delegated cgroup v2, and
//! denied-egress self-checks) when any Blitz tool is configured, failing closed
//! on incomplete/broken Blitz configuration or startup probe failure, and
//! falling back to Bubblewrap + Bun + `prlimit` only when Blitz tools are
//! completely unconfigured.

use std::path::PathBuf;
use std::sync::{Arc, LazyLock, OnceLock};
use std::time::Duration;

use cowboy_codeact_runtime::blitz::{BlitzConfig, BlitzPool, default_run_root};
use serde_json::Value;
use tokio::sync::Mutex;
use tokio::time::Instant;

use super::{Host, Program, admission, call_error, finish};

const RUNNER: &str = include_str!("runner.js");
const BLITZ_SDK: &str = include_str!("blitz_sdk.js");
const BLITZ_RETRY_BACKOFF: Duration = Duration::from_secs(5);

pub(super) enum Sandbox {
    Blitz(Arc<BlitzPool>),
    Bun {
        prlimit: PathBuf,
        bwrap: PathBuf,
        bun: PathBuf,
    },
}

#[derive(Debug, Clone)]
pub(super) struct BlitzTools {
    pub(super) workerd: PathBuf,
    pub(super) esbuild: PathBuf,
    pub(super) bwrap: PathBuf,
    pub(super) supervisor: PathBuf,
}

#[derive(Debug)]
pub(super) enum BlitzSelection {
    Unconfigured,
    Ready(BlitzTools),
    Broken(String),
}

/// A runtime override, then the path the Nix build pinned, then PATH.
fn executable(variable: &str, pinned: Option<&str>, name: &str) -> Option<PathBuf> {
    let found = std::env::var_os(variable)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| pinned.filter(|v| !v.is_empty()).map(PathBuf::from))
        .or_else(|| {
            std::env::split_paths(&std::env::var_os("PATH")?)
                .map(|directory| directory.join(name))
                .find(|path| path.is_file())
        })?;
    std::fs::canonicalize(found).ok()
}

fn raw_configured(variable: &str, pinned: Option<&str>) -> Option<PathBuf> {
    std::env::var_os(variable)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| pinned.filter(|v| !v.is_empty()).map(PathBuf::from))
}

fn canonicalize_tool(name: &str, raw: Option<PathBuf>) -> Result<PathBuf, String> {
    let path = raw.ok_or_else(|| format!("missing Blitz tool: {name}"))?;
    std::fs::canonicalize(&path).map_err(|e| format!("unresolvable Blitz tool {name}: {e}"))
}

pub(super) fn select_blitz_tools(
    workerd_raw: Option<PathBuf>,
    esbuild_raw: Option<PathBuf>,
    supervisor_raw: Option<PathBuf>,
    bwrap: Option<PathBuf>,
) -> BlitzSelection {
    if workerd_raw.is_none() && esbuild_raw.is_none() && supervisor_raw.is_none() {
        return BlitzSelection::Unconfigured;
    }
    let workerd = match canonicalize_tool("workerd", workerd_raw) {
        Ok(p) => p,
        Err(e) => return BlitzSelection::Broken(e),
    };
    let esbuild = match canonicalize_tool("esbuild", esbuild_raw) {
        Ok(p) => p,
        Err(e) => return BlitzSelection::Broken(e),
    };
    let supervisor = match canonicalize_tool("blitz-supervisor", supervisor_raw) {
        Ok(p) => p,
        Err(e) => return BlitzSelection::Broken(e),
    };
    let Some(bwrap) = bwrap else {
        return BlitzSelection::Broken("unresolvable bwrap for Blitz sandbox".into());
    };
    BlitzSelection::Ready(BlitzTools {
        workerd,
        esbuild,
        bwrap,
        supervisor,
    })
}

pub(super) fn configured_blitz_selection() -> BlitzSelection {
    let workerd_raw = raw_configured(
        "COWBOY_AGENT_SANDBOX_WORKERD",
        option_env!("COWBOY_AGENT_SANDBOX_WORKERD"),
    );
    let esbuild_raw = raw_configured(
        "COWBOY_AGENT_SANDBOX_ESBUILD",
        option_env!("COWBOY_AGENT_SANDBOX_ESBUILD"),
    );
    let supervisor_raw = raw_configured(
        "COWBOY_AGENT_SANDBOX_SUPERVISOR",
        option_env!("COWBOY_AGENT_SANDBOX_SUPERVISOR"),
    );
    let bwrap = executable(
        "COWBOY_AGENT_SANDBOX_BWRAP",
        option_env!("COWBOY_AGENT_SANDBOX_BWRAP"),
        "bwrap",
    );
    select_blitz_tools(workerd_raw, esbuild_raw, supervisor_raw, bwrap)
}

enum BlitzPoolState {
    Empty,
    Ready(Arc<BlitzPool>),
    Failed { retry_after: Instant },
}

static BLITZ_POOL: LazyLock<Mutex<BlitzPoolState>> =
    LazyLock::new(|| Mutex::new(BlitzPoolState::Empty));
static BUN_ENGINE_LOGGED: OnceLock<()> = OnceLock::new();
static BROKEN_CONFIG_LOGGED: OnceLock<()> = OnceLock::new();

fn start_blitz_pool_blocking(tools: BlitzTools) -> Result<BlitzPool, String> {
    let run_root = default_run_root()?;
    let ephemeral_tmp = run_root
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.starts_with("cb-"))
        && run_root.parent() == Some(std::path::Path::new("/tmp"));
    let cfg = BlitzConfig {
        workerd: tools.workerd,
        esbuild: tools.esbuild,
        bwrap: tools.bwrap,
        supervisor: tools.supervisor,
        run_root: run_root.clone(),
        memory_bytes: BlitzConfig::default_memory_bytes(),
    };
    let res = BlitzPool::start(cfg, admission::GLOBAL_SLOTS);
    if res.is_err() && ephemeral_tmp {
        let _ = std::fs::remove_dir(&run_root);
    }
    res
}

impl Sandbox {
    pub(super) async fn resolve() -> Result<Self, &'static str> {
        match configured_blitz_selection() {
            BlitzSelection::Unconfigured => {
                BUN_ENGINE_LOGGED.get_or_init(|| {
                    tracing::info!("Agent sandbox engine: bun+bwrap (Blitz tools not configured)");
                });
                Self::resolve_bun()
            }
            BlitzSelection::Broken(reason) => {
                BROKEN_CONFIG_LOGGED.get_or_init(|| {
                    tracing::error!(
                        error = %reason,
                        "Blitz agent sandbox configuration is incomplete or unresolvable; failing closed"
                    );
                });
                Err("runtime_unavailable")
            }
            BlitzSelection::Ready(tools) => {
                let mut guard = BLITZ_POOL.lock().await;
                match &*guard {
                    BlitzPoolState::Ready(pool) => return Ok(Self::Blitz(Arc::clone(pool))),
                    BlitzPoolState::Failed { retry_after } if Instant::now() < *retry_after => {
                        return Err("runtime_unavailable");
                    }
                    BlitzPoolState::Empty | BlitzPoolState::Failed { .. } => {}
                }
                match tokio::task::spawn_blocking(move || start_blitz_pool_blocking(tools)).await {
                    Ok(Ok(pool)) => {
                        let pool = Arc::new(pool);
                        *guard = BlitzPoolState::Ready(Arc::clone(&pool));
                        tracing::info!(
                            "Agent sandbox engine: blitz-sandbox (workerd+seccomp+cgroup)"
                        );
                        Ok(Self::Blitz(pool))
                    }
                    Ok(Err(err)) => {
                        tracing::error!(
                            error = %err,
                            retry_after_secs = BLITZ_RETRY_BACKOFF.as_secs(),
                            "Blitz agent sandbox failed startup checks; failing closed until retry"
                        );
                        *guard = BlitzPoolState::Failed {
                            retry_after: Instant::now() + BLITZ_RETRY_BACKOFF,
                        };
                        Err("runtime_unavailable")
                    }
                    Err(err) => {
                        tracing::error!(
                            error = %err,
                            retry_after_secs = BLITZ_RETRY_BACKOFF.as_secs(),
                            "Blitz agent sandbox startup task panicked; failing closed until retry"
                        );
                        *guard = BlitzPoolState::Failed {
                            retry_after: Instant::now() + BLITZ_RETRY_BACKOFF,
                        };
                        Err("runtime_unavailable")
                    }
                }
            }
        }
    }

    pub(super) fn resolve_bun() -> Result<Self, &'static str> {
        Ok(Self::Bun {
            prlimit: executable(
                "COWBOY_AGENT_SANDBOX_PRLIMIT",
                option_env!("COWBOY_AGENT_SANDBOX_PRLIMIT"),
                "prlimit",
            )
            .ok_or("runtime_unavailable")?,
            bwrap: executable(
                "COWBOY_AGENT_SANDBOX_BWRAP",
                option_env!("COWBOY_AGENT_SANDBOX_BWRAP"),
                "bwrap",
            )
            .ok_or("runtime_unavailable")?,
            bun: executable(
                "COWBOY_AGENT_SANDBOX_BUN",
                option_env!("COWBOY_AGENT_SANDBOX_BUN"),
                "bun",
            )
            .ok_or("runtime_unavailable")?,
        })
    }

    pub(super) async fn execute(&self, program: &Program, host: &impl Host) -> Value {
        let source = if program.module {
            program.code.clone()
        } else {
            format!(
                "export default async function ({{ cowboy }}) {{\n{}\n}}\n",
                program.code
            )
        };
        match self {
            Self::Blitz(pool) => {
                pool.execute(
                    &source,
                    program.typescript,
                    program.timeout_ms,
                    BLITZ_SDK,
                    &RuntimeHost(host),
                )
                .await
            }
            Self::Bun {
                prlimit,
                bwrap,
                bun,
            } => {
                cowboy_codeact_runtime::Sandbox {
                    runtime_directory: None,
                    bun_loader: None,
                    prlimit: prlimit.clone(),
                    bwrap: bwrap.clone(),
                    bun: bun.clone(),
                }
                .execute(
                    &source,
                    program.typescript,
                    program.timeout_ms,
                    RUNNER,
                    &RuntimeHost(host),
                )
                .await
            }
        }
    }
}

struct RuntimeHost<'a, H>(&'a H);
impl<H: Host> cowboy_codeact_runtime::Host for RuntimeHost<'_, H> {
    async fn call(&self, op: &str, args: Value, remaining: Duration) -> Result<Value, String> {
        self.0.call(op, args, remaining).await
    }
    async fn call_with_budget(
        &self,
        op: &str,
        args: Value,
        remaining: Duration,
        budget: &cowboy_codeact_runtime::CallBudget<'_>,
    ) -> Result<Value, String> {
        self.0.call_with_budget(op, args, remaining, budget).await
    }
    async fn authorize_before_relay(
        &self,
        op: &str,
        args: &Value,
        reply: &Value,
    ) -> Result<(), String> {
        self.0.authorize_before_relay(op, args, reply).await
    }
    async fn commit_after_relay(&self, op: &str, args: &Value, reply: &Value) {
        self.0.commit_after_relay(op, args, reply).await;
    }
    fn finish(&self, done: bool, frame: Value) -> Value {
        finish(done, frame)
    }
    fn call_error(&self, op: &str, echo: &str, code: String) -> Value {
        call_error(op, echo, code)
    }
}
