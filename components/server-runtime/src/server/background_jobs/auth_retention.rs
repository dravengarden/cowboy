//! Account-scoped retention snapshots and Machine dispatch.
use super::*;
use crate::generation_retention::{
    NAMED_ACCOUNT_AUTH_ADAPTER, NamedAccountAuthOutcome, NamedAccountAuthRequest,
    NativeAuthRetention,
};
use crate::provider_account::ProviderAccountId;
use crate::provider_service::{ProviderAuthenticationStatus, ServiceAuthenticationState};
use crate::store::{NativeAuthRetentionSnapshot, SessionAuthGeneration};

type NamedScopes = BTreeMap<(String, ProviderAccountId), NamedAccountAuthRequest>;
type NamedReferences = BTreeMap<String, NamedScopes>;

pub(super) struct References {
    pub(super) default: HashMap<(String, String), BTreeSet<u64>>,
    pub(super) named: NamedReferences,
}

fn named_request<'a>(
    requests: &'a mut NamedReferences,
    machine: &str,
    provider: &str,
    account: &ProviderAccountId,
) -> &'a mut NamedAccountAuthRequest {
    requests
        .entry(machine.to_owned())
        .or_default()
        .entry((provider.to_owned(), account.clone()))
        .or_insert_with(|| NamedAccountAuthRequest {
            provider_id: provider.to_owned(),
            account_id: account.clone(),
            referenced: BTreeSet::new(),
            native: NativeAuthRetention::KeepAll,
        })
}

pub(super) async fn snapshot(
    state: &AppState,
    store: &Store,
    machines: &[crate::machine_protocol::MachineSummary],
) -> Option<References> {
    // Capture admission before reading durable references, so a Session
    // created on the previously current generation in between is pinned.
    let portable = state.provider_auth.portable_account_statuses();
    let native = store.native_auth_retention_snapshots().await;
    let hub = state.hub.session_list();
    let mut default = referenced_auth_generations(&hub);
    let stored = match store.session_auth_generations().await {
        Ok(stored) => stored,
        Err(error) => {
            tracing::warn!(%error, "skipping Provider credential generation retention");
            return None;
        }
    };
    let mut pins = stored;
    for (machine, provider, _, generation) in &pins {
        // Preserve the old adapter's conservative default-account pin set.
        default
            .entry((machine.clone(), provider.clone()))
            .or_default()
            .insert(*generation);
    }
    pins.extend(hub.into_iter().filter_map(|session| {
        Some((
            session.machine_id,
            session.provider,
            session.provider_account_id,
            session.provider_auth_generation?,
        ))
    }));
    let named = match native {
        Ok(native) => named_references(
            machines
                .iter()
                .filter(|machine| machine.connected)
                .map(|machine| machine.id.as_str()),
            &portable,
            &native,
            pins,
        ),
        Err(error) => {
            tracing::warn!(%error, "skipping named-account credential generation retention");
            NamedReferences::new()
        }
    };
    Some(References { default, named })
}

fn named_references<'a>(
    machines: impl Iterator<Item = &'a str>,
    portable: &[ProviderAuthenticationStatus],
    native: &[NativeAuthRetentionSnapshot],
    pins: Vec<SessionAuthGeneration>,
) -> NamedReferences {
    let mut requests = NamedReferences::new();
    // A named vault may have projections on any enrolled Machine even with
    // no Session there. The Machine treats absent account trees as a no-op.
    for machine in machines {
        for status in portable {
            if status.auth_generation == 0 || status.account_id.is_default() {
                continue;
            }
            let request = named_request(
                &mut requests,
                machine,
                &status.provider_id,
                &status.account_id,
            );
            request.referenced.insert(status.auth_generation);
            if status.authentication_state == ServiceAuthenticationState::Ready {
                request.native = NativeAuthRetention::Portable {
                    generation: status.auth_generation,
                };
            }
        }
    }
    for (machine, provider, account, generation) in pins {
        if !account.is_default() {
            named_request(&mut requests, &machine, &provider, &account)
                .referenced
                .insert(generation);
        }
    }
    for scope in native {
        if scope.blocked {
            if let Some(machine) = requests.get_mut(&scope.machine_id) {
                machine.remove(&(scope.provider_id.clone(), scope.account_id.clone()));
            }
            continue;
        }
        let request = named_request(
            &mut requests,
            &scope.machine_id,
            &scope.provider_id,
            &scope.account_id,
        );
        if let Some(active) = scope.active_generation {
            // The portable vault was allocated above the account's native
            // generations. A historical native receipt alone must not pin a
            // migrated profile after its last Session has gone.
            if !matches!(request.native, NativeAuthRetention::Portable { generation } if generation > active)
            {
                request.referenced.insert(active);
                request.native = NativeAuthRetention::ActiveNative { generation: active };
            }
        }
    }
    requests
}

pub(super) async fn retire_named(
    state: &AppState,
    machine: &crate::machine_protocol::MachineSummary,
    requests: &NamedReferences,
) {
    let Some(scopes) = requests.get(&machine.id) else {
        return;
    };
    for request in scopes.values() {
        if !request.is_valid() {
            tracing::warn!(machine = %machine.id, provider = %request.provider_id, account = %request.account_id.as_str(), "skipping invalid named-account retention request");
            continue;
        }
        let Ok(payload) = serde_json::to_value(request) else {
            continue;
        };
        match state
            .machine_control
            .adapter_request(&machine.id, NAMED_ACCOUNT_AUTH_ADAPTER, payload)
            .await
            .and_then(|value| {
                serde_json::from_value::<NamedAccountAuthOutcome>(value)
                    .map_err(|error| error.to_string())
            }) {
            Ok(outcome) if !outcome.retired.is_empty() || !outcome.native_retired.is_empty() => {
                tracing::info!(
                    machine = %machine.id,
                    provider = %request.provider_id,
                    account = %request.account_id.as_str(),
                    retired = outcome.retired.len(),
                    native_retired = outcome.native_retired.len(),
                    freed_bytes = outcome.freed_bytes,
                    "retired unreferenced named-account credential generations"
                )
            }
            Ok(_) => {}
            Err(error) => tracing::debug!(
                machine = %machine.id,
                provider = %request.provider_id,
                account = %request.account_id.as_str(),
                %error,
                "named-account credential generation retention unavailable"
            ),
        }
    }
}

/// Ask one Machine to retire each active Provider's credential generations
/// that no session pins. A Machine without the adapter refuses the request;
/// that is expected until it is upgraded and only logged at debug level.
pub async fn retire_auth_generations(
    state: &AppState,
    machine: &crate::machine_protocol::MachineSummary,
    referenced: &HashMap<(String, String), BTreeSet<u64>>,
) {
    let providers = machine.plugins.iter().filter(|plugin| {
        plugin.plugin_kind == cowboy_plugin_sdk::PluginKind::AgentProvider
            && plugin.state == crate::machine_protocol::PluginInstallationState::Active
            && plugin.auth_generation.is_some()
    });
    for plugin in providers {
        let mut pinned = referenced
            .get(&(machine.id.clone(), plugin.plugin_id.clone()))
            .cloned()
            .unwrap_or_default();
        // A session registered after the reference snapshot is admitted on
        // the generation current in this Machine snapshot; keep it even if a
        // refresh advances the Machine before that session launches.
        pinned.extend(plugin.auth_generation);
        let request = crate::generation_retention::AuthRequest {
            provider_id: plugin.plugin_id.clone(),
            referenced: pinned,
        };
        if !request.is_valid() {
            tracing::warn!(machine = %machine.id, provider = %request.provider_id, "skipping invalid credential retention request");
            continue;
        }
        let Ok(payload) = serde_json::to_value(&request) else {
            continue;
        };
        match state
            .machine_control
            .adapter_request(
                &machine.id,
                crate::generation_retention::AUTH_ADAPTER,
                payload,
            )
            .await
            .and_then(|value| {
                serde_json::from_value::<crate::generation_retention::AuthOutcome>(value)
                    .map_err(|error| error.to_string())
            }) {
            Ok(outcome) if !outcome.retired.is_empty() => tracing::info!(
                machine = %machine.id,
                provider = %plugin.plugin_id,
                retired = outcome.retired.len(),
                retained = outcome.retained.len(),
                freed_bytes = outcome.freed_bytes,
                "retired unreferenced Provider credential generations"
            ),
            Ok(_) => {}
            Err(error) => tracing::debug!(
                machine = %machine.id,
                provider = %plugin.plugin_id,
                %error,
                "Provider credential generation retention unavailable"
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(value: u8) -> ProviderAccountId {
        format!("{value:08x}-1111-4111-8111-111111111111")
            .parse()
            .unwrap()
    }

    fn portable(account_id: ProviderAccountId, generation: u64) -> ProviderAuthenticationStatus {
        ProviderAuthenticationStatus {
            provider_id: "antigravity".into(),
            account_id,
            recipient_key: None,
            auth_generation: generation,
            authentication_state: ServiceAuthenticationState::Ready,
            distribution_state: crate::provider_service::ServiceDistributionState::Current,
            auth_contract_fingerprint: "fixture".into(),
            authentication_scope: "fixture".into(),
            portable_schema: "fixture".into(),
            projection_schema: "fixture".into(),
            account_label: None,
            updated_at_ms: 1,
        }
    }

    #[test]
    fn named_auth_generation_retention_scopes_include_idle_accounts_and_never_drop_session_pins() {
        let migrated = account(1);
        let native = account(2);
        let pending = account(3);
        let other = account(4);
        let snapshots = [
            NativeAuthRetentionSnapshot {
                machine_id: "ovh".into(),
                provider_id: "antigravity".into(),
                account_id: migrated.clone(),
                active_generation: Some(1),
                blocked: false,
            },
            NativeAuthRetentionSnapshot {
                machine_id: "ovh".into(),
                provider_id: "claude-code".into(),
                account_id: native.clone(),
                active_generation: Some(13),
                blocked: false,
            },
            NativeAuthRetentionSnapshot {
                machine_id: "ovh".into(),
                provider_id: "antigravity".into(),
                account_id: pending.clone(),
                active_generation: None,
                blocked: true,
            },
        ];
        let requests = named_references(
            ["ovh", "hawk"].into_iter(),
            &[
                portable(migrated.clone(), 225),
                portable(pending.clone(), 8),
            ],
            &snapshots,
            vec![
                ("ovh".into(), "antigravity".into(), migrated.clone(), 4),
                ("ovh".into(), "antigravity".into(), other.clone(), 55),
                ("ovh".into(), "antigravity".into(), pending.clone(), 3),
                (
                    "ovh".into(),
                    "antigravity".into(),
                    ProviderAccountId::default(),
                    99,
                ),
            ],
        );
        let ovh = &requests["ovh"];
        let migrated_request = &ovh[&("antigravity".into(), migrated.clone())];
        assert_eq!(
            migrated_request.native,
            NativeAuthRetention::Portable { generation: 225 }
        );
        assert_eq!(migrated_request.referenced, BTreeSet::from([4, 225]));
        assert_eq!(
            requests["hawk"][&("antigravity".into(), migrated)].referenced,
            BTreeSet::from([225])
        );
        let native_request = &ovh[&("claude-code".into(), native)];
        assert_eq!(
            native_request.native,
            NativeAuthRetention::ActiveNative { generation: 13 }
        );
        assert_eq!(native_request.referenced, BTreeSet::from([13]));
        assert!(!ovh.contains_key(&("antigravity".into(), pending)));
        assert!(!ovh.contains_key(&("antigravity".into(), ProviderAccountId::default())));
        let other_request = &ovh[&("antigravity".into(), other)];
        assert_eq!(other_request.native, NativeAuthRetention::KeepAll);
        assert_eq!(other_request.referenced, BTreeSet::from([55]));
        assert!(
            requests
                .values()
                .flat_map(BTreeMap::values)
                .all(NamedAccountAuthRequest::is_valid)
        );
    }
}

#[cfg(test)]
#[tokio::test]
async fn named_retention_includes_retired_agent_pins() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::connect("sqlite::memory:", dir.path().join("artifacts"))
        .await
        .unwrap();
    store.migrate().await.unwrap();
    let account: crate::provider_account::ProviderAccountId =
        uuid::Uuid::new_v4().to_string().parse().unwrap();
    let mut meta = crate::store::fixtures::session("retired");
    meta.provider_account_id = account.clone();
    meta.provider_auth_generation = Some(71);
    store.insert_session(&meta).await.unwrap();
    crate::store::fixtures::advance_agent(&store, "retired", 2, "claude-code", "default", None)
        .await;
    let requests = named_references(
        ["hawk"].into_iter(),
        &[],
        &[],
        store.session_auth_generations().await.unwrap(),
    );
    assert!(
        requests["hawk"][&("codex".to_owned(), account)]
            .referenced
            .contains(&71)
    );
}
