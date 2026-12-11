//! A bounded, one-way supervisor report pipe. It carries only classified
//! init failures, never command stdout/stderr or authority to the host store.
//! PID 2 closes the write end before exec; the runner alone appends evidence.
use crate::failure_signals::report_standalone;
use signal_codes::{DiscardReason, SignalCode, io_cause};
use std::fs::File;
use std::io::{self, Read as _, Write as _};
use std::os::fd::{AsRawFd as _, OwnedFd, RawFd};
use std::path::{Path, PathBuf};

const CODE: SignalCode = SignalCode::CowboyBackgroundCommandPersistenceFailed;
const MAX_REPORT_BYTES: u64 = 512;

#[derive(Clone, Copy)]
pub(super) enum InitPhase {
    Pid,
    Status,
}
impl InitPhase {
    fn label(self) -> &'static str {
        match self {
            Self::Pid => "init_pid",
            Self::Status => "init_status",
        }
    }
}
pub(super) fn observe_init(result: io::Result<()>, phase: InitPhase, pipe: &mut Option<File>) {
    let Err(error) = result else {
        return;
    };
    let cause = io_cause(&error);
    let phase = phase.label();
    let sink = match pipe {
        Some(pipe) => match pipe.write_all(format!("{phase}\t{cause}\n").as_bytes()) {
            Ok(()) => return,
            Err(error) => io_cause(&error),
        },
        None => "unavailable".into(),
    };
    // The init process must remain independent of runtime/capture and of the
    // availability of its parent. Keep the existing content-free fallback.
    signal_codes::discard(
        writeln!(
            io::stderr(),
            "event_name={} phase={phase} error_kind={cause} evidence_sink={sink}",
            CODE.as_str()
        ),
        DiscardReason::ChannelClosed,
    );
}

pub(super) struct Pipe {
    read: OwnedFd,
    pub(super) write: OwnedFd,
    target: PathBuf,
    directory: PathBuf,
}
impl Pipe {
    pub(super) fn open(directory: &Path) -> Option<Self> {
        match Self::try_open(directory) {
            Ok(pipe) => Some(pipe),
            Err(error) => {
                report_standalone(directory, CODE, "init_evidence_pipe", &io_cause(&error));
                None
            }
        }
    }
    fn try_open(directory: &Path) -> io::Result<Self> {
        use rustix::fs::{OFlags, fcntl_getfl, fcntl_setfl};
        let (read, write) = super::raw::pipe_cloexec()?;
        fcntl_setfl(&read, fcntl_getfl(&read)? | OFlags::NONBLOCK)?;
        fcntl_setfl(&write, fcntl_getfl(&write)? | OFlags::NONBLOCK)?;
        let target = std::fs::read_link(format!("/proc/self/fd/{}", write.as_raw_fd()))?;
        super::raw::clear_cloexec(write.as_raw_fd())?;
        Ok(Self {
            read,
            write,
            target,
            directory: directory.to_owned(),
        })
    }
    pub(super) fn close_writer(self) -> Reader {
        let fd = self.write.as_raw_fd();
        drop(self.write);
        Reader {
            read: File::from(self.read),
            fd,
            target: self.target,
            directory: self.directory,
        }
    }
}
pub(super) struct Reader {
    read: File,
    fd: RawFd,
    target: PathBuf,
    directory: PathBuf,
}
impl Reader {
    pub(super) fn expected(&self) -> (RawFd, &Path) {
        (self.fd, &self.target)
    }
    fn report(&self, phase: &'static str, cause: &str) {
        report_standalone(&self.directory, CODE, phase, cause);
    }
}
impl Drop for Reader {
    fn drop(&mut self) {
        let mut bytes = Vec::new();
        if let Err(error) = std::io::Read::by_ref(&mut self.read)
            .take(MAX_REPORT_BYTES + 1)
            .read_to_end(&mut bytes)
        {
            // The write end may outlive the runner's bounded drain. Bytes
            // already read remain valid; EAGAIN is ordinary exhaustion.
            if error.kind() == io::ErrorKind::WouldBlock {
                signal_codes::discard(Err::<(), _>(error), DiscardReason::ExpectedAbsence);
            } else {
                self.report("init_evidence", &io_cause(&error));
            }
        }
        if bytes.len() as u64 > MAX_REPORT_BYTES {
            self.report("init_evidence", "report_limit");
            return;
        }
        let Ok(text) = std::str::from_utf8(&bytes) else {
            self.report("init_evidence", "invalid_frame");
            return;
        };
        if text.lines().count() > 2 {
            self.report("init_evidence", "report_limit");
            return;
        }
        for line in text.lines() {
            let Some((phase, cause)) = line.split_once('\t') else {
                self.report("init_evidence", "invalid_frame");
                continue;
            };
            let phase = match phase {
                "init_pid" => "init_pid",
                "init_status" => "init_status",
                _ => {
                    self.report("init_evidence", "invalid_phase");
                    continue;
                }
            };
            if !cause.starts_with("io_")
                || cause.len() > 96
                || !cause
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_')
            {
                self.report("init_evidence", "invalid_cause");
                continue;
            }
            self.report(phase, cause);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn init_failure_pipe_reaches_machine_evidence_without_runtime() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs");
        let store = crate::logs::storage::SqliteStore::open(path.clone(), true).unwrap();
        let Pipe {
            read,
            write,
            target,
            directory,
        } = Pipe::try_open(&path).unwrap();
        let fd = write.as_raw_fd();
        let mut writer = Some(File::from(write));
        observe_init(
            Err(io::ErrorKind::BrokenPipe.into()),
            InitPhase::Status,
            &mut writer,
        );
        drop(writer);
        drop(Reader {
            read: File::from(read),
            fd,
            target,
            directory,
        });
        let now = crate::logs::now_ms();
        let query = serde_json::from_value(serde_json::json!({
            "from_ms":now-1000,"to_ms":now+1000,"limit":10,"event":CODE.as_str()
        }))
        .unwrap();
        let rows = store.query(&query).unwrap().items;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].attributes["cowboy.phase"], "init_status");
        assert_eq!(rows[0].attributes["error.type"], "io_BrokenPipe");
    }

    #[test]
    fn nonblocking_init_drain_preserves_reports_without_spurious_failure() {
        for reported in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("logs");
            let store = crate::logs::storage::SqliteStore::open(path.clone(), true).unwrap();
            let Pipe {
                read,
                write,
                target,
                directory,
            } = Pipe::try_open(&path).unwrap();
            let fd = write.as_raw_fd();
            let mut writer = Some(File::from(write));
            if reported {
                observe_init(
                    Err(io::ErrorKind::BrokenPipe.into()),
                    InitPhase::Status,
                    &mut writer,
                );
            }
            // PID 1 may still own its write end when the runner finishes.
            drop(Reader {
                read: File::from(read),
                fd,
                target,
                directory,
            });
            drop(writer);
            let now = crate::logs::now_ms();
            let query = serde_json::from_value(serde_json::json!({
                "from_ms":now-1000,"to_ms":now+1000,"limit":10,"event":CODE.as_str()
            }))
            .unwrap();
            let rows = store.query(&query).unwrap().items;
            assert_eq!(rows.len(), usize::from(reported));
            if reported {
                assert_eq!(rows[0].attributes["cowboy.phase"], "init_status");
                assert_eq!(rows[0].attributes["error.type"], "io_BrokenPipe");
            }
        }
    }
}
