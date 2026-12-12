//! One immutable metric registry per accepted Controller Catalog activation.

use std::sync::Arc;

use serde_json::{Value, json};

use crate::server::AppState;
pub use crate::store::eval_facts::metric_registry::{
    MetricRegistry, PackGeneration, RegistryMetric,
};

#[must_use]
pub fn snapshot(state: &AppState) -> Arc<MetricRegistry> {
    state.plugin_catalog.eval_registry()
}

#[must_use]
pub fn health(registry: &MetricRegistry) -> Value {
    json!({
        "digest": registry.digest,
        "packs": registry.packs.values().collect::<Vec<_>>(),
        "rejected": registry.rejected.values().collect::<Vec<_>>(),
    })
}
