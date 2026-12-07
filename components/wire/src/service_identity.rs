//! Stable identity and local resource namespace for one Cowboy Service.

use std::path::{Path, PathBuf};

#[cfg(feature = "full")]
use anyhow::Context as _;
use anyhow::Result;
#[cfg(feature = "full")]
use std::io::Read as _;

#[cfg(feature = "full")]
const SERVICE_ID_FILE: &str = "service-id";
const SERVICE_ID_RANDOM_BYTES: usize = 16;

pub fn valid_service_id(value: &str) -> bool {
    value.len() == 4 + SERVICE_ID_RANDOM_BYTES * 2
        && value.starts_with("svc-")
        && value[4..]
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

#[cfg(feature = "full")]
pub struct ServiceIdentity(String);

#[cfg(feature = "full")]
impl ServiceIdentity {
    pub fn as_str(&self) -> &str {
        &self.0
    }

    // The historical wire fixtures use this non-production identity. There is
    // deliberately no production string/serde/default constructor.
    #[cfg(any(test, feature = "test-fixtures"))]
    pub fn fixture() -> Self {
        Self("service-test".into())
    }
}

/// Established by core startup, not by a request, policy or journal claim.
/// Identity is not Operator authority, a state lease or an enrollment proof.
#[cfg(feature = "full")]
pub fn load_or_create(data_dir: &Path) -> Result<ServiceIdentity> {
    establish(data_dir).map(ServiceIdentity)
}

#[cfg(feature = "full")]
fn establish(data_dir: &Path) -> Result<String> {
    std::fs::create_dir_all(data_dir).context("creating Cowboy data directory")?;
    let path = data_dir.join(SERVICE_ID_FILE);
    if path.exists() {
        return read(&path);
    }

    let service_id = generate()?;
    let temporary = data_dir.join(format!(".{SERVICE_ID_FILE}.{}.tmp", std::process::id()));
    std::fs::write(&temporary, format!("{service_id}\n"))
        .context("writing temporary Cowboy Service identity")?;
    set_mode(&temporary, 0o600)?;
    match std::fs::hard_link(&temporary, &path) {
        Ok(()) => {
            std::fs::remove_file(&temporary).context("removing temporary Service identity")?;
            Ok(service_id)
        }
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            std::fs::remove_file(&temporary).context("removing raced Service identity")?;
            read(&path)
        }
        Err(error) => {
            let _ = std::fs::remove_file(&temporary);
            Err(error).context("publishing Cowboy Service identity")
        }
    }
}

pub fn service_state_dir(home: &Path, service_id: &str) -> Result<PathBuf> {
    anyhow::ensure!(valid_service_id(service_id), "invalid Cowboy Service id");
    Ok(prefer_matrix_path(
        home.join(".local/state/matrix-machine/services")
            .join(service_id),
        home.join(".local/state/cowboy-machine/services")
            .join(service_id),
    ))
}

/// Resolve only an implicit default, never redirect an explicitly supplied
/// path. Fresh installations use Matrix; existing Cowboy state remains in
/// place. Treat an unreadable or dangling entry as present so the consumer's
/// normal validation diagnoses it rather than silently starting elsewhere.
pub fn prefer_matrix_path(matrix: PathBuf, cowboy: PathBuf) -> PathBuf {
    let absent = |path: &Path| {
        std::fs::symlink_metadata(path)
            .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
    };
    if absent(&matrix) && !absent(&cowboy) {
        cowboy
    } else {
        matrix
    }
}

/// Read an already established identity for configuration-only checks. Never
/// creates a directory/identity, follows a final symlink, or waits on a FIFO.
#[cfg(feature = "full")]
pub fn inspect(data_dir: &Path) -> Result<String> {
    use std::os::unix::fs::OpenOptionsExt as _;
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC)
        .open(data_dir.join(SERVICE_ID_FILE))
        .context("telemetry policy preflight requires an existing Service identity")?;
    anyhow::ensure!(
        file.metadata()?.is_file(),
        "invalid Cowboy Service identity file"
    );
    let mut value = String::new();
    file.take(129).read_to_string(&mut value)?;
    anyhow::ensure!(value.len() <= 128, "Cowboy Service identity is too large");
    parse(value)
}

#[cfg(feature = "full")]
fn read(path: &Path) -> Result<String> {
    let value = std::fs::read_to_string(path)
        .with_context(|| format!("reading Cowboy Service identity {}", path.display()))?;
    parse(value)
}

#[cfg(feature = "full")]
fn parse(value: String) -> Result<String> {
    let value = value.trim().to_owned();
    anyhow::ensure!(valid_service_id(&value), "invalid Cowboy Service identity");
    Ok(value)
}

#[cfg(feature = "full")]
fn generate() -> Result<String> {
    let mut random = [0_u8; SERVICE_ID_RANDOM_BYTES];
    std::fs::File::open("/dev/urandom")
        .context("opening OS randomness")?
        .read_exact(&mut random)
        .context("reading OS randomness")?;
    let suffix = random
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    Ok(format!("svc-{suffix}"))
}

#[cfg(all(feature = "full", unix))]
fn set_mode(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt as _;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
}

#[cfg(all(feature = "full", not(unix)))]
fn set_mode(_path: &Path, _mode: u32) -> std::io::Result<()> {
    Ok(())
}

#[cfg(all(test, feature = "full"))]
mod tests {
    use super::*;

    #[test]
    fn generated_service_identity_is_stable_and_path_safe() {
        let root = std::env::temp_dir().join(format!(
            "cowboy-service-identity-{}-{}",
            std::process::id(),
            std::thread::current().name().unwrap_or("test")
        ));
        let _ = std::fs::remove_dir_all(&root);
        let first = load_or_create(&root).unwrap();
        let second = load_or_create(&root).unwrap();
        assert_eq!(first.as_str(), second.as_str());
        assert!(valid_service_id(first.as_str()));
        let home = root.join("home");
        let canonical = home
            .join(".local/state/matrix-machine/services")
            .join(first.as_str());
        let legacy = home
            .join(".local/state/cowboy-machine/services")
            .join(first.as_str());
        assert_eq!(service_state_dir(&home, first.as_str()).unwrap(), canonical);
        std::fs::create_dir_all(&legacy).unwrap();
        assert_eq!(service_state_dir(&home, first.as_str()).unwrap(), legacy);
        std::fs::create_dir_all(&canonical).unwrap();
        assert_eq!(service_state_dir(&home, first.as_str()).unwrap(), canonical);
        std::fs::remove_dir_all(root).unwrap();
    }
}
