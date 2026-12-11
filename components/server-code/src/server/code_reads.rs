//! Controller-owned observation around a complete buffered code-reader response.
//!
//! Keep cache hits, conditional responses and errors inside the same boundary as
//! local/remote I/O. Original product credentials and current Session visibility
//! are rechecked too. This is not a fence or compensation for dispatched work.

use std::future::Future;

pub mod file_pages;
pub mod language;
pub mod session;
pub mod workspace;

pub use super::CodeReadScope;
use super::{
    AppState, AuthenticatedProductRequest, IntoResponse as _, ProductRequestAuth,
    ResolvedCodeContext, Response, StatusCode, code_context_is_current, header,
    parse_workspace_code_context, parse_worktree_code_context,
    product_continuation::ProductContinuation, resolve_code_context,
};
use std::sync::Arc;

/// Consumed by one buffered read. The owner is the original core HTTP state;
/// neither a route name, a cache hit nor a serialized principal can construct it.
pub struct Authority {
    owner: Arc<AppState>,
    product: ProductContinuation,
}

impl axum::extract::FromRequestParts<Arc<AppState>> for Authority {
    type Rejection = Response;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        if !matches!(
            parts.method,
            axum::http::Method::GET | axum::http::Method::HEAD
        ) {
            return Err(Denial::Credential.into_response());
        }
        let product = ProductContinuation::capture(
            ProductRequestAuth::from(state.as_ref()),
            parts.extensions.get::<AuthenticatedProductRequest>(),
            &parts.headers,
        )
        .map_err(|_| Denial::Credential.into_response())?;
        Ok(Self {
            owner: Arc::clone(state),
            product,
        })
    }
}

enum Denial {
    Credential,
    Visibility,
    Context,
    Unavailable,
}

impl Denial {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Self::Credential => (StatusCode::UNAUTHORIZED, "authentication required"),
            Self::Visibility => (StatusCode::NOT_FOUND, "unknown code context"),
            Self::Context => return stale_response(),
            Self::Unavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                "code context temporarily unavailable",
            ),
        };
        (status, [(header::CACHE_CONTROL, "no-store")], message).into_response()
    }
}

async fn authorized(
    auth: ProductRequestAuth<'_>,
    product: &ProductContinuation,
    owner_user_id: Option<&str>,
    every_session: bool,
) -> Result<(), Denial> {
    let principal = product.current(auth).await.ok_or(Denial::Credential)?;
    if !principal.can_see(owner_user_id) || (every_session && !principal.sees_every_session()) {
        return Err(Denial::Visibility);
    }
    Ok(())
}

impl Authority {
    /// A logical Session can outlive its Machine's read route. Distinguish
    /// that transient failure from missing/foreign resources, but only after
    /// validating the original credential and visibility of the exact scope.
    /// This never resolves a replacement route or grants a local fallback.
    async fn unresolved_context(&self, id: &str) -> Denial {
        if parse_workspace_code_context(id).is_some() || parse_worktree_code_context(id).is_some() {
            return Denial::Visibility;
        }
        let Some(scope) = self.owner.hub.session_code_scope(id) else {
            return Denial::Visibility;
        };
        if let Err(denial) = authorized(
            ProductRequestAuth::from(self.owner.as_ref()),
            &self.product,
            scope.owner_user_id(),
            false,
        )
        .await
        {
            return denial;
        }
        if !self.owner.hub.code_scope_is_current(&scope) {
            return Denial::Context;
        }
        if scope.machine_id() != "local"
            && self
                .owner
                .machine_control
                .connection_protocol(scope.machine_id())
                .is_none()
        {
            Denial::Unavailable
        } else {
            // The route changed while resolving/authorizing. Retry with a new
            // request instead of adopting the connection in this one.
            Denial::Context
        }
    }

    async fn current(&self, id: &str, scope: &CodeReadScope) -> Result<(), Denial> {
        if !code_context_is_current(&self.owner, id, scope).await {
            return Err(Denial::Context);
        }
        if let CodeReadScope::Session(scope) = scope
            && !self
                .owner
                .machine_control
                .session_read_root_is_current(scope)
                .await
        {
            return Err(Denial::Context);
        }
        let owner = match scope {
            CodeReadScope::Session(scope) => scope.session().owner_user_id(),
            // Preserve the existing authenticated shared-workspace read policy.
            CodeReadScope::Workspace(_) => None,
        };
        // Unlike the registered checkout, a task worktree holds someone's work
        // in progress, so it is for those who may already see every session.
        let every_session = matches!(scope, CodeReadScope::Workspace(scope) if scope.is_worktree());
        authorized(
            ProductRequestAuth::from(self.owner.as_ref()),
            &self.product,
            owner,
            every_session,
        )
        .await?;
        // No await after credential/role validation: recheck the original live
        // route synchronously, including changes during the credential lookup.
        let current = match scope {
            CodeReadScope::Session(scope) => {
                session::current(&self.owner.hub, &self.owner.machine_control, scope)
            }
            CodeReadScope::Workspace(scope) => {
                self.owner.machine_control.workspace_scope_is_current(scope)
            }
        };
        if !current {
            return Err(Denial::Context);
        }
        Ok(())
    }
}

pub async fn scoped<F: Future<Output = Response>>(
    authority: Authority,
    id: &str,
    read: impl FnOnce(ResolvedCodeContext) -> F,
) -> Response {
    let Some(mut context) = resolve_code_context(&authority.owner, id).await else {
        return authority.unresolved_context(id).await.into_response();
    };
    // No remote root observation before original product authorization. Bind
    // the resulting identity before any cache lookup or read continuation.
    if let Err(denial) = authority.current(id, &context.scope).await {
        return denial.into_response();
    }
    if let CodeReadScope::Session(scope) = &mut context.scope
        && authority
            .owner
            .machine_control
            .observe_session_read_root(scope)
            .await
            .is_err()
    {
        return Denial::Context.into_response();
    }
    let scope = context.scope.clone();
    guarded_response(|| authority.current(id, &scope), || read(context)).await
}

async fn guarded_response<C: Future<Output = Result<(), Denial>>, R: Future<Output = Response>>(
    current: impl Fn() -> C,
    read: impl FnOnce() -> R,
) -> Response {
    if let Err(denial) = current().await {
        return denial.into_response();
    }
    let response = read().await;
    if let Err(denial) = current().await {
        // Replace the entire response, including stale bytes, ETag and 304.
        return denial.into_response();
    }
    response
}

fn stale_response() -> Response {
    (
        StatusCode::GONE,
        [(header::CACHE_CONTROL, "no-store")],
        "code context changed",
    )
        .into_response()
}

#[cfg(test)]
mod tests;
