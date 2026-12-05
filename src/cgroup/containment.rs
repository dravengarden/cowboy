//! Fail-closed lifecycle ownership, not a sandbox against root or a same-user
//! process deliberately migrating itself. Persist the identity before spawn.
use serde::{Deserialize, Serialize};
use std::{io, path::PathBuf};

#[cfg(target_os = "linux")]
pub mod linux;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProcessOwner {
    pub boot: uuid::Uuid,
    pid: u32,
    pub start: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pid_namespace: Option<u64>,
}

impl ProcessOwner {
    pub fn current() -> io::Result<Self> {
        #[cfg(target_os = "linux")]
        {
            linux::owner()
        }
        #[cfg(not(target_os = "linux"))]
        {
            Err(io::Error::other("native process ownership unavailable"))
        }
    }

    pub fn exited(&self) -> io::Result<bool> {
        #[cfg(target_os = "linux")]
        {
            linux::owner_exited(self)
        }
        #[cfg(not(target_os = "linux"))]
        {
            Err(io::Error::other("native process ownership unavailable"))
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ContainmentIdentity {
    pub owner: ProcessOwner,
    pub directory: PathBuf,
    pub device: u64,
    pub inode: u64,
    /// Bind absence observations to the original cgroupfs view. Legacy
    /// identities without it cannot establish same-boot path disappearance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub root_inode: Option<u64>,
}

impl ContainmentIdentity {
    pub fn owner(&self) -> &ProcessOwner {
        &self.owner
    }
    pub fn boot(&self) -> uuid::Uuid {
        self.owner.boot
    }

    /// Passive exit proof for a retired launch. Never signal a populated
    /// group. Once empty, remove the exact group just as terminate does, so
    /// an outstanding pre-exec membership FD cannot revive the lifetime.
    pub async fn confirm_empty(&self) -> io::Result<()> {
        #[cfg(target_os = "linux")]
        {
            use std::os::unix::fs::MetadataExt as _;
            if ProcessOwner::current()?.boot != self.boot() {
                return Ok(());
            }
            match std::fs::symlink_metadata(&self.directory) {
                Ok(meta) => {
                    if !meta.is_dir() || meta.dev() != self.device || meta.ino() != self.inode {
                        return Err(io::Error::other("containment incarnation changed"));
                    }
                    let events = std::fs::read_to_string(self.directory.join("cgroup.events"))?;
                    if events
                        .lines()
                        .filter_map(|line| line.strip_prefix("populated "))
                        .collect::<Vec<_>>()
                        != ["0"]
                    {
                        return Err(io::Error::other("process tree exit unconfirmed"));
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => return Err(error),
            }
            // Revalidates the original cgroupfs root and exact identity even
            // for a missing leaf; missing ancestors never prove exit.
            self.terminate().await
        }
        #[cfg(not(target_os = "linux"))]
        Err(io::Error::other("native process containment unavailable"))
    }

    /// Caller must own explicit stop authority for this exact launch. A missing
    /// group on the original boot is safe only because rmdir closes membership:
    /// no child can subsequently join through a previously opened descriptor.
    pub async fn terminate(&self) -> io::Result<()> {
        #[cfg(target_os = "linux")]
        {
            linux::terminate(self).await
        }
        #[cfg(not(target_os = "linux"))]
        {
            Err(io::Error::other("native process containment unavailable"))
        }
    }
}

pub struct Containment {
    pub identity: ContainmentIdentity,
    #[cfg(target_os = "linux")]
    directory: std::fs::File,
}

/// A bounded observation of the original process tree. RSS sums process
/// resident sets (shared pages can be counted more than once); CPU is the
/// kernel's cumulative subtree usage, not a rate or a resource limit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ResourceSample {
    pub processes: u32,
    pub rss_bytes: u64,
    pub cpu_usage_usec: u64,
}

impl Containment {
    pub fn prepare(command: &mut tokio::process::Command) -> io::Result<Self> {
        #[cfg(target_os = "linux")]
        {
            linux::prepare(command)
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = command;
            Err(io::Error::other("native process containment unavailable"))
        }
    }

    /// Attach another command belonging to this same operation (e.g. a
    /// collector with a sidecar), through the original opened group only.
    pub fn attach(&self, command: &mut tokio::process::Command) -> io::Result<()> {
        #[cfg(target_os = "linux")]
        {
            use rustix::fs::{Mode, OFlags, openat};
            let membership = openat(
                &self.directory,
                "cgroup.procs",
                OFlags::WRONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::empty(),
            )?;
            linux::attach_before_exec(command, membership.into());
            Ok(())
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = command;
            Err(io::Error::other("native process containment unavailable"))
        }
    }

    pub fn identity(&self) -> &ContainmentIdentity {
        &self.identity
    }

    pub fn resources(&self) -> io::Result<ResourceSample> {
        #[cfg(target_os = "linux")]
        {
            linux::resources(self)
        }
        #[cfg(not(target_os = "linux"))]
        {
            Err(io::Error::other("native resource accounting unavailable"))
        }
    }

    /// Request stop through the original opened group, retaining its descriptor
    /// for accounting until the final owner is dropped. This is not exit proof.
    pub fn signal_stop(&self) -> io::Result<()> {
        #[cfg(target_os = "linux")]
        {
            linux::kill(&self.directory)
        }
        #[cfg(not(target_os = "linux"))]
        {
            Err(io::Error::other("native process containment unavailable"))
        }
    }

    pub async fn finish(self) -> io::Result<()> {
        self.identity.terminate().await
    }

    /// Stop and try to unlink this original group without waiting. Only a
    /// confirmed removal ends ownership; a pending exit keeps its descriptor.
    pub fn try_finish(&self) -> io::Result<bool> {
        #[cfg(target_os = "linux")]
        {
            linux::try_finish(&self.identity, &self.directory)
        }
        #[cfg(not(target_os = "linux"))]
        {
            Err(io::Error::other("native process containment unavailable"))
        }
    }
}

impl Drop for Containment {
    fn drop(&mut self) {
        // Only signal the opened original group. Aborting a future is not exit
        // evidence, and a replacement at this path must never receive a kill.
        #[cfg(target_os = "linux")]
        {
            let _ = linux::kill(&self.directory);
            let _ = linux::remove(&self.identity, &self.directory);
        }
    }
}
