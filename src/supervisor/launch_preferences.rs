//! Configuration-derived launch preferences.
use super::{Supervisor, session_configuration};

impl Supervisor {
    pub(super) fn launch_preferences(
        &self,
        meta: &crate::model::SessionMeta,
    ) -> (
        Option<crate::deepseek_context::ContextBudget>,
        Option<bool>,
        Option<serde_json::Map<String, serde_json::Value>>,
    ) {
        let configuration = session_configuration(meta);
        let Some(preferences) = self.hub.config_preferences(&meta.id) else {
            return (None, None, None);
        };
        let native = preferences
            .as_object()
            .filter(|_| !meta.system && !self.hub.is_managed_child(&meta.id))
            .map(|preferences| {
                preferences
                    .iter()
                    .filter(|(key, value)| {
                        !key.is_empty()
                            && (value.is_string() || value.is_boolean())
                            && !crate::managed_config::is_managed(&configuration, key)
                            && !crate::managed_config::is_internal_preference_key(key)
                    })
                    .map(|(key, value)| (key.clone(), value.clone()))
                    .collect()
            })
            .filter(|map| crate::runtime_wire::initial_config_preferences_json(map).is_some());
        (
            crate::managed_config::context_budget(&configuration, &preferences),
            crate::managed_config::cache_protection(&configuration, &preferences),
            native,
        )
    }
}
