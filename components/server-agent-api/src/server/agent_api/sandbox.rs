//! Contained read-program execution: prefers `blitz-sandbox` (`workerd` +
//! `esbuild` + `blitz-supervisor` with seccomp-BPF, delegated cgroup v2, and
//! denied-egress self-checks) when configured, falling back to Bubblewrap +
//! Bun + `prlimit` only when Blitz tools are unconfigured.

use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;

use serde_json::Value;

use super::{Host, Program, admission, call_error, finish};

const RUNNER: &str = include_str!("runner.js");
const BLITZ_SDK: &str = include_str!("blitz_sdk.js");

pub(super) enum Sandbox {
    Blitz(&'static cowboy_codeact_runtime::blitz::BlitzPool),
    Bun {
        prlimit: PathBuf,
        bwrap: PathBuf,
        bun: PathBuf,
    },
}

/// A runtime override, then the path the Nix build pinned, then PATH.
fn executable(variable: &str, pinned: Option<&str>, name: &str) -> Option<PathBuf> {
    let found = std::env::var_os(variable)
        .map(PathBuf::from)
        .or_else(|| pinned.map(PathBuf::from))
        .or_else(|| {
            std::env::split_paths(&std::env::var_os("PATH")?)
                .map(|directory| directory.join(name))
                .find(|path| path.is_file())
        })?;
    std::fs::canonicalize(found).ok()
}

/// Explicit env override or build-time pin (never ambient PATH) for Blitz tools.
fn configured_executable(variable: &str, pinned: Option<&str>) -> Option<PathBuf> {
    let found = std::env::var_os(variable)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| pinned.filter(|v| !v.is_empty()).map(PathBuf::from))?;
    std::fs::canonicalize(found).ok()
}

fn default_blitz_run_root() -> PathBuf {
    if let Some(root) = std::env::var_os("COWBOY_AGENT_SANDBOX_RUN_ROOT").filter(|v| !v.is_empty())
    {
        return PathBuf::from(root);
    }
    if let Some(xdg) = std::env::var_os("XDG_RUNTIME_DIR").filter(|v| !v.is_empty()) {
        let candidate = PathBuf::from(xdg).join("cowboy-blitz");
        if candidate.as_os_str().len() + 28 <= 100 {
            return candidate;
        }
    }
    PathBuf::from(format!("/tmp/cowboy-blitz-{}", std::process::id()))
}

pub(super) fn configured_blitz_config() -> Option<cowboy_codeact_runtime::blitz::BlitzConfig> {
    if std::env::var("COWBOY_AGENT_SANDBOX_ENGINE").as_deref() == Ok("bun") {
        return None;
    }
    let workerd = configured_executable(
        "COWBOY_AGENT_SANDBOX_WORKERD",
        option_env!("COWBOY_AGENT_SANDBOX_WORKERD"),
    )?;
    let esbuild = configured_executable(
        "COWBOY_AGENT_SANDBOX_ESBUILD",
        option_env!("COWBOY_AGENT_SANDBOX_ESBUILD"),
    )?;
    let supervisor = configured_executable(
        "COWBOY_AGENT_SANDBOX_SUPERVISOR",
        option_env!("COWBOY_AGENT_SANDBOX_SUPERVISOR"),
    )?;
    let bwrap = executable(
        "COWBOY_AGENT_SANDBOX_BWRAP",
        option_env!("COWBOY_AGENT_SANDBOX_BWRAP"),
        "bwrap",
    )?;
    Some(cowboy_codeact_runtime::blitz::BlitzConfig {
        workerd,
        esbuild,
        bwrap,
        supervisor,
        run_root: default_blitz_run_root(),
        memory_bytes: cowboy_codeact_runtime::blitz::BlitzConfig::default_memory_bytes(),
    })
}

static BLITZ_POOL: OnceLock<Result<cowboy_codeact_runtime::blitz::BlitzPool, String>> =
    OnceLock::new();

impl Sandbox {
    pub(super) fn resolve() -> Result<Self, &'static str> {
        if let Some(config) = configured_blitz_config() {
            let pool = BLITZ_POOL.get_or_init(|| {
                let res = cowboy_codeact_runtime::blitz::BlitzPool::start(
                    config,
                    admission::GLOBAL_SLOTS,
                );
                if let Err(ref err) = res {
                    tracing::error!(error = %err, "Blitz agent sandbox failed startup checks");
                }
                res
            });
            return match pool {
                Ok(pool) => Ok(Self::Blitz(pool)),
                Err(_) => Err("runtime_unavailable"),
            };
        }
        Self::resolve_bun()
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
                "export default async function ({{ cowboy }}) {{
{}
}}
",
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
