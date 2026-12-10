//! An inaccessible live process is a refusal, not a negative observation.
use super::{Identity, budget, identity};
use anyhow::{Context as _, Result, ensure};
use std::collections::HashSet;
use std::fs;
use std::io;
use std::os::unix::ffi::OsStrExt as _;
use std::path::Path;
use std::time::Instant;

pub(super) fn require_host_visibility() -> Result<()> {
    // Cheap failure before walking a cache on ordinary non-privileged Machines.
    fs::read_dir("/proc/1/fd").context("host-wide process descriptor visibility unavailable")?;
    fs::File::open("/proc/1/maps").context("host-wide process map visibility unavailable")?;
    let mountinfo = fs::read_to_string("/proc/self/mountinfo")?;
    ensure!(
        !mountinfo.lines().any(|line| line.contains(" /proc ")
            && line.contains("hidepid=")
            && !line.contains("hidepid=0")),
        "proc filesystem obscures processes"
    );
    Ok(())
}

struct Candidate<'a> {
    path: &'a Path,
    ids: &'a HashSet<Identity>,
    own_fd: i32,
    deadline: Instant,
    authorized: &'a dyn Fn() -> bool,
}

impl Candidate<'_> {
    fn check(&self) -> Result<()> {
        budget(self.deadline)?;
        ensure!((self.authorized)(), "Cargo reclaim authority changed");
        Ok(())
    }

    fn verify_path(&self, path: &Path) -> Result<()> {
        let raw = path.as_os_str().as_bytes();
        let path = Path::new(std::ffi::OsStr::from_bytes(
            raw.strip_suffix(b" (deleted)").unwrap_or(raw),
        ));
        ensure!(
            !path.starts_with(self.path),
            "live process refers to Cargo incremental path"
        );
        Ok(())
    }

    fn link(&self, link: &Path) -> Result<()> {
        self.check()?;
        match fs::read_link(link) {
            Ok(path) => self.verify_path(&path)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        }
        match fs::metadata(link) {
            Ok(meta) => ensure!(
                !self.ids.contains(&identity(&meta)),
                "live process refers to Cargo incremental identity"
            ),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        Ok(())
    }

    fn maps(&self, process: &Path) -> Result<()> {
        for line in fs::read_to_string(process.join("maps"))?.lines() {
            self.check()?;
            let mut fields = line.split_whitespace();
            let device = fields.nth(3).context("invalid process map device")?;
            let inode = fields
                .next()
                .context("invalid process map inode")?
                .parse::<u64>()?;
            let (major, minor) = device
                .split_once(':')
                .context("invalid process map device")?;
            let dev = libc::makedev(
                u32::from_str_radix(major, 16)?,
                u32::from_str_radix(minor, 16)?,
            );
            ensure!(
                inode == 0 || !self.ids.contains(&(dev, inode)),
                "live process maps Cargo incremental identity"
            );
            let path = fields.collect::<Vec<_>>().join(" ");
            self.verify_path(Path::new(&path))?;
        }
        Ok(())
    }

    fn environment(&self, process: &Path) -> Result<()> {
        // Values are never logged or retained. Only Cargo path variables are
        // relevant; an inherited workspace hash template is not a resolved path.
        for entry in fs::read(process.join("environ"))?.split(|byte| *byte == 0) {
            self.check()?;
            let Some(value) = entry
                .strip_prefix(b"CARGO_BUILD_BUILD_DIR=")
                .or_else(|| entry.strip_prefix(b"CARGO_TARGET_DIR="))
                .or_else(|| entry.strip_prefix(b"TMPDIR="))
            else {
                continue;
            };
            let value = Path::new(std::ffi::OsStr::from_bytes(value));
            if value.is_absolute() {
                self.verify_path(value)?;
                if !value.as_os_str().as_bytes().contains(&b'{') {
                    ensure!(
                        !self.path.starts_with(value),
                        "live process declares the Cargo incremental parent"
                    );
                }
            }
        }
        Ok(())
    }

    fn task(&self, task: &Path, own_process: bool) -> Result<()> {
        for name in ["cwd", "root", "exe"] {
            self.link(&task.join(name))?;
        }
        for entry in fs::read_dir(task.join("fd"))? {
            self.check()?;
            let entry = entry?;
            if own_process && entry.file_name().to_string_lossy().parse::<i32>() == Ok(self.own_fd)
            {
                continue;
            }
            self.link(&entry.path())?;
        }
        Ok(())
    }

    fn process(&self, process: &Path) -> Result<()> {
        self.check()?;
        let status = fs::read_to_string(process.join("status"))?;
        if status.lines().any(|line| {
            line.starts_with("State:\tZ") || line.starts_with("State:\tX") || line == "Kthread:\t1"
        }) {
            return Ok(());
        }
        let own_process = process
            .file_name()
            .is_some_and(|name| name.to_string_lossy().parse::<u32>() == Ok(std::process::id()));
        // The reclaimer inherits the host template, but no resolved build path.
        // Its descriptor exclusion is limited to the exact retained tree handle.
        if !own_process {
            self.environment(process)?;
        }
        self.maps(process)?;
        for task in fs::read_dir(process.join("task"))? {
            self.check()?;
            let task = task?.path();
            if let Err(error) = self.task(&task, own_process)
                && !vanished(&task, &error)
            {
                return Err(error);
            }
        }
        Ok(())
    }
}

fn vanished(path: &Path, error: &anyhow::Error) -> bool {
    error
        .downcast_ref::<io::Error>()
        .is_some_and(|e| e.kind() == io::ErrorKind::NotFound)
        && fs::symlink_metadata(path).is_err_and(|e| e.kind() == io::ErrorKind::NotFound)
}

pub(super) fn no_references(
    path: &Path,
    ids: &HashSet<Identity>,
    own_fd: i32,
    deadline: Instant,
    authorized: &dyn Fn() -> bool,
) -> Result<()> {
    let candidate = Candidate {
        path,
        ids,
        own_fd,
        deadline,
        authorized,
    };
    for entry in fs::read_dir("/proc")? {
        candidate.check()?;
        let entry = entry?;
        if entry.file_name().to_string_lossy().parse::<u32>().is_err() {
            continue;
        }
        let process = entry.path();
        if let Err(error) = candidate.process(&process)
            && !vanished(&process, &error)
        {
            // No user, path or environment values are logged.
            return Err(error.context("process reference observation refused"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    use std::time::Duration;

    #[test]
    fn reference_to_an_alias_is_not_mistaken_for_an_unused_inode() {
        let dir = tempfile::tempdir().unwrap();
        let original = dir.path().join("incremental");
        fs::create_dir(&original).unwrap();
        let file = original.join("state");
        fs::write(&file, "state").unwrap();
        let alias = dir.path().join("alias");
        fs::hard_link(&file, &alias).unwrap();
        let link = dir.path().join("fd");
        symlink(&alias, &link).unwrap();
        let ids = HashSet::from([identity(&fs::metadata(&file).unwrap())]);
        let candidate = Candidate {
            path: &original,
            ids: &ids,
            own_fd: -1,
            deadline: Instant::now() + Duration::from_secs(1),
            authorized: &|| true,
        };
        assert!(candidate.link(&link).is_err());
        assert!(candidate.verify_path(&file).is_err());
        assert!(candidate.verify_path(&alias).is_ok());
    }
}
