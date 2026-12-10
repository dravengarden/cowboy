//! Runtime bridge from `cowboy-server-runtime` to the top-level Agent API
//! implementation in `cowboy-server`, plus shared widget transcript projection
//! and parent-session read authorization.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde_json::{Map, Value, json};

use super::AppState;
use crate::core::{Event, SessionMeta};
use crate::machine_control::ConnectionToken;
use crate::managed_calls::protocol::Grant;
use crate::managed_calls::service::Ledger;
use crate::store::session_widgets::StoredWidget;
use crate::store::session_widgets::order::OrderedWidgetWrite;
use crate::widgets;

pub struct AgentApiProgram {
    pub code: String,
    pub typescript: bool,
    pub module: bool,
    pub timeout_ms: u64,
}

/// What the gateway knew about an Agent API action before it ran.
#[derive(Clone, Debug)]
pub struct Invocation {
    /// The parent's [`crate::core::Hub::clear_epoch`], captured at the
    /// gateway before its grant was checked.
    pub clear_epoch: Option<crate::core::ClearEpoch>,
    /// The worker grant the action arrived under: staged HTML uploads are
    /// bound to it (docs/widget-html.md §9.2).
    pub grant_id: String,
    /// Authenticated worker epoch captured when the gateway authorized `grant`.
    pub worker_epoch: Option<String>,
    pub peer_wait_ms: u64,
    pub peer_wait_supported: bool,
}

impl Invocation {
    /// An action that arrived under `grant`.
    #[must_use]
    pub fn of(
        clear_epoch: Option<crate::core::ClearEpoch>,
        grant: &Grant,
        worker_epoch: Option<String>,
    ) -> Self {
        Self {
            clear_epoch,
            grant_id: grant.grant_id.clone(),
            worker_epoch,
            peer_wait_ms: 0,
            peer_wait_supported: false,
        }
    }
}

pub trait AgentApiBridge: Send + Sync {
    fn status(&self, state: &Arc<AppState>, meta: &SessionMeta, grant: &Grant) -> Value;

    #[allow(clippy::too_many_arguments)]
    fn invoke<'a>(
        &'a self,
        state: &'a Arc<AppState>,
        meta: &'a SessionMeta,
        ledger: &'a Ledger,
        action: &'a str,
        arguments: Value,
        operation: Option<&'a str>,
        invocation: Invocation,
    ) -> Pin<Box<dyn Future<Output = Value> + Send + 'a>>;

    fn read<'a>(
        &'a self,
        state: &'a Arc<AppState>,
        connection: &'a ConnectionToken,
        grant: &'a Grant,
        meta: &'a SessionMeta,
        ledger: &'a Ledger,
        program: AgentApiProgram,
    ) -> Pin<Box<dyn Future<Output = Value> + Send + 'a>>;

    fn recover_decisions<'a>(
        &'a self,
        state: &'a Arc<AppState>,
    ) -> Pin<Box<dyn Future<Output = bool> + Send + 'a>>;
}

/// Push a committed widget's transcript notice. Only a write that holds its
/// session's widget write order and committed under its admitted transcript
/// generation can call this (`OrderedWidgetWrite` is the only way to write a
/// widget, and Clear holds the same order from its commit until the Hub has
/// reset), so a notice is never pushed into a transcript cleared after the
/// write was admitted, and a later snapshot is never fanned out before an
/// earlier one.
pub fn push_widget(
    state: &AppState,
    write: &OrderedWidgetWrite,
    widget: &StoredWidget,
    operation: &str,
    decided: Map<String, Value>,
) {
    let title = widget.document["title"]
        .as_str()
        .unwrap_or("Widget")
        .to_owned();
    let update = json!({
        "sessionUpdate": "notice",
        "severity": "info",
        "title": title,
        "description": widgets::description(&widget.document),
        "_cowboy": {"widget": {
            "widgetId": widget.widget_id,
            "handle": widget.handle,
            "revision": widget.revision,
            "stateVersion": widget.state_version,
            "publishedAtMs": widget.created_at_ms,
            "updatedAtMs": widget.updated_at_ms,
            "origin": {"kind": "mcp", "operation": operation},
            "closed": widget.closed,
            "decided": decided,
            "document": widget.document,
        }},
    });
    state.hub.push(write.session_id(), Event::Update { update });
}

pub async fn active_preference_owner(
    hub: &crate::core::Hub,
    store: Option<&crate::store::Store>,
    meta: &SessionMeta,
) -> Result<String, &'static str> {
    let owner = meta.owner_user_id.as_deref().ok_or("permission_denied")?;
    let user = store
        .ok_or("unavailable")?
        .user_by_id(owner)
        .await
        .map_err(|_| "unavailable")?
        .ok_or("permission_denied")?;
    if meta.system
        || user.disabled_at_ms.is_some()
        || hub
            .session_info(&meta.id)
            .is_none_or(|info| info.meta.closing || info.meta.owner_user_id != meta.owner_user_id)
    {
        return Err("permission_denied");
    }
    Ok(owner.to_owned())
}

pub async fn read_parent(
    hub: &crate::core::Hub,
    store: Option<&crate::store::Store>,
    meta: &SessionMeta,
) -> Result<(), &'static str> {
    if hub.session_info(&meta.id).is_none_or(|info| {
        info.meta.system || info.meta.closing || info.meta.owner_user_id != meta.owner_user_id
    }) {
        return Err("permission_denied");
    }
    if meta.owner_user_id.is_some() {
        active_preference_owner(hub, store, meta).await?;
    }
    Ok(())
}
