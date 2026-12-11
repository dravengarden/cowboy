//! Agent journal records are outside every predecessor's auth scanner.
use super::{MachinePluginStore, atomic_write, native_identity};
use crate::{
    machine_protocol::session_agents::{AgentRef, Journal},
    provider_account::{SessionAgentKey, prepare_private_directory},
};
use anyhow::{Context as _, Result, ensure};
use sha2::{Digest as _, Sha256};
use std::{collections::HashSet, fs, path::PathBuf};

#[cfg(test)]
static FAIL_ADVANCE_SYNC: std::sync::LazyLock<parking_lot::Mutex<HashSet<PathBuf>>> =
    std::sync::LazyLock::new(Default::default);

#[cfg(test)]
static FAIL_OWNER_READ: std::sync::LazyLock<parking_lot::Mutex<HashSet<PathBuf>>> =
    std::sync::LazyLock::new(Default::default);
#[cfg(test)]
static FAIL_OWNER_WRITE: std::sync::LazyLock<parking_lot::Mutex<HashSet<PathBuf>>> =
    std::sync::LazyLock::new(Default::default);

const MAX_OPERATIONS: usize = 4096;

/// A persisted full journal is an irreversible refusal fence for every new
/// operation. An abort at this boundary needs no additional tombstone.
pub(crate) fn agent_journal_exhausted(journal: &Journal) -> bool {
    journal.aborted.len() + journal.superseded.len() >= MAX_OPERATIONS
}
const MAX_BYTES: usize = 4 * 1024 * 1024;

fn valid_identity(agent: &AgentRef) -> bool {
    agent.agent_no > 0 && crate::managed_calls::valid_id(&agent.provider)
}

fn validate(journal: &Journal, session: &str) -> Result<()> {
    ensure!(
        journal.schema == 1
            && journal.session_id == session
            && crate::managed_calls::valid_id(session),
        "invalid session agent journal scope"
    );
    ensure!(
        journal.aborted.len() + journal.superseded.len() <= MAX_OPERATIONS,
        "session agent journal operation budget exceeded"
    );
    let mut ids = HashSet::new();
    for id in journal.aborted.iter().chain(&journal.superseded) {
        ensure!(
            crate::managed_calls::valid_id(id) && ids.insert(id),
            "invalid advance tombstone"
        );
    }
    match (&journal.current, &journal.last) {
        (None, None) => ensure!(
            journal.superseded.is_empty(),
            "unexpected applied operation history"
        ),
        (Some(current), Some(last)) => {
            ensure!(
                current == &last.to
                    && valid_identity(&last.from)
                    && valid_identity(&last.to)
                    && last.from.agent_no != last.to.agent_no
                    && last.from_exit.complete()
                    && crate::managed_calls::valid_id(&last.operation_id)
                    && !ids.contains(&last.operation_id),
                "invalid agent advance receipt"
            );
        }
        _ => anyhow::bail!("incomplete agent advance journal"),
    }
    Ok(())
}

fn name(session: &str) -> String {
    format!("{:x}.json", Sha256::digest(session.as_bytes()))
}

impl MachinePluginStore {
    #[cfg(test)]
    pub(crate) fn fail_next_agent_journal_sync(&self) {
        FAIL_ADVANCE_SYNC
            .lock()
            .insert(self.session_agents_root().join("advances"));
    }

    pub(crate) fn session_agents_root(&self) -> PathBuf {
        self.auth_base
            .parent()
            .expect("provider auth has a Machine root")
            .join("session-agents")
    }

    /// An absent journal is exactly legacy agent one, without recorded identity.
    pub(crate) fn session_agent_journal(&self, key: &SessionAgentKey) -> Result<Journal> {
        let session = key.session_id();
        let namespace = self.session_agents_root();
        for root in [&namespace, &namespace.join("advances")] {
            match fs::symlink_metadata(root) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    return Ok(Journal::empty(session.into()));
                }
                result => ensure!(result?.is_dir(), "invalid session agent namespace"),
            }
        }
        let root = namespace.join("advances");
        let name = name(session);
        match fs::symlink_metadata(root.join(&name)) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Journal::empty(session.into()));
            }
            result => ensure!(result?.is_file(), "invalid session agent journal"),
        }
        let journal =
            serde_json::from_slice(&native_identity::read_login_file(&root, &name, MAX_BYTES)?)?;
        validate(&journal, session)?;
        Ok(journal)
    }

    pub(crate) fn current_agent_key(&self, session: &str) -> Result<SessionAgentKey> {
        self.session_agent_journal(&SessionAgentKey::new(session, 1))
            .map(|journal| journal.current_key())
    }

    /// Called only with the broker's same-session lifecycle gate held.
    /// Keep operation IDs permanently in this bounded journal: refuse when
    /// full instead of allowing a delayed handler to cross an evicted fence.
    pub(crate) fn persist_session_agent_journal(
        &self,
        key: &SessionAgentKey,
        journal: &Journal,
    ) -> Result<()> {
        validate(journal, key.session_id())?;
        let data = serde_json::to_vec(journal)?;
        ensure!(
            data.len() <= MAX_BYTES,
            "session agent journal byte budget exceeded"
        );
        let namespace = self.session_agents_root();
        let root = namespace.join("advances");
        prepare_private_directory(&namespace)?;
        prepare_private_directory(&root)?;
        atomic_write(&root.join(name(key.session_id())), &data, 0o600)?;
        #[cfg(test)]
        ensure!(
            !FAIL_ADVANCE_SYNC.lock().remove(&root),
            "injected post-rename sync failure"
        );
        fs::File::open(&root)?.sync_all()?;
        fs::File::open(&namespace)?.sync_all()?;
        fs::File::open(
            namespace
                .parent()
                .context("session agent namespace has no Machine root")?,
        )?
        .sync_all()?;
        Ok(())
    }
}

/// New-agent records wrap the exact predecessor payload. Agent one keeps its
/// original filename and bytes, including deny-unknown-fields legacy shapes.
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct AgentRecord<T> {
    pub(super) schema: u16,
    pub(super) agent_no: u32,
    pub(super) record: T,
}

impl MachinePluginStore {
    pub(super) fn agent_record_root(
        &self,
        key: &SessionAgentKey,
        kind: &str,
        legacy: PathBuf,
    ) -> PathBuf {
        if key.agent_no() == 1 {
            legacy
        } else {
            self.session_agents_root().join(kind)
        }
    }

    pub(super) fn agent_record_name(key: &SessionAgentKey, legacy_name: &str) -> String {
        if key.agent_no() == 1 {
            legacy_name.into()
        } else {
            format!("{legacy_name}-{}.json", key.agent_no())
        }
    }

    pub(super) fn read_agent_record<T: serde::de::DeserializeOwned>(
        &self,
        key: &SessionAgentKey,
        kind: &str,
        legacy: PathBuf,
        legacy_name: &str,
        limit: usize,
    ) -> Result<Option<T>> {
        let root = self.agent_record_root(key, kind, legacy);
        if key.agent_no() != 1 {
            match fs::symlink_metadata(self.session_agents_root()) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                result => ensure!(result?.is_dir(), "invalid session agent namespace"),
            }
        }
        match fs::symlink_metadata(&root) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            result => ensure!(result?.is_dir(), "invalid agent record namespace"),
        }
        let name = Self::agent_record_name(key, legacy_name);
        match fs::symlink_metadata(root.join(&name)) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            result => ensure!(result?.is_file(), "invalid agent journal record"),
        }
        let bytes = native_identity::read_login_file(&root, &name, limit)?;
        if key.agent_no() == 1 {
            return Ok(Some(serde_json::from_slice(&bytes)?));
        }
        let wrapper: AgentRecord<T> = serde_json::from_slice(&bytes)?;
        ensure!(
            wrapper.schema == 1 && wrapper.agent_no == key.agent_no(),
            "agent record scope mismatch"
        );
        Ok(Some(wrapper.record))
    }

    pub(super) fn write_agent_record<T: serde::Serialize>(
        &self,
        key: &SessionAgentKey,
        kind: &str,
        legacy: PathBuf,
        legacy_name: &str,
        record: &T,
        limit: usize,
    ) -> Result<()> {
        let bytes = if key.agent_no() == 1 {
            serde_json::to_vec(record)?
        } else {
            serde_json::to_vec(&AgentRecord {
                schema: 1,
                agent_no: key.agent_no(),
                record,
            })?
        };
        ensure!(
            bytes.len() <= limit,
            "agent journal record exceeds read limit"
        );
        let root = self.agent_record_root(key, kind, legacy);
        if key.agent_no() != 1 {
            prepare_private_directory(&self.session_agents_root())?;
        }
        prepare_private_directory(&root)?;
        atomic_write(
            &root.join(Self::agent_record_name(key, legacy_name)),
            &bytes,
            0o600,
        )?;
        fs::File::open(&root)?.sync_all()?;
        fs::File::open(
            root.parent()
                .context("agent record has no namespace parent")?,
        )?
        .sync_all()?;
        if key.agent_no() != 1 {
            fs::File::open(
                self.session_agents_root()
                    .parent()
                    .context("session agent namespace has no Machine root")?,
            )?
            .sync_all()?;
        }
        Ok(())
    }
}

/// A broker-issued worker epoch is the durable link between registration and
/// the exact agent declaration. A Direct launch intent precedes process spawn.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LaunchOwner {
    pub session_id: String,
    pub agent_no: u32,
    pub epoch: String,
    pub direct: bool,
    pub boot: Option<uuid::Uuid>,
    pub pid: Option<u32>,
    pub exited: bool,
}

impl MachinePluginStore {
    #[cfg(test)]
    pub(crate) fn fail_next_agent_owner_read(&self, session: &str) {
        FAIL_OWNER_READ.lock().insert(
            self.session_agents_root()
                .join("launches")
                .join(name(session)),
        );
    }

    #[cfg(test)]
    pub(crate) fn fail_next_agent_owner_write(&self, session: &str) {
        FAIL_OWNER_WRITE.lock().insert(
            self.session_agents_root()
                .join("launches")
                .join(name(session)),
        );
    }

    pub(crate) fn agent_launch_owner(&self, session: &str) -> Result<Option<LaunchOwner>> {
        let root = self.session_agents_root().join("launches");
        let filename = name(session);
        #[cfg(test)]
        ensure!(
            !FAIL_OWNER_READ.lock().remove(&root.join(&filename)),
            "injected owner read failure"
        );
        match fs::symlink_metadata(root.join(&filename)) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            result => ensure!(result?.is_file(), "invalid agent launch owner"),
        }
        let owner: LaunchOwner =
            serde_json::from_slice(&native_identity::read_login_file(&root, &filename, 8192)?)?;
        ensure!(
            owner.session_id == session
                && owner.agent_no > 0
                && crate::managed_calls::valid_id(&owner.epoch),
            "invalid agent launch scope"
        );
        Ok(Some(owner))
    }

    pub(crate) fn persist_agent_launch_owner(&self, owner: &LaunchOwner) -> Result<()> {
        let namespace = self.session_agents_root();
        let root = namespace.join("launches");
        #[cfg(test)]
        ensure!(
            !FAIL_OWNER_WRITE
                .lock()
                .remove(&root.join(name(&owner.session_id))),
            "injected owner write failure"
        );
        prepare_private_directory(&namespace)?;
        prepare_private_directory(&root)?;
        atomic_write(
            &root.join(name(&owner.session_id)),
            &serde_json::to_vec(owner)?,
            0o600,
        )?;
        fs::File::open(&root)?.sync_all()?;
        fs::File::open(&namespace)?.sync_all()?;
        fs::File::open(namespace.parent().context("missing Machine root")?)?.sync_all()?;
        Ok(())
    }
}

#[cfg(test)]
static FAIL_CUSTODY_WRITE: std::sync::LazyLock<parking_lot::Mutex<HashSet<PathBuf>>> =
    std::sync::LazyLock::new(Default::default);

/// The inode of the Machine broker socket a broker bound, as `lstat` saw it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SocketIdentity {
    pub dev: u64,
    pub ino: u64,
    pub ctime_ns: i64,
}

/// A raised predecessor-era fence (req-dx7e2a).
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct EraFence {
    pub era: u64,
    pub boot: Option<uuid::Uuid>,
}

/// Durable Direct worker socket custody. A new file beside the launch and
/// exit records, which earlier Machine releases never read (req-dx7e2a).
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DirectCustody {
    pub schema: u32,
    pub boot: Option<uuid::Uuid>,
    pub socket: Option<SocketIdentity>,
    pub era: u64,
    pub fence: Option<EraFence>,
}

const CUSTODY: &str = "direct-custody.json";

impl MachinePluginStore {
    #[cfg(test)]
    pub(crate) fn fail_next_direct_custody_write(&self) {
        FAIL_CUSTODY_WRITE
            .lock()
            .insert(self.session_agents_root().join(CUSTODY));
    }

    /// `None` when no broker of this release has recorded custody.
    pub(crate) fn direct_custody(&self) -> Result<Option<DirectCustody>> {
        let root = self.session_agents_root();
        match fs::symlink_metadata(root.join(CUSTODY)) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            result => ensure!(result?.is_file(), "invalid Direct custody record"),
        }
        let record: DirectCustody =
            serde_json::from_slice(&native_identity::read_login_file(&root, CUSTODY, 4096)?)?;
        ensure!(
            record.schema == 1
                && record.boot.is_none_or(|boot| !boot.is_nil())
                && record.fence.is_none_or(|fence| fence.era == record.era),
            "invalid Direct custody record"
        );
        Ok(Some(record))
    }

    pub(crate) fn persist_direct_custody(&self, record: &DirectCustody) -> Result<()> {
        let namespace = self.session_agents_root();
        #[cfg(test)]
        ensure!(
            !FAIL_CUSTODY_WRITE.lock().remove(&namespace.join(CUSTODY)),
            "injected custody write failure"
        );
        prepare_private_directory(&namespace)?;
        atomic_write(
            &namespace.join(CUSTODY),
            &serde_json::to_vec(record)?,
            0o600,
        )?;
        fs::File::open(&namespace)?.sync_all()?;
        fs::File::open(namespace.parent().context("missing Machine root")?)?.sync_all()?;
        Ok(())
    }
}
