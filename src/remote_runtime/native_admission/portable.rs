use super::Shared;
use std::sync::Arc;

/// A Service-held lineage advances on every key change and the Machine
/// re-projects the newest key into older generation homes, so an older
/// session generation stays admitted like the default account's.
fn vault_admits(
    status: &crate::provider_service::ProviderAuthenticationStatus,
    generation: u64,
) -> bool {
    generation > 0
        && status.recipient_key.is_none()
        && status.authentication_state == crate::provider_service::ServiceAuthenticationState::Ready
        && status.auth_generation >= generation
}

/// The account vault holds a Ready key for this session at its generation or
/// newer; returns the vault and the key's credential scope.
pub(super) fn portable_vault(
    shared: &Shared,
    meta: &crate::model::SessionMeta,
) -> Option<(Arc<crate::provider_service::ProviderAuthService>, String)> {
    let scope = shared
        .provider_auth
        .as_ref()?
        .existing_account(&meta.provider_account_id)?;
    let status = scope.status(&meta.provider)?;
    meta.provider_auth_generation
        .is_some_and(|generation| vault_admits(&status, generation))
        .then_some((scope, status.authentication_scope))
}
