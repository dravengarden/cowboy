//! Runtime bridge from `cowboy-server-runtime` to the top-level Agent API
//! implementation in `cowboy-server`, plus shared widget transcript projection
//! and parent-session read authorization.

use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, LazyLock};

use serde_json::{Map, Value, json};

use super::AppState;
use crate::core::{Event, SessionMeta};
use crate::machine_control::ConnectionToken;
use crate::managed_calls::protocol::Grant;
use crate::managed_calls::service::Ledger;
use crate::store::session_widgets::StoredWidget;
use crate::widgets;

pub struct AgentApiProgram {
    pub code: String,
    pub typescript: bool,
    pub module: bool,
    pub timeout_ms: u64,
}

pub trait AgentApiBridge: Send + Sync {
    fn status(&self, state: &Arc<AppState>, meta: &SessionMeta, grant: &Grant) -> Value;

    fn invoke<'a>(
        &'a self,
        state: &'a Arc<AppState>,
        meta: &'a SessionMeta,
        ledger: &'a Ledger,
        action: &'a str,
        arguments: Value,
        operation: Option<&'a str>,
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
    ) -> Pin<Box<dyn Future<Output = ()> + Send + 'a>>;
}

/// Orders each widget's store write before its transcript push, so a later
/// snapshot can never be fanned out before an earlier one, and orders a
/// session's Clear with its widget writes (docs/widget-html.md §12.2). The
/// order is per session: a Clear awaiting its durable commit holds only its
/// own session's writers. Writers of different sessions share no transcript;
/// the content-addressed HTML objects they may share are ordered by the
/// store's HTML object fence instead.
pub static WIDGET_WRITES: LazyLock<WidgetWriteOrder> = LazyLock::new(WidgetWriteOrder::default);

type OrderLocks = std::collections::HashMap<String, Arc<tokio::sync::Mutex<()>>>;

/// One FIFO lock per session, created on first use and removed once no task
/// holds or awaits it, so the map stays as small as the sessions writing now.
#[derive(Default)]
pub struct WidgetWriteOrder {
    locks: Arc<parking_lot::Mutex<OrderLocks>>,
}

/// A session's widget write order, held until dropped.
pub struct WidgetWriteGuard {
    // Declared first: the lock is released before the claim is dropped.
    _guard: tokio::sync::OwnedMutexGuard<()>,
    _claim: Claim,
}

/// A task's interest in a session's lock, from before it waits until after
/// it released it, also when the wait is cancelled. The last claim removes
/// the entry.
struct Claim {
    locks: Arc<parking_lot::Mutex<OrderLocks>>,
    session_id: String,
    lock: Option<Arc<tokio::sync::Mutex<()>>>,
}

impl Drop for Claim {
    fn drop(&mut self) {
        let mut locks = self.locks.lock();
        drop(self.lock.take());
        // Claims are only made and dropped under the map lock, and a claim
        // releases its guard before it is dropped: only the map's own
        // reference left means nobody holds or awaits this lock.
        if locks
            .get(&self.session_id)
            .is_some_and(|lock| Arc::strong_count(lock) == 1)
        {
            locks.remove(&self.session_id);
        }
    }
}

impl WidgetWriteOrder {
    /// Wait for `session_id`'s widget write order, behind every earlier
    /// waiter of that session only.
    pub async fn lock(&self, session_id: &str) -> WidgetWriteGuard {
        let claim = {
            let mut locks = self.locks.lock();
            if !locks.contains_key(session_id) {
                // Every holder and waiter keeps a reference, so an entry the
                // map alone references is free; a cancelled wait can leave
                // one behind its claim.
                locks.retain(|_, lock| Arc::strong_count(lock) > 1);
            }
            let lock = Arc::clone(locks.entry(session_id.to_owned()).or_default());
            Claim {
                locks: Arc::clone(&self.locks),
                session_id: session_id.to_owned(),
                lock: Some(lock),
            }
        };
        let lock = Arc::clone(claim.lock.as_ref().expect("a live claim holds its lock"));
        WidgetWriteGuard {
            _guard: lock.lock_owned().await,
            _claim: claim,
        }
    }

    /// Sessions whose order is held or awaited now.
    #[must_use]
    pub fn active_sessions(&self) -> usize {
        self.locks.lock().len()
    }
}

pub fn push_widget(
    state: &AppState,
    session_id: &str,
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
    state.hub.push(session_id, Event::Update { update });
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
