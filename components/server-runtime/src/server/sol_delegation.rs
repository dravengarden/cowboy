//! Owner-selected Sol delegation preference. The setting is independent of
//! capability overrides, native configuration, and the delivery/gate state.
use super::AppState;
use crate::core::settings_keys::{
    DELEGATION_TASK_PREFIX, SESSION_CREATED_BY_PREFIX, SESSION_SOL_DELEGATION_PREFIX,
    SESSION_SPAWNED_FROM_PREFIX,
};
use crate::core::{Hub, SessionMeta};
use crate::prompt_origin::RequestCaller;
use crate::store::preferences::{DELEGATION_SCOPE, PREFER_SOL_FOR_NEW_SESSIONS};
use cowboy_provider_sdk::{LiteralValue, ProviderBehaviorContract};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub mod delivery;
pub mod gate;
mod http;
mod settings;

pub use http::{configure_session, session};
pub use settings::{SetError, Update, set, set_for_caller};

const SCHEMA: u16 = 1;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Setting {
    pub schema: u16,
    pub revision: u64,
    pub enabled: bool,
}

impl Default for Setting {
    fn default() -> Self {
        Self {
            schema: SCHEMA,
            revision: 0,
            enabled: false,
        }
    }
}

fn key(id: &str) -> String {
    format!("{SESSION_SOL_DELEGATION_PREFIX}{id}")
}

fn decode(raw: Value) -> Option<Setting> {
    let document: Setting = serde_json::from_value(raw).ok()?;
    (document.schema == SCHEMA).then_some(document)
}

pub fn setting(hub: &Hub, id: &str) -> Option<Setting> {
    decode(hub.setting(&key(id))?)
}

/// The explicit stored preference, not its current effective value. Copies
/// must pass false even for an absent document instead of re-inheriting the
/// owner's new-session default.
pub fn source_value(hub: &Hub, from: &str) -> bool {
    setting(hub, from).is_some_and(|setting| setting.enabled)
}

fn ordinary(hub: &Hub, meta: &SessionMeta) -> bool {
    !meta.system
        && !meta.closing
        && meta.trashed_at_ms.is_none()
        && !meta.is_orchestrated_child()
        && !hub.is_managed_child(&meta.id)
        && meta
            .execution_binding
            .as_ref()
            .is_none_or(|binding| binding.automation_run().is_none())
        && [
            DELEGATION_TASK_PREFIX,
            SESSION_CREATED_BY_PREFIX,
            // Older spawns may only have the placement link.
            SESSION_SPAWNED_FROM_PREFIX,
        ]
        .into_iter()
        .all(|prefix| hub.setting(&format!("{prefix}{}", meta.id)).is_none())
}

fn selected_model<'a>(
    observed: Option<&'a Value>,
    preferences: Option<&'a Value>,
) -> Option<&'a str> {
    observed
        .and_then(Value::as_array)
        .and_then(|options| options.iter().find(|option| option["id"] == "model"))
        .and_then(|option| {
            option
                .get("currentValue")
                .or_else(|| option.get("current_value"))
        })
        .and_then(Value::as_str)
        .filter(|model| !model.is_empty())
        .or_else(|| {
            preferences?
                .get("model")?
                .as_str()
                .filter(|model| !model.is_empty())
        })
}

fn default_model(behavior: &ProviderBehaviorContract) -> Option<String> {
    match behavior.default_preferences.get("model")? {
        LiteralValue::String(model) if !model.is_empty() => Some(model.clone()),
        _ => None,
    }
}

fn resolved_model(state: &AppState, meta: &SessionMeta) -> Option<String> {
    // Only a live worker's observed configuration is authoritative here, not
    // the Hub's display projection of a pending preset.
    let observed = state.supervisor.observed_configuration(&meta.id);
    let preferences = state.hub.config_preferences(&meta.id);
    selected_model(observed.as_ref(), preferences.as_ref())
        .map(str::to_owned)
        // Registration persists the exact pinned package's behavior even
        // before a worker exists or advertises its config options.
        .or_else(|| meta.provider_behavior.as_ref().and_then(default_model))
        .or_else(|| {
            let package = state.provider_catalog.package(
                &meta.provider,
                &meta.provider_version,
                &meta.provider_generation_digest,
            )?;
            default_model(&package.manifest.runtime.behavior)
        })
}

fn eligible_model(provider: &str, model: &str) -> bool {
    use super::managed_calls::model_family;
    match (provider, model_family(model)) {
        ("claude-code", Some("opus" | "fable")) | ("codex", Some("astra")) => true,
        ("antigravity", Some("gemini-neon")) => {
            !crate::account_controls::is_orchestrator_model(model)
        }
        _ => false,
    }
}

pub fn eligible(state: &AppState, meta: &SessionMeta) -> bool {
    ordinary(&state.hub, meta)
        && resolved_model(state, meta).is_some_and(|model| eligible_model(&meta.provider, &model))
}

pub fn effective(state: &AppState, meta: &SessionMeta) -> bool {
    source_value(&state.hub, &meta.id) && eligible(state, meta) && !gate::paused(state, meta)
}

/// Only the owner creating an ordinary eligible session can snapshot the
/// default. This runs after creation-time preset/configuration inheritance
/// but before the first prompt is admitted. An agent-supplied explicit value
/// is never an owner opt-in.
pub async fn snapshot_on_create(
    state: &AppState,
    id: &str,
    explicit: Option<bool>,
    caller: &RequestCaller,
) {
    if !caller.is_person() || setting(&state.hub, id).is_some() {
        return;
    }
    let Some(meta) = state.hub.session_info(id).map(|info| info.meta) else {
        return;
    };
    if !eligible(state, &meta) {
        return;
    }
    let enabled = match explicit {
        Some(enabled) => enabled,
        None => {
            let Some(owner) = meta
                .owner_user_id
                .as_deref()
                .or((!state.product_auth_enabled).then_some("local"))
            else {
                return;
            };
            let Some(store) = state.store.as_ref() else {
                return;
            };
            match store.preferences(owner, DELEGATION_SCOPE).await {
                Ok(preferences) => preferences
                    .and_then(|prefs| prefs.values[PREFER_SOL_FOR_NEW_SESSIONS].as_bool())
                    .unwrap_or(false),
                Err(error) => {
                    tracing::warn!(session = id, %error, "Sol delegation default unavailable");
                    return;
                }
            }
        }
    };
    // A concurrent owner edit wins. Never overwrite a document that already
    // exists on a resumed creation path.
    if let Err(error) = set(state, id, 0, enabled).await
        && !matches!(error, SetError::Conflict(_))
    {
        tracing::warn!(
            session = id,
            ?error,
            "Sol delegation creation preference unavailable"
        );
    }
}

/// HTTP and Agent API share the same view. For writes, render the document
/// that the CAS committed rather than a newer revision from another editor.
pub fn view(state: &AppState, meta: &SessionMeta, current: Setting) -> Value {
    let eligible = eligible(state, meta);
    json!({
        "enabled": current.enabled,
        "revision": current.revision,
        "eligible": eligible,
        "effective": current.enabled && eligible && !gate::paused(state, meta),
        "gate": gate::view(state, meta),
    })
}

/// Synchronous status projection: never refresh usage or contact a Machine.
pub fn status(state: &AppState, meta: &SessionMeta) -> Option<Value> {
    effective(state, meta).then(|| gate::status(state, meta))
}

#[cfg(test)]
mod tests;
