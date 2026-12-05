//! Configure a new session without starting its Provider. Signed presets and
//! defaults define the portable choices; a matching ACP snapshot can supply
//! labels and additional choices, never another session's selected values.

use cowboy_provider_sdk::ConfigurationPreset;
use serde_json::{Value, json};
use std::collections::BTreeMap;

use super::AppState;
use crate::core::SessionMeta;

/// Enforce M2 Antigravity Orchestrator release + `(account_id, agy_build)`
/// acceptance gate (`docs/antigravity-d3-background-commands.md` §7.3–§7.4).
/// Non-Antigravity sessions and non-Orchestrator models always return `Ok(())`.
pub fn check_orchestrator_model_allowed(
    state: &AppState,
    meta: &SessionMeta,
    model: &str,
) -> Result<(), String> {
    check_orchestrator_model_allowed_with(
        &state.provider_catalog,
        &state.service_config,
        meta,
        model,
    )
}

pub fn check_orchestrator_model_allowed_with(
    provider_catalog: &crate::provider_catalog::ProviderCatalog,
    service_config: &crate::config::Handle,
    meta: &SessionMeta,
    model: &str,
) -> Result<(), String> {
    check_orchestrator_model_allowed_with_resolver(
        |version, digest| provider_catalog.antigravity_agy_build(version, digest),
        service_config,
        meta,
        model,
    )
}

fn check_orchestrator_model_allowed_with_resolver(
    resolve_agy_build: impl FnOnce(&str, &str) -> Option<String>,
    service_config: &crate::config::Handle,
    meta: &SessionMeta,
    model: &str,
) -> Result<(), String> {
    if meta.provider != "antigravity" || !crate::account_controls::is_orchestrator_model(model) {
        return Ok(());
    }
    if !crate::account_controls::release_supports_m2_orchestrator(&meta.provider_version) {
        return Err(format!(
            "Antigravity Orchestrator models require Provider release >= {} (current: {})",
            crate::account_controls::M2_ORCHESTRATOR_SAFE_RELEASE,
            if meta.provider_version.is_empty() {
                "unknown"
            } else {
                &meta.provider_version
            }
        ));
    }
    if meta.provider_account_id.is_default() {
        return Err("Antigravity Orchestrator models require a named account".to_owned());
    }
    let Some(agy_build) =
        resolve_agy_build(&meta.provider_version, &meta.provider_generation_digest)
    else {
        return Err(
            "Antigravity Orchestrator models require a pinned Provider release manifest with a known agy build"
                .to_owned(),
        );
    };
    let grants =
        service_config.get(&crate::config::schema::ACCOUNT_ANTIGRAVITY_ORCHESTRATOR_GRANTS);
    if !crate::account_controls::orchestrator_grant_matches(
        &grants,
        meta.provider_account_id.as_str(),
        &agy_build,
    ) {
        return Err(format!(
            "Antigravity Orchestrator models require an explicit acceptance grant ({}@{agy_build}) in accounts.antigravity_orchestrator_grants",
            meta.provider_account_id.as_str()
        ));
    }
    Ok(())
}

/// Strip Antigravity Orchestrator model choices from `options` whenever `meta`
/// is not allowed to select them (missing M2 release `>= 0.2.54` or missing
/// `(account_id, agy_build)` acceptance grant). Preserves an already-selected
/// `currentValue` so an existing selection remains displayable while preventing
/// switching to disallowed Orchestrator models.
pub fn filter_antigravity_orchestrator_options(
    provider_catalog: &crate::provider_catalog::ProviderCatalog,
    service_config: &crate::config::Handle,
    meta: &SessionMeta,
    options: &mut Value,
) {
    filter_antigravity_orchestrator_options_with_resolver(
        |version, digest| provider_catalog.antigravity_agy_build(version, digest),
        service_config,
        meta,
        options,
    );
}

fn filter_antigravity_orchestrator_options_with_resolver(
    resolve_agy_build: impl FnOnce(&str, &str) -> Option<String>,
    service_config: &crate::config::Handle,
    meta: &SessionMeta,
    options: &mut Value,
) {
    if meta.provider != "antigravity"
        || check_orchestrator_model_allowed_with_resolver(
            resolve_agy_build,
            service_config,
            meta,
            "gemini-pro-orchestrator",
        )
        .is_ok()
    {
        return;
    }
    filter_disallowed_orchestrator_model_choices(options);
}

fn filter_choice_list(choices: &mut Vec<Value>, current: Option<&str>) {
    choices.retain_mut(|entry| {
        if let Some(group_choices) = entry.get_mut("options").and_then(Value::as_array_mut) {
            filter_choice_list(group_choices, current);
            return !group_choices.is_empty();
        }
        let Some(value) = entry.get("value").and_then(Value::as_str) else {
            return true;
        };
        if Some(value) == current {
            return true;
        }
        !crate::account_controls::is_orchestrator_model(value)
    });
}

fn filter_disallowed_orchestrator_model_choices(options: &mut Value) {
    let Some(list) = options.as_array_mut() else {
        return;
    };
    for option in list {
        if !is_model_option(option) {
            continue;
        }
        let current = option
            .get("currentValue")
            .and_then(Value::as_str)
            .map(str::to_owned);
        if let Some(choices) = option.get_mut("options").and_then(Value::as_array_mut) {
            filter_choice_list(choices, current.as_deref());
        }
    }
}

/// Whether `meta` holds an explicit `(account_id, agy_build)` acceptance grant
/// for Antigravity Orchestrator models on an M2-safe Provider release.
pub fn antigravity_orchestrator_accepted(state: &AppState, meta: &SessionMeta) -> bool {
    meta.provider == "antigravity"
        && check_orchestrator_model_allowed(state, meta, "gemini-pro-orchestrator").is_ok()
}

/// Validate a `(config_id, value)` write for `session_id` against M2
/// Antigravity Orchestrator acceptance rules and persist it on Hub.
pub fn set_checked_preference(
    state: &AppState,
    session_id: &str,
    config_id: String,
    value: Value,
) -> Result<(), String> {
    if config_id == "model"
        && let Some(model) = value.as_str()
        && let Some(info) = state.hub.session_info(session_id)
    {
        check_orchestrator_model_allowed(state, &info.meta, model)?;
    }
    state
        .hub
        .set_config_preference(session_id, config_id, value)
}

fn same_scope(left: &SessionMeta, right: &SessionMeta) -> bool {
    left.provider == right.provider
        && left.provider_account_id == right.provider_account_id
        && left.provider_version == right.provider_version
        && left.provider_generation_digest == right.provider_generation_digest
        && left.provider_auth_generation == right.provider_auth_generation
        && left.machine_id == right.machine_id
        && left.owner_user_id == right.owner_user_id
        && right
            .execution_binding
            .as_ref()
            .is_none_or(|binding| binding.managed().is_none())
}

/// [`prepare`] for a client or Agent reading the session's settings: also
/// offers an exited session the model choices of its pinned generation. Not
/// for configuration writes, whose ACP waiters a preview broadcast carrying
/// the previous selection would resolve.
pub fn prepare_for_view(state: &AppState, session_id: &str) {
    match state.hub.persisted_config_options(session_id) {
        Some(snapshot) => carry_model_choices(state, session_id, &snapshot),
        None => prepare(state, session_id),
    }
}

pub fn prepare(state: &AppState, session_id: &str) {
    if state.hub.persisted_config_options(session_id).is_some() {
        return;
    }
    let Some(info) = state.hub.session_info(session_id) else {
        return;
    };
    let meta = info.meta;
    if meta
        .execution_binding
        .as_ref()
        .is_some_and(|binding| binding.managed().is_some())
    {
        return;
    }
    // An embedded/latest presentation may describe a different installed
    // runtime. Only the exact signed generation can promise launch values.
    let Some(package) = state.provider_catalog.package(
        &meta.provider,
        &meta.provider_version,
        &meta.provider_generation_digest,
    ) else {
        return;
    };
    let preferences = state
        .hub
        .config_preferences(session_id)
        .unwrap_or_else(|| json!({}));
    let observed = state
        .hub
        .session_list()
        .into_iter()
        .rev()
        .filter(|candidate| candidate.id != session_id && same_scope(&meta, candidate))
        .filter_map(|candidate| state.hub.persisted_config_options(&candidate.id))
        .find(|options| model_matches(options, &preferences));
    let mut options = preview(
        &package.manifest.configuration.presets,
        &preferences,
        observed.as_ref(),
    );
    filter_antigravity_orchestrator_options(
        &state.provider_catalog,
        &state.service_config,
        &meta,
        &mut options,
    );
    state.hub.set_initial_config_options(&meta, options);
}

/// The options a new session of `target` would offer before it exists, for
/// a form choosing a copy's configuration. Same signed preview as
/// [`prepare`]; a same-scope snapshot supplies labels and choices, preferring
/// one whose model matches, else any (it never supplies selected values).
pub fn target_preview(
    state: &AppState,
    target: &SessionMeta,
    preferences: &Value,
) -> Option<Value> {
    if is_managed(target) {
        return None;
    }
    let package = state.provider_catalog.package(
        &target.provider,
        &target.provider_version,
        &target.provider_generation_digest,
    )?;
    let peers = state
        .hub
        .session_list()
        .into_iter()
        .rev()
        .filter(|candidate| same_scope(target, candidate))
        .filter_map(|candidate| state.hub.persisted_config_options(&candidate.id))
        .collect::<Vec<_>>();
    let observed = peers
        .iter()
        .find(|options| model_matches(options, preferences))
        .or_else(|| peers.first());
    let mut options = preview(
        &package.manifest.configuration.presets,
        preferences,
        observed,
    );
    filter_antigravity_orchestrator_options(
        &state.provider_catalog,
        &state.service_config,
        target,
        &mut options,
    );
    Some(options)
}

/// An exited session keeps the options its last worker reported, which may
/// come from an earlier Provider generation: a dormant re-pin or an operator
/// update moves the session without starting a worker. Offer, for display
/// only, the model choices of the generation it is pinned to now, so its
/// settings and Recommended cards match what its next start runs.
///
/// Sources, without starting anything: the snapshots of sessions with a live
/// worker on the same exact generation, Machine, owner, account and login
/// (the native model list depends on the login). Only when there is none, the
/// generation's signed preset models, if the snapshot is known to come from
/// another generation, or, when its producer is unknown (after a Controller
/// restart), if it lacks the generation's signed default model and so
/// predates it. A snapshot this Controller saw the pinned generation report
/// needs nothing.
fn carry_model_choices(state: &AppState, session_id: &str, snapshot: &Value) {
    let Some(info) = state.hub.session_info(session_id) else {
        return;
    };
    let meta = info.meta;
    if meta.status != crate::core::Status::Exited || is_managed(&meta) {
        return;
    }
    let model_ids = model_option_ids(snapshot);
    if model_ids.is_empty() {
        return;
    }
    let reported_by_current = state.hub.config_reported_by_current(&meta);
    let mut choices = BTreeMap::<String, Vec<Value>>::new();
    if reported_by_current == Some(true) {
        // Nothing to add; still replace an earlier lookup below.
    } else if let Some(peers) = state.hub.live_config_peers(&meta) {
        for options in &peers {
            collect_model_choices(options, &model_ids, &mut choices);
        }
    } else if let Some(package) = state.provider_catalog.package(
        &meta.provider,
        &meta.provider_version,
        &meta.provider_generation_digest,
    ) && let Some(behavior) = meta.provider_behavior.as_ref()
    {
        let predates = reported_by_current == Some(false)
            || model_ids.iter().any(|id| {
                behavior
                    .default_preferences
                    .get(id)
                    .and_then(|value| serde_json::to_value(value).ok())
                    .is_some_and(|default| !offers(snapshot, id, &default))
            });
        if predates {
            for preset in &package.manifest.configuration.presets {
                for id in &model_ids {
                    if let Some(value) = preset.values.get(id) {
                        let name = preset
                            .name
                            .split(" · ")
                            .next()
                            .filter(|name| !name.is_empty())
                            .map_or_else(|| label(value), str::to_owned);
                        let entry = choices.entry(id.clone()).or_default();
                        if !entry.iter().any(|choice| choice["value"] == json!(value)) {
                            entry.push(json!({"value": value, "name": name}));
                        }
                    }
                }
            }
        }
    }
    state
        .hub
        .set_dormant_config_choices(&meta, snapshot, choices);
}

fn is_managed(meta: &SessionMeta) -> bool {
    meta.execution_binding
        .as_ref()
        .is_some_and(|binding| binding.managed().is_some())
}

/// The Web picker's rule: the `model` category, or the legacy `model` id
/// when the agent reports no category.
fn is_model_option(option: &Value) -> bool {
    option["category"] == "model" || (option["category"].is_null() && option["id"] == "model")
}

fn model_option_ids(options: &Value) -> Vec<String> {
    options
        .as_array()
        .into_iter()
        .flatten()
        .filter(|option| is_model_option(option))
        .filter_map(|option| option["id"].as_str().map(str::to_owned))
        .collect()
}

fn offers(options: &Value, id: &str, value: &Value) -> bool {
    options.as_array().into_iter().flatten().any(|option| {
        option["id"] == id
            && option["options"]
                .as_array()
                .is_some_and(|choices| choices.iter().any(|choice| &choice["value"] == value))
    })
}

/// Only flat, named string choices: never a peer's selection or a group.
fn collect_model_choices(
    options: &Value,
    ids: &[String],
    additions: &mut BTreeMap<String, Vec<Value>>,
) {
    for option in options.as_array().into_iter().flatten() {
        if !is_model_option(option) {
            continue;
        }
        let Some(id) = option["id"]
            .as_str()
            .filter(|id| ids.iter().any(|known| known == id))
        else {
            continue;
        };
        for choice in option["options"].as_array().into_iter().flatten() {
            if choice["value"].is_string() && choice["name"].is_string() {
                let choices = additions.entry(id.to_owned()).or_default();
                if !choices
                    .iter()
                    .any(|known| known["value"] == choice["value"])
                {
                    choices.push(json!({"value": choice["value"], "name": choice["name"]}));
                }
            }
        }
    }
}

fn model_matches(options: &Value, preferences: &Value) -> bool {
    options.as_array().is_some_and(|options| {
        options.iter().all(|option| {
            if option["category"] != "model" {
                return true;
            }
            let Some(id) = option["id"].as_str() else {
                return false;
            };
            preferences
                .get(id)
                .is_some_and(|value| cowboy::native_configuration::confirmed(option, value))
        })
    })
}

fn label(id: &str) -> String {
    let text = id.replace('_', " ");
    let mut chars = text.chars();
    chars.next().map_or_else(String::new, |first| {
        first.to_uppercase().collect::<String>() + chars.as_str()
    })
}

fn preview(
    presets: &[ConfigurationPreset],
    preferences: &Value,
    observed: Option<&Value>,
) -> Value {
    let mut values = std::collections::BTreeMap::<String, Vec<Value>>::new();
    for preset in presets {
        for (id, value) in &preset.values {
            let choices = values.entry(id.clone()).or_default();
            let value = json!(value);
            if !choices.contains(&value) {
                choices.push(value);
            }
        }
    }
    // These are the target session's signed defaults or explicit selections.
    // Do not guess defaults from a peer, especially its permissions or model.
    if let Some(preferences) = preferences.as_object() {
        for (id, value) in preferences {
            let choices = values.entry(id.clone()).or_default();
            if !choices.contains(value) {
                choices.push(value.clone());
            }
        }
    }
    let observed = observed.and_then(Value::as_array);
    json!(values.into_iter().filter_map(|(id, values)| {
        let current = preferences.get(&id).cloned().or_else(|| {
            presets.iter().find(|preset| preset.is_default)
                .and_then(|preset| preset.values.get(&id)).map(|value| json!(value))
        })?;
        let option = observed.and_then(|options| options.iter().find(|option| option["id"] == id));
        let mut choices = option.and_then(|option| option["options"].as_array())
            .map(|choices| choices.iter().filter(|choice| {
                choice.get("value").is_some_and(|value| value.is_string() || value.is_boolean())
                    && choice["name"].is_string()
            }).cloned().collect::<Vec<_>>()).unwrap_or_default();
        for value in values {
            if !choices.iter().any(|choice| choice["value"] == value) {
                let name = value.as_str().map_or_else(|| value.to_string(), label);
                choices.push(json!({"value": value, "name": name}));
            }
        }
        let category = option.and_then(|option| option.get("category")).cloned().unwrap_or_else(|| {
            match id.as_str() {
                "model" => json!("model"),
                // ACP names the reasoning category `thought_level`; a Provider
                // may use it as the option id too (Antigravity).
                "effort" | "reasoning_effort" | "thought_level" => json!("thought_level"),
                _ => Value::Null,
            }
        });
        Some(json!({
            "id": id,
            "name": option.and_then(|option| option["name"].as_str()).map_or_else(|| label(&id), str::to_owned),
            "category": category,
            "type": "select",
            "currentValue": current,
            "options": choices,
        }))
    }).collect::<Vec<_>>())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signed_choices_are_available_without_an_agent_or_another_session() {
        let presets = vec![
            ConfigurationPreset {
                id: "standard".into(),
                name: "Standard".into(),
                detail: String::new(),
                is_default: true,
                values: [
                    ("model".into(), "small".into()),
                    ("effort".into(), "normal".into()),
                ]
                .into(),
            },
            ConfigurationPreset {
                id: "deep".into(),
                name: "Deep".into(),
                detail: String::new(),
                is_default: false,
                values: [
                    ("model".into(), "large".into()),
                    ("effort".into(), "high".into()),
                ]
                .into(),
            },
        ];
        let options = preview(
            &presets,
            &json!({"model": "small", "effort": "normal"}),
            None,
        );
        let model = options
            .as_array()
            .unwrap()
            .iter()
            .find(|option| option["id"] == "model")
            .unwrap();
        assert_eq!(model["currentValue"], "small");
        assert_eq!(model["options"].as_array().unwrap().len(), 2);
        assert_eq!(model["category"], "model");
    }

    #[test]
    fn an_acp_thought_level_option_previews_as_reasoning_before_any_agent_reports_it() {
        let preset = |id: &str, level: &str, is_default| ConfigurationPreset {
            id: id.into(),
            name: id.into(),
            detail: String::new(),
            is_default,
            values: [("model", "gemini-3.8-flash"), ("thought_level", level)]
                .into_iter()
                .map(|(id, value)| (id.to_owned(), value.to_owned()))
                .collect(),
        };
        let presets = vec![
            preset("gemini-flash-high", "high", true),
            preset("gemini-flash-low", "low", false),
        ];
        let options = preview(&presets, &json!({}), None);
        let level = options
            .as_array()
            .unwrap()
            .iter()
            .find(|option| option["id"] == "thought_level")
            .unwrap();
        assert_eq!(level["category"], "thought_level");
        assert_eq!(level["currentValue"], "high");
        assert_eq!(level["options"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn observed_choices_never_copy_peer_selections_or_project_options() {
        let options = preview(
            &[],
            &json!({"model": "small", "mode": "ask"}),
            Some(&json!([
                {"id":"model","name":"Model","currentValue":"large","options":[{"value":"small","name":"Small model"}]},
                {"id":"mode","name":"Permissions","currentValue":"bypass","options":[{"value":"ask","name":"Ask"},{"value":"bypass","name":"Bypass"}]},
                {"id":"workspace_agent","name":"Private agent","currentValue":"secret","options":[]}
            ])),
        );
        assert_eq!(options.as_array().unwrap().len(), 2);
        assert_eq!(options[0]["currentValue"], "ask");
        assert_eq!(options[1]["currentValue"], "small");
        assert_eq!(options[1]["options"][0]["name"], "Small model");
        assert!(!model_matches(
            &json!([{"id":"model","category":"model","currentValue":"large"}]),
            &json!({"model":"small"})
        ));
    }

    #[test]
    fn peer_model_choices_carry_names_but_never_selections_or_other_options() {
        let peer = json!([
            {"id":"model","category":"model","currentValue":"gpt-6.2-astra","options":[
                {"value":"gpt-6.2-sol","name":"6.2 Sol","description":"fast"},
                {"value":"gpt-6.2-astra","name":"6.2 Astra"},
                {"group":"Other","options":[]}
            ]},
            {"id":"reasoning_effort","category":"thought_level","currentValue":"ultra",
             "options":[{"value":"ultra","name":"Ultra"}]}
        ]);
        let ids = model_option_ids(&peer);
        assert_eq!(ids, vec!["model".to_owned()]);
        let mut additions = BTreeMap::new();
        collect_model_choices(&peer, &ids, &mut additions);
        collect_model_choices(&peer, &ids, &mut additions);
        assert_eq!(additions.len(), 1);
        assert_eq!(
            additions["model"],
            vec![
                json!({"value":"gpt-6.2-sol","name":"6.2 Sol"}),
                json!({"value":"gpt-6.2-astra","name":"6.2 Astra"}),
            ]
        );
        assert!(offers(&peer, "model", &json!("gpt-6.2-sol")));
        assert!(!offers(&peer, "model", &json!("gpt-6.1-sol")));
        assert!(!offers(&peer, "reasoning_effort", &json!("gpt-6.2-sol")));
    }

    #[test]
    fn disallowed_orchestrator_choices_are_filtered_from_flat_and_grouped_models() {
        let mut options = json!([
            {
                "id": "model",
                "category": "model",
                "currentValue": "gemini-4-neon",
                "options": [
                    {"value": "gemini-4-neon", "name": "Gemini 4 Neon"},
                    {"value": "gemini-pro-orchestrator-neon", "name": "Orchestrator Neon"},
                    {"value": "gemini-pro-orchestrator", "name": "Orchestrator"},
                    {"value": "claude-opus-5-5", "name": "Claude Opus 5.5"}
                ]
            },
            {
                "id": "thought_level",
                "category": "thought_level",
                "currentValue": "high",
                "options": [
                    {"value": "high", "name": "High"},
                    {"value": "orchestrator-level", "name": "Non-model option untouched"}
                ]
            }
        ]);
        filter_disallowed_orchestrator_model_choices(&mut options);
        let model_values: Vec<&str> = options[0]["options"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["value"].as_str().unwrap())
            .collect();
        assert_eq!(model_values, vec!["gemini-4-neon", "claude-opus-5-5"]);
        assert_eq!(options[1]["options"].as_array().unwrap().len(), 2);

        // Grouped options drop empty Orchestrator-only groups and keep currentValue.
        let mut grouped = json!([
            {
                "id": "model",
                "category": "model",
                "currentValue": "gemini-pro-orchestrator-neon",
                "options": [
                    {
                        "group": "Standard",
                        "options": [
                            {"value": "gemini-4-neon", "name": "Gemini 4 Neon"}
                        ]
                    },
                    {
                        "group": "Orchestrator",
                        "options": [
                            {"value": "gemini-pro-orchestrator-neon", "name": "Orchestrator Neon"},
                            {"value": "gemini-pro-orchestrator-argon", "name": "Orchestrator Argon"}
                        ]
                    },
                    {
                        "group": "Other Orchestrator",
                        "options": [
                            {"value": "gemini-pro-orchestrator", "name": "Orchestrator"}
                        ]
                    }
                ]
            }
        ]);
        filter_disallowed_orchestrator_model_choices(&mut grouped);
        let groups = grouped[0]["options"].as_array().unwrap();
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0]["group"], "Standard");
        assert_eq!(groups[1]["group"], "Orchestrator");
        let kept_orchestrator: Vec<&str> = groups[1]["options"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["value"].as_str().unwrap())
            .collect();
        assert_eq!(kept_orchestrator, vec!["gemini-pro-orchestrator-neon"]);
    }

    #[test]
    fn hub_filter_hides_unaccepted_orchestrator_without_mutating_stored_snapshot() {
        let agy_build = "1.5.20-6722198040346624";
        let account_id = "5f5f8e08-c104-4982-be58-717f0be79f01";
        let hub = crate::core::Hub::new();
        let mut rx = hub.subscribe();
        let service_config = crate::config::Handle::new(crate::config::Config::defaults(
            crate::config::Scope::Service,
        ));
        {
            let service_config = service_config.clone();
            hub.set_config_option_filter(std::sync::Arc::new(move |meta, options| {
                filter_antigravity_orchestrator_options_with_resolver(
                    |_, digest| (digest == "sha256:pinned").then(|| agy_build.to_owned()),
                    &service_config,
                    meta,
                    options,
                );
            }));
        }
        let register = |id: &str, version: &str, digest: &str| {
            hub.create_session(crate::core::SessionRegistration {
                id: id.into(),
                provider: "antigravity".into(),
                provider_account_id: account_id
                    .parse::<crate::provider_account::ProviderAccountId>()
                    .unwrap(),
                provider_version: version.into(),
                provider_generation_digest: digest.into(),
                provider_auth_generation: Some(1),
                provider_behavior: None,
                machine_id: "ovh".into(),
                workspace_id: None,
                workspace_name: None,
                workspace_source_path: None,
                execution_binding: None,
                cwd: "/tmp".into(),
                title: "Test".into(),
                origin: crate::core::SessionOrigin::Web,
                system: false,
                owner_user_id: None,
                owner_username: None,
            });
        };
        register("ag-old", "0.2.53", "sha256:pinned");
        register("ag-new", "0.2.56", "sha256:pinned");
        register("ag-unpinned", "0.2.56", "sha256:unknown");
        let reported = json!([
            {
                "id": "model",
                "category": "model",
                "currentValue": "gemini-4-neon",
                "options": [
                    {"value": "gemini-4-neon", "name": "Gemini 4 Neon"},
                    {"value": "gemini-pro-orchestrator-neon", "name": "Orchestrator Neon"}
                ]
            }
        ]);
        hub.set_config_options("ag-old", reported.clone());
        hub.set_config_options("ag-new", reported.clone());
        hub.set_config_options("ag-unpinned", reported);

        // <0.2.54, ungranted >=0.2.54, and unpinned digests all hide Orchestrator
        // in projected output while keeping the raw snapshot intact.
        for id in ["ag-old", "ag-new", "ag-unpinned"] {
            let projected = hub.config_options(id).unwrap();
            assert_eq!(projected[0]["options"].as_array().unwrap().len(), 1);
            assert_eq!(projected[0]["options"][0]["value"], "gemini-4-neon");
            let persisted = hub.persisted_config_options(id).unwrap();
            assert_eq!(persisted[0]["options"].as_array().unwrap().len(), 2);
        }

        // Live broadcast frames also deliver the filtered options.
        let mut seen = BTreeMap::new();
        while let Ok(frame) = rx.try_recv() {
            if let crate::core::Outbound::ConfigOptions {
                session_id,
                options,
            } = frame.outbound()
            {
                seen.insert(
                    session_id.clone(),
                    options[0]["options"].as_array().unwrap().len(),
                );
            }
        }
        assert_eq!(seen.get("ag-old"), Some(&1));
        assert_eq!(seen.get("ag-new"), Some(&1));
        assert_eq!(seen.get("ag-unpinned"), Some(&1));

        // Granting the account+build live reveals Orchestrator on pinned >=0.2.54
        // after rebroadcast while keeping it hidden on 0.2.53 and unpinned releases.
        let grant_toml = format!(
            "schema = 1\n\n[accounts]\nantigravity_orchestrator_grants = [\"{account_id}@{agy_build}\"]\n"
        );
        let report = crate::config::check_text(crate::config::Scope::Service, &grant_toml, None);
        assert!(service_config.reload(&report).is_some());
        hub.rebroadcast_config_options_for_provider("antigravity");

        assert_eq!(
            hub.config_options("ag-old").unwrap()[0]["options"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            hub.config_options("ag-unpinned").unwrap()[0]["options"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            hub.config_options("ag-new").unwrap()[0]["options"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        let mut rebroadcast = BTreeMap::new();
        while let Ok(frame) = rx.try_recv() {
            if let crate::core::Outbound::ConfigOptions {
                session_id,
                options,
            } = frame.outbound()
            {
                rebroadcast.insert(
                    session_id.clone(),
                    options[0]["options"].as_array().unwrap().len(),
                );
            }
        }
        assert_eq!(rebroadcast.get("ag-old"), Some(&1));
        assert_eq!(rebroadcast.get("ag-unpinned"), Some(&1));
        assert_eq!(rebroadcast.get("ag-new"), Some(&2));
    }
}
