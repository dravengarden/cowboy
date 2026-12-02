//! Owner reauthorization (4-point gate), Machine fingerprint pinning, and
//! single-use browser approval challenge tokens (`docs/automations.md` §4.1).

use std::io::Read as _;

use anyhow::{Context as _, Result};

use super::super::{AppState, AuthenticatedProductRequest};
use crate::admin::AdminRole;
use crate::automations::sha256_prefixed;
use crate::prompt_origin::RequestCaller;
use crate::store::ProductUser;

pub const CHALLENGE_TTL_MS: i64 = 10 * 60 * 1_000;

/// Verify the owner is active, retains non-Viewer Cowboy permissions, and (if a
/// Provider account is pinned) the account still belongs to the owner and is
/// not revoked/disabled. Never rotates accounts.
pub async fn reauthorize_owner(
    state: &AppState,
    owner_user_id: &str,
    provider_account_id: Option<&str>,
) -> std::result::Result<ProductUser, &'static str> {
    let Some(store) = state.store.as_ref() else {
        return Err("store_unavailable");
    };
    let user = store
        .user_by_id(owner_user_id)
        .await
        .map_err(|_| "store_unavailable")?
        .ok_or("owner_not_found")?;
    if user.disabled_at_ms.is_some() {
        return Err("owner_disabled");
    }
    let observation = state
        .hub
        .observe_product_permissions(&user.username)
        .ok_or("permission_observation_unavailable")?;
    if !observation.current(&state.hub, &user.username)
        || matches!(observation.role(), AdminRole::Viewer)
    {
        return Err("owner_permission_revoked");
    }
    if let Some(account_id) = provider_account_id
        && !account_id.is_empty()
    {
        let registry = store
            .provider_accounts(owner_user_id)
            .await
            .map_err(|_| "store_unavailable")?;
        let exists = registry
            .accounts
            .iter()
            .any(|acct| acct.id.as_str() == account_id && acct.available());
        if !exists {
            return Err("pinned_provider_account_unavailable");
        }
    }
    Ok(user)
}

/// Approval-sensitive actions (`approve`, `reject`, `resume_circuit`, `archive`)
/// must be completed from an interactive authenticated browser cookie session,
/// never an ambient host CLI device token or agent caller.
pub fn require_interactive_browser(
    auth: &AuthenticatedProductRequest,
) -> std::result::Result<(), &'static str> {
    if auth.caller != RequestCaller::Person || auth.cookie_session.is_none() {
        return Err("browser_approval_required");
    }
    if matches!(auth.principal.role, AdminRole::Viewer) {
        return Err("permission_denied");
    }
    Ok(())
}

/// Non-Viewer product owner/operator check for staging, pausing, manual runs.
pub fn require_mutable_principal(
    auth: &AuthenticatedProductRequest,
) -> std::result::Result<(), &'static str> {
    if matches!(auth.principal.role, AdminRole::Viewer) {
        return Err("permission_denied");
    }
    Ok(())
}

/// Compute the current enrollment fingerprint of a Machine from its persisted
/// public key (`""` for `"local"`). Returns `Err` if a remote Machine is not
/// enrolled or has been revoked.
pub async fn machine_fingerprint(
    state: &AppState,
    machine_id: &str,
) -> std::result::Result<String, &'static str> {
    if machine_id == "local" {
        return Ok("local".to_owned());
    }
    let Some(store) = state.store.as_ref() else {
        return Err("store_unavailable");
    };
    let pubkey = store
        .machine_public_key(machine_id)
        .await
        .map_err(|_| "store_unavailable")?
        .ok_or("machine_not_enrolled")?;
    Ok(sha256_prefixed(pubkey.as_bytes()))
}

/// Generate a fresh 256-bit single-use challenge token and its SHA-256 digest.
pub fn mint_challenge_token() -> Result<(String, String)> {
    let mut bytes = [0_u8; 32];
    std::fs::File::open("/dev/urandom")
        .context("opening /dev/urandom for approval challenge")?
        .read_exact(&mut bytes)
        .context("reading random challenge bytes")?;
    let mut hex = String::with_capacity(64);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    let digest = hash_token(&hex);
    Ok((hex, digest))
}

#[must_use]
pub fn hash_token(token: &str) -> String {
    sha256_prefixed(token.as_bytes())
}

#[must_use]
pub fn build_approval_url(
    public_origins: &[String],
    automation_id: &str,
    challenge_id: &str,
    token: &str,
    action: &str,
) -> String {
    let base = public_origins
        .first()
        .map(|s| s.trim_end_matches('/'))
        .unwrap_or("");
    format!(
        "{base}/?automation={automation_id}&challenge={challenge_id}&token={token}&action={action}"
    )
}
