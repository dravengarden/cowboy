//! Every native start runs in a cgroup of its own, so a stop ends its whole tree.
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
//! The keeper therefore creates a child cgroup of its own (verified delegated)
//! cgroup for each newly admitted start and has the executor launch the
//! command through `<keeper> __enter-cgroup <cgroup.procs> <arg0> <argv...>`,
//! which joins that cgroup and execs the command (same PID, group, session,
//! environment and exit status). A stop captures, in admission order, the
//! trees of the starts admitted before it; once the executor has answered the
//! stop, the keeper writes `cgroup.kill` to each, which the kernel applies
//! atomically to every member, forks and detached descendants included, and
//! then removes each emptied tree. A launch that had not joined yet finds its
//! tree gone and does not run. Trees hold no descriptor of their own: each is
//! reopened beneath the keeper's one scope descriptor and checked by inode.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{Value, json};

/// The hidden keeper subcommand a wrapped start runs first.
pub const ENTER_CGROUP: &str = "__enter-cgroup";
/// What a wrapped launch exits with when its tree was stopped before it ran.
pub const STOPPED_BEFORE_START: i32 = 137;
/// Tracked trees; beyond it new starts run unwrapped rather than evicting.
const MAX_TREES: usize = 4096;
#[cfg(target_os = "linux")]
const TREE_PREFIX: &str = "exec-";

/// The process id a native `process/start` or `process/terminate` names.
pub(super) fn process_id(params: &Value) -> Option<&str> {
    params
        .get("processId")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
}

/// Native `process/start` params whose command first enters `procs`, or
/// `None` for params that are not wrapped: a non-string argv, or an explicit
/// dynamic-loader setting that must apply only to the requested program.
pub(super) fn wrap_start(params: &Value, helper: &Path, procs: &Path) -> Option<Value> {
    if params
        .get("env")
        .and_then(Value::as_object)
        .is_some_and(|env| env.keys().any(|name| name.starts_with("LD_")))
    {
        return None;
    }
    let argv: Vec<&str> = params
        .get("argv")?
        .as_array()?
        .iter()
        .map(Value::as_str)
        .collect::<Option<_>>()?;
    let program = *argv.first()?;
    let arg0 = match params.get("arg0") {
        None | Some(Value::Null) => program,
        Some(Value::String(arg0)) => arg0.as_str(),
        Some(_) => return None,
    };
    let mut wrapped = vec![
        helper.to_str()?.to_owned(),
        ENTER_CGROUP.to_owned(),
        procs.to_str()?.to_owned(),
        arg0.to_owned(),
    ];
    wrapped.extend(argv.iter().map(|arg| (*arg).to_owned()));
    let mut params = params.clone();
    let object = params.as_object_mut()?;
    object.insert("argv".into(), json!(wrapped));
    object.insert("arg0".into(), Value::Null);
    Some(params)
}

/// `__enter-cgroup <cgroup.procs> <arg0> <program> [args...]`: join the tree,
/// then become the command. A tree that no longer exists was stopped before
/// the launch joined it: the command does not run. Any other failure to join
/// (an executor sandbox without cgroupfs access) runs it unwrapped; its stop
/// is then the executor's alone. Returns only when the command does not run.
#[cfg(unix)]
pub fn enter_and_exec(args: &[std::ffi::OsString]) -> (i32, std::io::Error) {
    use std::os::unix::process::CommandExt as _;
    let [procs, arg0, program, rest @ ..] = args else {
        return (
            126,
            std::io::Error::other("usage: __enter-cgroup <procs> <arg0> <program> [args...]"),
        );
    };
    #[cfg(target_os = "linux")]
    if let Err(error) = linux::join(Path::new(procs))
        && error.kind() == std::io::ErrorKind::NotFound
    {
        return (STOPPED_BEFORE_START, error);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = procs;
    let error = std::process::Command::new(program)
        .arg0(arg0)
        .args(rest)
        .exec();
    let code = if error.kind() == std::io::ErrorKind::NotFound {
        127
    } else {
        126
    };
    (code, error)
}

struct Entry {
    name: String,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    inode: u64,
    process: String,
    /// The executor accepted the start (`Some(true)`) or refused it.
    started: Option<bool>,
    /// `process/closed` arrived before the start's reply.
    closed_early: bool,
    /// Closed, stopped, refused or abandoned: removable once empty.
    retiring: bool,
    /// The last kill could not be written; the reaper retries it.
    kill_failed: bool,
}

/// The trees of a keeper's admitted starts, in admission order. Recorded and
/// captured under the ledger lock.
pub(super) struct Trees {
    #[cfg(target_os = "linux")]
    scope: Option<linux::Scope>,
    entries: Vec<Entry>,
    /// Native start request id to its tree.
    starts: HashMap<u64, String>,
}

impl Trees {
    /// A keeper's trees; a read-only managed environment runs unwrapped.
    pub(super) fn for_keeper(read_only: bool) -> Self {
        if read_only {
            Self::disabled()
        } else {
            Self::own()
        }
    }

    /// Trees under this keeper's own cgroup, once it proved it can create,
    /// kill and remove one there.
    pub(super) fn own() -> Self {
        Self {
            #[cfg(target_os = "linux")]
            scope: linux::Scope::own(),
            ..Self::disabled()
        }
    }

    /// No trees: every start runs unwrapped.
    pub(super) fn disabled() -> Self {
        Self {
            #[cfg(target_os = "linux")]
            scope: None,
            entries: Vec::new(),
            starts: HashMap::new(),
        }
    }

    /// Create the tree of newly admitted start `id` of `process`, returning
    /// its `cgroup.procs`; `None` runs the start unwrapped.
    pub(super) fn admit_start(&mut self, process: &str, id: u64) -> Option<PathBuf> {
        if self.entries.len() >= MAX_TREES {
            tracing::warn!(
                event_name = "cowboy.execution.tree_capacity",
                "too many tracked process trees; this start runs without one"
            );
            return None;
        }
        #[cfg(target_os = "linux")]
        {
            let scope = self.scope.as_ref()?;
            match scope.create() {
                Ok((name, inode)) => {
                    let procs = scope.path.join(&name).join("cgroup.procs");
                    self.starts.insert(id, name.clone());
                    self.entries.push(Entry {
                        name,
                        inode,
                        process: process.to_owned(),
                        started: None,
                        closed_early: false,
                        retiring: false,
                        kill_failed: false,
                    });
                    Some(procs)
                }
                Err(error) => {
                    tracing::warn!(
                        event_name = "cowboy.execution.tree_unavailable",
                        %error,
                        "a start runs without a process tree"
                    );
                    None
                }
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (process, id);
            None
        }
    }

    /// Forget the tree of start `id` whose frame was never sent.
    pub(super) fn abandon(&mut self, id: u64) {
        if let Some(name) = self.starts.remove(&id) {
            self.kill(&[name]);
        }
    }

    /// The trees of every start of `process` admitted so far.
    pub(super) fn of(&self, process: &str) -> Vec<String> {
        self.entries
            .iter()
            .filter(|entry| entry.process == process)
            .map(|entry| entry.name.clone())
            .collect()
    }

    /// The tree of `process`'s accepted start that has not ended yet.
    pub(super) fn live(&self, process: &str) -> Option<String> {
        self.entries
            .iter()
            .find(|entry| {
                entry.process == process && entry.started == Some(true) && !entry.retiring
            })
            .map(|entry| entry.name.clone())
    }

    /// The executor answered native request `id`: settle a start's outcome.
    /// A refused start never ran: its tree is killed (a launch racing the
    /// refusal) and retires.
    pub(super) fn replied(&mut self, id: u64, succeeded: bool) {
        let Some(name) = self.starts.remove(&id) else {
            return;
        };
        let Some(index) = self.entries.iter().position(|entry| entry.name == name) else {
            return;
        };
        self.entries[index].started = Some(succeeded);
        if !succeeded {
            self.kill(&[name]);
        } else if self.entries[index].closed_early {
            self.entries[index].retiring = true;
        }
    }

    /// The executor reported `process` closed. It holds at most one live
    /// entry per id: the accepted start not yet retiring, or else the start
    /// still awaiting its reply. Members that no longer hold the output keep
    /// running in the tree until a stop; only an empty tree is removed.
    pub(super) fn closed(&mut self, process: &str) {
        if let Some(entry) = self.entries.iter_mut().find(|entry| {
            entry.process == process && entry.started == Some(true) && !entry.retiring
        }) {
            entry.retiring = true;
        } else if let Some(entry) = self.entries.iter_mut().find(|entry| {
            entry.process == process && entry.started.is_none() && !entry.closed_early
        }) {
            entry.closed_early = true;
        }
    }

    /// Kill the named trees and retire them; false if any kill could not be
    /// written (the reaper retries it).
    pub(super) fn kill(&mut self, names: &[String]) -> bool {
        let mut all = true;
        for entry in &mut self.entries {
            if !names.contains(&entry.name) {
                continue;
            }
            entry.retiring = true;
            #[cfg(target_os = "linux")]
            if let Some(scope) = &self.scope {
                entry.kill_failed = !scope.kill(&entry.name, entry.inode);
            }
            all &= !entry.kill_failed;
        }
        if !all {
            tracing::warn!(
                event_name = "cowboy.execution.tree_kill_failed",
                "a process tree could not be killed; retrying"
            );
        }
        all
    }

    /// Kill every tree: the keeper's ownership of its processes ends.
    pub(super) fn kill_all(&mut self) {
        let names: Vec<String> = self
            .entries
            .iter()
            .map(|entry| entry.name.clone())
            .collect();
        self.kill(&names);
    }

    /// Retry failed kills, kill again what joined late, and remove retiring
    /// trees that are empty, only `names` when given. Returns how many
    /// retiring trees among those considered remain.
    pub(super) fn reap(&mut self, names: Option<&[String]>) -> usize {
        #[cfg(target_os = "linux")]
        let scope = self.scope.as_ref();
        let mut remaining = 0;
        self.entries.retain_mut(|entry| {
            if !entry.retiring || names.is_some_and(|names| !names.contains(&entry.name)) {
                return true;
            }
            #[cfg(target_os = "linux")]
            let gone = scope.is_none_or(|scope| {
                entry.kill_failed = !scope.kill(&entry.name, entry.inode);
                scope.remove(&entry.name, entry.inode)
            });
            #[cfg(not(target_os = "linux"))]
            let gone = true;
            remaining += usize::from(!gone);
            !gone
        });
        let live: std::collections::HashSet<&str> = self
            .entries
            .iter()
            .map(|entry| entry.name.as_str())
            .collect();
        self.starts.retain(|_, name| live.contains(name.as_str()));
        remaining
    }

    #[cfg(all(test, target_os = "linux"))]
    pub(super) fn len(&self) -> usize {
        self.entries.len()
    }
}

/// A stopped tree is removed as soon as it empties, within this bound; the
/// reaper's tick retries what remains.
const TREE_SETTLE_ATTEMPTS: usize = 40;
const TREE_SETTLE_INTERVAL: std::time::Duration = std::time::Duration::from_millis(50);

impl super::Host {
    /// For newly admitted start `id`: its native params running in a new
    /// tree of its own, or `None` to send them unchanged.
    pub(super) fn start_in_tree(&self, process: &str, id: u64, native: &Value) -> Option<Value> {
        let helper = self.tree_helper.as_deref()?;
        // Only params that will be wrapped get a tree.
        wrap_start(native, helper, Path::new(""))?;
        let procs = self.trees.lock().admit_start(process, id)?;
        let wrapped = wrap_start(native, helper, &procs);
        if wrapped.is_none() {
            self.trees.lock().abandon(id);
        }
        wrapped
    }

    /// The backend is gone: no outcome can be observed any more, and the
    /// keeper's ownership of every process it started ends.
    pub(super) fn lose_backend(&self) {
        self.ledger.lock().lose();
        self.user_mcp.lock().on_backend_lost();
        self.trees.lock().kill_all();
    }

    /// Remove every retiring tree once empty, within the settle bound.
    pub(super) async fn settle_trees(&self) {
        for _ in 0..TREE_SETTLE_ATTEMPTS {
            if self.trees.lock().reap(None) == 0 {
                return;
            }
            tokio::time::sleep(TREE_SETTLE_INTERVAL).await;
        }
    }

    /// Kill the named trees now and remove them as soon as they empty, so
    /// a launch that had not joined yet finds its tree gone.
    pub(super) fn kill_trees(&self, names: Vec<String>) {
        if names.is_empty() {
            return;
        }
        self.trees.lock().kill(&names);
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let trees = Arc::clone(&self.trees);
        runtime.spawn(async move {
            for _ in 0..TREE_SETTLE_ATTEMPTS {
                if trees.lock().reap(Some(&names)) == 0 {
                    return;
                }
                tokio::time::sleep(TREE_SETTLE_INTERVAL).await;
            }
        });
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::fs::File;
    use std::io::{Read as _, Write as _};
    use std::path::{Path, PathBuf};

    use rustix::fs::{
        AtFlags, Dir, FileType, Mode, OFlags, ResolveFlags, fstat, fstatfs, mkdirat, open, openat,
        openat2, unlinkat,
    };

    use super::TREE_PREFIX;

    const DIRECTORY: OFlags = OFlags::RDONLY
        .union(OFlags::DIRECTORY)
        .union(OFlags::NOFOLLOW)
        .union(OFlags::CLOEXEC);
    /// Bound of the nested cgroups removed beneath one tree.
    const NESTED_BUDGET: usize = 256;

    /// Join the cgroup whose `cgroup.procs` is `procs`.
    pub(in crate::execution_host) fn join(procs: &Path) -> std::io::Result<()> {
        let file: File = open(
            procs,
            OFlags::WRONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::empty(),
        )?
        .into();
        (&file).write_all(b"0")
    }

    /// The keeper's own non-root cgroup v2 directory: one descriptor for
    /// every tree beneath it.
    pub(super) struct Scope {
        pub(super) path: PathBuf,
        directory: File,
    }

    impl Scope {
        pub(super) fn own() -> Option<Self> {
            let content = std::fs::read_to_string("/proc/self/cgroup").ok()?;
            let relative = content
                .lines()
                .find_map(|line| line.strip_prefix("0::"))?
                .trim_matches('/');
            if relative.is_empty() {
                // The root cgroup is the whole host, never a keeper's scope.
                return None;
            }
            let path = Path::new("/sys/fs/cgroup").join(relative);
            let directory: File = open(&path, DIRECTORY, Mode::empty()).ok()?.into();
            if fstatfs(&directory).ok()?.f_type != libc::CGROUP2_SUPER_MAGIC {
                return None;
            }
            let scope = Self { path, directory };
            // Delegation is proven, not assumed: create, kill and remove.
            let (name, inode) = scope.create().ok()?;
            let usable = scope.kill(&name, inode);
            (scope.remove(&name, inode) && usable).then_some(scope)
        }

        pub(super) fn create(&self) -> std::io::Result<(String, u64)> {
            let name = format!("{TREE_PREFIX}{}", uuid::Uuid::new_v4());
            mkdirat(&self.directory, name.as_str(), Mode::from_raw_mode(0o755))?;
            match self.open(&name, None) {
                Ok(directory) => Ok((name, fstat(&directory)?.st_ino)),
                Err(error) => {
                    let _ = unlinkat(&self.directory, name.as_str(), AtFlags::REMOVEDIR);
                    Err(error)
                }
            }
        }

        /// The tree directory `name`, only if it is still the one created.
        fn open(&self, name: &str, inode: Option<u64>) -> std::io::Result<File> {
            let directory: File = openat2(
                &self.directory,
                name,
                DIRECTORY,
                Mode::empty(),
                ResolveFlags::BENEATH | ResolveFlags::NO_SYMLINKS | ResolveFlags::NO_XDEV,
            )?
            .into();
            if inode
                .is_some_and(|inode| fstat(&directory).map(|stat| stat.st_ino).ok() != Some(inode))
            {
                return Err(std::io::Error::other("process tree replaced"));
            }
            Ok(directory)
        }

        /// Kill every member of tree `name`; true when written or the tree
        /// no longer exists.
        pub(super) fn kill(&self, name: &str, inode: u64) -> bool {
            let directory = match self.open(name, Some(inode)) {
                Ok(directory) => directory,
                Err(error) => return error.kind() == std::io::ErrorKind::NotFound,
            };
            member(&directory, "cgroup.kill", OFlags::WRONLY)
                .and_then(|mut file| file.write_all(b"1"))
                .is_ok()
        }

        /// Remove tree `name` once empty, nested empty cgroups first; true
        /// once it no longer exists.
        pub(super) fn remove(&self, name: &str, inode: u64) -> bool {
            let directory = match self.open(name, Some(inode)) {
                Ok(directory) => directory,
                Err(error) => return error.kind() == std::io::ErrorKind::NotFound,
            };
            if populated(&directory) != Some(false) {
                return false;
            }
            let mut budget = NESTED_BUDGET;
            remove_children(&directory, 0, &mut budget)
                && unlinkat(&self.directory, name, AtFlags::REMOVEDIR).is_ok()
        }
    }

    fn member(directory: &File, name: &str, flags: OFlags) -> std::io::Result<File> {
        Ok(openat(
            directory,
            name,
            flags | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::empty(),
        )?
        .into())
    }

    fn populated(directory: &File) -> Option<bool> {
        let mut events = String::new();
        member(directory, "cgroup.events", OFlags::RDONLY)
            .ok()?
            .take(4096)
            .read_to_string(&mut events)
            .ok()?;
        match events
            .lines()
            .find_map(|line| line.strip_prefix("populated "))
        {
            Some("0") => Some(false),
            Some("1") => Some(true),
            _ => None,
        }
    }

    /// Remove the (empty) cgroups beneath `directory`, deepest first.
    fn remove_children(directory: &File, depth: u32, budget: &mut usize) -> bool {
        if depth > 16 {
            return false;
        }
        let Ok(entries) = Dir::read_from(directory) else {
            return false;
        };
        for entry in entries {
            let Ok(entry) = entry else {
                return false;
            };
            let name = entry.file_name();
            if name.to_bytes() == b"."
                || name.to_bytes() == b".."
                || entry.file_type() != FileType::Directory
            {
                continue;
            }
            if *budget == 0 {
                return false;
            }
            *budget -= 1;
            let Ok(child) = openat(directory, name, DIRECTORY, Mode::empty()) else {
                return false;
            };
            let child: File = child.into();
            if !remove_children(&child, depth + 1, budget)
                || unlinkat(directory, name, AtFlags::REMOVEDIR).is_err()
            {
                return false;
            }
        }
        true
    }

    #[cfg(test)]
    pub(in crate::execution_host) fn members(procs: &Path) -> Vec<u32> {
        std::fs::read_to_string(procs)
            .map(|content| {
                content
                    .lines()
                    .filter_map(|line| line.trim().parse().ok())
                    .collect()
            })
            .unwrap_or_default()
    }
}

#[cfg(all(test, target_os = "linux"))]
pub(super) mod fixture {
    use std::os::unix::process::CommandExt as _;
    use std::path::Path;
    use std::process::{Child, Command, Stdio};
    use std::time::Duration;

    pub(in crate::execution_host) use super::linux::members;

    /// Run `script` the way a wrapped start does: join `procs` before exec.
    pub(in crate::execution_host) fn run_in(procs: &Path, script: &str) -> Child {
        let procs = procs.to_owned();
        let mut command = Command::new("/bin/sh");
        command
            .arg("-c")
            .arg(script)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        // SAFETY: open and write only, between fork and exec.
        #[allow(unsafe_code)]
        unsafe {
            command.pre_exec(move || super::linux::join(&procs));
        }
        command.spawn().unwrap()
    }

    /// Wait until `procs` lists no member, or the limit passes.
    pub(in crate::execution_host) fn emptied_within(procs: &Path, limit: Duration) -> bool {
        let start = std::time::Instant::now();
        while start.elapsed() < limit {
            if members(procs).is_empty() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wrapped_start_enters_its_tree_then_runs_the_same_command() {
        let helper = Path::new("/keeper/cowboy-execution-host");
        let procs = Path::new("/sys/fs/cgroup/k/exec-1/cgroup.procs");
        let wrapped = wrap_start(
            &json!({"processId": "p", "argv": ["bash", "-lc", "echo hi"], "arg0": null, "env": {"A": "1"}}),
            helper,
            procs,
        )
        .unwrap();
        assert_eq!(
            wrapped["argv"],
            json!([
                "/keeper/cowboy-execution-host",
                ENTER_CGROUP,
                "/sys/fs/cgroup/k/exec-1/cgroup.procs",
                "bash",
                "bash",
                "-lc",
                "echo hi"
            ])
        );
        assert_eq!(wrapped["arg0"], Value::Null);
        assert_eq!(wrapped["env"], json!({"A": "1"}));
        let named = wrap_start(
            &json!({"processId": "p", "argv": ["/bin/sh", "-c", "x"], "arg0": "-sh"}),
            helper,
            procs,
        )
        .unwrap();
        assert_eq!(named["argv"][3], "-sh");
        assert_eq!(named["argv"][4], "/bin/sh");
        assert!(wrap_start(&json!({"processId": "p", "argv": []}), helper, procs).is_none());
        assert!(wrap_start(&json!({"processId": "p", "argv": [1]}), helper, procs).is_none());
        assert!(
            wrap_start(
                &json!({"processId": "p", "argv": ["x"], "env": {"LD_LIBRARY_PATH": "/l"}}),
                helper,
                procs
            )
            .is_none(),
            "loader settings apply only to the requested program"
        );
        assert_eq!(process_id(&json!({"processId": ""})), None);
    }

    /// The incident shape: the started shell is gone, and what it left runs
    /// in another session, reparented away from it. Only its own tree's kill
    /// ends it; the emptied tree is removed and a late launch cannot join.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_tree_kill_ends_detached_descendants_and_spares_other_trees() {
        use std::time::Duration;
        let mut trees = Trees::own();
        let (Some(left), Some(other)) = (trees.admit_start("p", 1), trees.admit_start("q", 2))
        else {
            eprintln!("no delegated cgroup v2 scope; trees are disabled here");
            return;
        };
        trees.replied(1, true);
        trees.replied(2, true);
        let mut shell = fixture::run_in(&left, "setsid sleep 300 </dev/null & exit 0");
        assert!(shell.wait().unwrap().success());
        let mut unrelated = fixture::run_in(&other, "exec sleep 300");
        assert!(
            !fixture::members(&left).is_empty(),
            "the detached descendant outlives its shell inside the tree"
        );
        let stop = trees.of("p");
        assert!(trees.kill(&stop));
        assert!(fixture::emptied_within(&left, Duration::from_secs(2)));
        assert_eq!(
            fixture::members(&other).len(),
            1,
            "another tree is untouched"
        );
        let settle = |trees: &mut Trees, names: Option<&[String]>| {
            for _ in 0..200 {
                if trees.reap(names) == 0 {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            false
        };
        assert!(
            settle(&mut trees, Some(&stop)),
            "the stopped tree is removed"
        );
        assert_eq!(trees.len(), 1);
        assert_eq!(
            linux::join(&left).unwrap_err().kind(),
            std::io::ErrorKind::NotFound,
            "a launch that had not joined finds its stopped tree gone"
        );

        // A close before the start's reply retires it once accepted.
        let late = trees.admit_start("r", 3).unwrap();
        trees.closed("r");
        trees.replied(3, true);
        assert!(trees.live("r").is_none());
        let of_r = trees.of("r");
        assert!(settle(&mut trees, Some(&of_r)));
        assert!(!late.exists());

        // Ownership ending kills what remains.
        trees.kill_all();
        let _ = unrelated.wait();
        assert!(settle(&mut trees, None));
        assert_eq!(trees.len(), 0);
    }
}
