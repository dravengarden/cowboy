//! Broker-backed liveness inspection and active worker termination for Cowboy
//! Automations (`StopAutomationRun` and `ReconcileAutomationRun`).
//!
//! Derives worker liveness strictly from live broker/process/unit state rather
//! than launch markers, and confirms real exit before reporting quiescence.

use super::*;

#[cfg(unix)]
fn process_alive(pid: u32) -> bool {
    let Ok(raw) = i32::try_from(pid) else {
        return false;
    };
    let Some(pid) = rustix::process::Pid::from_raw(raw) else {
        return false;
    };
    matches!(
        rustix::process::test_kill_process(pid),
        Ok(()) | Err(rustix::io::Errno::PERM)
    )
}

#[cfg(not(unix))]
fn process_alive(_pid: u32) -> bool {
    true
}

impl Broker {
    /// Inspect true worker liveness for an Automation session without trusting
    /// on-disk launch markers.
    pub(super) async fn automation_session_worker_alive(&self, session_id: &str) -> Result<bool> {
        if self.launching.lock().contains(session_id)
            || self.workers.lock().contains_key(session_id)
            || self.direct_worker_trees.lock().contains(session_id)
        {
            return Ok(true);
        }
        if let Some(pid) = self.direct_worker_pids.lock().get(session_id).copied()
            && process_alive(pid)
        {
            return Ok(true);
        }
        if self.args.spawn_mode == SpawnMode::SystemdUser {
            let unit = format!(
                "{}.service",
                worker_unit_name(&self.args.socket, session_id)
            );
            let inactive = systemd_exit::unit_inactive(&unit)
                .await
                .with_context(|| format!("checking systemd unit state for {session_id}"))?;
            return Ok(!inactive);
        }
        Ok(false)
    }

    /// Actively cancel any busy turn, terminate the live worker (direct or
    /// systemd-user), fence revive, and report `Ok(true)` ONLY once exit is
    /// confirmed.
    pub(super) async fn stop_automation_session(&self, session_id: &str) -> Result<bool> {
        let gate = self.session_lifecycle_gate(session_id);
        let _guard = gate.lock().await;

        // Fence future spawns under canonical lock order (`cancelled_sessions -> sessions`).
        {
            let mut cancelled = self.cancelled_sessions.lock();
            let mut sessions = self.sessions.lock();
            cancelled.insert(session_id.to_owned());
            sessions.remove(session_id);
        }
        self.awaiting_reconnect.lock().remove(session_id);
        self.clear_pending_commands_and_retire_unhanded(session_id);

        // Wait briefly if a worker launch is mid-flight so we can stop it cleanly.
        let launch_deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while self.launching.lock().contains(session_id) {
            if tokio::time::Instant::now() >= launch_deadline {
                return Ok(false);
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }

        // Interrupt any active ACP turn and request graceful worker exit first.
        if let Some(worker) = self.workers.lock().get(session_id) {
            let nonce = uuid::Uuid::new_v4().simple();
            let _ = worker.tx.send(Frame::WorkerCommand {
                session_id: session_id.to_owned(),
                command: WorkerCommand::Cancel {
                    command_id: format!("auto-cancel-{session_id}-{nonce}"),
                },
            });
            let _ = worker.tx.send(Frame::WorkerCommand {
                session_id: session_id.to_owned(),
                command: WorkerCommand::Stop {
                    command_id: format!("auto-stop-{session_id}-{nonce}"),
                },
            });
        }

        if self.args.spawn_mode == SpawnMode::SystemdUser {
            let unit_stem = worker_unit_name(&self.args.socket, session_id);
            let unit = format!("{unit_stem}.service");
            if !systemd_exit::unit_inactive(&unit)
                .await
                .with_context(|| format!("checking systemd unit state for {session_id}"))?
            {
                let mut command = Command::new("systemctl");
                command.kill_on_drop(true);
                command.args(["--user", "stop", &unit_stem]);
                let _ = tokio::time::timeout(Duration::from_secs(15), command.status()).await;
                let poll_deadline = tokio::time::Instant::now() + Duration::from_secs(3);
                loop {
                    if systemd_exit::unit_inactive(&unit)
                        .await
                        .with_context(|| format!("confirming systemd unit exit for {session_id}"))?
                    {
                        break;
                    }
                    if tokio::time::Instant::now() >= poll_deadline {
                        return Ok(false);
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            }
            self.workers.lock().remove(session_id);
        } else {
            let workers = Arc::clone(&self.direct_worker_pids);
            let pid = workers.lock().get(session_id).copied();
            if let Some(pid) = pid {
                if !enforce_direct_worker_exit(
                    workers,
                    session_id.to_owned(),
                    pid,
                    DIRECT_WORKER_GRACEFUL_STOP_TIMEOUT,
                    DIRECT_WORKER_TERM_TIMEOUT,
                    DIRECT_WORKER_KILL_TIMEOUT,
                )
                .await
                {
                    return Ok(false);
                }
                self.workers.lock().remove(session_id);
            } else if self.workers.lock().contains_key(session_id) {
                // Socket-attached worker with no direct PID handle (e.g. external
                // or test harness worker): wait briefly for peer disconnect after
                // `WorkerCommand::Stop`; report unquiesced if it remains connected.
                let poll_deadline = tokio::time::Instant::now() + Duration::from_secs(2);
                while self.workers.lock().contains_key(session_id) {
                    if tokio::time::Instant::now() >= poll_deadline {
                        return Ok(false);
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }
        }

        let still_live = self.launching.lock().contains(session_id)
            || self.workers.lock().contains_key(session_id)
            || self.direct_worker_pids.lock().contains_key(session_id)
            || self.direct_worker_trees.lock().contains(session_id);
        Ok(!still_live)
    }
}

impl DurableStateView {
    /// Inspect true worker liveness for an Automation session on this Machine.
    pub async fn automation_session_worker_alive(&self, session_id: &str) -> Result<bool> {
        let broker = self
            .0
            .lock()
            .as_ref()
            .and_then(std::sync::Weak::upgrade)
            .context("machine broker is unavailable to inspect automation worker liveness")?;
        broker.automation_session_worker_alive(session_id).await
    }

    /// Actively cancel/stop an Automation session worker on this Machine and
    /// confirm exit (`Ok(true)` iff verified quiescent).
    pub async fn stop_automation_session(&self, session_id: &str) -> Result<bool> {
        let broker = self
            .0
            .lock()
            .as_ref()
            .and_then(std::sync::Weak::upgrade)
            .context("machine broker is unavailable to stop automation worker")?;
        broker.stop_automation_session(session_id).await
    }
}
