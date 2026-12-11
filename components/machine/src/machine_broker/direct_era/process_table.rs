//! Platform process tables for the predecessor-era proof. Only processes of
//! the broker's uid are listed; their command names prefilter candidates, so
//! arguments of unrelated processes are never read.

use std::{ffi::OsString, io, sync::Arc};

/// One live, non-zombie process. `command` is `Ok(None)` once it is gone.
pub(in crate::machine_broker) struct ProcessEntry {
    pub pid: u32,
    pub command: io::Result<Option<Vec<u8>>>,
}

pub(in crate::machine_broker) trait ProcessTable: Send + Sync {
    /// An error means the table cannot be enumerated: never proof.
    fn processes(&self) -> io::Result<Vec<ProcessEntry>>;
    /// `Ok(None)` when the process is gone.
    fn arguments(&self, pid: u32) -> io::Result<Option<Vec<OsString>>>;
    /// Whether a process whose identity could not be read is still alive.
    fn alive(&self, pid: u32) -> io::Result<bool>;
    /// Observable bytes of the kernel's command name (Linux 15, macOS
    /// `MAXCOMLEN - 1` = 15).
    fn command_name_limit(&self) -> usize;
}

pub(super) fn platform() -> Arc<dyn ProcessTable> {
    #[cfg(target_os = "linux")]
    {
        Arc::new(linux::Table)
    }
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::Table)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        Arc::new(Unavailable)
    }
}

/// A platform without an enumerator never proves absence.
#[cfg(not(any(target_os = "linux", target_os = "macos")))]
struct Unavailable;

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
impl ProcessTable for Unavailable {
    fn processes(&self) -> io::Result<Vec<ProcessEntry>> {
        Err(io::Error::other("process enumeration unavailable"))
    }
    fn arguments(&self, _: u32) -> io::Result<Option<Vec<OsString>>> {
        Err(io::Error::other("process enumeration unavailable"))
    }
    fn alive(&self, _: u32) -> io::Result<bool> {
        Ok(true)
    }
    fn command_name_limit(&self) -> usize {
        0
    }
}

fn gone(error: &io::Error) -> bool {
    error.kind() == io::ErrorKind::NotFound
        || error.raw_os_error() == Some(rustix::io::Errno::SRCH.raw_os_error())
}

#[cfg(target_os = "linux")]
mod linux {
    use super::{ProcessEntry, ProcessTable, gone};
    use std::{ffi::OsString, io, os::unix::ffi::OsStringExt as _};

    pub(super) struct Table;

    /// `(state, real uid, effective uid)` from `/proc/<pid>/status`.
    fn status(pid: u32) -> io::Result<(char, u32, u32)> {
        let status = std::fs::read_to_string(format!("/proc/{pid}/status"))?;
        let field = |name: &str| {
            status
                .lines()
                .find_map(|line| line.strip_prefix(name))
                .map(str::trim)
                .ok_or_else(|| io::Error::other(format!("process {pid} status lacks {name}")))
        };
        let state = field("State:")?.chars().next().unwrap_or('?');
        let mut uids = field("Uid:")?.split_whitespace().map(str::parse::<u32>);
        let mut uid = || {
            uids.next()
                .and_then(Result::ok)
                .ok_or_else(|| io::Error::other(format!("process {pid} uid unreadable")))
        };
        Ok((state, uid()?, uid()?))
    }

    fn command(pid: u32) -> io::Result<Option<Vec<u8>>> {
        match std::fs::read(format!("/proc/{pid}/comm")) {
            Ok(mut bytes) => {
                if bytes.last() == Some(&b'\n') {
                    bytes.pop();
                }
                Ok(Some(bytes))
            }
            Err(error) if gone(&error) => Ok(None),
            Err(error) => Err(error),
        }
    }

    impl ProcessTable for Table {
        fn processes(&self) -> io::Result<Vec<ProcessEntry>> {
            let uid = rustix::process::getuid().as_raw();
            let mut entries = Vec::new();
            for entry in std::fs::read_dir("/proc")? {
                let Some(pid) = entry?
                    .file_name()
                    .to_str()
                    .and_then(|name| name.parse::<u32>().ok())
                else {
                    continue;
                };
                match status(pid) {
                    Err(error) if gone(&error) => continue,
                    // An unreadable owner cannot exclude the process; its
                    // command name decides whether it is a candidate.
                    Err(_) => {}
                    Ok((state, real, effective)) => {
                        if matches!(state, 'Z' | 'X') || (real != uid && effective != uid) {
                            continue;
                        }
                    }
                }
                entries.push(ProcessEntry {
                    pid,
                    command: command(pid),
                });
            }
            Ok(entries)
        }

        fn arguments(&self, pid: u32) -> io::Result<Option<Vec<OsString>>> {
            let bytes = match std::fs::read(format!("/proc/{pid}/cmdline")) {
                Ok(bytes) => bytes,
                Err(error) if gone(&error) => return Ok(None),
                Err(error) => return Err(error),
            };
            // An exiting process exposes no arguments; liveness decides.
            if bytes.is_empty() {
                return Err(io::Error::other("empty argument vector"));
            }
            let bytes = bytes.strip_suffix(b"\0").unwrap_or(&bytes);
            Ok(Some(
                bytes
                    .split(|byte| *byte == 0)
                    .map(|argument| OsString::from_vec(argument.to_vec()))
                    .collect(),
            ))
        }

        fn alive(&self, pid: u32) -> io::Result<bool> {
            match status(pid) {
                Ok((state, ..)) => Ok(!matches!(state, 'Z' | 'X')),
                Err(error) if gone(&error) => Ok(false),
                Err(error) => Err(error),
            }
        }

        fn command_name_limit(&self) -> usize {
            15
        }
    }
}

#[cfg(target_os = "macos")]
#[allow(
    unsafe_code,
    reason = "libproc and sysctl process-table reads into owned buffers"
)]
mod macos {
    use super::{ProcessEntry, ProcessTable, gone};
    use std::{ffi::OsString, io, os::unix::ffi::OsStringExt as _};

    pub(super) struct Table;

    /// `PROC_UID_ONLY` from `<sys/proc_info.h>`: the kernel filters by uid.
    const PROC_UID_ONLY: u32 = 4;

    /// libproc reports failure as a zero count, possibly without errno.
    fn libproc_error(call: &str) -> io::Error {
        let error = io::Error::last_os_error();
        if error.raw_os_error().is_some_and(|code| code != 0) {
            error
        } else {
            io::Error::other(format!("{call} failed"))
        }
    }

    /// Bounded growth: a table that keeps filling the buffer is never proof.
    const PID_LIST_ATTEMPTS: usize = 8;

    fn pids(uid: u32) -> io::Result<Vec<u32>> {
        const SLOT: usize = std::mem::size_of::<libc::c_int>();
        // SAFETY: a null buffer asks only for the required byte count.
        let needed = unsafe { libc::proc_listpids(PROC_UID_ONLY, uid, std::ptr::null_mut(), 0) };
        if needed <= 0 {
            return Err(libproc_error("proc_listpids"));
        }
        let mut capacity = usize::try_from(needed).map_err(io::Error::other)? / SLOT + 64;
        for _ in 0..PID_LIST_ATTEMPTS {
            let mut pids = vec![0 as libc::c_int; capacity];
            let bytes = libc::c_int::try_from(capacity * SLOT).map_err(io::Error::other)?;
            // SAFETY: the buffer holds `bytes` bytes of `c_int` slots.
            let written =
                unsafe { libc::proc_listpids(PROC_UID_ONLY, uid, pids.as_mut_ptr().cast(), bytes) };
            if written <= 0 {
                return Err(libproc_error("proc_listpids"));
            }
            if written >= bytes {
                // A full buffer may have been truncated silently.
                capacity *= 2;
                continue;
            }
            pids.truncate(usize::try_from(written).map_err(io::Error::other)? / SLOT);
            return Ok(pids
                .into_iter()
                .filter_map(|pid| u32::try_from(pid).ok().filter(|pid| *pid != 0))
                .collect());
        }
        Err(io::Error::other(
            "process table kept growing during enumeration",
        ))
    }

    /// `Ok(None)` once the process is gone; zombies are reported as gone.
    fn short_info(pid: u32) -> io::Result<Option<libc::proc_bsdshortinfo>> {
        let mut info: libc::proc_bsdshortinfo = unsafe { std::mem::zeroed() };
        let size = libc::c_int::try_from(std::mem::size_of::<libc::proc_bsdshortinfo>())
            .map_err(io::Error::other)?;
        let pid = libc::c_int::try_from(pid).map_err(io::Error::other)?;
        // SAFETY: `info` is a writable, correctly sized proc_bsdshortinfo.
        let written = unsafe {
            libc::proc_pidinfo(
                pid,
                libc::PROC_PIDT_SHORTBSDINFO,
                0,
                std::ptr::from_mut(&mut info).cast(),
                size,
            )
        };
        if written == size {
            return Ok((info.pbsi_status != libc::SZOMB).then_some(info));
        }
        if written > 0 {
            return Err(io::Error::other("short process information"));
        }
        let error = io::Error::last_os_error();
        if gone(&error) { Ok(None) } else { Err(error) }
    }

    fn argmax() -> io::Result<usize> {
        let mut name = [libc::CTL_KERN, libc::KERN_ARGMAX];
        let mut value: libc::c_int = 0;
        let mut size = std::mem::size_of::<libc::c_int>();
        // SAFETY: `value` and `size` describe one writable c_int.
        let result = unsafe {
            libc::sysctl(
                name.as_mut_ptr(),
                2,
                std::ptr::from_mut(&mut value).cast(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
        usize::try_from(value).map_err(io::Error::other)
    }

    /// `KERN_PROCARGS2`: `argc`, the executable path, padding, then argv.
    fn parse_procargs(buffer: &[u8]) -> io::Result<Vec<OsString>> {
        let invalid = || io::Error::other("malformed process arguments");
        let count = buffer
            .get(..4)
            .and_then(|bytes| <[u8; 4]>::try_from(bytes).ok())
            .map(i32::from_ne_bytes)
            .and_then(|count| usize::try_from(count).ok())
            .ok_or_else(invalid)?;
        let rest = &buffer[4..];
        let path_end = rest
            .iter()
            .position(|byte| *byte == 0)
            .ok_or_else(invalid)?;
        let mut rest = &rest[path_end..];
        while let Some((0, tail)) = rest.split_first() {
            rest = tail;
        }
        let arguments: Vec<OsString> = rest
            .split(|byte| *byte == 0)
            .take(count)
            .map(|argument| OsString::from_vec(argument.to_vec()))
            .collect();
        if arguments.len() != count {
            return Err(invalid());
        }
        Ok(arguments)
    }

    impl ProcessTable for Table {
        fn processes(&self) -> io::Result<Vec<ProcessEntry>> {
            let uid = rustix::process::getuid().as_raw();
            let mut entries = Vec::new();
            for pid in pids(uid)? {
                let command = short_info(pid).map(|info| {
                    info.map(|info| {
                        info.pbsi_comm
                            .iter()
                            .take_while(|byte| **byte != 0)
                            .map(|byte| byte.cast_unsigned())
                            .collect()
                    })
                });
                if matches!(command, Ok(None)) {
                    continue;
                }
                entries.push(ProcessEntry { pid, command });
            }
            Ok(entries)
        }

        fn arguments(&self, pid: u32) -> io::Result<Option<Vec<OsString>>> {
            let mut buffer = vec![0u8; argmax()?];
            let mut size = buffer.len();
            let mut name = [
                libc::CTL_KERN,
                libc::KERN_PROCARGS2,
                libc::c_int::try_from(pid).map_err(io::Error::other)?,
            ];
            // SAFETY: `buffer` is writable for `size` bytes.
            let result = unsafe {
                libc::sysctl(
                    name.as_mut_ptr(),
                    3,
                    buffer.as_mut_ptr().cast(),
                    &mut size,
                    std::ptr::null_mut(),
                    0,
                )
            };
            if result != 0 {
                let error = io::Error::last_os_error();
                // EINVAL also reports an exiting process; liveness decides.
                return if gone(&error) { Ok(None) } else { Err(error) };
            }
            buffer.truncate(size);
            parse_procargs(&buffer).map(Some)
        }

        fn alive(&self, pid: u32) -> io::Result<bool> {
            let pid = rustix::process::Pid::from_raw(i32::try_from(pid).map_err(io::Error::other)?)
                .ok_or_else(|| io::Error::other("invalid process id"))?;
            match rustix::process::test_kill_process(pid) {
                Ok(()) => Ok(true),
                Err(rustix::io::Errno::SRCH) => Ok(false),
                Err(error) => Err(error.into()),
            }
        }

        fn command_name_limit(&self) -> usize {
            // XNU NUL-terminates `pbsi_comm[MAXCOMLEN - 1]`.
            libc::MAXCOMLEN - 1
        }
    }
}
