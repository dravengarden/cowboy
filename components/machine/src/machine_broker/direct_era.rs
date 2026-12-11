//! Durable Direct worker socket custody and the predecessor-era fence
//! (req-dx7e2a). A Direct worker that an earlier broker started without a
//! launch-owner record is invisible to every launch and exit record, so an
//! advance without a settled exit receipt needs either unbroken socket
//! custody since such a worker could last have existed, or a process-table
//! proof that none is alive.

use super::{Broker, SpawnMode};
use crate::machine_plugins::session_agents::{DirectCustody, EraFence, SocketIdentity};
use anyhow::{Context as _, Result, bail, ensure};
use parking_lot::Mutex;
use std::{
    collections::{BTreeSet, HashMap},
    ffi::OsString,
    io,
    os::unix::ffi::OsStrExt as _,
    path::Path,
    sync::Arc,
};

mod process_table;
pub(super) mod settlement;
pub(super) use process_table::{ProcessEntry, ProcessTable};

/// Worker executables of every supported release, besides the configured
/// worker commands and their retained generations.
const WORKER_BASENAMES: [&str; 2] = ["cowboy-acp-worker", "matrix-acp-worker"];

/// Broker-incarnation Direct era state. The fence starts raised: nothing may
/// observe it cleared before the startup custody check has decided.
pub(super) struct DirectEras {
    custody: Mutex<Custody>,
    /// Exit settlement slots of adopted contained workers (req-dx7e2b).
    pub(super) settlements: Mutex<HashMap<String, settlement::Slot>>,
    #[cfg(test)]
    table: Mutex<Option<Arc<dyn ProcessTable>>>,
    #[cfg(test)]
    pub(super) fail_confirm: Mutex<std::collections::HashSet<String>>,
}

struct Custody {
    raised: bool,
    /// The record this incarnation last persisted or carried forward. Absent
    /// when custody I/O failed: the fence then stays raised in memory.
    held: Option<DirectCustody>,
}

impl Default for DirectEras {
    fn default() -> Self {
        Self {
            custody: Mutex::new(Custody {
                raised: true,
                held: None,
            }),
            settlements: Mutex::default(),
            #[cfg(test)]
            table: Mutex::default(),
            #[cfg(test)]
            fail_confirm: Mutex::default(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Decision {
    Continuous,
    BootChanged,
    Broken,
}

/// Classify custody from the record, the current boot and an `lstat` of the
/// socket path (`Ok(None)`: absent).
pub(super) fn classify(
    record: Option<&DirectCustody>,
    boot: Option<uuid::Uuid>,
    socket: &io::Result<Option<SocketIdentity>>,
    inherited: bool,
) -> Decision {
    // systemd owns an inherited inode across broker restarts; it witnesses
    // no other broker.
    if inherited {
        return Decision::Broken;
    }
    let Some((recorded, then)) = record.and_then(|record| record.socket.zip(record.boot)) else {
        return Decision::Broken;
    };
    let Some(now) = boot else {
        return Decision::Broken;
    };
    let unchanged = matches!(socket, Ok(Some(identity)) if *identity == recorded);
    if then == now {
        if unchanged {
            Decision::Continuous
        } else {
            Decision::Broken
        }
    } else if unchanged || matches!(socket, Ok(None)) {
        // Every process of the recorded boot has ended and no broker has
        // bound this path since the reboot.
        Decision::BootChanged
    } else {
        Decision::Broken
    }
}

/// The record persisted before the socket is replaced. A broken custody
/// records no socket, so a crash before the new identity lands stays broken.
pub(super) fn next_record(
    previous: Option<&DirectCustody>,
    decision: Decision,
    boot: Option<uuid::Uuid>,
) -> DirectCustody {
    let era = previous.map_or(0, |record| record.era);
    let socket = previous.and_then(|record| record.socket);
    match decision {
        Decision::Continuous => DirectCustody {
            schema: 1,
            boot,
            socket,
            era,
            fence: previous.and_then(|record| record.fence),
        },
        Decision::BootChanged => DirectCustody {
            schema: 1,
            boot,
            socket,
            era,
            fence: None,
        },
        Decision::Broken => {
            let era = era.saturating_add(1);
            DirectCustody {
                schema: 1,
                boot,
                socket: None,
                era,
                fence: Some(EraFence { era, boot }),
            }
        }
    }
}

pub(super) fn socket_identity(path: &Path) -> io::Result<Option<SocketIdentity>> {
    use std::os::unix::fs::MetadataExt as _;
    match std::fs::symlink_metadata(path) {
        Ok(metadata) => Ok(Some(SocketIdentity {
            dev: metadata.dev(),
            ino: metadata.ino(),
            ctime_ns: metadata
                .ctime()
                .saturating_mul(1_000_000_000)
                .saturating_add(metadata.ctime_nsec()),
        })),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

/// Truncate a worker basename to the platform's kernel command-name length.
pub(super) fn command_name(basename: &[u8], limit: usize) -> &[u8] {
    &basename[..basename.len().min(limit)]
}

/// The sessions whose worker identity (`--socket <socket>` together with
/// `--session-id <session>`) this argument vector carries.
pub(super) fn worker_sessions(arguments: &[OsString], socket: &Path) -> Vec<String> {
    fn values<'a>(arguments: &'a [OsString], flag: &'a str) -> impl Iterator<Item = &'a OsString> {
        arguments
            .windows(2)
            .filter(move |pair| pair[0] == flag)
            .map(|pair| &pair[1])
    }
    if !values(arguments, "--socket").any(|value| Path::new(value) == socket) {
        return Vec::new();
    }
    values(arguments, "--session-id")
        .map(|session| session.to_string_lossy().into_owned())
        .collect()
}

/// Every session with a live identity-matching worker that is not the exact
/// PID this broker incarnation owns for it. Errors are never proof.
pub(super) fn unowned_worker_sessions(
    table: &dyn ProcessTable,
    basenames: &[Vec<u8>],
    socket: &Path,
    owned: &HashMap<String, u32>,
) -> Result<BTreeSet<String>> {
    let limit = table.command_name_limit();
    let names: Vec<&[u8]> = basenames
        .iter()
        .map(|name| command_name(name, limit))
        .collect();
    let gone = |pid: u32, what: &str, error: io::Error| -> Result<()> {
        // A process that disappeared between the steps is skipped; a live
        // process whose identity cannot be read is never proof of absence.
        match table.alive(pid) {
            Ok(false) => Ok(()),
            Ok(true) => bail!("{what} of live process {pid} unreadable: {error}"),
            Err(probe) => bail!("{what} of process {pid} unreadable: {error}; liveness: {probe}"),
        }
    };
    let mut unowned = BTreeSet::new();
    let entries = table
        .processes()
        .context("Direct worker process table unavailable")?;
    for ProcessEntry { pid, command } in entries {
        let command = match command {
            Ok(Some(command)) => command,
            Ok(None) => continue,
            Err(error) => {
                gone(pid, "command name", error)?;
                continue;
            }
        };
        // Truncate both sides: an observed name longer than the platform
        // limit must never silently miss. Arguments still decide a match.
        if !names.contains(&command_name(&command, limit)) {
            continue;
        }
        let arguments = match table.arguments(pid) {
            Ok(Some(arguments)) => arguments,
            Ok(None) => continue,
            Err(error) => {
                gone(pid, "arguments", error)?;
                continue;
            }
        };
        for session in worker_sessions(&arguments, socket) {
            if owned.get(&session) != Some(&pid) {
                unowned.insert(session);
            }
        }
    }
    Ok(unowned)
}

impl Broker {
    /// Startup custody check: before durable state attaches and before the
    /// socket path is replaced. Returns whether to record the new socket after
    /// `bind`: not when the fence write failed or systemd owns the listener.
    pub(super) fn establish_direct_custody(&self, inherited: bool) -> bool {
        if inherited {
            tracing::info!(socket = %self.args.socket.display(), "cowboy Machine broker using systemd socket");
        }
        let store = &self.args.provider_store;
        let previous = store
            .direct_custody()
            .inspect_err(|error| tracing::warn!(%error, "Direct custody record unreadable"))
            .ok()
            .flatten();
        let boot = crate::boot_identity::current()
            .inspect_err(|error| tracing::warn!(%error, "boot identity unknown"))
            .ok()
            .flatten();
        let socket = socket_identity(&self.args.socket);
        let decision = classify(previous.as_ref(), boot, &socket, inherited);
        let record = next_record(previous.as_ref(), decision, boot);
        let durable = previous.as_ref() == Some(&record)
            || store
                .persist_direct_custody(&record)
                .inspect_err(|error| {
                    tracing::error!(%error, "Direct custody unrecorded; era fence stays raised");
                })
                .is_ok();
        let mut custody = self.direct_eras.custody.lock();
        custody.raised = !durable || record.fence.is_some();
        custody.held = durable.then(|| record.clone());
        if custody.raised && self.args.spawn_mode == SpawnMode::Direct {
            tracing::warn!(
                ?decision,
                era = record.era,
                "Direct predecessor-era fence raised"
            );
        }
        durable && !inherited
    }

    /// After `bind`: record the new socket inode, only on top of a persisted
    /// fence decision (or a later durable clearance). A failure leaves a
    /// mismatch the next start treats as broken custody.
    pub(super) fn complete_direct_custody(&self, established: bool) {
        let mut custody = self.direct_eras.custody.lock();
        let Some(mut record) = custody.held.clone().filter(|_| established) else {
            return;
        };
        let result = socket_identity(&self.args.socket)
            .map_err(anyhow::Error::from)
            .and_then(|identity| {
                record.socket = Some(identity.context("bound Machine socket disappeared")?);
                self.args.provider_store.persist_direct_custody(&record)
            });
        match result {
            Ok(()) => custody.held = Some(record),
            Err(error) => tracing::error!(%error, "Direct socket custody unrecorded"),
        }
    }

    fn worker_basenames(&self) -> Vec<Vec<u8>> {
        let mut names: Vec<Vec<u8>> = WORKER_BASENAMES
            .iter()
            .map(|name| name.as_bytes().to_vec())
            .collect();
        let commands = self.generation_commands.lock();
        for command in std::iter::once(&self.args.worker_command).chain(commands.values()) {
            if let Some(name) = command.file_name() {
                names.push(name.as_bytes().to_vec());
            }
        }
        names.sort();
        names.dedup();
        names
    }

    fn process_table(&self) -> Arc<dyn ProcessTable> {
        #[cfg(test)]
        if let Some(table) = self.direct_eras.table.lock().clone() {
            return table;
        }
        process_table::platform()
    }

    #[cfg(test)]
    pub(super) fn set_process_table_for_test(&self, table: Arc<dyn ProcessTable>) {
        *self.direct_eras.table.lock() = Some(table);
    }

    #[cfg(test)]
    pub(super) fn clear_era_fence_for_test(&self) {
        self.direct_eras.custody.lock().raised = false;
    }

    #[cfg(test)]
    pub(super) fn era_fence_raised(&self) -> bool {
        self.direct_eras.custody.lock().raised
    }

    /// Caller holds the session lifecycle gate. Rule A exit proof for a
    /// source without a settled exit receipt (req-dx7e2a). Neither a fresh
    /// launch, its exit, an owner record nor an adopted peer clears the fence.
    pub(super) fn prove_direct_era(&self, session: &str) -> Result<()> {
        if !self.direct_eras.custody.lock().raised {
            return Ok(());
        }
        let basenames = self.worker_basenames();
        let table = self.process_table();
        // Direct spawn and PID registration hold this lock: no launch of this
        // incarnation can appear unowned during the scan.
        let workers = self.direct_worker_pids.lock();
        let unowned =
            unowned_worker_sessions(table.as_ref(), &basenames, &self.args.socket, &workers)
                .context("predecessor-era Direct worker absence unconfirmed")?;
        ensure!(
            !unowned.contains(session),
            "predecessor-era Direct worker is alive"
        );
        if unowned.is_empty() {
            self.clear_era_fence();
        }
        Ok(())
    }

    /// No unowned worker for any session remains on this socket. Only a
    /// durably recorded clearance lowers the fence of this incarnation.
    fn clear_era_fence(&self) {
        let mut custody = self.direct_eras.custody.lock();
        let Some(mut record) = custody.held.clone() else {
            return;
        };
        if record.fence.take().is_some() {
            if let Err(error) = self.args.provider_store.persist_direct_custody(&record) {
                tracing::error!(%error, "Direct era fence clearance unrecorded");
                return;
            }
            tracing::info!(era = record.era, "Direct predecessor-era fence cleared");
            custody.held = Some(record);
        }
        custody.raised = false;
    }
}
