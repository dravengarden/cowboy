//! Bounded scan of legacy and per-agent worker exit receipts.
use super::{
    MachinePluginStore, ProviderAccountId, Result, SessionAgentKey, WorkerExit, ensure, fs,
    marker_name, native_identity,
};

/// Result of scanning durable per-session worker exit journals for one account.
#[derive(Debug, Default)]
pub struct AccountWorkerExitScan {
    pub exits: Vec<WorkerExit>,
    pub errors: Vec<String>,
}

/// Recognize temporary files created by `atomic_write`: `.<name>.<pid>.<seq>.partial`.
fn is_atomic_write_partial(name: &str) -> bool {
    let Some(stem) = name
        .strip_prefix('.')
        .and_then(|s| s.strip_suffix(".partial"))
    else {
        return false;
    };
    let mut parts = stem.rsplitn(3, '.');
    let Some(seq) = parts.next() else {
        return false;
    };
    let Some(pid) = parts.next() else {
        return false;
    };
    let Some(base) = parts.next() else {
        return false;
    };
    !base.is_empty()
        && !pid.is_empty()
        && pid.bytes().all(|b| b.is_ascii_digit())
        && !seq.is_empty()
        && seq.bytes().all(|b| b.is_ascii_digit())
}

impl MachinePluginStore {
    /// Enumerate durable worker launch receipts matching `(account,
    /// provider_id)` without aborting on an interrupted `.partial` temp file
    /// or an unreadable receipt from another entry. Callers still fail closed
    /// on non-empty `errors` AFTER sweeping every discovered candidate.
    pub fn account_worker_exits_scan(
        &self,
        account: &ProviderAccountId,
        provider_id: &str,
    ) -> Result<AccountWorkerExitScan> {
        let _guard = self.auth_candidates.lock();
        self.account_worker_exits_scan_locked(account, provider_id)
    }

    pub(in crate::machine_plugins) fn account_worker_exits_scan_locked(
        &self,
        account: &ProviderAccountId,
        provider_id: &str,
    ) -> Result<AccountWorkerExitScan> {
        ensure!(!account.is_default(), "named account required");
        let mut scan = AccountWorkerExitScan::default();
        for (root, legacy_slot) in [
            (self.worker_exit_root(), true),
            (self.session_agents_root().join("worker-exits"), false),
        ] {
            match fs::symlink_metadata(&root) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                result => ensure!(result?.is_dir(), "invalid worker exit namespace"),
            }
            for entry in fs::read_dir(&root)? {
                let entry = match entry {
                    Ok(entry) => entry,
                    Err(error) => {
                        scan.errors
                            .push(format!("reading worker exit entry: {error}"));
                        continue;
                    }
                };
                let name = entry.file_name().to_string_lossy().into_owned();
                if is_atomic_write_partial(&name) {
                    continue;
                }
                let parse_one = || -> Result<Option<WorkerExit>> {
                    ensure!(
                        fs::symlink_metadata(root.join(&name))?.is_file(),
                        "invalid worker exit receipt {name}"
                    );
                    let raw = native_identity::read_login_file(&root, &name, 8192)?;
                    let (number, receipt) = if legacy_slot {
                        (1, serde_json::from_slice::<WorkerExit>(&raw)?)
                    } else {
                        let wrapped: crate::machine_plugins::session_agents::AgentRecord<
                            WorkerExit,
                        > = serde_json::from_slice(&raw)?;
                        ensure!(
                            wrapped.schema == 1 && wrapped.agent_no > 1,
                            "invalid worker exit wrapper"
                        );
                        (wrapped.agent_no, wrapped.record)
                    };
                    let key = SessionAgentKey::new(&receipt.session, number);
                    ensure!(
                        Self::agent_record_name(&key, &marker_name(key.session_id())) == name,
                        "worker exit receipt name mismatch for {name}"
                    );
                    let validated = self
                        .account_worker_exit(&key)?
                        .ok_or_else(|| anyhow::anyhow!("worker exit receipt disappeared"))?;
                    Ok((validated.account == *account
                        && validated
                            .binding
                            .as_ref()
                            .is_none_or(|binding| binding.provider == provider_id))
                    .then_some(validated))
                };
                match parse_one() {
                    Ok(Some(validated)) => scan.exits.push(validated),
                    Ok(None) => {}
                    Err(error) => scan.errors.push(format!("{name}: {error:#}")),
                }
            }
        }
        Ok(scan)
    }
}
