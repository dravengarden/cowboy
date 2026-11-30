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
//! naming the keeper incarnation and that start's operation, and once the
//! executor has handled a stop it kills every remaining process of the
//! keeper's own cgroup subtree that still carries the mark, whoever its parent
//! is now. Each candidate is pinned by a pidfd before its cgroup and
//! environment are checked and is signalled through that pidfd, so a reused
//! PID is never signalled. Without a verifiable cgroup v2 scope nothing is
//! signalled and the executor's own stop is all there is. A descendant that
//! replaces its environment, or moves itself out of the keeper's cgroup, is
//! not found.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use rustix::process::{Pid, PidfdFlags, Signal, pidfd_open, pidfd_send_signal};
use serde_json::{Value, json};

/// The environment entry each started process (and what it starts) inherits.
pub(super) const MARKER_ENV: &str = "COWBOY_EXECUTION_PROCESS";

/// A process forking while one pass ran is found by the next one.
const PASSES: usize = 10;
const PASS_INTERVAL: Duration = Duration::from_millis(20);
/// The wall-clock budget of one sweep, scanning included.
pub(super) const SWEEP_BUDGET: Duration = Duration::from_secs(2);
/// Marks retained for later stops; the oldest starts are forgotten first.
const RETAINED_MARKS: usize = 4096;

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

/// The mark of the latest admitted start of each native process id.
#[derive(Default)]
pub(super) struct Marks {
    by_process: HashMap<String, String>,
    order: VecDeque<String>,
}

impl Marks {
    pub(super) fn record(&mut self, process_id: &str, marker: String) {
        if self
            .by_process
            .insert(process_id.to_owned(), marker)
            .is_none()
        {
            self.order.push_back(process_id.to_owned());
        }
        while self.order.len() > RETAINED_MARKS {
            if let Some(oldest) = self.order.pop_front() {
                self.by_process.remove(&oldest);
            }
        }
    }

    pub(super) fn get(&self, process_id: &str) -> Option<String> {
        self.by_process.get(process_id).cloned()
    }
}

/// The keeper's own cgroup v2 subtree: the only processes it may signal.
pub(super) struct Scope {
    relative: String,
    root: PathBuf,
}

impl Scope {
    /// `None` without a readable cgroup v2 membership; then nothing is swept.
    pub(super) fn own() -> Option<Self> {
        let content = std::fs::read_to_string("/proc/self/cgroup").ok()?;
        let relative = content
            .lines()
            .find_map(|line| line.strip_prefix("0::"))?
            .trim_end_matches('/')
            .to_owned();
        if relative.is_empty() {
            // The root cgroup is the whole host, never a keeper's own scope.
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

    fn pids(&self) -> Vec<i32> {
        let mut pids = Vec::new();
        collect_pids(&self.root, &mut pids);
        pids
    }
}

fn collect_pids(dir: &Path, pids: &mut Vec<i32>) {
    if let Ok(procs) = std::fs::read_to_string(dir.join("cgroup.procs")) {
        pids.extend(
            procs
                .lines()
                .filter_map(|line| line.trim().parse::<i32>().ok()),
        );
    }
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                collect_pids(&entry.path(), pids);
            }
        }
    }
}

/// SIGKILL every process of `scope` that carries `marker`, repeating until a
/// pass finds none or `deadline` passes. Returns how many were signalled.
pub(super) fn kill_marked(scope: &Scope, marker: &str, deadline: Instant) -> usize {
    let entry = format!("{MARKER_ENV}={marker}");
    let own = i32::try_from(std::process::id()).unwrap_or(-1);
    let mut killed = 0;
    for pass in 0..PASSES {
        if pass > 0 {
            if Instant::now() + PASS_INTERVAL >= deadline {
                break;
            }
            std::thread::sleep(PASS_INTERVAL);
        }
        let mut found = 0;
        for pid in scope.pids() {
            if Instant::now() >= deadline {
                return killed + found;
            }
            if pid != own && kill_if_marked(scope, pid, entry.as_bytes()) {
                found += 1;
            }
        }
        killed += found;
        if found == 0 {
            break;
        }
    }
    killed
}

/// Pin `pid` first: if it exits and its number is reused while it is being
/// inspected, the signal reaches the exited task (and fails), not the new one.
fn kill_if_marked(scope: &Scope, pid: i32, entry: &[u8]) -> bool {
    let Some(target) = Pid::from_raw(pid) else {
        return false;
    };
    let Ok(pidfd) = pidfd_open(target, PidfdFlags::empty()) else {
        return false;
    };
    scope.contains(pid) && carries(pid, entry) && pidfd_send_signal(&pidfd, Signal::KILL).is_ok()
}

/// Whether `pid`'s initial environment holds exactly `entry`.
fn carries(pid: i32, entry: &[u8]) -> bool {
    std::fs::read(format!("/proc/{pid}/environ"))
        .is_ok_and(|environ| environ.split(|byte| *byte == 0).any(|item| item == entry))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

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
    fn marks_follow_the_latest_start_and_stay_bounded() {
        let mut marks = Marks::default();
        marks.record("p", "inc:first".into());
        marks.record("p", "inc:second".into());
        assert_eq!(marks.get("p").as_deref(), Some("inc:second"));
        for index in 0..RETAINED_MARKS {
            marks.record(&format!("q{index}"), format!("inc:q{index}"));
        }
        assert_eq!(marks.get("p"), None);
        assert_eq!(marks.by_process.len(), RETAINED_MARKS);
        assert_eq!(marks.order.len(), RETAINED_MARKS);
    }

    fn alive(pid: u32) -> bool {
        std::fs::read_to_string(format!("/proc/{pid}/stat"))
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

    fn wait_dead(pid: u32) -> bool {
        for _ in 0..200 {
            if !alive(pid) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        false
    }

    /// The incident shape: the started shell is gone, and what it left runs
    /// in another session, reparented away from it.
    #[test]
    fn orphaned_and_detached_descendants_are_killed_by_mark_only() {
        let Some(scope) = Scope::own() else {
            eprintln!("no cgroup v2 scope; the sweep is disabled here");
            return;
        };
        let mark = format!("test-{}:orphan", std::process::id());
        let other = format!("test-{}:other", std::process::id());
        let pid_file = std::env::temp_dir().join(format!("cowboy-sweep-{}", std::process::id()));
        let _ = std::fs::remove_file(&pid_file);
        let status = Command::new("/bin/sh")
            .arg("-c")
            .arg("setsid sleep 300 </dev/null & echo $! > \"$0\"")
            .arg(&pid_file)
            .env(MARKER_ENV, &mark)
            .stdout(Stdio::piped())
            .status()
            .expect("shell exits");
        assert!(status.success());
        let orphan: u32 = std::fs::read_to_string(&pid_file)
            .expect("pid file")
            .trim()
            .parse()
            .expect("pid");
        let _ = std::fs::remove_file(&pid_file);
        let mut unrelated = Command::new("sleep")
            .arg("300")
            .env(MARKER_ENV, &other)
            .spawn()
            .expect("spawn unrelated");
        assert!(alive(orphan), "the detached descendant outlives its shell");

        assert!(kill_marked(&scope, &mark, Instant::now() + SWEEP_BUDGET) >= 1);
        assert!(wait_dead(orphan), "the marked orphan is killed");
        assert!(
            alive(unrelated.id()),
            "a process with another mark is untouched"
        );
        assert_eq!(
            kill_marked(&scope, &mark, Instant::now() + SWEEP_BUDGET),
            0,
            "nothing marked remains"
        );

        assert!(kill_marked(&scope, &other, Instant::now() + SWEEP_BUDGET) >= 1);
        let _ = unrelated.wait();
    }
}
