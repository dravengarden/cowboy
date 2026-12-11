//! Shared credential predicates, with explicit main or request-read admission.
use super::*;

pub async fn product_me_for_user(
    store: Option<&Store>,
    hub: &Hub,
    authentication: &crate::auth_plugins::ProductAuthentication,
    user: &crate::store::ProductUser,
    session: Option<&crate::store::ProductUserSession>,
) -> anyhow::Result<ProductMe> {
    let reads = store.map(Store::primary_control_reads);
    me_with_reads(reads.as_ref(), hub, authentication, user, session).await
}

pub(super) async fn me_with_reads(
    reads: Option<&crate::store::ControlReads<'_>>,
    hub: &Hub,
    authentication: &crate::auth_plugins::ProductAuthentication,
    user: &crate::store::ProductUser,
    session: Option<&crate::store::ProductUserSession>,
) -> anyhow::Result<ProductMe> {
    let Some(reads) = reads else {
        let mut me = product_me(hub, &user.username);
        me.user_id = Some(user.id.clone());
        return Ok(me);
    };
    let policy = reads
        .user_passkey_policy(&user.id)
        .await
        .context("load product session Passkey policy")?
        .unwrap_or(crate::passkey::PasskeyPolicy {
            enabled: false,
            reauth_after_ms: crate::passkey::DEFAULT_PASSKEY_REAUTH_AFTER_MS,
            last_step_up_at_ms: None,
            passkey_count: 0,
        });
    Ok(product_me_for_user_with_policy(
        hub,
        authentication,
        user,
        session,
        &policy,
    ))
}

pub async fn resolve_product_request_principal(
    product_auth_enabled: bool,
    store: Option<&Store>,
    hub: &Hub,
    headers: &HeaderMap,
) -> Option<(ProductPrincipal, Option<crate::store::ProductUserSession>)> {
    resolve_request(product_auth_enabled, store, hub, headers, false).await
}

pub(super) async fn resolve_request_with_reserved_reads(
    product_auth_enabled: bool,
    store: Option<&Store>,
    hub: &Hub,
    headers: &HeaderMap,
) -> Option<(ProductPrincipal, Option<crate::store::ProductUserSession>)> {
    resolve_request(product_auth_enabled, store, hub, headers, true).await
}

async fn resolve_request(
    product_auth_enabled: bool,
    store: Option<&Store>,
    hub: &Hub,
    headers: &HeaderMap,
    reserve_control: bool,
) -> Option<(ProductPrincipal, Option<crate::store::ProductUserSession>)> {
    if !product_auth_enabled {
        return Some((crate::product_auth::local_product_principal(), None));
    }
    let store = store?;
    let reads = if reserve_control {
        store.control_reads()
    } else {
        store.primary_control_reads()
    };
    if let Some(token) = crate::product_auth::bearer_token(headers) {
        return bearer_with_reads(store, &reads, hub, &token)
            .await
            .map(|principal| (principal, None));
    }
    let (session, user) = session_and_user_with_reads(&reads, headers).await?;
    Some((product_principal(hub, &user), Some(session)))
}

pub async fn product_session_and_user_from_store_cookie(
    store: &Store,
    headers: &HeaderMap,
) -> Option<(crate::store::ProductUserSession, crate::store::ProductUser)> {
    session_and_user_with_reads(&store.primary_control_reads(), headers).await
}

pub(super) async fn session_and_user_with_reads(
    reads: &crate::store::ControlReads<'_>,
    headers: &HeaderMap,
) -> Option<(crate::store::ProductUserSession, crate::store::ProductUser)> {
    let token = crate::product_auth::user_cookie_token(headers)?;
    let session = reads
        .user_session_by_token_hash(&crate::admin::hex_sha256(token.as_bytes()))
        .await
        .ok()
        .flatten()?;
    if session.expires_at_ms <= auth_now_ms() {
        return None;
    }
    let user = reads.user_by_id(&session.user_id).await.ok().flatten()?;
    user.disabled_at_ms.is_none().then_some((session, user))
}

pub async fn product_from_bearer(
    store: &Store,
    hub: &Hub,
    token: &str,
) -> Option<ProductPrincipal> {
    bearer_with_reads(store, &store.primary_control_reads(), hub, token).await
}

pub(super) async fn bearer_with_reads(
    store: &Store,
    reads: &crate::store::ControlReads<'_>,
    hub: &Hub,
    token: &str,
) -> Option<ProductPrincipal> {
    let record = reads
        .user_api_token_by_hash(&crate::admin::hex_sha256(token.as_bytes()))
        .await
        .ok()
        .flatten()?;
    if record.revoked_at_ms.is_some() {
        return None;
    }
    if record
        .expires_at_ms
        .is_some_and(|expires| expires <= auth_now_ms())
    {
        return None;
    }
    let user = reads.user_by_id(&record.user_id).await.ok().flatten()?;
    if user.disabled_at_ms.is_some() {
        return None;
    }
    let store = store.clone();
    let token_id = record.id.clone();
    let now_ms = auth_now_ms();
    tokio::spawn(async move {
        let _ = store
            .touch_user_api_token_last_used(&token_id, now_ms)
            .await;
    });
    Some(product_principal(hub, &user))
}
