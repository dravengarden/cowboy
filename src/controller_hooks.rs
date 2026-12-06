//! Entry points that only the Controller server crate can provide.
//!
//! The server lives in its own crate on top of this one, so shared code that
//! must start it or ask it for per-session policy goes through these hooks.
//! `cowboy-server` installs them before parsing the command line.

use std::{future::Future, pin::Pin, sync::OnceLock};

pub type LocalFuture<T> = Pin<Box<dyn Future<Output = T>>>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NativeAuthExpiredNotification {
    pub owner_user_id: String,
    pub account_id: crate::provider_account::ProviderAccountId,
    pub machine_id: String,
    pub generation: u64,
    pub observed_at_ms: i64,
}

pub struct ControllerHooks {
    pub serve: fn(crate::serve_args::ServeArgs) -> LocalFuture<anyhow::Result<()>>,
    pub init_tracing: fn(),
    pub launch_mcp: fn(
        &crate::core::Hub,
        &crate::core::SessionMeta,
    ) -> anyhow::Result<Option<Box<crate::mcp_binding::NativeLaunchPlan>>>,
    pub launch_extensions:
        fn(&crate::core::Hub, &crate::model::SessionMeta) -> crate::runtime_wire::SessionExtensions,
    pub on_native_auth_expired: fn(NativeAuthExpiredNotification),
}

static HOOKS: OnceLock<ControllerHooks> = OnceLock::new();

pub fn install(hooks: ControllerHooks) {
    let _ = HOOKS.set(hooks);
}

pub async fn serve(args: crate::serve_args::ServeArgs) -> anyhow::Result<()> {
    match HOOKS.get() {
        Some(hooks) => (hooks.serve)(args).await,
        None => anyhow::bail!(
            "this binary does not include the Controller server; run cowboy-controller (the cowboy-server package) instead"
        ),
    }
}

pub fn init_tracing() {
    if let Some(hooks) = HOOKS.get() {
        (hooks.init_tracing)();
    }
}

pub fn launch_extensions(
    hub: &crate::core::Hub,
    session: &crate::model::SessionMeta,
) -> crate::runtime_wire::SessionExtensions {
    match HOOKS.get() {
        Some(hooks) => (hooks.launch_extensions)(hub, session),
        None => crate::runtime_wire::SessionExtensions {
            schema: crate::runtime_wire::SESSION_EXTENSIONS_SCHEMA,
            memory_tools: false,
            memory_recall: false,
            experiment: None,
        },
    }
}

pub fn on_native_auth_expired(notification: NativeAuthExpiredNotification) {
    if let Some(hooks) = HOOKS.get() {
        (hooks.on_native_auth_expired)(notification);
    }
}

/// A configured binding cannot silently become a launch without MCP.
pub fn launch_mcp(
    hub: &crate::core::Hub,
    session: &crate::core::SessionMeta,
) -> anyhow::Result<Option<Box<crate::mcp_binding::NativeLaunchPlan>>> {
    match HOOKS.get() {
        Some(hooks) => (hooks.launch_mcp)(hub, session),
        None => {
            let key = format!(
                "{}{}",
                crate::core::settings_keys::SESSION_MCP_BINDINGS_PREFIX,
                session.id
            );
            anyhow::ensure!(
                hub.setting(&key).is_none_or(|value| value.is_null()),
                "MCP launch requires the Controller"
            );
            Ok(None)
        }
    }
}
