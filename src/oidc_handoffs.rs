use super::*;

#[derive(Debug)]
struct StoredNativeHandoff {
    provider_id: String,
    user_id: String,
    identity: VerifiedIdentity,
    code_challenge: String,
    expires: Instant,
    created: Instant,
}

#[derive(Debug, Clone)]
enum BrowserHandoffState {
    Pending,
    Ready {
        user_id: String,
        identity: VerifiedIdentity,
    },
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BrowserHandoffEvent {
    Pending,
    Ready,
    Failed,
}

#[derive(Debug)]
struct StoredBrowserHandoff {
    provider_id: String,
    code_challenge: String,
    state: BrowserHandoffState,
    events: tokio::sync::watch::Sender<BrowserHandoffEvent>,
    expires: Instant,
    created: Instant,
}

#[derive(Debug)]
struct BackchannelRevocation {
    provider_id: String,
    issuer: String,
    subject: Option<String>,
    session_id: Option<String>,
    issued_at: u64,
    expires: Instant,
}

impl BackchannelRevocation {
    fn matches_scope(&self, provider_id: &str, identity: &VerifiedIdentity) -> bool {
        if !constant_time_equal(self.provider_id.as_bytes(), provider_id.as_bytes())
            || !constant_time_equal(self.issuer.as_bytes(), identity.issuer.as_bytes())
        {
            return false;
        }
        if let Some(subject) = self.subject.as_deref()
            && !constant_time_equal(subject.as_bytes(), identity.subject.as_bytes())
        {
            return false;
        }
        if let Some(session_id) = self.session_id.as_deref() {
            return identity.session_id.as_deref().is_some_and(|candidate| {
                constant_time_equal(session_id.as_bytes(), candidate.as_bytes())
            });
        }
        true
    }

    fn matches(&self, provider_id: &str, identity: &VerifiedIdentity) -> bool {
        if !constant_time_equal(self.provider_id.as_bytes(), provider_id.as_bytes())
            || !constant_time_equal(self.issuer.as_bytes(), identity.issuer.as_bytes())
        {
            return false;
        }
        if let Some(subject) = self.subject.as_deref()
            && !constant_time_equal(subject.as_bytes(), identity.subject.as_bytes())
        {
            return false;
        }
        if let Some(session_id) = self.session_id.as_deref() {
            return identity.session_id.as_deref().is_some_and(|candidate| {
                constant_time_equal(session_id.as_bytes(), candidate.as_bytes())
            });
        }
        identity.issued_at <= self.issued_at
    }
}

#[derive(Debug, Default)]
struct NativeHandoffState {
    entries: HashMap<String, StoredNativeHandoff>,
    browser_entries: HashMap<String, StoredBrowserHandoff>,
    revocations: Vec<BackchannelRevocation>,
}

impl NativeHandoffState {
    fn prune(&mut self, now: Instant) {
        self.entries.retain(|_, row| row.expires > now);
        self.browser_entries.retain(|_, row| row.expires > now);
        self.revocations.retain(|row| row.expires > now);
    }

    fn is_revoked(&self, provider_id: &str, identity: &VerifiedIdentity) -> bool {
        self.revocations
            .iter()
            .any(|row| row.matches(provider_id, identity))
    }
}

#[derive(Debug, Default)]
pub struct NativeHandoffs {
    state: parking_lot::Mutex<NativeHandoffState>,
    admission_gate: tokio::sync::RwLock<()>,
}

#[derive(Debug)]
pub struct StartedNativeHandoff {
    pub location: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum BrowserHandoffPoll {
    Pending,
    Ready {
        user_id: String,
        identity: VerifiedIdentity,
    },
    Failed,
}

impl NativeHandoffs {
    pub async fn admission_guard(&self) -> tokio::sync::RwLockReadGuard<'_, ()> {
        self.admission_gate.read().await
    }

    pub async fn logout_guard(&self) -> tokio::sync::RwLockWriteGuard<'_, ()> {
        self.admission_gate.write().await
    }

    pub fn record_backchannel_logout(
        &self,
        provider_id: &str,
        issuer: &str,
        subject: Option<&str>,
        session_id: Option<&str>,
        issued_at: u64,
    ) {
        let now = Instant::now();
        let revocation = BackchannelRevocation {
            provider_id: provider_id.to_owned(),
            issuer: issuer.to_owned(),
            subject: subject.map(ToOwned::to_owned),
            session_id: session_id.map(ToOwned::to_owned),
            issued_at,
            expires: now + BACKCHANNEL_REVOCATION_TTL,
        };
        let mut state = self.state.lock();
        state.prune(now);
        state
            .entries
            .retain(|_, row| !revocation.matches_scope(&row.provider_id, &row.identity));
        for row in state.browser_entries.values_mut() {
            let revoked = matches!(
                &row.state,
                BrowserHandoffState::Ready { identity, .. }
                    if revocation.matches_scope(&row.provider_id, identity)
            );
            if revoked {
                row.state = BrowserHandoffState::Failed;
                row.events.send_replace(BrowserHandoffEvent::Failed);
            }
        }
        if state.revocations.len() >= MAX_BACKCHANNEL_REVOCATIONS {
            state.revocations.remove(0);
        }
        state.revocations.push(revocation);
    }

    #[must_use]
    pub fn is_identity_revoked(&self, provider_id: &str, identity: &VerifiedIdentity) -> bool {
        let now = Instant::now();
        let mut state = self.state.lock();
        state.prune(now);
        state.is_revoked(provider_id, identity)
    }

    pub fn begin_browser(
        &self,
        provider_id: &str,
        code_challenge: &str,
        handoff_challenge: &str,
    ) -> Result<()> {
        anyhow::ensure!(
            valid_identifier(provider_id),
            "invalid browser handoff provider"
        );
        anyhow::ensure!(
            valid_pkce_challenge(code_challenge),
            "invalid browser-shell PKCE challenge"
        );
        anyhow::ensure!(
            valid_pkce_challenge(handoff_challenge),
            "invalid browser-shell handoff challenge"
        );
        let key = hex_sha256(handoff_challenge.as_bytes());
        let now = Instant::now();
        let (events, _) = tokio::sync::watch::channel(BrowserHandoffEvent::Pending);
        let mut state = self.state.lock();
        state.prune(now);
        anyhow::ensure!(
            !state.browser_entries.contains_key(&key),
            "browser handoff already exists"
        );
        if state.browser_entries.len() >= MAX_NATIVE_HANDOFFS
            && let Some(oldest) = state
                .browser_entries
                .iter()
                .min_by_key(|(_, row)| row.created)
                .map(|(key, _)| key.clone())
        {
            state.browser_entries.remove(&oldest);
        }
        state.browser_entries.insert(
            key,
            StoredBrowserHandoff {
                provider_id: provider_id.to_owned(),
                code_challenge: code_challenge.to_owned(),
                state: BrowserHandoffState::Pending,
                events,
                expires: now + TRANSACTION_TTL,
                created: now,
            },
        );
        Ok(())
    }

    pub fn complete_browser(
        &self,
        provider_id: &str,
        handoff_challenge: &str,
        user_id: &str,
        identity: &VerifiedIdentity,
    ) -> Result<()> {
        anyhow::ensure!(
            valid_identifier(provider_id),
            "invalid browser handoff provider"
        );
        anyhow::ensure!(valid_identifier(user_id), "invalid browser handoff user");
        anyhow::ensure!(
            valid_pkce_challenge(handoff_challenge),
            "invalid browser-shell handoff challenge"
        );
        let now = Instant::now();
        let mut state = self.state.lock();
        state.prune(now);
        let revoked = state.is_revoked(provider_id, identity);
        let stored = state
            .browser_entries
            .get_mut(&hex_sha256(handoff_challenge.as_bytes()))
            .context("browser handoff expired")?;
        anyhow::ensure!(
            constant_time_equal(stored.provider_id.as_bytes(), provider_id.as_bytes()),
            "browser handoff provider mismatch"
        );
        if revoked {
            stored.state = BrowserHandoffState::Failed;
            stored.events.send_replace(BrowserHandoffEvent::Failed);
            anyhow::bail!("OIDC identity was revoked by back-channel logout");
        }
        stored.state = BrowserHandoffState::Ready {
            user_id: user_id.to_owned(),
            identity: identity.clone(),
        };
        stored.events.send_replace(BrowserHandoffEvent::Ready);
        Ok(())
    }

    pub fn fail_browser(&self, provider_id: &str, handoff_challenge: &str) -> Result<()> {
        anyhow::ensure!(
            valid_identifier(provider_id),
            "invalid browser handoff provider"
        );
        anyhow::ensure!(
            valid_pkce_challenge(handoff_challenge),
            "invalid browser-shell handoff challenge"
        );
        let now = Instant::now();
        let mut state = self.state.lock();
        state.prune(now);
        let stored = state
            .browser_entries
            .get_mut(&hex_sha256(handoff_challenge.as_bytes()))
            .context("browser handoff expired")?;
        anyhow::ensure!(
            constant_time_equal(stored.provider_id.as_bytes(), provider_id.as_bytes()),
            "browser handoff provider mismatch"
        );
        stored.state = BrowserHandoffState::Failed;
        stored.events.send_replace(BrowserHandoffEvent::Failed);
        Ok(())
    }

    pub fn subscribe_browser(
        &self,
        provider_id: &str,
        handoff_token: &str,
        code_verifier: &str,
    ) -> Result<tokio::sync::watch::Receiver<BrowserHandoffEvent>> {
        anyhow::ensure!(
            valid_identifier(provider_id),
            "invalid browser handoff provider"
        );
        let handoff_challenge =
            pkce_challenge(handoff_token).context("invalid browser handoff token")?;
        let code_challenge =
            pkce_challenge(code_verifier).context("invalid browser-shell PKCE verifier")?;
        let key = hex_sha256(handoff_challenge.as_bytes());
        let now = Instant::now();
        let mut state = self.state.lock();
        state.prune(now);
        let stored = state
            .browser_entries
            .get(&key)
            .context("browser handoff expired")?;
        anyhow::ensure!(
            constant_time_equal(stored.provider_id.as_bytes(), provider_id.as_bytes()),
            "browser handoff provider mismatch"
        );
        anyhow::ensure!(
            constant_time_equal(code_challenge.as_bytes(), stored.code_challenge.as_bytes()),
            "browser-shell PKCE mismatch"
        );
        Ok(stored.events.subscribe())
    }

    pub fn poll_browser(
        &self,
        provider_id: &str,
        handoff_token: &str,
        code_verifier: &str,
    ) -> Result<BrowserHandoffPoll> {
        anyhow::ensure!(
            valid_identifier(provider_id),
            "invalid browser handoff provider"
        );
        let handoff_challenge =
            pkce_challenge(handoff_token).context("invalid browser handoff token")?;
        let code_challenge =
            pkce_challenge(code_verifier).context("invalid browser-shell PKCE verifier")?;
        let key = hex_sha256(handoff_challenge.as_bytes());
        let now = Instant::now();
        let mut state = self.state.lock();
        state.prune(now);
        let stored = state
            .browser_entries
            .remove(&key)
            .context("browser handoff expired")?;
        anyhow::ensure!(
            constant_time_equal(stored.provider_id.as_bytes(), provider_id.as_bytes()),
            "browser handoff provider mismatch"
        );
        anyhow::ensure!(
            constant_time_equal(code_challenge.as_bytes(), stored.code_challenge.as_bytes()),
            "browser-shell PKCE mismatch"
        );
        match stored.state {
            BrowserHandoffState::Pending => {
                state.browser_entries.insert(key, stored);
                Ok(BrowserHandoffPoll::Pending)
            }
            BrowserHandoffState::Ready { user_id, identity } => {
                if state.is_revoked(provider_id, &identity) {
                    Ok(BrowserHandoffPoll::Failed)
                } else {
                    Ok(BrowserHandoffPoll::Ready { user_id, identity })
                }
            }
            BrowserHandoffState::Failed => Ok(BrowserHandoffPoll::Failed),
        }
    }

    pub fn cancel_browser(
        &self,
        provider_id: &str,
        handoff_token: &str,
        code_verifier: &str,
    ) -> Result<()> {
        anyhow::ensure!(
            valid_identifier(provider_id),
            "invalid browser handoff provider"
        );
        let handoff_challenge =
            pkce_challenge(handoff_token).context("invalid browser handoff token")?;
        let code_challenge =
            pkce_challenge(code_verifier).context("invalid browser-shell PKCE verifier")?;
        let key = hex_sha256(handoff_challenge.as_bytes());
        let now = Instant::now();
        let mut state = self.state.lock();
        state.prune(now);
        let stored = state
            .browser_entries
            .remove(&key)
            .context("browser handoff expired")?;
        anyhow::ensure!(
            constant_time_equal(stored.provider_id.as_bytes(), provider_id.as_bytes()),
            "browser handoff provider mismatch"
        );
        anyhow::ensure!(
            constant_time_equal(code_challenge.as_bytes(), stored.code_challenge.as_bytes()),
            "browser-shell PKCE mismatch"
        );
        stored.events.send_replace(BrowserHandoffEvent::Failed);
        Ok(())
    }

    pub fn issue(
        &self,
        provider_id: &str,
        user_id: &str,
        code_challenge: &str,
        identity: &VerifiedIdentity,
    ) -> Result<StartedNativeHandoff> {
        anyhow::ensure!(
            valid_identifier(provider_id),
            "invalid native handoff provider"
        );
        anyhow::ensure!(valid_identifier(user_id), "invalid native handoff user");
        anyhow::ensure!(
            valid_pkce_challenge(code_challenge),
            "invalid native PKCE challenge"
        );
        let code = new_session_token()?;
        let now = Instant::now();
        let mut state = self.state.lock();
        state.prune(now);
        anyhow::ensure!(
            !state.is_revoked(provider_id, identity),
            "OIDC identity was revoked by back-channel logout"
        );
        if state.entries.len() >= MAX_NATIVE_HANDOFFS
            && let Some(oldest) = state
                .entries
                .iter()
                .min_by_key(|(_, row)| row.created)
                .map(|(key, _)| key.clone())
        {
            state.entries.remove(&oldest);
        }
        state.entries.insert(
            hex_sha256(code.as_bytes()),
            StoredNativeHandoff {
                provider_id: provider_id.to_owned(),
                user_id: user_id.to_owned(),
                identity: identity.clone(),
                code_challenge: code_challenge.to_owned(),
                expires: now + NATIVE_HANDOFF_TTL,
                created: now,
            },
        );
        drop(state);
        let mut callback = Url::parse(&format!("{NATIVE_CALLBACK_SCHEME}://auth/callback"))?;
        callback.query_pairs_mut().append_pair("code", &code);
        Ok(StartedNativeHandoff {
            location: callback.into(),
        })
    }

    pub fn consume(
        &self,
        provider_id: &str,
        code: &str,
        verifier: &str,
    ) -> Result<(String, VerifiedIdentity)> {
        anyhow::ensure!(
            valid_identifier(provider_id),
            "invalid native handoff provider"
        );
        anyhow::ensure!(valid_opaque_value(code), "invalid native handoff");
        let challenge = pkce_challenge(verifier).context("invalid native PKCE verifier")?;
        let now = Instant::now();
        let mut state = self.state.lock();
        state.prune(now);
        let stored = state
            .entries
            .remove(&hex_sha256(code.as_bytes()))
            .context("native handoff expired")?;
        anyhow::ensure!(stored.expires > now, "native handoff expired");
        anyhow::ensure!(
            constant_time_equal(stored.provider_id.as_bytes(), provider_id.as_bytes()),
            "native handoff provider mismatch"
        );
        anyhow::ensure!(
            constant_time_equal(challenge.as_bytes(), stored.code_challenge.as_bytes()),
            "native PKCE mismatch"
        );
        anyhow::ensure!(
            !state.is_revoked(provider_id, &stored.identity),
            "OIDC identity was revoked by back-channel logout"
        );
        Ok((stored.user_id, stored.identity))
    }
}
