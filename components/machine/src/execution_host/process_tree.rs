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
//! The keeper therefore creates a child cgroup of its own cgroup for each
//! admitted start and has the executor launch the command through
//! `<keeper> __enter-cgroup <cgroup.procs> <arg0> <argv...>`, which moves itself
//! into that cgroup and execs the command (same PID, group, session,
//! environment and exit status). A stop captures, in admission order, the
//! trees of the starts admitted before it; once the executor has answered the
//! stop, the keeper writes `cgroup.kill` to each, which the kernel applies
//! atomically to every member, forks and detached descendants included.
//! Emptied trees whose process closed, was stopped or never started are
//! removed by the keeper's reaper. Without a delegated cgroup v2 scope, in a
//! read-only managed environment, and off Linux, starts run unwrapped and a
//! stop is the executor's own.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{Value, json};

/// The hidden keeper subcommand a wrapped start runs first.
pub const ENTER_CGROUP: &str = "__enter-cgroup";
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

/// Native `process/start` params whose command first enters `procs`. Params
/// without a string argv are forwarded unchanged (`None`).
pub(super) fn wrap_start(params: &Value, helper: &Path, procs: &Path) -> Option<Value> {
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
/// then become the command. Joining is best effort: a command never fails
/// because its tree is unavailable; its stop is then the executor's alone.
/// Returns only when the command cannot be executed.
#[cfg(unix)]
pub fn enter_and_exec(args: &[std::ffi::OsString]) -> std::io::Error {
    use std::os::unix::process::CommandExt as _;
    let [procs, arg0, program, rest @ ..] = args else {
        return std::io::Error::other("usage: __enter-cgroup <procs> <arg0> <program> [args...]");
    };
    #[cfg(target_os = "linux")]
    let _ = linux::join(Path::new(procs));
    #[cfg(not(target_os = "linux"))]
    let _ = procs;
    std::process::Command::new(program)
        .arg0(arg0)
        .args(rest)
        .exec()
}

/// One start's tree: an opened child cgroup of the keeper's own cgroup.
pub(super) struct Tree {
    #[cfg(target_os = "linux")]
    inner: linux::Group,
}

impl Tree {
    pub(super) fn procs(&self) -> PathBuf {
        #[cfg(target_os = "linux")]
        {
            self.inner.path.join("cgroup.procs")
        }
        #[cfg(not(target_os = "linux"))]
        {
            PathBuf::new()
        }
    }

    /// Kill every member at once; a missing or emptied tree is not an error.
    pub(super) fn kill(&self) {
        #[cfg(target_os = "linux")]
        self.inner.kill();
    }

    /// Remove this tree if it is empty; true once it no longer exists.
    fn remove(&self) -> bool {
        #[cfg(target_os = "linux")]
        {
            self.inner.remove()
        }
        #[cfg(not(target_os = "linux"))]
        {
            true
        }
    }
}

struct Entry {
    operation: String,
    tree: Arc<Tree>,
    /// The executor accepted the start (`Some(true)`) or refused it.
    started: Option<bool>,
    /// Closed, stopped or refused: removable once empty.
    retiring: bool,
}

/// The trees of a keeper's admitted starts, by native process id, in
/// admission order. Recorded and captured under the ledger lock.
pub(super) struct Trees {
    #[cfg(target_os = "linux")]
    scope: Option<linux::Scope>,
    by_process: HashMap<String, Vec<Entry>>,
    /// Native start request id to its process id and operation.
    starts: HashMap<u64, (String, String)>,
    len: usize,
}

impl Trees {
    /// Trees under this keeper's own delegated cgroup, if it has one.
    pub(super) fn own() -> Self {
        Self {
            #[cfg(target_os = "linux")]
            scope: linux::Scope::own(),
            ..Self::disabled()
        }
    }

    /// A keeper's trees; a read-only managed environment runs unwrapped.
    pub(super) fn for_keeper(read_only: bool) -> Self {
        if read_only {
            Self::disabled()
        } else {
            Self::own()
        }
    }

    /// No trees: every start runs unwrapped.
    pub(super) fn disabled() -> Self {
        Self {
            #[cfg(target_os = "linux")]
            scope: None,
            by_process: HashMap::new(),
            starts: HashMap::new(),
            len: 0,
        }
    }

    /// A new, empty tree for a start about to be admitted; `None` runs the
    /// start unwrapped.
    pub(super) fn create(&self) -> Option<Arc<Tree>> {
        if self.len >= MAX_TREES {
            tracing::warn!(
                event_name = "cowboy.execution.tree_capacity",
                "too many tracked process trees; this start runs without one"
            );
            return None;
        }
        #[cfg(target_os = "linux")]
        {
            match self.scope.as_ref()?.create() {
                Ok(inner) => Some(Arc::new(Tree { inner })),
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
            None
        }
    }

    /// Record an admitted start (native request `id`) of `process`.
    pub(super) fn admitted(&mut self, process: &str, operation: &str, id: u64, tree: Arc<Tree>) {
        self.by_process
            .entry(process.to_owned())
            .or_default()
            .push(Entry {
                operation: operation.to_owned(),
                tree,
                started: None,
                retiring: false,
            });
        self.starts
            .insert(id, (process.to_owned(), operation.to_owned()));
        self.len += 1;
    }

    /// The trees of every start of `process` admitted so far.
    pub(super) fn of(&self, process: &str) -> Vec<Arc<Tree>> {
        self.by_process
            .get(process)
            .map(|entries| {
                entries
                    .iter()
                    .map(|entry| Arc::clone(&entry.tree))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// The executor answered native request `id`: settle a start's outcome.
    /// A refused start never ran; its tree is killed (an exec racing the
    /// refusal) and retires.
    pub(super) fn replied(&mut self, id: u64, succeeded: bool) {
        let Some((process, operation)) = self.starts.remove(&id) else {
            return;
        };
        if let Some(entry) = self.by_process.get_mut(&process).and_then(|entries| {
            entries
                .iter_mut()
                .find(|entry| entry.operation == operation)
        }) {
            entry.started = Some(succeeded);
            if !succeeded {
                entry.tree.kill();
                entry.retiring = true;
            }
        }
    }

    /// The executor reported `process` closed. It holds at most one live
    /// entry per id, so this is the accepted start not yet retiring. Members
    /// it left that no longer hold its output keep running in the tree until
    /// a stop kills it; only an empty tree is removed.
    pub(super) fn closed(&mut self, process: &str) {
        if let Some(entry) = self.by_process.get_mut(process).and_then(|entries| {
            entries
                .iter_mut()
                .find(|entry| entry.started == Some(true) && !entry.retiring)
        }) {
            entry.retiring = true;
        }
    }

    /// Kill `trees` (a stop's, captured at its admission) and retire them.
    pub(super) fn stopped(&mut self, trees: &[Arc<Tree>]) {
        for tree in trees {
            tree.kill();
        }
        for entries in self.by_process.values_mut() {
            for entry in entries.iter_mut() {
                if trees.iter().any(|tree| Arc::ptr_eq(tree, &entry.tree)) {
                    entry.retiring = true;
                }
            }
        }
    }

    /// Remove retiring trees that are empty and no pending stop still holds.
    /// Returns how many were removed.
    pub(super) fn reap(&mut self) -> usize {
        let mut removed = 0;
        self.by_process.retain(|_, entries| {
            entries.retain(|entry| {
                let gone =
                    entry.retiring && Arc::strong_count(&entry.tree) == 1 && entry.tree.remove();
                removed += usize::from(gone);
                !gone
            });
            !entries.is_empty()
        });
        self.len -= removed;
        removed
    }

    #[cfg(test)]
    pub(super) fn len(&self) -> usize {
        self.len
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::fs::File;
    use std::io::{Read as _, Write as _};
    use std::os::unix::fs::MetadataExt as _;
    use std::path::{Path, PathBuf};

    use rustix::fs::{AtFlags, Mode, OFlags, fstatfs, mkdirat, open, openat, statat, unlinkat};

    use super::TREE_PREFIX;

    const DIRECTORY: OFlags = OFlags::RDONLY
        .union(OFlags::DIRECTORY)
        .union(OFlags::NOFOLLOW)
        .union(OFlags::CLOEXEC);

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

    /// The keeper's own non-root cgroup v2 directory, opened.
    pub(super) struct Scope {
        path: PathBuf,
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
            (fstatfs(&directory).ok()?.f_type == libc::CGROUP2_SUPER_MAGIC)
                .then_some(Self { path, directory })
        }

        pub(super) fn create(&self) -> std::io::Result<Group> {
            let name = format!("{TREE_PREFIX}{}", uuid::Uuid::new_v4());
            mkdirat(&self.directory, name.as_str(), Mode::from_raw_mode(0o755))?;
            let directory: File =
                openat(&self.directory, name.as_str(), DIRECTORY, Mode::empty())?.into();
            let inode = directory.metadata()?.ino();
            Ok(Group {
                path: self.path.join(&name),
                parent: self.directory.try_clone()?,
                name,
                directory,
                inode,
            })
        }
    }

    /// One opened child cgroup. Kills go through the opened directory, so a
    /// group later created at the same path never receives one.
    pub(super) struct Group {
        pub(super) path: PathBuf,
        parent: File,
        name: String,
        directory: File,
        inode: u64,
    }

    impl Group {
        fn member(&self, name: &str, flags: OFlags) -> std::io::Result<File> {
            Ok(openat(
                &self.directory,
                name,
                flags | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::empty(),
            )?
            .into())
        }

        pub(super) fn kill(&self) {
            if let Ok(mut file) = self.member("cgroup.kill", OFlags::WRONLY) {
                let _ = file.write_all(b"1");
            }
        }

        fn removed(&self) -> bool {
            // The mandatory membership file vanishes with the removed group.
            matches!(
                self.member("cgroup.procs", OFlags::RDONLY),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound
            )
        }

        fn populated(&self) -> Option<bool> {
            let mut events = String::new();
            self.member("cgroup.events", OFlags::RDONLY)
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

        /// Remove the group if empty, never another group at its path.
        pub(super) fn remove(&self) -> bool {
            if self.removed() {
                return true;
            }
            if self.populated() != Some(false) {
                return false;
            }
            let same = statat(&self.parent, self.name.as_str(), AtFlags::SYMLINK_NOFOLLOW)
                .is_ok_and(|stat| stat.st_ino == self.inode);
            same && unlinkat(&self.parent, self.name.as_str(), AtFlags::REMOVEDIR).is_ok()
                && self.removed()
        }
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
        assert_eq!(process_id(&json!({"processId": ""})), None);
    }

    /// The incident shape: the started shell is gone, and what it left runs
    /// in another session, reparented away from it. Only its own tree's kill
    /// ends it, and the emptied tree is removed.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_tree_kill_ends_detached_descendants_and_spares_other_trees() {
        use std::time::Duration;
        let mut trees = Trees::own();
        let (Some(left), Some(other)) = (trees.create(), trees.create()) else {
            eprintln!("no delegated cgroup v2 scope; trees are disabled here");
            return;
        };
        let mut shell = fixture::run_in(&left.procs(), "setsid sleep 300 </dev/null & exit 0");
        assert!(shell.wait().unwrap().success());
        let mut unrelated = fixture::run_in(&other.procs(), "exec sleep 300");
        assert!(
            !fixture::members(&left.procs()).is_empty(),
            "the detached descendant outlives its shell inside the tree"
        );
        trees.admitted("p", "start-p", 1, Arc::clone(&left));
        trees.admitted("q", "start-q", 2, Arc::clone(&other));
        trees.replied(1, true);
        trees.replied(2, true);
        let stop = trees.of("p");
        trees.stopped(&stop);
        drop(stop);
        assert!(fixture::emptied_within(
            &left.procs(),
            Duration::from_secs(2)
        ));
        assert_eq!(
            fixture::members(&other.procs()).len(),
            1,
            "another tree is untouched"
        );
        drop(left);
        let reap_one = |trees: &mut Trees| {
            for _ in 0..200 {
                if trees.reap() == 1 {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            false
        };
        assert!(reap_one(&mut trees), "the emptied, stopped tree is removed");
        assert_eq!(trees.len(), 1);

        // A closed process whose tree emptied is removed too.
        other.kill();
        let _ = unrelated.wait();
        drop(other);
        assert_eq!(trees.reap(), 0, "a live entry is never removed");
        trees.closed("q");
        assert!(reap_one(&mut trees));
        assert_eq!(trees.len(), 0);
    }
}
