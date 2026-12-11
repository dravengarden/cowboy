//! A Plugin command whose whole process group is confirmed gone before its
//! leader is reaped.
//!
//! An ordinary run reaps its leader when it exits and leaves descendants to a
//! best-effort SIGKILL, so a later probe or signal of `-pgid` could reach an
//! unrelated group that recycled the number. Here the leader stays an
//! unreaped child ([`GroupPin`]) until the group is settled: while it exists
//! (alive or a zombie) its PID, and so the group ID, cannot be reused, so
//! every signal reaches only this run. The leader is reaped exactly once,
//! after which the pin is gone and nothing signals the group again.
//!
//! Settled means: the leader has exited and no live member of the group
//! remains (on Linux, read from `/proc`, zombies excluded; elsewhere, a
//! SIGKILL was delivered to the pinned group after the leader exited, so no
//! member can run again). The run's own cgroup, where available, is killed
//! with it and removed once empty.
//!
//! Cancellation is cooperative: the caller signals `cancel` and the run
//! settles its group itself; it is never abandoned by dropping a future.
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::time::Duration;

use anyhow::Context as _;
use std::os::unix::process::CommandExt as _;
use tokio::io::AsyncWriteExt as _;

use super::{
    MAX_PLUGIN_COMMAND_INPUT_BYTES, MAX_PLUGIN_COMMAND_STDERR_BYTES,
    MAX_PLUGIN_COMMAND_STDOUT_BYTES, PLUGIN_COMMAND_SEQUENCE, PluginCommandFailure,
    PluginCommandOutput, configure_plugin_command, owned_group_id, plugin_command, read_bounded,
};

const POLL: Duration = Duration::from_millis(20);

/// A run's process group, pinned by its unreaped leader until settled.
pub struct GroupPin {
    /// The unreaped leader; `None` once reaped (then nothing is signalled).
    child: Option<tokio::process::Child>,
    leader: u32,
    cgroup: Option<PathBuf>,
    /// Signals sent to the group, for tests.
    signals: u32,
}

/// Whether the leader has exited, without reaping it. `None`: it is no
/// longer our waitable child (reaped elsewhere), so the pin is lost.
fn leader_exited(leader: u32) -> Option<bool> {
    let pid = owned_group_id(leader)?;
    match rustix::process::waitid(
        rustix::process::WaitId::Pid(pid),
        rustix::process::WaitIdOptions::EXITED
            | rustix::process::WaitIdOptions::NOWAIT
            | rustix::process::WaitIdOptions::NOHANG,
    ) {
        Ok(status) => Some(status.is_some()),
        Err(rustix::io::Errno::INTR) => Some(false),
        Err(_) => None,
    }
}

/// Whether a live (non-zombie) process belongs to the group. Only called
/// while the leader pins the group ID.
#[cfg(target_os = "linux")]
fn live_members(group: u32) -> bool {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return true; // No evidence of absence.
    };
    entries.flatten().any(|entry| {
        entry
            .file_name()
            .to_str()
            .is_some_and(|name| name.bytes().all(|b| b.is_ascii_digit()))
            && std::fs::read_to_string(entry.path().join("stat")).is_ok_and(|stat| {
                // `pid (comm) state ppid pgrp ...`; comm may hold spaces.
                let fields: Vec<&str> = stat
                    .rsplit_once(')')
                    .map(|(_, rest)| rest.split_whitespace().collect())
                    .unwrap_or_default();
                fields.get(2).and_then(|pgrp| pgrp.parse::<u32>().ok()) == Some(group)
                    && !matches!(fields.first(), Some(&"Z" | &"X"))
            })
    })
}

impl GroupPin {
    /// The leader's process (and group) ID.
    #[must_use]
    pub fn leader(&self) -> u32 {
        self.leader
    }

    /// Whether the leader is still held (not yet reaped or lost).
    #[must_use]
    pub fn is_pinned(&self) -> bool {
        self.child.is_some()
    }

    /// Adopt a spawned leader of its own process group (`process_group(0)`)
    /// as a pin. `None` when it has no PID (already reaped by Tokio).
    #[must_use]
    pub fn adopt(child: tokio::process::Child) -> Option<Self> {
        let leader = child.id()?;
        Some(Self {
            child: Some(child),
            leader,
            cgroup: None,
            signals: 0,
        })
    }

    /// Signals sent to the group so far.
    #[must_use]
    pub fn signals(&self) -> u32 {
        self.signals
    }

    /// SIGKILL the pinned group (and its cgroup). Never called once reaped.
    fn kill(&mut self) -> bool {
        if self.child.is_none() {
            return false;
        }
        if let Some(cgroup) = &self.cgroup {
            let _ = std::fs::write(cgroup.join("cgroup.kill"), "1");
        }
        let Some(group) = owned_group_id(self.leader) else {
            return false;
        };
        self.signals += 1;
        match rustix::process::kill_process_group(group, rustix::process::Signal::KILL) {
            Ok(()) | Err(rustix::io::Errno::SRCH) => true,
            Err(error) => {
                tracing::warn!(%error, group = self.leader, "signalling a pinned Plugin process group failed");
                false
            }
        }
    }

    /// Kill the group until it is settled, within `within`, then reap the
    /// leader. On success the pin is consumed: nothing signals this group
    /// ID again.
    ///
    /// # Errors
    /// The group is not settled in time (the pin still holds the leader), or
    /// the leader is no longer our child (the pin is lost: it never signals
    /// again, and absence cannot be proven).
    pub async fn settle(&mut self, within: Duration) -> anyhow::Result<Option<ExitStatus>> {
        anyhow::ensure!(
            self.child.is_some(),
            "Plugin process group {} is no longer pinned",
            self.leader
        );
        let deadline = tokio::time::Instant::now() + within;
        loop {
            // The leader is checked before every signal: only while it is
            // still our waitable child is the group ID pinned.
            let Some(exited) = leader_exited(self.leader) else {
                // Someone else reaped it: the ID may already be reused.
                self.child = None;
                anyhow::bail!("Plugin process group {} lost its leader", self.leader);
            };
            let delivered = self.kill();
            if exited {
                #[cfg(target_os = "linux")]
                let settled = !live_members(self.leader);
                #[cfg(not(target_os = "linux"))]
                let settled = delivered;
                let _ = delivered;
                if settled {
                    break;
                }
            }
            anyhow::ensure!(
                tokio::time::Instant::now() < deadline,
                "Plugin process group {} did not exit",
                self.leader
            );
            tokio::time::sleep(POLL).await;
        }
        // Only now reap: afterwards the ID may be reused, and nothing here
        // signals it again.
        let status = match self.child.take() {
            Some(mut child) => child.wait().await.ok(),
            None => None,
        };
        if let Some(cgroup) = self.cgroup.take() {
            let _ = std::fs::remove_dir(cgroup);
        }
        Ok(status)
    }
}

impl Drop for GroupPin {
    fn drop(&mut self) {
        // Still pinned (our waitable child): the group ID cannot have been
        // reused.
        if self.child.is_some() && leader_exited(self.leader).is_some() {
            self.kill();
        }
    }
}

/// How a settled run ended before its group was settled.
enum Ended {
    Finished(anyhow::Result<(Vec<u8>, Vec<u8>)>),
    TimedOut,
    Cancelled,
}

type Pipes = (
    Option<tokio::process::ChildStdin>,
    Option<tokio::process::ChildStdout>,
    Option<tokio::process::ChildStderr>,
);

/// Spawn the command as the leader of a new process group (in its own
/// cgroup where available), pinned and never killed or reaped on drop.
fn spawn_pinned(
    program: &str,
    args: &[String],
    environment: &BTreeMap<String, String>,
) -> anyhow::Result<(GroupPin, Pipes)> {
    let mut command = plugin_command(program);
    configure_plugin_command(&mut command, program, args, Some(environment))?;
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // The pin decides when the leader dies and is reaped.
        .kill_on_drop(false);
    command.as_std_mut().process_group(0);
    let mut child = command.spawn().context("spawn plugin command")?;
    let leader = child.id().context("spawned plugin command has no PID")?;
    let cgroup = crate::cgroup::create(&format!(
        "plugin-{}-{}",
        std::process::id(),
        PLUGIN_COMMAND_SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    if let Some(directory) = &cgroup {
        crate::cgroup::add_pid(directory, leader);
    }
    let pipes = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    Ok((
        GroupPin {
            child: Some(child),
            leader,
            cgroup,
            signals: 0,
        },
        pipes,
    ))
}

/// Run a signed Plugin command in its own process group with a closed
/// environment, settle the whole group (within `settle_within`) before
/// reaping its leader, and return its output. `cancel` (a watch whose change
/// requests cancellation) stops the run early. An unsettled group is returned
/// as its [`GroupPin`] so the owner can keep settling it; the result is then
/// always a failure.
#[allow(clippy::too_many_arguments, clippy::too_many_lines)] // One bounded, settled command.
pub async fn run_plugin_command_settled(
    program: &str,
    args: &[String],
    input: &[u8],
    timeout: Duration,
    environment: &BTreeMap<String, String>,
    cancel: Option<tokio::sync::watch::Receiver<u64>>,
    settle_within: Duration,
    on_started: impl FnOnce(Option<u32>),
) -> (
    Result<PluginCommandOutput, PluginCommandFailure>,
    Option<GroupPin>,
) {
    let refused = |error| PluginCommandFailure {
        started: false,
        timed_out: false,
        error,
    };
    if input.len() > MAX_PLUGIN_COMMAND_INPUT_BYTES {
        return (
            Err(refused(anyhow::anyhow!(
                "plugin command request is too large"
            ))),
            None,
        );
    }
    let (mut pin, pipes) = match spawn_pinned(program, args, environment) {
        Ok(spawned) => spawned,
        Err(error) => return (Err(refused(error)), None),
    };
    let leader = pin.leader;
    on_started(Some(leader));
    let ended = {
        let run = async {
            let (Some(mut stdin), Some(stdout), Some(stderr)) = pipes else {
                anyhow::bail!("plugin command pipes unavailable");
            };
            let write_input = async move {
                stdin
                    .write_all(input)
                    .await
                    .context("write plugin command request")?;
                stdin.shutdown().await.context("close plugin command stdin")
            };
            let exited = async {
                // Observe the exit without reaping: the leader keeps the
                // group ID pinned until the group is settled.
                loop {
                    match leader_exited(leader) {
                        Some(true) => return Ok(()),
                        Some(false) => tokio::time::sleep(POLL).await,
                        None => anyhow::bail!("plugin command leader is no longer waitable"),
                    }
                }
            };
            let ((), stdout, stderr, ()) = tokio::try_join!(
                write_input,
                read_bounded(
                    stdout,
                    MAX_PLUGIN_COMMAND_STDOUT_BYTES,
                    "plugin command stdout"
                ),
                read_bounded(
                    stderr,
                    MAX_PLUGIN_COMMAND_STDERR_BYTES,
                    "plugin command stderr"
                ),
                exited,
            )?;
            Ok((stdout, stderr))
        };
        let cancelled = async {
            match cancel {
                Some(mut cancel) => {
                    if cancel.changed().await.is_err() {
                        std::future::pending::<()>().await;
                    }
                }
                None => std::future::pending::<()>().await,
            }
        };
        tokio::select! {
            result = tokio::time::timeout(timeout, run) => match result {
                Ok(result) => Ended::Finished(result),
                Err(_) => Ended::TimedOut,
            },
            () = cancelled => Ended::Cancelled,
        }
    };
    let status = match pin.settle(settle_within).await {
        Ok(status) => status,
        Err(error) => {
            let failure = PluginCommandFailure {
                started: true,
                timed_out: matches!(ended, Ended::TimedOut),
                error: error.context("plugin command process group is unsettled"),
            };
            return (Err(failure), Some(pin));
        }
    };
    let failure = |timed_out, error| PluginCommandFailure {
        started: true,
        timed_out,
        error,
    };
    let result = match ended {
        Ended::Finished(Ok((stdout, stderr))) => match status {
            Some(status) => Ok(PluginCommandOutput {
                status,
                stdout,
                stderr,
            }),
            None => Err(failure(false, anyhow::anyhow!("wait for plugin command"))),
        },
        Ended::Finished(Err(error)) => Err(failure(false, error)),
        Ended::TimedOut => Err(failure(true, anyhow::anyhow!("plugin command timed out"))),
        Ended::Cancelled => Err(failure(false, anyhow::anyhow!("plugin command cancelled"))),
    };
    (result, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn environment() -> BTreeMap<String, String> {
        BTreeMap::from([("PATH".to_owned(), std::env::var("PATH").unwrap_or_default())])
    }

    fn live(pid: i32) -> bool {
        std::fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|stat| {
            !stat
                .rsplit_once(')')
                .is_some_and(|(_, rest)| rest.trim_start().starts_with('Z'))
        })
    }

    /// The leader exits at once and leaves a SIGTERM-ignoring descendant in
    /// its group: the run returns only after the descendant is gone.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_run_returns_only_after_its_whole_group_is_gone() {
        let started = std::sync::Mutex::new(None);
        let (result, pin) = run_plugin_command_settled(
            "sh",
            &[
                "-c".to_owned(),
                "(trap '' TERM HUP; exec sleep 30) </dev/null >/dev/null 2>&1 & echo $!".to_owned(),
            ],
            b"",
            Duration::from_secs(10),
            &environment(),
            None,
            Duration::from_secs(10),
            |pid| *started.lock().unwrap() = pid,
        )
        .await;
        assert!(pin.is_none(), "the group settled");
        let output = result.unwrap();
        assert!(output.status.success());
        let descendant: i32 = String::from_utf8(output.stdout)
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        assert!(!live(descendant), "a group member outlived the run");
        assert!(started.lock().unwrap().is_some());
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_cancelled_run_settles_its_group_before_returning() {
        let (tx, rx) = tokio::sync::watch::channel(0_u64);
        let run = tokio::spawn(async move {
            run_plugin_command_settled(
                "sh",
                &["-c".to_owned(), "trap '' TERM; sleep 30".to_owned()],
                b"",
                Duration::from_secs(30),
                &environment(),
                Some(rx),
                Duration::from_secs(10),
                |_| {},
            )
            .await
        });
        tokio::time::sleep(Duration::from_millis(200)).await;
        tx.send_modify(|generation| *generation += 1);
        let (result, pin) = tokio::time::timeout(Duration::from_secs(10), run)
            .await
            .unwrap()
            .unwrap();
        assert!(pin.is_none());
        let failure = result.unwrap_err();
        assert!(failure.started);
        assert_eq!(failure.error.to_string(), "plugin command cancelled");
    }

    /// A leader reaped elsewhere is never signalled: its group ID may
    /// already belong to someone else.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_lost_leader_is_never_signalled() {
        let mut command = tokio::process::Command::new("sh");
        command.args(["-c", "exit 0"]).process_group(0);
        let child = command.spawn().unwrap();
        let pid =
            rustix::process::Pid::from_raw(i32::try_from(child.id().unwrap()).unwrap()).unwrap();
        rustix::process::waitpid(Some(pid), rustix::process::WaitOptions::empty()).unwrap();
        let mut pin = GroupPin::adopt(child).unwrap();
        assert!(pin.settle(Duration::from_secs(1)).await.is_err());
        assert!(!pin.is_pinned());
        assert_eq!(pin.signals(), 0, "a lost group must not be signalled");
        assert!(!pin.kill());
        assert_eq!(pin.signals(), 0);
        drop(pin);
    }

    /// Once settled, a pin never signals again: its leader was reaped and
    /// the group ID may belong to someone else.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_settled_pin_never_signals_again() {
        let mut command = tokio::process::Command::new("sh");
        command.args(["-c", "exit 0"]).process_group(0);
        let child = command.spawn().unwrap();
        let leader = child.id().unwrap();
        let mut pin = GroupPin {
            child: Some(child),
            leader,
            cgroup: None,
            signals: 0,
        };
        pin.settle(Duration::from_secs(5)).await.unwrap();
        let sent = pin.signals();
        assert!(sent >= 1);
        // A second settle refuses without touching the group ID, and so do
        // a direct kill and the drop.
        assert!(pin.settle(Duration::from_secs(1)).await.is_err());
        assert!(!pin.kill());
        assert_eq!(pin.signals(), sent);
        drop(pin);
    }
}
