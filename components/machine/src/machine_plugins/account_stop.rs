//! Durable per-session account-stop intent, not proof of process exit or logout.
use super::{MachinePluginStore, native_identity};
use crate::provider_account::{ProviderAccountId, SessionAgentKey};
use anyhow::{Result, ensure};
use sha2::{Digest as _, Sha256};
use std::{fs, path::PathBuf};
mod portable_carry;
pub mod transition;
mod worker_exit;
pub use portable_carry::PortableReplicaCarryEvidence;
pub use worker_exit::SystemdWorker;
pub use worker_exit::VerifiedReleaseCarry;

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Admission {
    operation: String,
    launch: uuid::Uuid,
    binding: worker_exit::WorkerBinding,
}

fn managed_marker(bytes: &[u8]) -> Result<Option<(Admission, bool)>> {
    let value: serde_json::Value = serde_json::from_slice(bytes)?;
    if value.get(0).and_then(serde_json::Value::as_u64) != Some(3) {
        return Ok(None);
    }
    let (_, _, _, _, admission, stopped): (
        u32,
        String,
        ProviderAccountId,
        String,
        Admission,
        bool,
    ) = serde_json::from_slice(bytes)?;
    ensure!(
        crate::managed_calls::valid_id(&admission.operation),
        "invalid admission operation"
    );
    ensure!(!admission.launch.is_nil(), "invalid admission launch");
    admission.binding.validate()?;
    Ok(Some((admission, stopped)))
}

fn marker_name(session: &str) -> String {
    format!("{:x}", Sha256::digest(session.as_bytes()))
}

#[cfg(test)]
pub(super) fn marker_name_for_test(session: &str) -> String {
    marker_name(session)
}

fn decode_marker(
    bytes: &[u8],
    key: &SessionAgentKey,
) -> Result<(String, ProviderAccountId, Option<String>)> {
    #[derive(serde::Deserialize)]
    #[serde(untagged)]
    enum Record {
        Legacy((u32, String, ProviderAccountId)),
        Scoped((u32, String, ProviderAccountId, String)),
        Managed((u32, String, ProviderAccountId, String, Admission, bool)),
    }
    let (session, account, command) = match serde_json::from_slice(bytes)? {
        Record::Legacy((schema, session, account)) => {
            ensure!(schema == 1, "invalid account stop schema");
            (session, account, None)
        }
        Record::Scoped((schema, session, account, command)) => {
            ensure!(
                schema == 2 && crate::managed_calls::valid_id(&command),
                "invalid account stop command"
            );
            (session, account, Some(command))
        }
        Record::Managed((schema, session, account, command, admission, stopped)) => {
            ensure!(!admission.launch.is_nil(), "invalid admission launch");
            ensure!(
                schema == 3
                    && crate::managed_calls::valid_id(&command)
                    && crate::managed_calls::valid_id(&admission.operation),
                "invalid managed stop"
            );
            admission.binding.validate()?;
            if !stopped {
                ensure!(
                    command
                        == crate::provider_account::account_stop_command_id(
                            &format!("migration:{}", admission.operation),
                            key,
                            &account
                        ),
                    "released stop operation mismatch"
                );
            }
            (session, account, Some(command))
        }
    };
    ensure!(
        session == key.session_id()
            && !session.is_empty()
            && session.len() <= 512
            && !session.contains('\0')
            && !account.is_default(),
        "invalid account stop record"
    );
    Ok((session, account, command))
}

impl MachinePluginStore {
    /// Validate the complete recovery set before any process-stop effect.
    pub fn account_stops(&self) -> Result<Vec<(SessionAgentKey, ProviderAccountId)>> {
        let mut stops = Vec::new();
        let legacy = self.account_stop_root();
        for (root, legacy_slot) in [
            (legacy, true),
            (self.session_agents_root().join("account-stops"), false),
        ] {
            match fs::symlink_metadata(&root) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                result => ensure!(result?.is_dir(), "invalid account stop namespace"),
            }
            for (index, entry) in fs::read_dir(&root)?.enumerate() {
                ensure!(index < 65536, "account stop recovery budget exceeded");
                let name = entry?
                    .file_name()
                    .into_string()
                    .map_err(|_| anyhow::anyhow!("invalid account stop filename"))?;
                if name.starts_with('.') && name.ends_with(".partial") {
                    continue;
                }
                let raw = native_identity::read_login_file(&root, &name, 8192)?;
                let (number, value) = if legacy_slot {
                    (1, serde_json::from_slice::<serde_json::Value>(&raw)?)
                } else {
                    let wrapper: super::session_agents::AgentRecord<serde_json::Value> =
                        serde_json::from_slice(&raw)?;
                    ensure!(
                        wrapper.schema == 1 && wrapper.agent_no > 1,
                        "invalid agent stop wrapper"
                    );
                    (wrapper.agent_no, wrapper.record)
                };
                let session = value
                    .get(1)
                    .and_then(serde_json::Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("invalid account stop record"))?;
                let key = SessionAgentKey::new(session, number);
                ensure!(
                    Self::agent_record_name(&key, &marker_name(session)) == name,
                    "invalid account stop recovery record"
                );
                let bytes = serde_json::to_vec(&value)?;
                let (_, account, _) = decode_marker(&bytes, &key)?;
                if managed_marker(&bytes)?.is_none_or(|(_, stopped)| stopped) {
                    stops.push((key, account));
                }
            }
        }
        stops.sort_by(|(left, _), (right, _)| {
            (left.session_id(), left.agent_no()).cmp(&(right.session_id(), right.agent_no()))
        });
        Ok(stops)
    }

    fn read_account_stop_record(&self, key: &SessionAgentKey) -> Result<Option<Vec<u8>>> {
        let value: Option<serde_json::Value> = self.read_agent_record(
            key,
            "account-stops",
            self.account_stop_root(),
            &marker_name(key.session_id()),
            8192,
        )?;
        value
            .map(|value| serde_json::to_vec(&value).map_err(Into::into))
            .transpose()
    }

    fn write_account_stop_record<T: serde::Serialize>(
        &self,
        key: &SessionAgentKey,
        record: &T,
    ) -> Result<()> {
        self.write_agent_record(
            key,
            "account-stops",
            self.account_stop_root(),
            &marker_name(key.session_id()),
            record,
            8192,
        )
    }

    pub fn account_stop_matches(&self, session: &str, account: &ProviderAccountId) -> Result<bool> {
        let key = self.current_agent_key(session)?;
        if !self.account_session_stopped(session)? {
            return Ok(false);
        }
        let Some(bytes) = self.read_account_stop_record(&key)? else {
            return Ok(false);
        };
        let (record_session, record_account, _) = decode_marker(&bytes, &key)?;
        Ok(record_session == session && record_account == *account)
    }

    pub fn account_stop_command(
        &self,
        session: &str,
        account: &ProviderAccountId,
    ) -> Result<Option<String>> {
        let key = self.current_agent_key(session)?;
        if !self.account_stop_matches(session, account)? {
            return Ok(None);
        }
        let Some(bytes) = self.read_account_stop_record(&key)? else {
            return Ok(None);
        };
        Ok(decode_marker(&bytes, &key)?.2)
    }

    fn account_stop_root(&self) -> PathBuf {
        self.auth_base.join("session-account-stops")
    }

    /// Any present marker (including damaged state) refuses admission. No
    /// account-bearing launch declaration is needed to fence a reconnecting peer.
    pub fn account_session_stopped(&self, session: &str) -> Result<bool> {
        let key = self.current_agent_key(session)?;
        let bytes = match self.read_account_stop_record(&key) {
            Ok(Some(bytes)) => bytes,
            Ok(None) => return Ok(false),
            Err(_) => return Ok(true), // damaged evidence continues fencing
        };
        let Ok((record_session, account, _)) = decode_marker(&bytes, &key) else {
            return Ok(true);
        };
        if record_session != session {
            return Ok(true);
        }
        let Some((admission, stopped)) = managed_marker(&bytes)? else {
            return Ok(true);
        };
        if stopped {
            return Ok(true);
        }
        Ok(!self.account_worker_exit(&key)?.is_some_and(|worker| {
            worker.account == account && worker.binding.as_ref() == Some(&admission.binding)
        }))
    }

    /// Persist intent before the broker reports or attempts a stop. Replays are
    /// idempotent; no operation here removes the fence or touches credentials.
    #[cfg(any(test, feature = "test-support"))]
    pub fn stop_account_session(&self, session: &str, account: &ProviderAccountId) -> Result<()> {
        self.persist_account_stop(session, account, None)
    }

    pub fn stop_account_session_scoped(
        &self,
        session: &str,
        account: &ProviderAccountId,
        command: &str,
    ) -> Result<()> {
        ensure!(
            crate::managed_calls::valid_id(command),
            "invalid account stop command"
        );
        self.persist_account_stop(session, account, Some(command))
    }

    fn persist_account_stop(
        &self,
        session: &str,
        account: &ProviderAccountId,
        command: Option<&str>,
    ) -> Result<()> {
        ensure!(!account.is_default(), "named account required");
        ensure!(
            !session.is_empty() && session.len() <= 512 && !session.contains('\0'),
            "invalid session identity"
        );
        let _guard = self.auth_candidates.lock();
        self.persist_account_stop_locked(session, account, command)
    }

    /// [`Self::persist_account_stop`] for a caller holding `auth_candidates`.
    fn persist_account_stop_locked(
        &self,
        session: &str,
        account: &ProviderAccountId,
        command: Option<&str>,
    ) -> Result<()> {
        let key = self.current_agent_key(session)?;
        let previous = self.read_account_stop_record(&key)?;
        if let Some(bytes) = &previous {
            let (record_session, record_account, _) = decode_marker(bytes, &key)?;
            ensure!(
                record_session == session && record_account == *account,
                "account stop scope mismatch"
            );
        }
        let current_command = previous
            .as_ref()
            .map(|bytes| decode_marker(bytes, &key))
            .transpose()?
            .and_then(|record| record.2);
        let admission = previous
            .as_ref()
            .map(|bytes| managed_marker(bytes))
            .transpose()?
            .flatten();
        if previous.is_none()
            || admission.as_ref().is_some_and(|(_, stopped)| !stopped)
            || command.is_some_and(|command| current_command.as_deref() != Some(command))
        {
            if let Some((admission, _)) = admission {
                self.write_account_stop_record(
                    &key,
                    &(
                        3u32,
                        session,
                        account,
                        command
                            .or(current_command.as_deref())
                            .ok_or_else(|| anyhow::anyhow!("missing managed stop command"))?,
                        admission,
                        true,
                    ),
                )?;
            } else if let Some(command) = command {
                self.write_account_stop_record(&key, &(2u32, session, account, command))?;
            } else {
                self.write_account_stop_record(&key, &(1u32, session, account))?;
            }
        } else {
            // A retry re-syncs the committed marker after a lost response.
            let root = self.agent_record_root(&key, "account-stops", self.account_stop_root());
            fs::File::open(&root)?.sync_all()?;
            fs::File::open(root.parent().expect("stop root parent"))?.sync_all()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::machine_protocol::Platform;

    #[test]
    fn stops_survive_reopen_and_damaged_markers_still_refuse() {
        let temp = tempfile::tempdir().unwrap();
        let open =
            || MachinePluginStore::new(temp.path(), Platform::Linux, "x86_64".into()).unwrap();
        let store = open();
        let account = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        assert!(!store.account_session_stopped("session").unwrap());
        assert!(
            store
                .stop_account_session("session", &ProviderAccountId::default())
                .is_err()
        );
        store.stop_account_session("session", &account).unwrap();
        store.stop_account_session("session", &account).unwrap();
        fs::write(
            store.account_stop_root().join(".unfinished.partial"),
            b"not committed",
        )
        .unwrap();
        assert_eq!(
            store.account_stops().unwrap(),
            vec![(SessionAgentKey::new("session", 1), account.clone())]
        );
        assert!(store.account_stop_matches("session", &account).unwrap());
        let other = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        assert!(!store.account_stop_matches("session", &other).unwrap());
        assert!(store.stop_account_session("session", &other).is_err());
        let marker = store.account_stop_root().join(marker_name("session"));
        fs::write(&marker, b"damaged").unwrap();
        assert!(store.account_stops().is_err());
        assert!(store.stop_account_session("session", &account).is_err());
        assert_eq!(fs::read(&marker).unwrap(), b"damaged");
        drop(store);
        let store = open();
        assert!(store.account_session_stopped("session").unwrap());
        assert!(store.stop_account_session("session", &account).is_err());
        assert!(store.account_stops().is_err());
        assert!(!store.account_session_stopped("other").unwrap());
        fs::remove_file(&marker).unwrap();
        std::os::unix::fs::symlink("/nonexistent-account-stop", &marker).unwrap();
        assert!(store.account_session_stopped("session").unwrap());
        assert!(store.stop_account_session("session", &account).is_err());
        assert!(fs::symlink_metadata(&marker).unwrap().is_symlink());
    }
}
