//! The Provider process behind one ACP session: a local child of this worker
//! contained in a session cgroup when supported by the host.

use super::{
    AgentSink, Command, Context, LaunchSpec, PathBuf, Result, Stdio, cgroup,
    deepseek_session_environment,
};

use std::path::Path;

use tokio::io::{AsyncRead, AsyncWrite};

pub(super) struct AgentProcess {
    /// The cgroup containing the local process tree, when contained.
    pub cgroup: Option<PathBuf>,
    child: tokio::process::Child,
}

/// The session's ends of the Provider process's stdio.
pub(super) struct Pipes {
    pub stdin: Box<dyn AsyncWrite + Send + Unpin>,
    pub stdout: Box<dyn AsyncRead + Send + Unpin>,
    pub stderr: Box<dyn AsyncRead + Send + Unpin>,
}

impl AgentProcess {
    pub(super) fn spawn(
        spec: &LaunchSpec,
        session_id: &str,
        cwd: &Path,
        _sink: &dyn AgentSink,
    ) -> Result<(Self, Pipes)> {
        Self::spawn_local(spec, session_id, cwd)
    }

    fn spawn_local(spec: &LaunchSpec, session_id: &str, cwd: &Path) -> Result<(Self, Pipes)> {
        let mut command = Command::new(&spec.command);
        command.args(&spec.args);
        for (key, _) in std::env::vars_os() {
            if key
                .to_str()
                .is_some_and(|name| spec.removes_inherited_env(name))
            {
                command.env_remove(key);
            }
        }
        command.envs(&spec.env);
        if let Some((key, value)) = deepseek_session_environment(
            &spec.id,
            session_id,
            spec.env.get("ANTHROPIC_CUSTOM_HEADERS").map(String::as_str),
            std::env::var(crate::deepseek_cache::SESSION_POLICY_ENV)
                .ok()
                .as_deref(),
        ) {
            command.env(key, value);
        }
        // Every return from `agent_main` ends this session owner. Do not rely
        // on a Provider noticing stdin EOF promptly: a wedged adapter could
        // otherwise outlive its worker on macOS, where Linux cgroup cleanup is
        // unavailable.
        command.kill_on_drop(true);
        let mut child = command
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .with_context(|| format!("spawning provider {} ({})", spec.id, spec.command))?;
        // Contain the agent + everything it forks in its own cgroup so a
        // wedged turn's orphaned subprocesses (e.g. a detached `until …; do
        // sleep; done` poll loop) can be reaped wholesale on teardown /
        // recycle. Best-effort: None ⇒ the agent runs uncontained (see
        // crate::cgroup). Done before the agent forks anything.
        let cgroup = child.id().and_then(|pid| {
            let dir = cgroup::create(session_id)?;
            cgroup::add_pid(&dir, pid);
            Some(dir)
        });
        let pipes = Pipes {
            stdin: Box::new(child.stdin.take().context("child stdin")?),
            stdout: Box::new(child.stdout.take().context("child stdout")?),
            stderr: Box::new(child.stderr.take().context("child stderr")?),
        };
        Ok((Self { cgroup, child }, pipes))
    }

    /// How the prompt watchdog hard-recycles this Provider process.
    pub(super) fn recycler(&self) -> Recycler {
        match &self.cgroup {
            Some(dir) => Recycler::Cgroup(dir.clone()),
            None => Recycler::Uncontained,
        }
    }

    /// Resolves once the Provider process is gone, returning `(clean_exit_zero, detail)`.
    pub(super) async fn exited(&mut self) -> (bool, String) {
        match self.child.wait().await {
            Ok(status) => (status.success(), status.to_string()),
            Err(error) => (false, format!("wait failed: {error}")),
        }
    }

    /// End the Provider process.
    pub(super) fn shutdown(self) {
        // Dropping the child lets the agent see stdin EOF and exit (a no-op
        // if it already exited); `kill_on_drop` ends a wedged one.
        drop(self.child);
        if let Some(dir) = &self.cgroup {
            cgroup::kill_and_remove(dir);
        }
    }
}

/// The prompt watchdog's hard recycle of one Provider process tree.
pub(super) enum Recycler {
    /// SIGKILL the local agent's containment cgroup.
    Cgroup(PathBuf),
    /// A local agent the host could not contain.
    Uncontained,
}

impl Recycler {
    /// End the wedged process tree. `None` when it is done (or nothing can be
    /// done and the caller must wait for the prompt to fail on its own).
    pub(super) fn hard_recycle(&self, session_id: &str) -> Option<std::time::Instant> {
        match self {
            Self::Cgroup(dir) => {
                tracing::warn!(
                    session = session_id,
                    "prompt watchdog: agent will not yield to cancel — recycling"
                );
                cgroup::kill_and_remove(dir);
                None
            }
            Self::Uncontained => {
                tracing::warn!(
                    session = session_id,
                    "prompt watchdog: agent wedged and uncontained — waiting for prompt to fail"
                );
                None
            }
        }
    }
}
