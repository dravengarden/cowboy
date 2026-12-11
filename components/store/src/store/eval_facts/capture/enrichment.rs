//! Keyed identifiers and digest writes stay inside the capture worker.

use std::collections::{HashMap, hash_map::Entry};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::{Digest as _, Sha256};
use tokio::time::{Instant, timeout};

use super::super::{EvalDigestKind, EvalFact};
use super::{EvalCapture, HEALTH_INTERVAL, Observation};
use crate::machine_protocol::{ComponentInventory, ComponentState};
use crate::store::Store;

#[derive(Default)]
pub(super) struct Inventory {
    refresh_at: Option<Instant>,
    components: HashMap<String, Value>,
}

impl Inventory {
    // Inventory is Controller-observed state. Refresh at most once per
    // interval and leave it unknown if no current snapshot can be read.
    async fn refresh(&mut self, store: &Store) {
        let now = Instant::now();
        if self.refresh_at.is_some_and(|at| now < at) {
            return;
        }
        self.refresh_at = Some(now + HEALTH_INTERVAL);
        self.components.clear();
        let Ok(Ok(machines)) = timeout(Duration::from_secs(1), store.list_machines()).await else {
            return;
        };
        for machine in machines.into_iter().filter(|machine| !machine.revoked) {
            let Some(components) = machine.inventory.get("components") else {
                continue;
            };
            let Ok(components) = Vec::<ComponentInventory>::deserialize(components) else {
                continue;
            };
            let versions: Map<String, Value> = components
                .into_iter()
                .filter(|entry| {
                    matches!(
                        entry.state,
                        ComponentState::Active | ComponentState::Draining
                    )
                })
                .filter_map(|entry| {
                    let kind = serde_json::to_value(entry.id.kind).ok()?;
                    let kind = kind.as_str()?;
                    let key = if entry.id.slot.is_empty() {
                        kind.to_owned()
                    } else {
                        format!("{kind}/{}", entry.id.slot)
                    };
                    Some((key, json!({"version":entry.version,"digest":entry.digest})))
                })
                .collect();
            if !versions.is_empty() {
                self.components.insert(machine.id, Value::Object(versions));
            }
        }
    }
}

impl EvalCapture {
    pub(super) async fn enrich_observations(&self, items: &mut Vec<Observation>) -> Vec<EvalFact> {
        let mut inventory = self.inventory.lock().await;
        if items
            .iter()
            .any(|item| item.fact.envelope.machine_id.is_some())
        {
            inventory.refresh(&self.store).await;
        }
        let key = if items
            .iter()
            .any(|item| item.workspace_id.is_some() || item.finding_path.is_some())
        {
            self.hmac_key
                .get_or_try_init(|| self.store.eval_user_text_hmac_key())
                .await
                .ok()
        } else {
            None
        };
        let mut releases: HashMap<_, Option<String>> = HashMap::new();
        let mut configs: HashMap<_, Option<String>> = HashMap::new();
        let mut facts = Vec::with_capacity(items.len());
        for item in items.drain(..) {
            let Observation {
                mut fact,
                workspace_id,
                provider_generation_digest,
                config,
                finding_path,
            } = item;
            if let Some(key) = key {
                key_locations(
                    key,
                    &mut fact,
                    workspace_id.as_deref(),
                    finding_path.as_deref(),
                );
            }
            let machine = &fact.envelope.machine_id;
            let version = &fact.envelope.provider_version;
            let release_key = (
                machine.clone(),
                version.clone(),
                provider_generation_digest.clone(),
            );
            fact.envelope.release_set_digest = match releases.entry(release_key) {
                Entry::Occupied(entry) => entry.get().clone(),
                Entry::Vacant(entry) => {
                    let components = machine.as_ref().and_then(|id| inventory.components.get(id));
                    let body = release_body(
                        components,
                        version.as_deref(),
                        provider_generation_digest.as_deref(),
                    );
                    entry
                        .insert(
                            self.store
                                .intern_eval_digest(EvalDigestKind::ReleaseSet, &body)
                                .await
                                .ok(),
                        )
                        .clone()
                }
            };
            if let Some(config) = config {
                fact.envelope.config_digest = match configs.entry(config.to_string()) {
                    Entry::Occupied(entry) => entry.get().clone(),
                    Entry::Vacant(entry) => entry
                        .insert(
                            self.store
                                .intern_eval_digest(EvalDigestKind::Config, &config)
                                .await
                                .ok(),
                        )
                        .clone(),
                };
            }
            facts.push(fact);
        }
        facts
    }
}

fn key_locations(key: &[u8; 32], fact: &mut EvalFact, workspace: Option<&str>, path: Option<&str>) {
    if let Some(workspace) = workspace {
        fact.envelope.workspace_key = Some(keyed_id(key, b"", workspace));
    }
    if let Some(path) = path {
        fact.dims.insert(
            "path_key".to_owned(),
            json!(keyed_id(key, b"review_path\0", path)),
        );
    }
}

fn release_body(
    components: Option<&Value>,
    version: Option<&str>,
    generation: Option<&str>,
) -> Value {
    let mut body = Map::from_iter([("controller".to_owned(), json!(env!("CARGO_PKG_VERSION")))]);
    if let Some(components) = components {
        body.insert("machine_components".to_owned(), components.clone());
    }
    if let Some(version) = version {
        body.insert("provider_version".to_owned(), json!(version));
    }
    if let Some(generation) = generation {
        body.insert("provider_generation_digest".to_owned(), json!(generation));
    }
    Value::Object(body)
}

fn keyed_id(key: &[u8; 32], domain: &[u8], value: &str) -> String {
    // RFC 2104 with SHA-256's 64-byte blocks and the ledger's 32-byte key.
    let mut inner = [0x36; 64];
    let mut outer = [0x5c; 64];
    for (index, byte) in key.iter().enumerate() {
        inner[index] ^= byte;
        outer[index] ^= byte;
    }
    let digest = Sha256::new()
        .chain_update(inner)
        .chain_update(domain)
        .chain_update(value.as_bytes())
        .finalize();
    format!(
        "{:x}",
        Sha256::new()
            .chain_update(outer)
            .chain_update(digest)
            .finalize()
    )[..16]
        .to_owned()
}

#[cfg(test)]
#[test]
fn capture_workspace_key_matches_hmac_sha256() {
    // RFC 4231 test case 2, with the short key zero-padded to 32 bytes.
    let mut key = [0; 32];
    key[..4].copy_from_slice(b"Jefe");
    assert_eq!(
        keyed_id(&key, b"", "what do ya want for nothing?"),
        "5bdcc146bf60754e"
    );
}
