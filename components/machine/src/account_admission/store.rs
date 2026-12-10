//! Atomic Machine-auth namespace. An independent, durable fence counter is
//! retained after the holder is removed; a failed reservation can consume a
//! fence, but can never reuse one.

use super::*;
use std::fs::{self, File, OpenOptions};
use std::io::{Read as _, Write as _};
use std::os::unix::fs::OpenOptionsExt as _;

pub(super) fn entries(path: &Path) -> Result<Option<fs::ReadDir>> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        result => {
            ensure!(result?.is_dir(), "invalid account admission directory");
            Ok(Some(fs::read_dir(path)?))
        }
    }
}

pub(super) fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<Option<T>> {
    // Refuse a corrupt or redirected namespace, not just a malformed record.
    if let Some(parent) = path.parent() {
        if let Some(root) = parent.parent() {
            match fs::symlink_metadata(root) {
                Ok(meta) => ensure!(meta.is_dir(), "invalid admission root"),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(error) => return Err(error.into()),
            }
        }
        match fs::symlink_metadata(parent) {
            Ok(meta) => ensure!(meta.is_dir(), "invalid admission directory"),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        }
    }
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    ensure!(file.metadata()?.is_file(), "invalid admission record");
    let mut bytes = Vec::new();
    file.take(16385).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= 16384, "admission record too large");
    Ok(Some(serde_json::from_slice(&bytes)?))
}

pub(super) fn write(root: &Path, path: &Path, value: &impl Serialize) -> Result<()> {
    crate::provider_account::prepare_private_directory(root)?;
    let temp = root.join(format!(".{}.partial", uuid::Uuid::new_v4()));
    let bytes = serde_json::to_vec(value)?;
    ensure!(bytes.len() <= 16384, "admission record too large");
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temp)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&temp, path)?;
    File::open(root)?.sync_all()?;
    File::open(root.parent().context("admission parent missing")?)?.sync_all()?;
    Ok(())
}

impl Admissions {
    pub(super) fn path(&self, key: &str) -> PathBuf {
        self.0.root.join(format!("{key}.json"))
    }

    pub(super) fn record(&self, key: &str) -> Result<Option<Reservation>> {
        let record: Option<Reservation> = read(&self.path(key))?;
        if let Some(record) = &record {
            ensure!(
                record.schema == 1
                    && key == policy::key(&record.account)
                    && record.fence > 0
                    && !record.boot_id.is_nil()
                    && !record.operation_id.is_empty()
                    && record
                        .agent_no
                        .is_none_or(|number| number > 0 && record.session_id.is_some())
                    && (record.state != AdmissionState::Spawned || record.containment.is_some())
                    && (record.systemd_unit.is_none() || record.containment.is_some())
                    && record
                        .containment
                        .as_ref()
                        .is_none_or(|identity| identity.boot() == record.boot_id),
                "invalid account admission record"
            );
        }
        Ok(record)
    }

    pub(super) fn persist(&self, key: &str, record: &Reservation) -> Result<()> {
        write(&self.0.root, &self.path(key), record)
    }

    pub(super) fn next_fence(&self, key: &str, previous: u64) -> Result<u64> {
        let path = self.0.root.join(format!("{key}.fence"));
        let prior: Option<u64> = read(&path)?;
        let next = prior
            .unwrap_or(0)
            .max(previous)
            .checked_add(1)
            .context("account admission fence exhausted")?;
        write(&self.0.root, &path, &next)?;
        Ok(next)
    }

    pub(super) fn remove(&self, key: &str) -> Result<()> {
        fs::remove_file(self.path(key))?;
        File::open(&self.0.root)?.sync_all()?;
        Ok(())
    }

    pub(super) fn keys(&self) -> Result<Vec<String>> {
        let Some(entries) = entries(&self.0.root)? else {
            return Ok(Vec::new());
        };
        let mut keys = Vec::new();
        for entry in entries {
            let path = entry?.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            let key = path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .context("invalid admission filename")?;
            ensure!(
                key.len() == 64 && key.bytes().all(|byte| byte.is_ascii_hexdigit()),
                "invalid admission filename"
            );
            keys.push(key.to_owned());
        }
        Ok(keys)
    }
}
