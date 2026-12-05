//! Agent configuration options per session: the advertised options, persisted preferences, in-flight overlays and their broadcast.

use super::*;

/// Display/outbound policy filter applied to projected session `configOptions`
/// without mutating the underlying agent snapshot stored in Hub/Store.
pub type ConfigOptionFilter = Arc<dyn Fn(&SessionMeta, &mut serde_json::Value) + Send + Sync>;

fn projected_config_options(
    provider: &str,
    behavior: Option<&cowboy_provider_sdk::ProviderBehaviorContract>,
    preferences: &serde_json::Value,
    options: Option<serde_json::Value>,
) -> Option<serde_json::Value> {
    let configuration = configuration_behavior(provider, behavior);
    crate::managed_config::projected_options(&configuration, preferences, options)
}

fn display_config_options(session: &Session) -> Option<serde_json::Value> {
    let mut options = stored_config_options(session)?;
    if session.config_options.is_some()
        && let Some(dormant) = &session.config_previews.dormant
        && dormant.applies_to(session)
    {
        add_config_choices(&mut options, &dormant.choices);
    }
    Some(options)
}

/// What the Controller treats as the session's options: the agent's last
/// snapshot, else the signed preview. Never includes dormant display choices.
fn stored_config_options(session: &Session) -> Option<serde_json::Value> {
    if let Some(options) = &session.config_options {
        return Some(options.clone());
    }
    let mut options = session.config_previews.initial.clone()?;
    if let Some(preferences) = session.config_preferences.as_object() {
        for (id, value) in preferences {
            set_config_option_current_value(&mut options, id, value);
        }
    }
    Some(options)
}

impl Hub {
    /// Install a display/outbound filter for session `configOptions` (e.g.
    /// hiding Antigravity Orchestrator models when a session lacks M2 release
    /// or acceptance grant). Cloned before acquiring `sessions` so lock order
    /// stays acyclic.
    pub fn set_config_option_filter(&self, filter: ConfigOptionFilter) {
        *self.inner.config_option_filter.lock() = Some(filter);
    }

    fn apply_config_option_filter(
        filter: Option<&ConfigOptionFilter>,
        meta: &SessionMeta,
        options: &mut serde_json::Value,
    ) {
        if let Some(filter) = filter {
            filter(meta, options);
        }
    }

    /// Rebroadcast filtered `configOptions` for one session (e.g. after a
    /// dormant Provider release re-pin).
    pub fn rebroadcast_config_options(&self, session_id: &str) {
        if let Some(options) = self.config_options(session_id) {
            self.fanout(Outbound::ConfigOptions {
                session_id: session_id.to_owned(),
                options,
            });
        }
    }

    /// Rebroadcast filtered `configOptions` for every session of `provider`
    /// that currently holds options (e.g. after a live service-config grant
    /// change).
    pub fn rebroadcast_config_options_for_provider(&self, provider: &str) {
        let filter = self.inner.config_option_filter.lock().clone();
        let updates: Vec<(String, SessionMeta, serde_json::Value)> = {
            let sessions = self.inner.sessions.lock();
            sessions
                .values()
                .filter(|session| session.meta.provider == provider)
                .filter_map(|session| {
                    let options = projected_config_options(
                        &session.meta.provider,
                        session.meta.provider_behavior.as_ref(),
                        &session.config_preferences,
                        display_config_options(session),
                    )?;
                    Some((session.meta.id.clone(), session.meta.clone(), options))
                })
                .collect()
        };
        for (session_id, meta, mut options) in updates {
            Self::apply_config_option_filter(filter.as_ref(), &meta, &mut options);
            self.fanout(Outbound::ConfigOptions {
                session_id,
                options,
            });
        }
    }

    /// Automatic supervision must wait for native preset acknowledgement.
    pub fn config_changes_pending(&self, session_id: &str) -> bool {
        self.inner.config_in_flight.lock().contains_key(session_id)
    }

    /// Whether a specific config option (such as `mode` or `permission_mode`)
    /// has an unconfirmed in-flight change overlay.
    #[must_use]
    pub fn config_option_change_pending(&self, session_id: &str, config_id: &str) -> bool {
        self.inner
            .config_in_flight
            .lock()
            .get(session_id)
            .is_some_and(|pending| pending.contains_key(config_id))
    }
    /// Snapshot the captured config options for one session — used by the
    /// WS connect handler to replay the agent's last-seen `configOptions`
    /// to a freshly-connected client (so its composer dropdowns hydrate
    /// without waiting for the next `config_option_update`).
    #[must_use]
    pub fn config_options(&self, session_id: &str) -> Option<serde_json::Value> {
        let filter = self.inner.config_option_filter.lock().clone();
        let projected = {
            let sessions = self.inner.sessions.lock();
            sessions.get(session_id).and_then(|session| {
                let options = projected_config_options(
                    &session.meta.provider,
                    session.meta.provider_behavior.as_ref(),
                    &session.config_preferences,
                    display_config_options(session),
                )?;
                Some((session.meta.clone(), options))
            })
        };
        projected.map(|(meta, mut options)| {
            Self::apply_config_option_filter(filter.as_ref(), &meta, &mut options);
            options
        })
    }

    /// Supply a preview without allocating a worker or claiming an ACP reply.
    pub fn set_initial_config_options(&self, expected: &SessionMeta, options: serde_json::Value) {
        let mut sessions = self.inner.sessions.lock();
        if let Some(session) = sessions.get_mut(&expected.id)
            && session.meta.provider == expected.provider
            && session.meta.provider_account_id == expected.provider_account_id
            && session.meta.provider_generation_digest == expected.provider_generation_digest
            && session.meta.provider_version == expected.provider_version
            && session.meta.provider_auth_generation == expected.provider_auth_generation
            && session.meta.machine_id == expected.machine_id
            && session.meta.owner_user_id == expected.owner_user_id
            && session.config_options.is_none()
        {
            session.config_previews.initial = Some(options);
        }
    }

    /// Offer an exited session choices its pinned Provider generation has
    /// but its snapshot lacks: a session moved to another generation while
    /// exited keeps the snapshot its previous generation reported until a
    /// worker starts. The choices are display-only: never persisted, never
    /// part of [`Self::persisted_config_options`] (and so never replayed as a
    /// capability), shown only while the session stays exited on the same
    /// generation and login, and dropped by the next agent snapshot. A user's
    /// selection among them is an ordinary preference, which the next worker
    /// validates against its own report. Returns whether the display changed.
    pub fn set_dormant_config_choices(
        &self,
        expected: &SessionMeta,
        snapshot: &serde_json::Value,
        choices: std::collections::BTreeMap<String, Vec<serde_json::Value>>,
    ) -> bool {
        let filter = self.inner.config_option_filter.lock().clone();
        let mut sessions = self.inner.sessions.lock();
        let Some(session) = sessions.get_mut(&expected.id) else {
            return false;
        };
        // The choices were derived from `snapshot`; a worker report that
        // replaced it in the meantime is newer than them.
        if session.meta.status != Status::Exited
            || session.in_flight
            || session.config_options.as_ref() != Some(snapshot)
            || session.meta.provider != expected.provider
            || session.meta.provider_account_id != expected.provider_account_id
            || session.meta.provider_version != expected.provider_version
            || session.meta.provider_generation_digest != expected.provider_generation_digest
            || session.meta.provider_auth_generation != expected.provider_auth_generation
            || session.meta.machine_id != expected.machine_id
            || session.meta.owner_user_id != expected.owner_user_id
        {
            return false;
        }
        let before = display_config_options(session);
        // Every completed lookup replaces the previous one, an empty one too.
        session.config_previews.dormant = (!choices.is_empty()
            && !session.config_previews.reported_by_current(&session.meta))
        .then(|| DormantConfigChoices {
            generation_digest: session.meta.provider_generation_digest.clone(),
            auth_generation: session.meta.provider_auth_generation,
            choices,
        });
        let after = display_config_options(session);
        if before == after {
            return false;
        }
        // Publish under the session lock so a worker snapshot that replaces
        // this one is always broadcast after it.
        if let Some(mut options) = projected_config_options(
            &session.meta.provider,
            session.meta.provider_behavior.as_ref(),
            &session.config_preferences,
            after,
        ) {
            Self::apply_config_option_filter(filter.as_ref(), &session.meta, &mut options);
            self.fanout(Outbound::ConfigOptions {
                session_id: expected.id.clone(),
                options,
            });
        }
        true
    }

    /// Whether this Controller saw `meta`'s exact generation and login report
    /// the session's current snapshot; such a snapshot needs no dormant
    /// choices. `None` after a restart, when the producer is unknown.
    #[must_use]
    pub fn config_reported_by_current(&self, meta: &SessionMeta) -> Option<bool> {
        let sessions = self.inner.sessions.lock();
        let session = sessions.get(&meta.id)?;
        session
            .config_previews
            .reported_by
            .as_ref()
            .map(|_| session.config_previews.reported_by_current(&session.meta))
    }

    /// Model choices reported by live workers (Running or Busy) of sessions on
    /// `meta`'s exact, nonempty Provider release, Machine, owner, account and
    /// login, excluding managed children. Read under one lock with each
    /// session's identity, so a reload cannot pair one release's identity with
    /// another's options. `None` when no such worker has reported options.
    #[must_use]
    pub fn live_config_peers(&self, meta: &SessionMeta) -> Option<Vec<serde_json::Value>> {
        if meta.provider_version.is_empty() || meta.provider_generation_digest.is_empty() {
            return None;
        }
        let sessions = self.inner.sessions.lock();
        let peers = sessions
            .values()
            .filter(|peer| {
                let p = &peer.meta;
                p.id != meta.id
                    && matches!(p.status, Status::Running | Status::Busy)
                    && p.execution_binding
                        .as_ref()
                        .is_none_or(|binding| binding.managed().is_none())
                    && p.provider == meta.provider
                    && p.provider_account_id == meta.provider_account_id
                    && p.provider_auth_generation == meta.provider_auth_generation
                    && p.provider_version == meta.provider_version
                    && p.provider_generation_digest == meta.provider_generation_digest
                    && p.machine_id == meta.machine_id
                    && p.owner_user_id == meta.owner_user_id
                    && peer.config_previews.reported_by_current(p)
            })
            .filter_map(|peer| peer.config_options.clone())
            .collect::<Vec<_>>();
        (!peers.is_empty()).then_some(peers)
    }

    /// The options as the agent reported them, without dormant display
    /// choices: for views not scoped to the session's owner.
    #[must_use]
    pub fn reported_config_options(&self, session_id: &str) -> Option<serde_json::Value> {
        let filter = self.inner.config_option_filter.lock().clone();
        let projected = {
            let sessions = self.inner.sessions.lock();
            sessions.get(session_id).and_then(|session| {
                let options = projected_config_options(
                    &session.meta.provider,
                    session.meta.provider_behavior.as_ref(),
                    &session.config_preferences,
                    stored_config_options(session),
                )?;
                Some((session.meta.clone(), options))
            })
        };
        projected.map(|(meta, mut options)| {
            Self::apply_config_option_filter(filter.as_ref(), &meta, &mut options);
            options
        })
    }

    /// Return only the last agent-backed options snapshot. Unlike
    /// [`Self::config_options`], this does not synthesize host-owned controls
    /// when the agent has not advertised any options yet.
    pub fn persisted_config_options(&self, session_id: &str) -> Option<serde_json::Value> {
        self.inner
            .sessions
            .lock()
            .get(session_id)
            .and_then(|session| session.config_options.clone())
    }

    /// Return the durable values selected for a session. The returned object is
    /// safe to pass across the Machine boundary because it contains only ACP
    /// option ids and scalar values, never provider credentials.
    #[must_use]
    pub fn config_preferences(&self, session_id: &str) -> Option<serde_json::Value> {
        let sessions = self.inner.sessions.lock();
        sessions
            .get(session_id)
            .map(|session| session.config_preferences.clone())
    }

    /// The value one config option holds now: the durable selection, else the
    /// agent's last advertised current value.
    #[must_use]
    pub fn current_config_value(
        &self,
        session_id: &str,
        config_id: &str,
    ) -> Option<serde_json::Value> {
        let sessions = self.inner.sessions.lock();
        let session = sessions.get(session_id)?;
        if let Some(selected) = session.config_preferences.get(config_id) {
            return Some(selected.clone());
        }
        session
            .config_options
            .as_ref()?
            .as_array()?
            .iter()
            .find(|option| option.get("id").and_then(serde_json::Value::as_str) == Some(config_id))
            .and_then(config_current_value)
            .cloned()
    }

    /// Record one user-selected config value and immediately fan out the
    /// optimistic selection. The agent's later authoritative option snapshot
    /// will correct it if the provider normalizes or rejects the value.
    /// Copy verified owner `deepseek_cache_protection` consent from `source_id`
    /// onto `target_id` when both support `CacheProtectionV1`. Legacy/unverified
    /// values are never promoted into owner consent.
    pub fn inherit_cache_protection_consent(&self, source_id: &str, target_id: &str) {
        let consent = self
            .config_preferences(source_id)
            .and_then(|prefs| crate::managed_config::effective_cache_protection_consent(&prefs));
        let Some(enabled) = consent else {
            return;
        };
        let target_supports = self.session_info(target_id).is_some_and(|info| {
            let configuration =
                configuration_behavior(&info.meta.provider, info.meta.provider_behavior.as_ref());
            crate::deepseek_cache::supported_behavior(&configuration)
        });
        if target_supports {
            let _ = self.set_owner_config_preference(
                target_id,
                crate::managed_config::CACHE_PROTECTION_ID.to_owned(),
                serde_json::Value::Bool(enabled),
                true,
            );
        }
    }

    /// Write a session config preference without granting paid keepalive
    /// owner consent. Enabling `deepseek_cache_protection` requires
    /// [`Self::set_owner_config_preference`] with `owner_authorized = true`.
    pub fn set_config_preference(
        &self,
        session_id: &str,
        config_id: String,
        value: serde_json::Value,
    ) -> Result<(), String> {
        self.set_owner_config_preference(session_id, config_id, value, false)
    }

    /// Write a session config preference with explicit caller authorization for
    /// billable opt-in controls (`deepseek_cache_protection`).
    pub fn set_owner_config_preference(
        &self,
        session_id: &str,
        config_id: String,
        value: serde_json::Value,
        owner_authorized: bool,
    ) -> Result<(), String> {
        if config_id.is_empty()
            || config_id.len() > 128
            || crate::managed_config::is_internal_preference_key(&config_id)
        {
            return Err("configuration id is invalid".to_owned());
        }
        if !matches!(
            &value,
            serde_json::Value::String(_) | serde_json::Value::Bool(_)
        ) {
            return Err("configuration values must be a string id or boolean".to_owned());
        }
        if config_id == crate::managed_config::CACHE_PROTECTION_ID
            && value == serde_json::Value::Bool(true)
            && !owner_authorized
        {
            return Err(
                "enabling paid cache protection requires interactive owner authorization"
                    .to_owned(),
            );
        }
        let filter = self.inner.config_option_filter.lock().clone();
        {
            let mut sessions = self.inner.sessions.lock();
            let Some(session) = sessions.get_mut(session_id) else {
                return Err(format!("unknown session {session_id:?}"));
            };
            if !session.config_preferences.is_object() {
                session.config_preferences = serde_json::json!({});
            }
            let prefs = session
                .config_preferences
                .as_object_mut()
                .expect("config preferences are an object");
            prefs.insert(config_id.clone(), value.clone());
            if owner_authorized {
                crate::managed_config::record_owner_preference(prefs, &config_id);
            }
            self.inner
                .config_in_flight
                .lock()
                .entry(session_id.to_owned())
                .or_default()
                .insert(
                    config_id.clone(),
                    (value.clone(), std::time::Instant::now()),
                );
            let project = |options| {
                let mut options = projected_config_options(
                    &session.meta.provider,
                    session.meta.provider_behavior.as_ref(),
                    &session.config_preferences,
                    options,
                );
                options.as_mut().and_then(|options| {
                    set_config_option_current_value(options, &config_id, &value)
                        .then(|| options.clone())
                })
            };
            // Persist what the agent reported, never dormant display choices.
            let stored = project(stored_config_options(session));
            let options = project(display_config_options(session));
            if let Some(stored) = stored
                && session.config_options.is_some()
            {
                session.config_options = Some(stored);
            }
            // Enqueue the writes, then publish, under the session lock: a
            // racing selection is then both stored and broadcast after this
            // one, and a worker snapshot replacing either (or a dormant
            // overlay) is broadcast after it.
            if let Some(tx) = self.inner.store_tx.as_ref() {
                let _ = tx.send(StoreWrite::UpdateConfigPreferences {
                    session_id: session_id.to_owned(),
                    preferences: session.config_preferences.clone(),
                });
                if options.is_some()
                    && let Some(stored) = session.config_options.clone()
                {
                    let _ = tx.send(StoreWrite::UpdateConfigOptions {
                        session_id: session_id.to_owned(),
                        options: stored,
                    });
                }
            }
            if let Some(mut options) = options {
                Self::apply_config_option_filter(filter.as_ref(), &session.meta, &mut options);
                self.fanout(Outbound::ConfigOptions {
                    session_id: session_id.to_owned(),
                    options,
                });
            }
        }
        Ok(())
    }

    /// Keep client-set values the agent has not answered yet in an agent
    /// snapshot. Pending values settle together, only when one snapshot
    /// reports every one of them: during rapid preset taps a stale answer can
    /// match one latest value by coincidence while the rest are still queued,
    /// and settling that one alone let the next stale answer flip it back.
    /// Values the agent no longer offers are dropped (unless a model change is
    /// pending, whose old-model snapshots cannot judge the new model's
    /// options), and everything expires so a lost command cannot pin a value
    /// the agent never applied.
    pub(super) fn overlay_config_in_flight(
        &self,
        session_id: &str,
        options: &mut serde_json::Value,
    ) {
        const SETTLE_DEADLINE: std::time::Duration = std::time::Duration::from_secs(30);
        let mut in_flight = self.inner.config_in_flight.lock();
        let Some(pending) = in_flight.get_mut(session_id) else {
            return;
        };
        let find = |options: &serde_json::Value, config_id: &str| {
            options.as_array().and_then(|options| {
                options
                    .iter()
                    .find(|option| {
                        option.get("id").and_then(serde_json::Value::as_str) == Some(config_id)
                    })
                    .cloned()
            })
        };
        let model_pending = pending.iter().any(|(config_id, (value, _))| {
            find(options, config_id).is_some_and(|option| {
                option.get("category").and_then(serde_json::Value::as_str) == Some("model")
                    && config_option_accepts(&option, value)
            })
        });
        pending.retain(|config_id, (value, set_at)| {
            find(options, config_id).is_some_and(|option| {
                set_at.elapsed() <= SETTLE_DEADLINE
                    && (model_pending || config_option_accepts(&option, value))
            })
        });
        let settled = pending.iter().all(|(config_id, (value, _))| {
            find(options, config_id)
                .is_some_and(|option| config_current_value(&option) == Some(value))
        });
        if settled {
            in_flight.remove(session_id);
            return;
        }
        for (config_id, (value, _)) in pending.iter() {
            set_config_option_current_value(options, config_id, value);
        }
    }

    /// Store the latest agent-advertised config options for a session and
    /// fan them out to every client. Called from acp.rs when the upstream
    /// emits a `config_option_update` notification, and from the
    /// `SetConfigOption` reply path (the agent's authoritative response
    /// refreshes the same array).
    pub fn set_config_options(&self, session_id: &str, options: serde_json::Value) {
        let filter = self.inner.config_option_filter.lock().clone();
        let (meta, mut fanout_options, stored_options, corrected_preferences) = {
            let mut sessions = self.inner.sessions.lock();
            let Some(s) = sessions.get_mut(session_id) else {
                return;
            };
            let raw_options = options;
            let mut options = projected_config_options(
                &s.meta.provider,
                s.meta.provider_behavior.as_ref(),
                &s.config_preferences,
                Some(raw_options.clone()),
            )
            .expect("agent config options remain present after projection");
            let corrected = reconcile_config_preferences(Some(&options), &mut s.config_preferences);
            if corrected {
                options = projected_config_options(
                    &s.meta.provider,
                    s.meta.provider_behavior.as_ref(),
                    &s.config_preferences,
                    Some(raw_options),
                )
                .expect("agent config options remain present after projection");
            }
            self.overlay_config_in_flight(session_id, &mut options);
            s.config_options = Some(options.clone());
            s.config_previews.dormant = None;
            // An exited session's report is a replay of a past worker, which
            // may have run an earlier generation than the one now pinned.
            s.config_previews.reported_by = (s.meta.status != Status::Exited).then(|| {
                (
                    s.meta.provider_generation_digest.clone(),
                    s.meta.provider_auth_generation,
                )
            });
            (
                s.meta.clone(),
                options.clone(),
                options,
                corrected.then(|| s.config_preferences.clone()),
            )
        };
        if let Some(tx) = self.inner.store_tx.as_ref() {
            let _ = tx.send(StoreWrite::UpdateConfigOptions {
                session_id: session_id.to_owned(),
                options: stored_options,
            });
            if let Some(preferences) = corrected_preferences {
                let _ = tx.send(StoreWrite::UpdateConfigPreferences {
                    session_id: session_id.to_owned(),
                    preferences,
                });
            }
        }
        Self::apply_config_option_filter(filter.as_ref(), &meta, &mut fanout_options);
        self.fanout(Outbound::ConfigOptions {
            session_id: session_id.to_owned(),
            options: fanout_options,
        });
    }
}

/// Append each addition `{value, name}` to the flat choice list of the option
/// with the same id when no choice has its value. Grouped choice lists are left
/// alone: an ungrouped entry would change how the agent's groups render.
pub(super) fn add_config_choices(
    snapshot: &mut serde_json::Value,
    additions: &std::collections::BTreeMap<String, Vec<serde_json::Value>>,
) -> bool {
    let Some(options) = snapshot.as_array_mut() else {
        return false;
    };
    let mut changed = false;
    for option in options {
        let Some(id) = option.get("id").and_then(serde_json::Value::as_str) else {
            continue;
        };
        let Some(additions) = additions.get(id) else {
            continue;
        };
        let Some(choices) = option
            .get_mut("options")
            .and_then(serde_json::Value::as_array_mut)
        else {
            continue;
        };
        if choices
            .iter()
            .any(|choice| choice.get("options").is_some() || choice.get("value").is_none())
        {
            continue;
        }
        for addition in additions {
            let Some(value) = addition.get("value") else {
                continue;
            };
            if !choices
                .iter()
                .any(|choice| choice.get("value") == Some(value))
            {
                choices.push(addition.clone());
                changed = true;
            }
        }
    }
    changed
}

/// Option previews shown before, or instead of, a current agent snapshot.
#[derive(Default)]
pub(super) struct ConfigPreviews {
    /// Signed defaults/presets before the first ACP snapshot.
    pub(super) initial: Option<serde_json::Value>,
    /// Choices of an exited session's pinned generation that its snapshot,
    /// reported by an earlier generation, lacks; see
    /// `Hub::set_dormant_config_choices`.
    pub(super) dormant: Option<DormantConfigChoices>,
    /// The generation digest and login of the worker that reported the
    /// current snapshot, when this Controller saw it.
    pub(super) reported_by: Option<(String, Option<u64>)>,
}

impl ConfigPreviews {
    fn reported_by_current(&self, meta: &SessionMeta) -> bool {
        self.reported_by.as_ref().is_some_and(|(digest, login)| {
            *digest == meta.provider_generation_digest && *login == meta.provider_auth_generation
        })
    }
}

/// Display-only choices of an exited session's pinned generation.
pub(super) struct DormantConfigChoices {
    generation_digest: String,
    auth_generation: Option<u64>,
    pub(super) choices: std::collections::BTreeMap<String, Vec<serde_json::Value>>,
}

impl DormantConfigChoices {
    /// Only while the session stays exited on the generation and login the
    /// choices were gathered for.
    pub(super) fn applies_to(&self, session: &Session) -> bool {
        session.meta.status == Status::Exited
            && !session.in_flight
            && session.meta.provider_generation_digest == self.generation_digest
            && session.meta.provider_auth_generation == self.auth_generation
    }
}

pub(super) fn set_config_option_current_value(
    options: &mut serde_json::Value,
    config_id: &str,
    value: &serde_json::Value,
) -> bool {
    let Some(options) = options.as_array_mut() else {
        return false;
    };
    let Some(option) = options.iter_mut().find_map(|option| {
        (option.get("id").and_then(serde_json::Value::as_str) == Some(config_id)).then_some(option)
    }) else {
        return false;
    };
    let Some(option) = option.as_object_mut() else {
        return false;
    };
    let key = if option.contains_key("current_value") && !option.contains_key("currentValue") {
        "current_value"
    } else {
        "currentValue"
    };
    option.insert(key.to_owned(), value.clone());
    true
}

fn config_current_value(option: &serde_json::Value) -> Option<&serde_json::Value> {
    option
        .get("currentValue")
        .or_else(|| option.get("current_value"))
}

pub fn config_option_accepts(option: &serde_json::Value, value: &serde_json::Value) -> bool {
    option
        .get("options")
        .is_none_or(|choices| config_value_list_contains(choices, value))
}

fn config_value_list_contains(options: &serde_json::Value, value: &serde_json::Value) -> bool {
    match options {
        serde_json::Value::Array(options) => options
            .iter()
            .any(|option| config_value_list_contains(option, value)),
        serde_json::Value::Object(option) => {
            option.get("value") == Some(value)
                || option
                    .get("options")
                    .is_some_and(|nested| config_value_list_contains(nested, value))
        }
        _ => options == value,
    }
}

/// Reconcile durable selections with the provider's authoritative option
/// snapshot. A selected value may legitimately differ from `currentValue`
/// while the provider is applying it, but a value that disappeared from the
/// advertised choices must never be replayed into a recreated worker.
pub(super) fn reconcile_config_preferences(
    options: Option<&serde_json::Value>,
    preferences: &mut serde_json::Value,
) -> bool {
    let Some(options) = options.and_then(serde_json::Value::as_array) else {
        return false;
    };
    let Some(preferences) = preferences.as_object_mut() else {
        return false;
    };
    let changing_model = options.iter().any(|option| {
        option.get("category").and_then(serde_json::Value::as_str) == Some("model")
            && option
                .get("id")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|id| {
                    preferences.get(id).is_some_and(|selected| {
                        config_current_value(option) != Some(selected)
                            && config_option_accepts(option, selected)
                    })
                })
    });
    let mut changed = false;
    for option in options {
        // A queued model change can still receive snapshots for the prior
        // model. Its reasoning limits cannot retire the next model's preset.
        if changing_model
            && option.get("category").and_then(serde_json::Value::as_str) == Some("thought_level")
        {
            continue;
        }
        let Some(config_id) = option.get("id").and_then(serde_json::Value::as_str) else {
            continue;
        };
        let Some(selected) = preferences.get(config_id).cloned() else {
            continue;
        };
        if config_option_accepts(option, &selected) {
            continue;
        }
        let replacement = config_current_value(option)
            .filter(|value| {
                matches!(
                    value,
                    serde_json::Value::String(_) | serde_json::Value::Bool(_)
                )
            })
            .cloned();
        match replacement {
            Some(replacement) if replacement != selected => {
                preferences.insert(config_id.to_owned(), replacement);
                changed = true;
            }
            Some(_) => {}
            None => {
                preferences.remove(config_id);
                changed = true;
            }
        }
    }
    changed
}
