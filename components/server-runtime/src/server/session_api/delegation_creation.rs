//! Creation-time agent-spawn preferences and immutable delegation metadata.
//! Both colocated and split-runtime preparation call the same settings boundary.

use super::*;
use crate::runtime_wire::DelegationLaunchSpec;
use crate::runtime_wire::delegation_goal::MAX_GOAL_TOKEN_BUDGET;
use cowboy_provider_sdk::ProviderPackage;

/// Trusted task metadata from sessions.delegate, never an HTTP body field.
/// The requested profile is kept separate until the child is registered with
/// its exact Provider generation. Only that generation decides support.
#[derive(Clone, Debug)]
pub struct SessionDelegationTask {
    setting: serde_json::Value,
    launch: Option<DelegationLaunchSpec>,
}

impl SessionDelegationTask {
    pub fn new(mut setting: serde_json::Value) -> Result<Self, &'static str> {
        let launch: Option<DelegationLaunchSpec> = setting
            .as_object_mut()
            .ok_or("invalid_argument")?
            .remove("delegation_launch")
            .map(serde_json::from_value)
            .transpose()
            .map_err(|_| "invalid_argument")?;
        if let Some(config) = launch.as_ref().and_then(|launch| launch.codex.as_ref()) {
            config
                .validate(MAX_GOAL_TOKEN_BUDGET)
                .map_err(|_| "invalid_argument")?;
        }
        Ok(Self { setting, launch })
    }

    pub(super) fn matches(
        &self,
        inheritance: Option<&SessionCreationInheritance>,
        provider: &str,
    ) -> bool {
        inheritance.is_some_and(|source| {
            source.delegated
                && self.setting["planner"].as_str() == Some(source.source_session_id.as_str())
                && (provider == "codex" || self.launch.is_none())
                && self.setting["preset"]
                    .as_str()
                    .and_then(|preset| preset.split_once('/'))
                    .is_some_and(|(expected, _)| provider == expected)
        })
    }

    pub(super) async fn scope<F: std::future::Future>(self, create: F) -> F::Output {
        CREATION_DELEGATION_TASK.scope(self, create).await
    }

    fn pinned_setting(
        &self,
        package: Option<&ProviderPackage>,
    ) -> Result<serde_json::Value, &'static str> {
        let mut setting = self.setting.clone();
        if let Some(launch) = &self.launch {
            // A missing catalog entry is not evidence of a legacy package.
            // Do not silently downgrade a requested signed launch.
            let package = package.ok_or("Pinned delegation Provider package is unavailable")?;
            if package
                .manifest
                .runtime
                .delegation_profiles
                .contains_key(&launch.profile)
            {
                setting["delegation_launch"] = serde_json::json!(launch);
            }
        }
        Ok(setting)
    }
}

// Remote workspace creation uses the same apply_creation_settings callback
// but has a separate request type. Scope this data to the creation future,
// rather than extending any public HTTP creation body.
tokio::task_local! {
    static CREATION_DELEGATION_TASK: SessionDelegationTask;
}

pub(super) fn agent_creation_inheritance(
    caller: &crate::prompt_origin::RequestCaller,
) -> Option<Extension<SessionCreationInheritance>> {
    match caller {
        crate::prompt_origin::RequestCaller::Agent { session_id } => {
            Some(Extension(SessionCreationInheritance {
                source_session_id: session_id.clone(),
                delegated: false,
            }))
        }
        _ => None,
    }
}

pub(super) async fn apply_agent_creation_settings(
    state: &AppState,
    principal: &ProductPrincipal,
    session_id: &str,
    inheritance: &SessionCreationInheritance,
) -> Result<(), String> {
    let target = state
        .hub
        .session_info(session_id)
        .map(|info| info.meta)
        .ok_or("inheritance_target_unavailable")?;
    if inheritance.delegated {
        apply_delegation_parity(state, principal, &target, inheritance)?;
    }
    let task = CREATION_DELEGATION_TASK.try_with(Clone::clone).ok();
    if task
        .as_ref()
        .is_some_and(|task| !task.matches(Some(inheritance), &target.provider))
    {
        return Err("invalid_argument".into());
    }
    let package = (target.provider == "codex")
        .then(|| {
            state.provider_catalog.package(
                &target.provider,
                &target.provider_version,
                &target.provider_generation_digest,
            )
        })
        .flatten();
    apply_pinned_agent_settings(state, &target, task.as_ref(), package.as_ref()).await
}

async fn apply_pinned_agent_settings(
    state: &AppState,
    target: &crate::core::SessionMeta,
    task: Option<&SessionDelegationTask>,
    package: Option<&ProviderPackage>,
) -> Result<(), String> {
    let setting = task.map(|task| task.pinned_setting(package)).transpose()?;
    if let Some(setting) = setting {
        // This must precede the preparation guard's release, not the Agent
        // API's post-create receipt. A resumed worker uses the same setting.
        let key = format!(
            "{}{}",
            crate::core::settings_keys::DELEGATION_TASK_PREFIX,
            target.id
        );
        if let Some(store) = &state.store {
            // The reserved session ID has no prior task. Do not replace a
            // launch contract that was already committed.
            if !store
                .compare_and_put_setting(&key, None, &setting)
                .await
                .map_err(|error| format!("Could not persist delegation task: {error}"))?
            {
                return Err("Delegation task was already recorded".into());
            }
        }
        state.hub.set_setting(key, setting);
    }
    let launch = task.and_then(|task| task.launch.as_ref());
    let changed = apply_agent_spawn_preferences(&state.hub, target, true, package, launch)?;
    if changed {
        persist_spawn_preferences(state, &target.id).await?;
    }
    Ok(())
}

/// The settings boundary is still holding the creation's preparation slot.
/// Wait for the final native preferences, not merely their optimistic Hub
/// projection, before the first worker can advertise its config options.
async fn persist_spawn_preferences(state: &AppState, session_id: &str) -> Result<(), String> {
    if let Some(ack) = state.hub.store_barrier() {
        return match tokio::time::timeout(std::time::Duration::from_secs(10), ack).await {
            Ok(Ok(Ok(true))) => Ok(()),
            Ok(Ok(Err(reason))) => Err(reason),
            _ => Err("Could not confirm durable agent-spawn preferences".into()),
        };
    }
    if let Some(store) = &state.store {
        let preferences = state
            .hub
            .config_preferences(session_id)
            .ok_or("Session disappeared before saving agent-spawn preferences")?;
        store
            .update_config_preferences(session_id, &preferences)
            .await
            .map_err(|error| format!("Could not persist agent-spawn preferences: {error}"))?;
    }
    Ok(())
}

/// Inherit an already authorized planner's effective settings. This is
/// intentionally separate from continuation inheritance and never copies
/// the planner's native preferences (including paid cache consent).
fn apply_delegation_parity(
    state: &AppState,
    principal: &ProductPrincipal,
    target: &crate::core::SessionMeta,
    inheritance: &SessionCreationInheritance,
) -> Result<(), String> {
    let source = inheritance_source(state, principal, inheritance)?;
    if target.system
        || target.closing
        || target.trashed_at_ms.is_some()
        || target.owner_user_id != source.owner_user_id
    {
        return Err("inheritance_target_unavailable".into());
    }
    let tools = agent_tools::delegated_settings(state, &source, &target.provider);
    agent_tools::store_session(&state.hub, &target.id, Some(serde_json::json!(tools)));
    capability_exposure::inherit_effective(state, &source, target);
    mcp_bindings::defaults::inherit_from_session(&state.hub, &source, target)
}

fn apply_agent_spawn_preferences(
    hub: &Hub,
    target: &crate::core::SessionMeta,
    agent_spawned: bool,
    package: Option<&ProviderPackage>,
    launch: Option<&DelegationLaunchSpec>,
) -> Result<bool, String> {
    if !agent_spawned || target.provider != "codex" {
        return Ok(false);
    }
    let suggestions = package.is_some_and(|package| {
        matches!(package.manifest.runtime.environment.get("COWBOY_CODEX_PROMPT_SUGGESTIONS"),
            Some(cowboy_provider_sdk::RuntimeValue::Literal(value)) if value == "1")
    });
    if suggestions {
        hub.set_config_preference(
            &target.id,
            "prompt-suggestions".into(),
            serde_json::json!("off"),
        )?;
    }
    let fast = launch
        .and_then(|launch| launch.codex.as_ref())
        .is_some_and(|config| config.fast_mode == Some(true));
    if fast {
        hub.set_config_preference(&target.id, "fast-mode".into(), serde_json::json!(true))?;
    }
    Ok(suggestions || fast)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn delegation_and_agent_spawn_codex_preferences_require_the_pinned_package_flag() {
        use cowboy_provider_sdk::{RuntimeValue, StandardProviderSource, build_package};
        let source: StandardProviderSource =
            serde_json::from_str(include_str!("../../../../../plugins/codex/provider.json"))
                .unwrap();
        let mut package = build_package(source.compile().unwrap()).unwrap();
        let hub = crate::core::Hub::new();
        use crate::prompt_origin::RequestCaller;
        let spawn = agent_creation_inheritance(&RequestCaller::agent("planner")).unwrap();
        assert_eq!(spawn.source_session_id, "planner");
        assert!(!spawn.delegated);
        assert!(agent_creation_inheritance(&RequestCaller::Person).is_none());
        let launch: DelegationLaunchSpec = serde_json::from_value(json!({
            "profile":"executor_v1","codex":{"fast_mode":true}
        }))
        .unwrap();
        for (id, provider, agent_spawned, flag, delegation, expected) in [
            (
                "delegated",
                "codex",
                true,
                Some("1"),
                Some(&launch),
                Some("off"),
            ),
            ("spawned", "codex", true, Some("1"), None, Some("off")),
            ("legacy", "codex", true, None, None, None),
            ("disabled", "codex", true, Some("0"), None, None),
            ("ordinary", "codex", false, Some("1"), None, None),
            ("other", "claude-code", true, Some("1"), None, None),
        ] {
            let environment = &mut package.manifest.runtime.environment;
            let key = "COWBOY_CODEX_PROMPT_SUGGESTIONS";
            environment.remove(key);
            if let Some(flag) = flag {
                environment.insert(key.into(), RuntimeValue::Literal(flag.into()));
            }
            let meta = crate::server::capability_exposure::test_support::register(
                &hub, id, provider, false,
            );
            apply_agent_spawn_preferences(&hub, &meta, agent_spawned, Some(&package), delegation)
                .unwrap();
            let preferences = hub.config_preferences(id).unwrap();
            assert_eq!(
                preferences
                    .get("prompt-suggestions")
                    .and_then(serde_json::Value::as_str),
                expected,
                "{id}"
            );
            assert_eq!(
                preferences
                    .get("fast-mode")
                    .and_then(serde_json::Value::as_bool),
                delegation.map(|_| true),
                "{id}"
            );
        }
    }

    #[test]
    fn delegation_launch_is_persisted_only_for_the_exact_supported_package() {
        use cowboy_provider_sdk::{
            DelegationRuntimeProfile, ManagedLaunchProfile, RuntimeValue, StandardProviderSource,
            build_package,
        };
        let source: StandardProviderSource =
            serde_json::from_str(include_str!("../../../../../plugins/codex/provider.json"))
                .unwrap();
        let mut package = build_package(source.compile().unwrap()).unwrap();
        package.manifest.runtime.delegation_profiles.clear();
        let requested = json!({
            "task_id":"task","planner":"planner","preset":"codex/sol-max",
            "delegation_launch":{"profile":"executor_v1","codex":{
                "web_search":"live","memory_recall":false,"fast_mode":true,
                "service_tier":"fast","goal_token_budget":123
            }}
        });
        let task = SessionDelegationTask::new(requested.clone()).unwrap();
        assert!(task.pinned_setting(None).is_err());
        let legacy = task.pinned_setting(Some(&package)).unwrap();
        assert!(legacy.get("delegation_launch").is_none());
        package.manifest.runtime.delegation_profiles.insert(
            DelegationRuntimeProfile::ExecutorV1,
            ManagedLaunchProfile {
                arguments: vec![RuntimeValue::Literal("--executor".into())],
            },
        );
        assert_eq!(task.pinned_setting(Some(&package)).unwrap(), requested);
        assert_eq!(legacy["task_id"], "task");
    }

    #[tokio::test]
    async fn delegation_and_spawn_preferences_are_durable_before_worker_preparation() {
        use cowboy_provider_sdk::{
            DelegationRuntimeProfile, ManagedLaunchProfile, RuntimeValue, StandardProviderSource,
            build_package,
        };
        let fixture = crate::server::peer_notices::tests::fixture().await;
        let state = &fixture.state;
        let store = state.store.as_ref().unwrap();
        let source: StandardProviderSource =
            serde_json::from_str(include_str!("../../../../../plugins/codex/provider.json"))
                .unwrap();
        let mut manifest = source.compile().unwrap();
        manifest.runtime.delegation_profiles.clear();
        manifest.runtime.environment.insert(
            "COWBOY_CODEX_PROMPT_SUGGESTIONS".into(),
            RuntimeValue::Literal("1".into()),
        );
        let legacy = build_package(manifest.clone()).unwrap();
        manifest.runtime.delegation_profiles.insert(
            DelegationRuntimeProfile::ExecutorV1,
            ManagedLaunchProfile {
                arguments: vec![RuntimeValue::Literal("--executor".into())],
            },
        );
        let current = build_package(manifest).unwrap();
        let metadata = json!({
            "task_id":"task","planner":"planner","preset":"codex/sol-max",
            "delegation_launch":{"profile":"executor_v1","codex":{"fast_mode":true,"memory_recall":true}}
        });
        let task = SessionDelegationTask::new(metadata.clone()).unwrap();
        for (id, task, package, expected_profile) in [
            ("delegated", Some(&task), &current, true),
            ("legacy", Some(&task), &legacy, false),
            ("spawned", None, &current, false),
        ] {
            let target = fixture.add(id, "codex", false).await;
            let guard =
                InheritancePreparation::hold_required(&state.workspace_preparations, id, true)
                    .unwrap()
                    .unwrap();
            apply_pinned_agent_settings(state, &target, task, Some(package))
                .await
                .unwrap();
            assert!(state.workspace_preparations.lock().contains(id));
            assert!(!state.supervisor.has_live_worker(id));
            let key = format!("{}{id}", crate::core::settings_keys::DELEGATION_TASK_PREFIX);
            let setting = store
                .load_settings()
                .await
                .unwrap()
                .into_iter()
                .find(|(stored, _)| stored == &key)
                .map(|(_, value)| value);
            assert_eq!(setting.is_some(), task.is_some());
            if let Some(setting) = setting {
                assert_eq!(setting.get("delegation_launch").is_some(), expected_profile);
                assert_eq!(state.hub.setting(&key), Some(setting.clone()));
                if expected_profile {
                    assert_eq!(setting, metadata);
                }
            }
            let loaded = store
                .load_all()
                .await
                .unwrap()
                .into_iter()
                .find(|row| row.meta.id == id)
                .unwrap();
            assert_eq!(loaded.config_preferences["prompt-suggestions"], "off");
            assert_eq!(
                loaded
                    .config_preferences
                    .get("fast-mode")
                    .and_then(serde_json::Value::as_bool),
                task.map(|_| true)
            );
            drop(guard);
        }
        // A later attempt cannot rewrite the saved launch decision.
        let target = state.hub.session_info("delegated").unwrap().meta;
        let mut different = metadata;
        different["delegation_launch"]["codex"]["memory_recall"] = json!(false);
        let different = SessionDelegationTask::new(different).unwrap();
        assert!(
            apply_pinned_agent_settings(state, &target, Some(&different), Some(&current))
                .await
                .is_err()
        );
    }
}
