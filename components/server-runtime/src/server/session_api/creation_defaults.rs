//! Provider-aware defaults for a new session. Explicit placement is still
//! admitted by the ordinary session creation handlers.

use super::super::{
    AppState, NewSessionRequest, SessionCreationInheritance, execution, folder_defaults,
};
use crate::core::Hub;
use crate::machine_protocol::{MachineCapacity, PluginInstallationState};
use crate::project_placement::Configuration;
use crate::prompt_origin::RequestCaller;
use crate::session_folders::defaults::{DefaultKey, ResolvedDefaults};
use crate::store::MachineRecord;
use crate::supervisor::Supervisor;

/// The delegation extension is already validated. Ordinary Agent API creates
/// have no inheritance extension, but their authenticated caller names the
/// parent without inheriting its Tools or other settings.
pub(super) fn parent_runtime(
    hub: &Hub,
    caller: &RequestCaller,
    inheritance: Option<&SessionCreationInheritance>,
) -> Option<String> {
    let source = inheritance
        .map(|source| source.source_session_id.as_str())
        .or(match caller {
            RequestCaller::Agent { session_id } => Some(session_id.as_str()),
            _ => None,
        })?;
    hub.session_info(source).map(|info| info.meta.machine_id)
}

pub(super) async fn runtime(
    state: &AppState,
    req: &NewSessionRequest,
    defaults: &ResolvedDefaults,
    parent_runtime: Option<&str>,
) -> Option<String> {
    let supervisor = &state.supervisor;
    let machines = if provider_default_applies(req, defaults)
        && (parent_runtime.is_some()
            || !supervisor
                .preferred_runtime_machines(&req.provider)
                .is_empty())
        && let Some(store) = &state.store
    {
        store.list_machines().await.unwrap_or_default()
    } else {
        Vec::new()
    };
    select_runtime(
        req,
        defaults,
        parent_runtime,
        supervisor,
        &state.project_placement.snapshot(),
        &machines,
        |id| state.runtime_router.connected(id),
    )
}

fn provider_default_applies(req: &NewSessionRequest, defaults: &ResolvedDefaults) -> bool {
    // Internal durable creations (fork, copy, continuation) have already
    // selected their placement, with None representing a colocated runtime.
    // Only ordinary creation requests may choose a new default here.
    req.runtime_machine_id.is_none()
        && !defaults.values.contains_key(&DefaultKey::RuntimeMachine)
        && req.machine_id != "local"
        && !req.system
        && req.reserved_id.is_none()
}

pub(super) fn select_runtime(
    req: &NewSessionRequest,
    defaults: &ResolvedDefaults,
    parent_runtime: Option<&str>,
    supervisor: &Supervisor,
    policy: &Configuration,
    machines: &[MachineRecord],
    connected: impl Fn(&str) -> bool,
) -> Option<String> {
    if let Some(runtime) = req
        .runtime_machine_id
        .clone()
        .or_else(|| folder_defaults::value(defaults, DefaultKey::RuntimeMachine))
    {
        return Some(runtime);
    }
    if provider_default_applies(req, defaults) {
        if let Some(runtime) = parent_runtime
            .into_iter()
            .chain(
                supervisor
                    .preferred_runtime_machines(&req.provider)
                    .iter()
                    .map(String::as_str),
            )
            .find(|candidate| {
                supervisor.runtime_allowed(&req.provider, candidate)
                    && policy.allows(candidate, &req.machine_id)
                    && connected(candidate)
                    && machines.iter().any(|machine| {
                        machine.id == *candidate && available(machine, &req.provider)
                    })
            })
        {
            // A selected runtime matching the execution Machine is an
            // explicit local choice here, not absence of a default.
            return Some(runtime.to_owned());
        }
        if let Some(only) = supervisor
            .single_allowed_runtime_machine(&req.provider)
            .filter(|only| policy.allows(only, &req.machine_id))
        {
            // A sole allowed runtime is the default even when unavailable.
            // The ordinary creation admission reports why it cannot run.
            return Some(only.to_owned());
        }
    }
    req.folder_id
        .as_ref()
        .and_then(|_| policy.default_runtime_machine_id.clone())
}

fn available(machine: &MachineRecord, provider: &str) -> bool {
    if machine.revoked {
        return false;
    }
    let capacity: MachineCapacity =
        serde_json::from_value(machine.inventory["capacity"].clone()).unwrap_or_default();
    !capacity.draining
        && execution::sessions::providers(machine)
            .iter()
            .any(|plugin| {
                plugin.plugin_id == provider && plugin.state == PluginInstallationState::Active
            })
}
