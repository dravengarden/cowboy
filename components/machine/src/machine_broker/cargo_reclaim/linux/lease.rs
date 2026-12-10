//! Momentary read-lease probes catch writers that do not hold Cargo's locks.
//! A lease is never retained while walking the filesystem or awaiting I/O.
use anyhow::{Result, ensure};
use std::fs::File;
use std::io;
use std::os::fd::AsRawFd as _;

#[cfg(any(target_arch = "x86_64", target_arch = "aarch64"))]
#[allow(unsafe_code)]
pub(super) fn probe(file: File) -> Result<File> {
    // Linux F_SETOWN_EX with F_OWNER_TID directs a possible lease-break SIGIO
    // to this thread alone, not the broker. Block it during the two syscalls.
    #[repr(C)]
    struct Owner {
        kind: libc::c_int,
        pid: libc::pid_t,
    }
    const F_SETOWN_EX: libc::c_int = 15;
    const F_OWNER_TID: libc::c_int = 0;
    // SAFETY: gettid takes no arguments. All fcntl and signal calls below
    // use the live owned descriptor and stack-allocated C ABI structs, and
    // the mask is restored only after the lease has been released or closed.
    let owner = Owner {
        kind: F_OWNER_TID,
        pid: unsafe { libc::gettid() },
    };
    let fd = file.as_raw_fd();
    ensure!(
        unsafe { libc::fcntl(fd, F_SETOWN_EX, &raw const owner) } != -1,
        "cannot direct Cargo lease notification to the probing thread"
    );
    let mut set: libc::sigset_t = unsafe { std::mem::zeroed() };
    let mut previous: libc::sigset_t = unsafe { std::mem::zeroed() };
    unsafe {
        libc::sigemptyset(&raw mut set);
        libc::sigaddset(&raw mut set, libc::SIGIO);
    }
    let mask = unsafe { libc::pthread_sigmask(libc::SIG_BLOCK, &raw const set, &raw mut previous) };
    if mask != 0 {
        return Err(io::Error::from_raw_os_error(mask).into());
    }
    let rc = unsafe { libc::fcntl(fd, libc::F_SETLEASE, libc::F_RDLCK) };
    let acquired = if rc == -1 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    };
    let released = if rc == -1 || unsafe { libc::fcntl(fd, libc::F_SETLEASE, libc::F_UNLCK) } != -1
    {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    };
    // Close the only lease-owning descriptor before restoring the thread's
    // signal mask on an unlock failure.
    let result = acquired.and(released).map(|()| file);
    // A pending break notification means a writer raced the probe.
    let timeout = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    let notified =
        unsafe { libc::sigtimedwait(&raw const set, std::ptr::null_mut(), &raw const timeout) };
    let restored = unsafe {
        libc::pthread_sigmask(libc::SIG_SETMASK, &raw const previous, std::ptr::null_mut())
    };
    ensure!(
        restored == 0,
        "cannot restore Cargo lease probe signal mask"
    );
    ensure!(
        notified != libc::SIGIO,
        "a writer raced the Cargo lease probe"
    );
    result.map_err(Into::into)
}

#[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
pub(super) fn probe(_file: File) -> Result<File> {
    anyhow::bail!("Cargo read-lease probing unsupported on this architecture")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[allow(unsafe_code)]
    fn writable_open_file_refuses_a_read_lease() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("state");
        std::fs::write(&path, "state").unwrap();
        let writer = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
        assert!(probe(File::open(&path).unwrap()).is_err());
        drop(writer);
        let reader = probe(File::open(&path).unwrap()).unwrap();
        // SAFETY: the descriptor is live and F_GETLEASE has no third argument.
        assert_eq!(
            unsafe { libc::fcntl(reader.as_raw_fd(), libc::F_GETLEASE) },
            libc::F_UNLCK
        );
    }
}
