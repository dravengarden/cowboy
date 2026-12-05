//! Durable CAS writer shared by creation, owner HTTP and narrow-only Agent API.
use super::{AppState, RequestCaller, Setting, decode, key};
use crate::core::SessionMeta;
use crate::server::{AuthenticatedProductRequest, session_is_visible};
use serde::Deserialize;
use serde_json::{Value, json};

// Order durable writes and their Hub projections (including initial snapshots).
static WRITES: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Update {
    pub revision: u64,
    pub enabled: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SetError {
    NotFound,
    NotOwner,
    WideningDenied,
    PermissionDenied,
    OwnerOnly,
    Conflict(Setting),
    Unavailable,
    OutcomeUnknown,
}

impl SetError {
    pub fn code(self) -> &'static str {
        match self {
            Self::NotFound => "not_found",
            Self::NotOwner => "not_owner",
            Self::WideningDenied => "tools_widening_denied",
            Self::PermissionDenied => "permission_denied",
            Self::OwnerOnly => "owner_only_preference",
            Self::Conflict(_) => "revision_conflict",
            Self::Unavailable => "unavailable",
            Self::OutcomeUnknown => "outcome_unknown",
        }
    }

    pub fn reason(self) -> &'static str {
        match self {
            Self::NotFound => "Session unavailable",
            Self::NotOwner => "Agents may only edit their own Sol delegation preference",
            Self::WideningDenied => "Only the owner may turn on Sol delegation",
            Self::PermissionDenied => "Session permission changed or is insufficient",
            Self::OwnerOnly => "Only the owner may edit Sol delegation preferences",
            Self::Conflict(_) => "Sol delegation preference changed; read its current revision",
            Self::Unavailable => "Sol delegation preference storage unavailable",
            Self::OutcomeUnknown => {
                "The preference write could not be confirmed; read its current revision"
            }
        }
    }
}

pub async fn set(
    state: &AppState,
    id: &str,
    revision: u64,
    enabled: bool,
) -> Result<Setting, SetError> {
    set_checked(state, id, Update { revision, enabled }, |_| Ok(())).await
}

pub async fn set_for_caller(
    state: &AppState,
    id: &str,
    update: Update,
    auth: &AuthenticatedProductRequest,
) -> Result<Setting, SetError> {
    // Check scope before looking up the target: a cross-session request must
    // not reveal whether the named session exists or belongs to this user.
    match &auth.caller {
        RequestCaller::Agent { session_id } if session_id != id => {
            return Err(SetError::NotOwner);
        }
        RequestCaller::Agent { .. } if update.enabled => {
            return Err(SetError::WideningDenied);
        }
        RequestCaller::Person | RequestCaller::Agent { .. } => {}
        _ => return Err(SetError::OwnerOnly),
    }
    set_checked(state, id, update, |meta| {
        if state.product_auth_enabled
            && !auth.permissions.as_ref().is_some_and(|permissions| {
                permissions.current(&state.hub, &auth.principal.username)
            })
        {
            return Err(SetError::PermissionDenied);
        }
        if !session_is_visible(&state.hub, &auth.principal, id) {
            return Err(SetError::NotFound);
        }
        if matches!(auth.caller, RequestCaller::Agent { .. })
            && meta.owner_user_id.as_deref() != Some(auth.principal.user_id.as_str())
        {
            return Err(SetError::PermissionDenied);
        }
        if !auth.principal.can_mutate(meta.owner_user_id.as_deref()) {
            return Err(SetError::PermissionDenied);
        }
        Ok(())
    })
    .await
}

/// Do not overwrite an unreadable (including a future-schema) document.
fn current(raw: Option<&Value>) -> Result<Setting, SetError> {
    match raw.filter(|value| !value.is_null()) {
        None => Ok(Setting::default()),
        Some(raw) => decode(raw.clone()).ok_or(SetError::Unavailable),
    }
}

fn live_session(state: &AppState, id: &str) -> Result<SessionMeta, SetError> {
    state
        .hub
        .session_info(id)
        .map(|info| info.meta)
        .filter(|meta| !meta.closing && !meta.system)
        .ok_or(SetError::NotFound)
}

async fn set_checked(
    state: &AppState,
    id: &str,
    update: Update,
    authorize: impl Fn(&SessionMeta) -> Result<(), SetError>,
) -> Result<Setting, SetError> {
    let _write = WRITES.lock().await;
    authorize(&live_session(state, id)?)?;
    let store = state.store.as_ref().ok_or(SetError::Unavailable)?;
    let key = key(id);
    // Read the durable document, not just its projection, to handle a lost
    // reply or a stale projection without replacing another writer's value.
    let expected = store
        .get_setting(&key)
        .await
        .map_err(|_| SetError::Unavailable)?;
    let previous = current(expected.as_ref())?;
    authorize(&live_session(state, id)?)?;
    if previous.revision != update.revision || update.revision == u64::MAX {
        state
            .hub
            .load_settings(vec![(key, expected.unwrap_or(Value::Null))]);
        return Err(SetError::Conflict(previous));
    }
    let proposed = Setting {
        schema: super::SCHEMA,
        revision: update.revision + 1,
        enabled: update.enabled,
    };
    let value = json!(proposed);
    match store
        .compare_and_put_setting(&key, expected.as_ref(), &value)
        .await
    {
        Ok(true) => {
            state.hub.load_settings(vec![(key.clone(), value.clone())]);
            // Deletion tombstones session-owned settings. If the first CAS
            // raced removal before there was a projected key to tombstone,
            // finish that cleanup rather than leave an orphaned preference.
            if state.hub.session_info(id).is_none() {
                state.hub.load_settings(vec![(key.clone(), Value::Null)]);
                store
                    .compare_and_put_setting(&key, Some(&value), &Value::Null)
                    .await
                    .map_err(|_| SetError::OutcomeUnknown)?;
                return Err(SetError::NotFound);
            }
            Ok(proposed)
        }
        Ok(false) => {
            let durable = store
                .get_setting(&key)
                .await
                .map_err(|_| SetError::Unavailable)?;
            let current = current(durable.as_ref())?;
            if state.hub.session_info(id).is_some() {
                state
                    .hub
                    .load_settings(vec![(key, durable.unwrap_or(Value::Null))]);
            }
            Err(SetError::Conflict(current))
        }
        Err(error) => {
            tracing::warn!(session = id, %error, "Sol delegation preference CAS outcome unknown");
            Err(SetError::OutcomeUnknown)
        }
    }
}
