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
//! The keeper therefore marks every process it starts with an environment
//! entry naming the keeper incarnation and the native process id, and on
//! `process/terminate` kills every process in its own cgroup that still
//! carries that mark, whoever its parent is now. A descendant that replaces
//! its environment, or moves itself out of the keeper's cgroup, is not
//! found; nothing outside the keeper's cgroup is ever signalled.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{Value, json};

/// The environment entry each started process (and what it starts) inherits.
pub(super) const MARKER_ENV: &str = "COWBOY_EXECUTION_PROCESS";

/// Bounded passes: a process forking while the previous pass ran is found by
/// the next one.
const PASSES: usize = 10;
const PASS_INTERVAL: Duration = Duration::from_millis(20);
const MAX_PROCESS_ID_BYTES: usize = 512;

/// The mark of one native process of this keeper incarnation, or `None` for a
/// process id that cannot name one.
pub(super) fn marker(incarnation: &str, process_id: &str) -> Option<String> {
    (!process_id.is_empty()
        && process_id.len() <= MAX_PROCESS_ID_BYTES
        && !process_id.contains('\0'))
    .then(|| format!("{incarnation}:{process_id}"))
}

/// The process id a native `process/start` or `process/terminate` names.
pub(super) fn process_id(params: &Value) -> Option<&str> {
    params.get("processId").and_then(Value::as_str)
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

/// SIGKILL every process of this keeper's cgroup that carries `marker`,
/// repeating until a pass finds none. Returns how many were signalled.
pub(super) fn kill_marked(marker: &str) -> usize {
    let entry = format!("{MARKER_ENV}={marker}");
    let own = std::process::id();
    let mut killed = 0;
    for pass in 0..PASSES {
        if pass > 0 {
            std::thread::sleep(PASS_INTERVAL);
        }
        let mut found = 0;
        for pid in candidates() {
            if pid != own && carries(pid, entry.as_bytes()) && sigkill(pid) {
                found += 1;
            }
        }
        if found == 0 {
            break;
        }
        killed += found;
    }
    killed
}

/// The processes of this keeper's cgroup subtree. Without a readable cgroup
/// v2 hierarchy, every visible process; `kill` cannot reach another user's.
fn candidates() -> Vec<u32> {
    if let Some(root) = own_cgroup() {
        let mut pids = Vec::new();
        if cgroup_pids(&root, &mut pids) {
            return pids;
        }
    }
    std::fs::read_dir("/proc")
        .map(|entries| {
            entries
                .filter_map(|entry| entry.ok()?.file_name().to_str()?.parse().ok())
                .collect()
        })
        .unwrap_or_default()
}

fn own_cgroup() -> Option<PathBuf> {
    let content = std::fs::read_to_string("/proc/self/cgroup").ok()?;
    let relative = content.lines().find_map(|line| line.strip_prefix("0::"))?;
    let path = Path::new("/sys/fs/cgroup").join(relative.trim_start_matches('/'));
    path.join("cgroup.procs").is_file().then_some(path)
}

/// Collect the pids of `dir` and its descendant cgroups. False when `dir`
/// itself cannot be read.
fn cgroup_pids(dir: &Path, pids: &mut Vec<u32>) -> bool {
    let Ok(procs) = std::fs::read_to_string(dir.join("cgroup.procs")) else {
        return false;
    };
    pids.extend(
        procs
            .lines()
            .filter_map(|line| line.trim().parse::<u32>().ok()),
    );
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                cgroup_pids(&entry.path(), pids);
            }
        }
    }
    true
}

/// Whether `pid`'s initial environment holds exactly `entry`.
fn carries(pid: u32, entry: &[u8]) -> bool {
    std::fs::read(format!("/proc/{pid}/environ"))
        .is_ok_and(|environ| environ.split(|byte| *byte == 0).any(|item| item == entry))
}

fn sigkill(pid: u32) -> bool {
    let Ok(pid) = i32::try_from(pid) else {
        return false;
    };
    rustix::process::Pid::from_raw(pid).is_some_and(|pid| {
        rustix::process::kill_process(pid, rustix::process::Signal::KILL).is_ok()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::process::CommandExt as _;
    use std::process::{Command, Stdio};

    #[test]
    fn a_start_carries_its_mark_and_keeps_its_environment() {
        let marked = mark_start(
            &json!({"processId": "p", "env": {"A": "1"}, "argv": ["true"]}),
            "inc:p",
        );
        assert_eq!(marked["env"], json!({"A": "1", MARKER_ENV: "inc:p"}));
        assert_eq!(marked["argv"], json!(["true"]));
        assert_eq!(
            mark_start(&json!({"processId": "p", "env": null}), "inc:p")["env"],
            json!({MARKER_ENV: "inc:p"})
        );
        assert_eq!(
            mark_start(&json!({"processId": "p"}), "inc:p")["env"],
            json!({MARKER_ENV: "inc:p"})
        );
        assert_eq!(marker("inc", ""), None);
        assert_eq!(marker("inc", "a\0b"), None);
        assert_eq!(marker("inc", "p").as_deref(), Some("inc:p"));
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

    /// The incident shape: the started shell is gone, and what it left holds
    /// the output pipe from another session, reparented away from it.
    #[test]
    fn orphaned_and_detached_descendants_are_killed_by_mark_only() {
        let mark = format!("test-{}:{}", std::process::id(), "cowboy-agy-orphan");
        let other = format!("test-{}:{}", std::process::id(), "cowboy-agy-other");
        let pid_file = std::env::temp_dir().join(format!("cowboy-sweep-{}", std::process::id()));
        let _ = std::fs::remove_file(&pid_file);
        // The shell starts a detached grandchild (own session) and exits.
        let mut shell = Command::new("/bin/sh")
            .arg("-c")
            .arg("setsid sleep 300 & echo $! > \"$0\"")
            .arg(&pid_file)
            .env(MARKER_ENV, &mark)
            .stdout(Stdio::piped())
            .process_group(0)
            .spawn()
            .expect("spawn shell");
        let status = shell.wait().expect("shell exits");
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

        assert!(kill_marked(&mark) >= 1);
        assert!(wait_dead(orphan), "the marked orphan is killed");
        assert!(
            alive(unrelated.id()),
            "a process with another mark is untouched"
        );
        assert_eq!(kill_marked(&mark), 0, "nothing marked remains");

        assert!(kill_marked(&other) >= 1);
        let _ = unrelated.wait();
    }
}
