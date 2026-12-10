//! Resolve review declarations from a Machine's exact active, verified
//! installations. The only built-in declaration is the pre-schema-8 bridge.

use super::*;
use crate::{
    machine_control::ConnectionToken,
    machine_protocol::{PluginInstallationState, PluginInventory},
    plugin_catalog::{PluginCatalog, PluginCatalogEntry},
    server::CodeState,
    store::MachineRecord,
    workspace_extensions::Identity,
};
use cowboy_plugin_sdk::{
    PluginContractInventory, PluginKind, REVIEW_EXTENSION_RELEASE_SCHEMA_VERSION,
    ReviewApprovalTemplate, ReviewCompanionTokenKind, ReviewDriverProtocol,
    ReviewExtensionContract, ReviewMatcherSegment, ReviewRecognizerKind, ReviewRecognizerSpec,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(in crate::server) struct ReviewDriver {
    pub plugin_id: String,
    pub version: Option<String>,
    generation_digest: Option<String>,
    pub protocol: ReviewDriverProtocol,
    pub approval: Option<ReviewApprovalTemplate>,
    pub guidance: Option<String>,
    pub legacy: bool,
}

impl ReviewDriver {
    fn signed(contract: ReviewExtensionContract, generation_digest: String) -> Self {
        Self {
            plugin_id: contract.id,
            version: Some(contract.version),
            generation_digest: Some(generation_digest),
            protocol: contract.driver,
            approval: contract.approval,
            guidance: contract.guidance,
            legacy: false,
        }
    }

    fn legacy_vasco() -> Self {
        Self {
            plugin_id: "vasco".into(),
            version: None,
            generation_digest: None,
            protocol: ReviewDriverProtocol::VascoSpecV1,
            approval: None,
            guidance: Some(
                "Present a Vasco change spec via docs.present({source:{kind:\"resource\",uri:\"specs/changes/<change_dir>/spec.md\"},request_feedback:true}); use the Controller-verified digest for approval. Legacy kind=vasco_spec accepts path or change_id.".into(),
            ),
            legacy: true,
        }
    }
}

/// The M1 path recognizer stays behind the legacy evaluator-availability
/// check. Neither the recognizer nor its guidance exists on schema-8 Machines.
pub fn vasco_change_recognizer() -> DeclarativeRecognizer {
    DeclarativeRecognizer::new(
        "vasco",
        ReviewRecognizerSpec {
            id: "vasco-change-spec-file".into(),
            label: "Vasco change spec".into(),
            kind: ReviewRecognizerKind::WorkspacePath,
            scheme: None,
            segments: vec![
                ReviewMatcherSegment::Literal {
                    value: "specs".into(),
                },
                ReviewMatcherSegment::Literal {
                    value: "changes".into(),
                },
                ReviewMatcherSegment::Var {
                    name: "change_dir".into(),
                    class: VarClass::Slug,
                    prefix: Some("chg-".into()),
                    suffix: None,
                },
                ReviewMatcherSegment::Literal {
                    value: "spec.md".into(),
                },
            ],
            resource_kind: "vasco_spec".into(),
            view_id: None,
            companion_token: Some(ReviewCompanionTokenKind::Sha256Hex64),
        },
    )
}

#[derive(Default, Debug)]
pub struct ActiveReviews {
    pub recognizers: Vec<DeclarativeRecognizer>,
    drivers: Vec<ReviewDriver>,
    workspaces: Vec<Identity>,
    bridge_ready: bool,
}

impl ActiveReviews {
    fn enable_legacy(&mut self) {
        self.drivers.push(ReviewDriver::legacy_vasco());
    }

    fn has_legacy_driver(&self) -> bool {
        self.drivers.iter().any(|driver| driver.legacy)
    }

    fn enable_legacy_recognizer(&mut self) {
        if self.has_legacy_driver() && !self.bridge_ready {
            self.bridge_ready = true;
            self.recognizers.push(vasco_change_recognizer());
        }
    }

    pub fn guidance(&self) -> impl Iterator<Item = &str> {
        self.drivers
            .iter()
            .filter(|driver| !driver.legacy || self.bridge_ready)
            .filter_map(|driver| driver.guidance.as_deref())
    }

    pub fn workspace(&self, plugin_id: &str) -> Option<&Identity> {
        self.workspaces
            .iter()
            .find(|identity| identity.plugin_id == plugin_id)
    }

    pub fn driver(&self, plugin_id: &str) -> Option<&ReviewDriver> {
        self.drivers
            .iter()
            .find(|driver| driver.plugin_id == plugin_id)
    }

    pub fn has_spec_driver(&self) -> bool {
        self.drivers
            .iter()
            .any(|driver| driver.protocol == ReviewDriverProtocol::VascoSpecV1)
    }

    /// Existing explicit spec reads/pins remain supported by the protocol, but
    /// a change path must match a signed declaration. Living specs and legacy
    /// change-ID-only requests have no URI matcher: require a unique driver.
    pub fn spec_driver(&self, path: Option<&str>) -> Result<&ReviewDriver> {
        if let Some(path) = path {
            match resolve_recognizers(&self.recognizers, path) {
                RecognizerMatch::Plugin(recognizer) => {
                    return self
                        .driver(&recognizer.plugin_id)
                        .filter(|driver| driver.protocol == ReviewDriverProtocol::VascoSpecV1)
                        .ok_or_else(|| Failure::invalid("Resource is not a spec review"));
                }
                RecognizerMatch::Conflict(_) => {
                    return Err(Failure::conflict(
                        "Multiple review plugins match this resource",
                    ));
                }
                _ => {}
            }
        }
        let mut drivers = self.drivers.iter().filter(|driver| {
            driver.protocol == ReviewDriverProtocol::VascoSpecV1
                && (driver.legacy || path.is_none_or(|path| !path.starts_with("specs/changes/")))
        });
        let driver = drivers
            .next()
            .ok_or_else(|| Failure::unavailable("Spec review driver unavailable"))?;
        if drivers.next().is_some() {
            return Err(Failure::conflict("Multiple spec review drivers are active"));
        }
        Ok(driver)
    }
}

fn legacy_bridge(inventory: &Value) -> bool {
    match inventory.get("plugin_contracts") {
        // Machines that predate capability attestation also predate schema 8.
        None | Some(Value::Null) => true,
        Some(value) => serde_json::from_value::<PluginContractInventory>(value.clone()).is_ok_and(
            |inventory| {
                inventory.validate().is_ok()
                    && inventory.max_release_schema < REVIEW_EXTENSION_RELEASE_SCHEMA_VERSION
            },
        ),
    }
}

fn verified_installation(plugin: &PluginInventory, entries: &[PluginCatalogEntry]) -> bool {
    plugin.state == PluginInstallationState::Active
        && entries.iter().any(|entry| {
            entry.plugin_id == plugin.plugin_id
                && entry.plugin_kind == plugin.plugin_kind
                && entry.plugin_version == plugin.plugin_version
                && entry.artifact_digest.as_deref() == Some(&plugin.generation_digest)
                && entry.contract_fingerprint.as_deref() == Some(&plugin.contract_fingerprint)
        })
}

fn resolve_active(
    catalog: &PluginCatalog,
    plugins: &[PluginInventory],
    legacy: bool,
) -> ActiveReviews {
    let mut active = ActiveReviews::default();
    let entries = if plugins.iter().any(|p| {
        matches!(
            p.plugin_kind,
            PluginKind::WorkspaceExtension | PluginKind::ReviewExtension
        ) && p.state == PluginInstallationState::Active
    }) {
        catalog.entries()
    } else {
        Vec::new()
    };
    for plugin in plugins {
        if !matches!(
            plugin.plugin_kind,
            PluginKind::WorkspaceExtension | PluginKind::ReviewExtension
        ) || plugins
            .iter()
            .filter(|p| p.plugin_id == plugin.plugin_id)
            .count()
            != 1
            || !verified_installation(plugin, &entries)
        {
            continue;
        }
        let declarations = match plugin.plugin_kind {
            PluginKind::WorkspaceExtension => {
                let Ok(contract) = catalog
                    .resolve_workspace_extension(&plugin.plugin_id, &plugin.generation_digest)
                else {
                    continue;
                };
                if contract.version != plugin.plugin_version
                    || contract.review_recognizers.is_empty()
                {
                    continue;
                }
                active.workspaces.push(Identity {
                    plugin_id: plugin.plugin_id.clone(),
                    plugin_version: plugin.plugin_version.clone(),
                    generation_digest: plugin.generation_digest.clone(),
                });
                contract.review_recognizers
            }
            PluginKind::ReviewExtension if !legacy => {
                let Ok(contract) =
                    catalog.resolve_review_extension(&plugin.plugin_id, &plugin.generation_digest)
                else {
                    continue;
                };
                if contract.version != plugin.plugin_version {
                    continue;
                }
                let declarations = contract.recognizers.clone();
                active.drivers.push(ReviewDriver::signed(
                    contract,
                    plugin.generation_digest.clone(),
                ));
                declarations
            }
            _ => continue,
        };
        active.recognizers.extend(
            declarations
                .into_iter()
                .map(|spec| DeclarativeRecognizer::new(&plugin.plugin_id, spec)),
        );
    }
    if legacy {
        active.enable_legacy();
    }
    active
}

fn visible(state: &CodeState, machine: &MachineRecord) -> bool {
    crate::server::product_machine_is_visible(machine, state.product_auth_enabled)
}

async fn connected_reviews(
    state: &CodeState,
    catalog: &PluginCatalog,
    machine: &MachineRecord,
    connection: &ConnectionToken,
) -> ActiveReviews {
    // The attested capability envelope belongs to this connection, not to an
    // older durable hello (which might incorrectly enable the bridge).
    if !visible(state, machine) || machine.status != "online" {
        return ActiveReviews::default();
    }
    let Some(store) = &state.store else {
        return ActiveReviews::default();
    };
    if !store
        .machine_connection_is_current(&machine.id, connection.epoch())
        .await
        .unwrap_or(false)
        || !state.machine_control.is_current(connection)
    {
        return ActiveReviews::default();
    }
    let plugins: Vec<_> = state
        .machine_control
        .connected_plugin_inventory()
        .into_iter()
        .filter(|entry| entry.machine_id == machine.id)
        .map(|entry| entry.plugin)
        .collect();
    if !state.machine_control.is_current(connection) {
        return ActiveReviews::default();
    }
    resolve_active(catalog, &plugins, legacy_bridge(&machine.inventory))
}

/// Session reads are keyed by the physical execution Machine, not the
/// runtime Machine, which may host a different Plugin installation.
pub async fn for_machine(
    state: &CodeState,
    catalog: &PluginCatalog,
    machine: &str,
) -> ActiveReviews {
    let mut active = ActiveReviews::default();
    // The standalone Controller-local Session has no Machine attestation.
    // Store-free Controllers only exist for local/test read compatibility.
    if machine == "local" || state.store.is_none() {
        active.enable_legacy();
        return active;
    }
    let Some(store) = state.store.as_ref() else {
        return active;
    };
    let connection = state.machine_control.operation_connection(machine).ok();
    let Some(record) = store.list_machines().await.ok().and_then(|machines| {
        machines
            .into_iter()
            .find(|record| record.id == machine && visible(state, record))
    }) else {
        return active;
    };
    if let Some(connection) = connection {
        return connected_reviews(state, catalog, &record, &connection).await;
    }
    // Preserve M1's explicit spec selection during a legacy reconnect,
    // never stale signed installations from a disconnected Machine.
    if legacy_bridge(&record.inventory)
        && state.machine_control.operation_connection(machine).is_err()
    {
        active.enable_legacy();
    }
    active
}

pub async fn for_session(
    state: &CodeState,
    catalog: &PluginCatalog,
    session: &str,
) -> ActiveReviews {
    let Some(scope) = state.hub.session_code_scope(session) else {
        return ActiveReviews::default();
    };
    let active = for_machine(state, catalog, scope.machine_id()).await;
    if state.hub.code_scope_is_current(&scope) {
        active
    } else {
        ActiveReviews::default()
    }
}

/// Only the old bridge needs a Controller runtime probe. Resolve again
/// after that await so an upgraded replacement never inherits the bridge.
pub async fn for_session_recognizers(
    state: &CodeState,
    catalog: &PluginCatalog,
    session: &str,
) -> ActiveReviews {
    let active = for_session(state, catalog, session).await;
    if !active.has_legacy_driver() || !legacy_evaluator_available().await {
        return active;
    }
    let mut active = for_session(state, catalog, session).await;
    active.enable_legacy_recognizer();
    active
}

async fn legacy_evaluator_available() -> bool {
    spec_review::shared_service().vasco.version().await.is_ok()
}

#[derive(Serialize)]
pub struct AdvertisedRecognizersResponse {
    pub scan_cap_bytes: usize,
    pub recognizers: Vec<DeclarativeRecognizer>,
}

pub async fn advertised_recognizers_response(
    state: &AppState,
    owner: &str,
    session_id: Option<&str>,
) -> Result<AdvertisedRecognizersResponse> {
    let mut recognizers = Vec::new();
    if let Some(id) = session_id {
        session(state, owner, id)?;
        let active = for_session_recognizers(&state.code, &state.plugin_catalog, id).await;
        recognizers = active.recognizers;
        session(state, owner, id)?;
    } else {
        // Legacy clients have no session argument. Product Machine visibility
        // is shared across authenticated users; only online, enrolled Machines
        // contribute. Deduplicate complete declarations, not just their IDs.
        let connections: HashMap<_, _> = state
            .machine_control
            .connected_machine_ids()
            .into_iter()
            .filter_map(|id| {
                state
                    .machine_control
                    .operation_connection(&id)
                    .ok()
                    .map(|connection| (id, connection))
            })
            .collect();
        for machine in store(state)?.list_machines().await? {
            if let Some(connection) = connections.get(&machine.id) {
                let mut active =
                    connected_reviews(&state.code, &state.plugin_catalog, &machine, connection)
                        .await;
                if active.has_legacy_driver() && legacy_evaluator_available().await {
                    active.enable_legacy_recognizer();
                }
                if !state.machine_control.is_current(connection) {
                    continue;
                }
                for recognizer in active.recognizers {
                    if !recognizers.contains(&recognizer) {
                        recognizers.push(recognizer);
                    }
                }
            }
        }
    }
    Ok(AdvertisedRecognizersResponse {
        scan_cap_bytes: CLIENT_MESSAGE_SCAN_CAP_BYTES,
        recognizers,
    })
}
