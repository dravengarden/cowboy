//! Ends everything a stopped native process left running.
//!
//! The pinned executor stops a process by killing its process group, and only
//! while it has not seen the process exit. Once the command's shell is gone,
//! `process/terminate` answers `running: false` and kills nothing, yet the
//! descendants it left (a `just` waiting on a hung test, a `server &`) keep the
//! process's output pipes open, so the executor never reports it closed. Its
//! stop then stays unconfirmed on every turn and the tree runs indefinitely.
//! Descendants that start their own process group or session escape the
//! executor's group kill as well.
//!
//! The keeper therefore marks every admitted start with an environment entry
//! naming the keeper incarnation and that start's operation. A stop captures,
//! in admission order, the marks of the starts admitted before it; once the
//! executor has answered that stop the keeper kills every remaining process of
//! its own cgroup subtree that still carries one of them, whoever its parent
//! is now. A mark retires when the executor reports its process closed. Each candidate is pinned by a pidfd before its cgroup and
//! environment are checked and is signalled through that pidfd, so a reused
//! PID is never signalled. Without a verifiable cgroup v2 scope, or when this
//! procfs does not show the keeper's own PID namespace, nothing is signalled
//! and the executor's own stop is all there is (always, off Linux). A descendant that
//! replaces its environment, or moves itself out of the keeper's cgroup, is
//! not found.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::{Value, json};
use tokio::sync::Semaphore;

/// The environment entry each started process (and what it starts) inherits.
pub(super) const MARKER_ENV: &str = "COWBOY_EXECUTION_PROCESS";

/// The wall-clock budget of one sweep, enumeration included.
pub(super) const SWEEP_BUDGET: Duration = Duration::from_secs(2);
/// Process ids whose marks are retained; beyond it the oldest are forgotten.
/// The executor bounds live processes far below this, and closed ones retire.
const RETAINED_PROCESSES: usize = 16_384;
/// Distinct marks waiting for a sweep; requests beyond it are dropped.
const MAX_PENDING_SWEEPS: usize = 256;

/// The mark of one admitted start of this keeper incarnation.
pub(super) fn marker(incarnation: &str, start_operation: &str) -> String {
    format!("{incarnation}:{start_operation}")
}

/// The process id a native `process/start` or `process/terminate` names.
pub(super) fn process_id(params: &Value) -> Option<&str> {
    params
        .get("processId")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
}

/// Native `process/start` params whose environment carries `marker`. Params
/// the executor would refuse anyway are forwarded unchanged.
pub(super) fn mark_start(params: &Value, marker: &str) -> Value {
    let mut params = params.clone();
    if let Some(object) = params.as_object_mut() {
        let env = object.entry("env").or_insert_with(|| json!({}));
        if env.is_null() {
            *env = json!({});
        }
        if let Some(env) = env.as_object_mut() {
            env.insert(MARKER_ENV.to_owned(), Value::String(marker.to_owned()));
        }
    }
    params
}

/// The marks of every admitted start of each native process id that the
/// executor has not reported closed. Record and capture under the ledger
/// lock, so a stop sees exactly the starts admitted before it.
#[derive(Default)]
pub(super) struct Marks {
    by_process: HashMap<String, Vec<String>>,
    order: VecDeque<String>,
}

impl Marks {
    pub(super) fn record(&mut self, process_id: &str, marker: String) {
        match self.by_process.get_mut(process_id) {
            Some(marks) => marks.push(marker),
            None => {
                self.by_process.insert(process_id.to_owned(), vec![marker]);
                self.order.push_back(process_id.to_owned());
            }
        }
        while self.by_process.len() > RETAINED_PROCESSES {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            self.by_process.remove(&oldest);
        }
    }

    pub(super) fn get(&self, process_id: &str) -> Vec<String> {
        self.by_process.get(process_id).cloned().unwrap_or_default()
    }

    /// The executor reported `process_id` closed: nothing holds its output.
    pub(super) fn retire(&mut self, process_id: &str) {
        if self.by_process.remove(process_id).is_some() {
            self.order.retain(|id| id != process_id);
        }
    }
}

/// Sweeps run one at a time on a blocking worker; requests for a mark already
/// waiting coalesce, and the number of waiting marks is bounded.
pub(super) struct Sweeper {
    pending: Arc<Mutex<HashSet<String>>>,
    worker: Arc<Semaphore>,
}

impl Default for Sweeper {
    fn default() -> Self {
        Self {
            pending: Arc::new(Mutex::new(HashSet::new())),
            worker: Arc::new(Semaphore::new(1)),
        }
    }
}

impl Sweeper {
    /// Sweep each of `marks` (the trees of `process`). Outside a Tokio
    /// runtime nothing is swept.
    pub(super) fn enqueue(&self, process: &str, marks: Vec<String>) {
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return;
        };
        for mark in marks {
            {
                let mut pending = self.pending.lock();
                if pending.contains(&mark) {
                    continue;
                }
                if pending.len() >= MAX_PENDING_SWEEPS {
                    tracing::warn!(
                        event_name = "cowboy.execution.tree_sweep_dropped",
                        %process,
                        "too many tree sweeps are waiting; this one is dropped"
                    );
                    continue;
                }
                pending.insert(mark.clone());
            }
            let pending = Arc::clone(&self.pending);
            let worker = Arc::clone(&self.worker);
            let process = process.to_owned();
            runtime.spawn(async move {
                let Ok(_permit) = worker.acquire_owned().await else {
                    return;
                };
                // A request arriving while this sweep runs queues another.
                pending.lock().remove(&mark);
                let killed = tokio::task::spawn_blocking(move || sweep(&mark))
                    .await
                    .unwrap_or(0);
                if killed > 0 {
                    tracing::info!(
                        event_name = "cowboy.execution.tree_ended",
                        %process,
                        killed,
                        "killed processes a stopped native process left running"
                    );
                }
            });
        }
    }

    #[cfg(test)]
    pub(super) fn idle(&self) -> bool {
        self.pending.lock().is_empty() && self.worker.available_permits() == 1
    }
}

/// Kill what carries `marker` within the budget; 0 without a verified scope.
fn sweep(marker: &str) -> usize {
    #[cfg(target_os = "linux")]
    {
        linux::Scope::own().map_or(0, |scope| {
            linux::kill_marked(&scope, marker, std::time::Instant::now() + SWEEP_BUDGET)
        })
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = marker;
        0
    }
}

#[cfg(target_os = "linux")]
pub(super) mod linux {
    use std::path::{Path, PathBuf};
    use std::time::{Duration, Instant};

    use rustix::process::{Pid, PidfdFlags, Signal, pidfd_open, pidfd_send_signal};

    use super::MARKER_ENV;

    /// A pass that finds nothing is repeated once, so a process that forked
    /// while the pass ran is found by the next one.
    const MAX_PASSES: usize = 10;
    const PASS_INTERVAL: Duration = Duration::from_millis(20);

    /// The keeper's own cgroup v2 subtree: the only processes it may signal.
    pub(in crate::execution_host) struct Scope {
        relative: String,
        root: PathBuf,
    }

    impl Scope {
        /// `None` without a readable non-root cgroup v2 membership, or when
        /// procfs belongs to another PID namespace than the keeper's.
        pub(in crate::execution_host) fn own() -> Option<Self> {
            let own_pid = std::process::id().to_string();
            if std::fs::read_link("/proc/self").ok()?.as_os_str() != own_pid.as_str() {
                return None;
            }
            let content = std::fs::read_to_string("/proc/self/cgroup").ok()?;
            let relative = content
                .lines()
                .find_map(|line| line.strip_prefix("0::"))?
                .trim_end_matches('/')
                .to_owned();
            if relative.is_empty() {
                // The root cgroup is the whole host, never a keeper's scope.
                return None;
            }
            let root = Path::new("/sys/fs/cgroup").join(relative.trim_start_matches('/'));
            root.join("cgroup.procs")
                .is_file()
                .then_some(Self { relative, root })
        }

        fn contains(&self, pid: i32) -> bool {
            std::fs::read_to_string(format!("/proc/{pid}/cgroup")).is_ok_and(|content| {
                content
                    .lines()
                    .filter_map(|line| line.strip_prefix("0::"))
                    .any(|path| {
                        path == self.relative
                            || path
                                .strip_prefix(self.relative.as_str())
                                .is_some_and(|rest| rest.starts_with('/'))
                    })
            })
        }

        /// The subtree's pids, or `None` once `deadline` passed.
        fn pids(&self, deadline: Instant) -> Option<Vec<i32>> {
            let mut pids = Vec::new();
            let mut dirs = vec![self.root.clone()];
            while let Some(dir) = dirs.pop() {
                if Instant::now() >= deadline {
                    return None;
                }
                if let Ok(procs) = std::fs::read_to_string(dir.join("cgroup.procs")) {
                    pids.extend(
                        procs
                            .lines()
                            .filter_map(|line| line.trim().parse::<i32>().ok()),
                    );
                }
                if let Ok(entries) = std::fs::read_dir(&dir) {
                    for entry in entries.flatten() {
                        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                            dirs.push(entry.path());
                        }
                    }
                }
            }
            Some(pids)
        }
    }

    /// SIGKILL every process of `scope` that carries `marker` until two
    /// passes in a row find none, or `deadline` passes. Returns how many were
    /// signalled; a sweep cut short logs that it is incomplete.
    pub(in crate::execution_host) fn kill_marked(
        scope: &Scope,
        marker: &str,
        deadline: Instant,
    ) -> usize {
        let entry = format!("{MARKER_ENV}={marker}");
        let own = i32::try_from(std::process::id()).unwrap_or(-1);
        let mut killed = 0;
        let mut empty_passes = 0;
        for pass in 0..MAX_PASSES {
            if pass > 0 {
                if Instant::now() + PASS_INTERVAL >= deadline {
                    break;
                }
                std::thread::sleep(PASS_INTERVAL);
            }
            let Some(pids) = scope.pids(deadline) else {
                break;
            };
            let mut found = 0;
            for pid in pids {
                if Instant::now() >= deadline {
                    break;
                }
                if pid != own && kill_if_marked(scope, pid, entry.as_bytes()) {
                    found += 1;
                }
            }
            killed += found;
            empty_passes = if found == 0 { empty_passes + 1 } else { 0 };
            if empty_passes == 2 {
                return killed;
            }
        }
        tracing::warn!(
            event_name = "cowboy.execution.tree_sweep_incomplete",
            killed,
            "a tree sweep ended before two empty passes"
        );
        killed
    }

    /// Pin `pid` first: if it exits and its number is reused while it is
    /// inspected, the signal reaches the exited task (and fails), not the new
    /// one.
    fn kill_if_marked(scope: &Scope, pid: i32, entry: &[u8]) -> bool {
        let Some(target) = Pid::from_raw(pid) else {
            return false;
        };
        let Ok(pidfd) = pidfd_open(target, PidfdFlags::empty()) else {
            return false;
        };
        scope.contains(pid)
            && carries(pid, entry)
            && pidfd_send_signal(&pidfd, Signal::KILL).is_ok()
    }

    /// Whether `pid`'s initial environment holds exactly `entry`.
    fn carries(pid: i32, entry: &[u8]) -> bool {
        std::fs::read(format!("/proc/{pid}/environ"))
            .is_ok_and(|environ| environ.split(|byte| *byte == 0).any(|item| item == entry))
    }

    #[cfg(test)]
    pub(in crate::execution_host) mod fixture {
        use std::os::fd::OwnedFd;
        use std::time::Duration;

        use rustix::process::{Pid, PidfdFlags, Signal, pidfd_open, pidfd_send_signal};

        /// A pinned process of a test, killed through its pidfd on drop.
        pub(in crate::execution_host) struct Pinned {
            pub(in crate::execution_host) pid: u32,
            pidfd: OwnedFd,
        }

        impl Pinned {
            pub(in crate::execution_host) fn new(pid: u32) -> Self {
                let pidfd = pidfd_open(
                    Pid::from_raw(i32::try_from(pid).unwrap()).unwrap(),
                    PidfdFlags::empty(),
                )
                .unwrap();
                Self { pid, pidfd }
            }

            pub(in crate::execution_host) fn alive(&self) -> bool {
                std::fs::read_to_string(format!("/proc/{}/stat", self.pid))
                    .ok()
                    .and_then(|stat| {
                        let state = stat
                            .rsplit_once(')')?
                            .1
                            .split_whitespace()
                            .next()?
                            .to_owned();
                        Some(state != "Z" && state != "X")
                    })
                    .unwrap_or(false)
            }

            pub(in crate::execution_host) fn ended_within(&self, limit: Duration) -> bool {
                let start = std::time::Instant::now();
                while start.elapsed() < limit {
                    if !self.alive() {
                        return true;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                false
            }
        }

        impl Drop for Pinned {
            fn drop(&mut self) {
                let _ = pidfd_send_signal(&self.pidfd, Signal::KILL);
            }
        }

        /// Run `script` (with `$0` naming a pid file) under `mark` and pin
        /// the pid it writes: a descendant the exited shell left behind.
        pub(in crate::execution_host) fn left_behind(mark: &str, script: &str) -> Pinned {
            let pid_file = std::env::temp_dir().join(format!(
                "cowboy-left-{}-{}",
                std::process::id(),
                mark.len() ^ script.len()
            ));
            let _ = std::fs::remove_file(&pid_file);
            let status = std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg(script)
                .arg(&pid_file)
                .env(super::MARKER_ENV, mark)
                .stdout(std::process::Stdio::piped())
                .status()
                .unwrap();
            assert!(status.success());
            let pid = std::fs::read_to_string(&pid_file)
                .unwrap()
                .trim()
                .parse()
                .unwrap();
            let _ = std::fs::remove_file(&pid_file);
            Pinned::new(pid)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_start_carries_its_mark_and_keeps_its_environment() {
        let marked = mark_start(
            &json!({"processId": "p", "env": {"A": "1"}, "argv": ["true"]}),
            "inc:op",
        );
        assert_eq!(marked["env"], json!({"A": "1", MARKER_ENV: "inc:op"}));
        assert_eq!(marked["argv"], json!(["true"]));
        assert_eq!(
            mark_start(&json!({"processId": "p", "env": null}), "inc:op")["env"],
            json!({MARKER_ENV: "inc:op"})
        );
        assert_eq!(
            mark_start(&json!({"processId": "p"}), "inc:op")["env"],
            json!({MARKER_ENV: "inc:op"})
        );
        assert_eq!(process_id(&json!({"processId": ""})), None);
    }

    #[test]
    fn marks_accumulate_per_process_and_retire_on_close() {
        let mut marks = Marks::default();
        marks.record("p", "inc:first".into());
        marks.record("p", "inc:second".into());
        assert_eq!(marks.get("p"), vec!["inc:first", "inc:second"]);
        marks.retire("p");
        assert!(marks.get("p").is_empty());
        assert!(marks.order.is_empty());
        for index in 0..=RETAINED_PROCESSES {
            marks.record(&format!("q{index}"), format!("inc:q{index}"));
        }
        assert!(marks.get("q0").is_empty());
        assert_eq!(marks.by_process.len(), RETAINED_PROCESSES);
    }

    /// The incident shape: the started shell is gone, and what it left runs
    /// in another session, reparented away from it.
    #[cfg(target_os = "linux")]
    #[test]
    fn orphaned_and_detached_descendants_are_killed_by_mark_only() {
        use linux::fixture::left_behind;
        let Some(scope) = linux::Scope::own() else {
            eprintln!("no verified cgroup v2 scope; the sweep is disabled here");
            return;
        };
        let mark = format!("test-{}:orphan", std::process::id());
        let other = format!("test-{}:other", std::process::id());
        let orphan = left_behind(&mark, "setsid sleep 300 </dev/null & echo $! > \"$0\"");
        let unrelated = left_behind(&other, "sleep 300 </dev/null >/dev/null & echo $! > \"$0\"");
        assert!(orphan.alive(), "the detached descendant outlives its shell");

        let budget = || std::time::Instant::now() + SWEEP_BUDGET;
        assert!(linux::kill_marked(&scope, &mark, budget()) >= 1);
        assert!(
            orphan.ended_within(Duration::from_secs(2)),
            "the marked orphan is killed"
        );
        assert!(
            unrelated.alive(),
            "a process with another mark is untouched"
        );
        assert_eq!(
            linux::kill_marked(&scope, &mark, budget()),
            0,
            "nothing marked remains"
        );
    }
}
