//! Login registry of one authenticated Controller connection: the logins a
//! Machine may still cancel or feed a code, and the handles that revoke them
//! when the connection ends.

use anyhow::{Result, ensure};
use std::time::Duration;

use super::login_process;
use crate::provider_account::ProviderAccountId;

/// One login this connection may still cancel or feed a code. Logins are
/// independent of the Machine browser: nothing here names a browser
/// instance, and no browser state changes a login.
pub(crate) struct LoginSession {
    pub(crate) provider_id: String,
    pub(crate) account_id: ProviderAccountId,
    pub(crate) cancel: tokio::sync::watch::Sender<bool>,
    pub(crate) input: tokio::sync::mpsc::Sender<String>,
    pub(crate) candidate: Option<crate::machine_plugins::AuthCandidateCleanup>,
    pub(crate) done: tokio::sync::watch::Receiver<bool>,
}

/// Signals completion when the login task drops after reaping its process tree
/// and removing its entry from [`LoginSessions`].
pub(super) struct LoginDoneGuard(tokio::sync::watch::Sender<bool>);

impl Drop for LoginDoneGuard {
    fn drop(&mut self) {
        self.0.send_replace(true);
    }
}

pub(crate) type LoginSessions =
    std::sync::Arc<parking_lot::Mutex<std::collections::HashMap<String, LoginSession>>>;

impl LoginSession {
    /// A login with no candidate credential yet (unscoped helper for tests).
    #[cfg(test)]
    pub(super) fn new(
        cancel: tokio::sync::watch::Sender<bool>,
        input: tokio::sync::mpsc::Sender<String>,
    ) -> Self {
        let (_tx, done) = tokio::sync::watch::channel(true);
        Self {
            provider_id: String::new(),
            account_id: ProviderAccountId::default(),
            cancel,
            input,
            candidate: None,
            done,
        }
    }

    /// Register a login scoped to `(provider_id, account_id)` together with a
    /// completion guard held by the login task until its process tree exits.
    pub(super) fn for_account(
        provider_id: String,
        account_id: ProviderAccountId,
        cancel: tokio::sync::watch::Sender<bool>,
        input: tokio::sync::mpsc::Sender<String>,
    ) -> (Self, LoginDoneGuard) {
        let (done_tx, done) = tokio::sync::watch::channel(false);
        (
            Self {
                provider_id,
                account_id,
                cancel,
                input,
                candidate: None,
                done,
            },
            LoginDoneGuard(done_tx),
        )
    }
}

/// Accept cancellation intent, never report process exit. Keep an active
/// task's reservation until its own cleanup so the request cannot be reused
/// while that task can still remove or mutate its registry entry.
pub(super) fn request_login_cancel(sessions: &LoginSessions, request: &str) -> bool {
    let mut entries = sessions.lock();
    let Some(session) = entries.get_mut(request) else {
        // No live task accepts input for this request. Cancellation is
        // idempotent intent, NOT proof of process exit or credential cleanup.
        // Durable native profiles/candidate receipts still fence redispatch
        // and any new login whose predecessor has not conclusively exited.
        return true;
    };
    if let Some(candidate) = session.candidate.as_mut() {
        session.cancel.send_replace(true);
        // Candidate ownership transfers only after the login process exits.
        // Drop is best-effort only. Preserve the entry if explicit cleanup
        // fails so cancellation can retry rather than acknowledge a lost task.
        if let Err(error) = candidate.discard() {
            tracing::warn!(%error, "login candidate cancellation cleanup is unconfirmed");
            return false;
        }
        entries.remove(request);
        return true;
    }
    session.cancel.send(true).is_ok()
}

/// Cancel every active login for `(provider_id, account_id)` and wait until
/// each login task has reaped its contained process tree and exited.
pub(super) async fn cancel_and_wait_account_logins(
    sessions: &LoginSessions,
    provider_id: &str,
    account_id: &ProviderAccountId,
) -> Result<()> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
    loop {
        let waiters: Vec<(String, tokio::sync::watch::Receiver<bool>)> = {
            let mut entries = sessions.lock();
            let matching: Vec<String> = entries
                .iter()
                .filter(|(_, s)| s.provider_id == provider_id && s.account_id == *account_id)
                .map(|(id, _)| id.clone())
                .collect();
            let mut waiters = Vec::with_capacity(matching.len());
            for request_id in matching {
                if let Some(session) = entries.get_mut(&request_id) {
                    session.cancel.send_replace(true);
                    if let Some(candidate) = session.candidate.as_mut() {
                        candidate.discard()?;
                        entries.remove(&request_id);
                        continue;
                    }
                    waiters.push((request_id, session.done.clone()));
                }
            }
            waiters
        };
        if waiters.is_empty() {
            return Ok(());
        }
        for (request_id, mut done) in waiters {
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            ensure!(
                !remaining.is_zero(),
                "active login {request_id} for account {} did not exit before deadline",
                account_id.as_str()
            );
            tokio::time::timeout(remaining, done.wait_for(|finished| *finished))
                .await
                .map_err(|_| {
                    anyhow::anyhow!(
                        "active login {request_id} for account {} did not exit",
                        account_id.as_str()
                    )
                })?
                .ok();
        }
    }
}

/// Whether any live login task is currently registered for `(provider_id, account_id)`.
pub(super) fn has_active_account_login(
    sessions: &LoginSessions,
    provider_id: &str,
    account_id: &ProviderAccountId,
) -> bool {
    sessions
        .lock()
        .values()
        .any(|s| s.provider_id == provider_id && s.account_id == *account_id)
}

pub(super) fn submit_login_code(sessions: &LoginSessions, request: &str, code: &str) -> bool {
    crate::provider_account::login_code(code).is_ok_and(|code| {
        sessions.lock().get(request).is_some_and(|session| {
            !*session.cancel.borrow() && session.input.try_send(code.to_owned()).is_ok()
        })
    })
}

pub(super) struct LoginConnection(pub(super) LoginSessions);

impl Drop for LoginConnection {
    fn drop(&mut self) {
        for (_, login) in self.0.lock().drain() {
            let _ = login.cancel.send(true);
        }
    }
}

pub(super) struct LoginIo {
    pub(super) cancel: tokio::sync::watch::Receiver<bool>,
    pub(super) input: tokio::sync::mpsc::Receiver<String>,
    pub(super) sessions: LoginSessions,
}

impl LoginIo {
    pub(super) fn spawn(
        &self,
        request: &str,
        deadline: tokio::time::Instant,
        command: &mut tokio::process::Command,
    ) -> Result<tokio::process::Child, String> {
        let sessions = self.sessions.lock();
        if !sessions.contains_key(request) {
            return Err(login_process::Failure::Cancelled.detail().into());
        }
        login_process::check(&self.cancel, deadline).map_err(|error| error.detail().to_owned())?;
        // Cancellation signals under this registry lock; disconnect drains it.
        // Keep the guard until spawn returns, so a revoked task cannot launch.
        command.spawn().map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancel_and_wait_account_logins_drains_only_matching_account() {
        let sessions: LoginSessions = Default::default();
        let target: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();
        let other: ProviderAccountId = uuid::Uuid::new_v4().to_string().try_into().unwrap();

        let (t_cancel_tx, mut t_cancel_rx) = tokio::sync::watch::channel(false);
        let (t_input_tx, _t_input_rx) = tokio::sync::mpsc::channel(1);
        let (t_session, t_done) = LoginSession::for_account(
            "antigravity".into(),
            target.clone(),
            t_cancel_tx,
            t_input_tx,
        );
        sessions.lock().insert("req-target".into(), t_session);

        let (o_cancel_tx, o_cancel_rx) = tokio::sync::watch::channel(false);
        let (o_input_tx, _o_input_rx) = tokio::sync::mpsc::channel(1);
        let (o_session, _o_done) =
            LoginSession::for_account("antigravity".into(), other.clone(), o_cancel_tx, o_input_tx);
        sessions.lock().insert("req-other".into(), o_session);

        assert!(has_active_account_login(&sessions, "antigravity", &target));
        let sessions_bg = std::sync::Arc::clone(&sessions);
        let worker = tokio::spawn(async move {
            let _done = t_done;
            t_cancel_rx.wait_for(|v| *v).await.unwrap();
            tokio::time::sleep(Duration::from_millis(20)).await;
            sessions_bg.lock().remove("req-target");
        });

        cancel_and_wait_account_logins(&sessions, "antigravity", &target)
            .await
            .unwrap();
        worker.await.unwrap();
        assert!(!has_active_account_login(&sessions, "antigravity", &target));
        assert!(has_active_account_login(&sessions, "antigravity", &other));
        assert!(!*o_cancel_rx.borrow());
    }
}
