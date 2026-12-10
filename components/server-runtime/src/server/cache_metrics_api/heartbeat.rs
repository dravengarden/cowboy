//! Owner-scoped report and telemetry-only turn/notice handoff hooks.
use super::*;
use crate::store::cache_events::{
    Binding, CacheEvent, Capture, DAY_MS, Delegation, REPORT_LIMIT, RETENTION_MS, enqueue,
};
use std::collections::{BTreeMap, BTreeSet};

fn binding(hub: &Hub, session: &str) -> Option<Binding> {
    Binding::from_meta(hub.session_info(session)?.meta)
}

pub(in crate::server) fn dispatch(state: &AppState, session: &str, cmid: Option<&String>) {
    if let Some(binding) = binding(&state.hub, session) {
        enqueue(Capture::Dispatch {
            binding,
            cmid: cmid.cloned(),
        });
    }
}

fn peer_notice(
    hub: &Hub,
    watch: &crate::store::agent_api_operations::peer_watches::PeerWatch,
    cmid: &str,
    delegated: Delegation,
) {
    if let Some(binding) = binding(hub, &watch.sender)
        && watch.owner.as_deref() == Some(&binding.owner)
    {
        enqueue(Capture::Handoff {
            binding,
            cmid: cmid.to_owned(),
            delegated,
        });
    }
}

pub(in crate::server) fn completed(
    state: &AppState,
    watch: &crate::store::agent_api_operations::peer_watches::PeerWatch,
    cmid: &str,
) {
    peer_notice(&state.hub, watch, cmid, Delegation::Settled);
}

pub(in crate::server) fn reminder(
    state: &AppState,
    watch: &crate::store::agent_api_operations::peer_watches::PeerWatch,
    cmid: &str,
) {
    let delegated = if state
        .hub
        .session_info(&watch.target)
        .is_some_and(|info| !info.meta.attention.is_empty())
    {
        Delegation::Blocked
    } else {
        Delegation::Unknown
    };
    peer_notice(&state.hub, watch, cmid, delegated);
}

pub(in crate::server) fn call_notice(hub: &Hub, parent: &str, cmid: &str) {
    if let Some(binding) = binding(hub, parent) {
        enqueue(Capture::Handoff {
            binding,
            cmid: cmid.to_owned(),
            delegated: Delegation::Settled,
        });
    }
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HeartbeatQuery {
    days: Option<i64>,
}

pub async fn report(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<AuthenticatedProductRequest>,
    Query(query): Query<HeartbeatQuery>,
) -> Response {
    let days = query.days.unwrap_or(7);
    if !(1..=RETENTION_MS / DAY_MS).contains(&days) {
        return (StatusCode::BAD_REQUEST, "days must be between 1 and 30").into_response();
    }
    let Some(store) = &state.store else {
        return (StatusCode::SERVICE_UNAVAILABLE, "store unavailable").into_response();
    };
    let to = chrono::Utc::now().timestamp_millis();
    let from = to.saturating_sub(days * DAY_MS);
    match store
        .heartbeat_events(&auth.principal.user_id, None, from, to)
        .await
    {
        Ok(events) => no_store_json(summarize(events, from, to)),
        Err(error) => {
            tracing::warn!(%error, "reading planner cache report failed");
            (StatusCode::INTERNAL_SERVER_ERROR, "storage error").into_response()
        }
    }
}

pub(super) async fn session_report(
    store: &Store,
    owner: Option<&str>,
    session: &str,
) -> Option<serde_json::Value> {
    let owner = owner?;
    let to = chrono::Utc::now().timestamp_millis();
    let from = to.saturating_sub(7 * DAY_MS);
    match store.heartbeat_events(owner, Some(session), from, to).await {
        Ok(events) => Some(summarize(events, from, to)),
        Err(error) => {
            tracing::warn!(%error, %session, "reading session planner cache report failed");
            None
        }
    }
}

#[derive(Default, Serialize)]
struct Samples {
    requests: u32,
    auxiliary_requests: u32,
    other_requests: u32,
    aggregate_turns: u32,
    warm: u32,
    cold: u32,
    ambiguous: u32,
    beyond_ttl: u32,
    cold_beyond_ttl: u32,
    ambiguous_beyond_ttl: u32,
    written_5m_tokens: u64,
    written_1h_tokens: u64,
    shadow_estimated: u32,
    shadow_unknown: u32,
    shadow_net_input_equivalent: Option<f64>,
    longest_warm_gap_ms: Option<i64>,
    shortest_cold_gap_ms: Option<i64>,
    retention_ms_observed: BTreeSet<i64>,
    invalidations: BTreeMap<String, u32>,
}

impl Samples {
    fn observe(&mut self, event: &CacheEvent, data: &serde_json::Value) {
        match event.kind.as_str() {
            "request_observed" if event.event_id.starts_with("turn:") => self.aggregate_turns += 1,
            "request_observed" if event.event_id.starts_with("aux:") => {
                self.auxiliary_requests += 1
            }
            "request_observed" if event.event_id.starts_with("other:") => self.other_requests += 1,
            "request_observed" if event.event_id.starts_with("attempt:") => {
                self.requests += 1;
                self.written_5m_tokens = self
                    .written_5m_tokens
                    .saturating_add(data["write_5m"].as_u64().unwrap_or(0));
                self.written_1h_tokens = self
                    .written_1h_tokens
                    .saturating_add(data["write_1h"].as_u64().unwrap_or(0));
                if let Some(ttl) =
                    serde_json::from_value::<crate::store::cache_events::Attempt>(data.clone())
                        .ok()
                        .and_then(|attempt| attempt.retention_ms())
                {
                    self.retention_ms_observed.insert(ttl);
                }
            }
            "wake_classified" => {
                match data["class"].as_str() {
                    Some("warm") => self.warm += 1,
                    Some("cold") => self.cold += 1,
                    _ => self.ambiguous += 1,
                }
                if let Some((gap, ttl)) = data["gap_ms"].as_i64().zip(data["retention_ms"].as_i64())
                    && gap > ttl
                {
                    self.beyond_ttl += 1;
                    self.cold_beyond_ttl += u32::from(data["class"] == "cold");
                    self.ambiguous_beyond_ttl += u32::from(data["class"] == "ambiguous");
                }
                if let Some(causes) = data["invalidations"].as_array() {
                    for cause in causes.iter().filter_map(serde_json::Value::as_str) {
                        *self.invalidations.entry(cause.to_owned()).or_default() += 1;
                    }
                }
            }
            "shadow_chain" => {
                if let Some(net) = data["est_saving"].as_f64() {
                    self.shadow_estimated += 1;
                    *self.shadow_net_input_equivalent.get_or_insert(0.0) += net;
                } else {
                    self.shadow_unknown += 1;
                }
            }
            "ttl_observation" => {
                if let Some(gap) = data["gap_ms"].as_i64() {
                    match data["class"].as_str() {
                        Some("warm") => {
                            self.longest_warm_gap_ms = self.longest_warm_gap_ms.max(Some(gap))
                        }
                        Some("cold") => {
                            self.shortest_cold_gap_ms =
                                Some(self.shortest_cold_gap_ms.map_or(gap, |old| old.min(gap)))
                        }
                        _ => {}
                    }
                }
                if let Some(ttl) = data["retention_ms"].as_i64() {
                    self.retention_ms_observed.insert(ttl);
                }
            }
            _ => {}
        }
    }

    fn summary(&self) -> serde_json::Value {
        let count = self.warm + self.cold;
        let rate = (count > 0).then(|| f64::from(self.cold) / f64::from(count));
        let mut result = serde_json::to_value(self).expect("cache samples serialize");
        result["classified_cold_wake_rate"] = serde_json::json!(rate);
        result["cold_wake_rate"] = serde_json::json!((self.beyond_ttl > 0).then(|| f64::from(
            self.cold_beyond_ttl
        ) / f64::from(
            self.beyond_ttl
        )));
        let nominal = (self.retention_ms_observed.len() == 1)
            .then(|| self.retention_ms_observed.first().copied())
            .flatten();
        result["effective_ttl_ms"] = serde_json::json!(
            nominal.map(|ttl| self.shortest_cold_gap_ms.map_or(ttl, |gap| ttl.min(gap)))
        );
        result
    }
}

fn summarize(events: Vec<CacheEvent>, from: i64, to: i64) -> serde_json::Value {
    const MAX_GROUPS: usize = 64;
    let sample_limit = usize::try_from(REPORT_LIMIT).expect("positive report limit");
    let truncated = events.len() > sample_limit;
    let mut totals = Samples::default();
    let mut groups = BTreeMap::<_, Samples>::new();
    for event in events.iter().take(sample_limit) {
        let Ok(data) = serde_json::from_str::<serde_json::Value>(&event.payload) else {
            continue;
        };
        totals.observe(event, &data);
        let route = data["route"].as_str().map(str::to_owned);
        let key = (&event.provider, &event.account_id, route);
        groups.entry(key).or_default().observe(event, &data);
    }
    let groups_truncated = groups.len() > MAX_GROUPS;
    let groups: Vec<_> = groups.into_iter().take(MAX_GROUPS).map(|((provider, account, route), samples)| {
        serde_json::json!({"provider":provider,"account":account,"route":route,"samples":samples.summary()})
    }).collect();
    serde_json::json!({"from_ms":from,"to_ms":to,"shadow":true,"sample_limit":sample_limit,
        "truncated":truncated,"groups_truncated":groups_truncated,"totals":totals.summary(),"accounts":groups})
}

pub(in crate::server) fn peer_progress(
    state: &AppState,
    watch: &crate::store::agent_api_operations::peer_watches::PeerWatch,
    progress: &crate::core::PromptProgress,
) {
    let at_ms = chrono::Utc::now().timestamp_millis();
    // The live watcher polls every two seconds. Sample near a 30-second
    // boundary, with no extra task or store traffic on the watch path.
    if at_ms.rem_euclid(30_000) >= 2_500 {
        return;
    }
    let hub = &state.hub;
    let Some(binding) = binding(hub, &watch.sender) else {
        return;
    };
    if watch.owner.as_deref() != Some(&binding.owner) {
        return;
    }
    let delegated = target_progress(
        hub,
        &watch.target,
        matches!(progress, crate::core::PromptProgress::Queued),
    );
    enqueue(Capture::Progress {
        binding,
        at_ms,
        delegated,
    });
}

pub(in crate::server) fn sample_calls(
    hub: Hub,
    store: Store,
    mut shutdown: tokio::sync::watch::Receiver<bool>,
) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(30));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _ = shutdown.wait_for(|stopping| *stopping) => return,
                _ = tick.tick() => {}
            }
            if let Err(error) = observe_calls(&hub, &store).await {
                tracing::warn!(%error, "planner cache call observation failed");
            }
        }
    });
}

async fn observe_calls(hub: &Hub, store: &Store) -> anyhow::Result<()> {
    use crate::managed_calls::lifecycle::State as CallState;
    let at_ms = chrono::Utc::now().timestamp_millis();
    for call in store.active_managed_calls().await? {
        if !call
            .labels
            .get(crate::managed_calls::review::NOTIFY)
            .is_some_and(|value| value == "parent")
        {
            continue;
        }
        let Some(binding) = binding(hub, &call.placement.parent_session_id) else {
            continue;
        };
        let delegated = match call.state {
            CallState::Queued | CallState::Starting => Delegation::Progressing,
            CallState::WaitingInput => Delegation::Blocked,
            CallState::Running => target_progress(hub, &call.child_session_id, false),
            _ => Delegation::Unknown,
        };
        enqueue(Capture::Progress {
            binding,
            at_ms,
            delegated,
        });
    }
    Ok(())
}

fn target_progress(hub: &Hub, target: &str, queued: bool) -> Delegation {
    let Some(info) = hub.session_info(target) else {
        return Delegation::Unknown;
    };
    let meta = info.meta;
    if meta.paused || !meta.attention.is_empty() || meta.resource_wait.is_some() {
        Delegation::Blocked
    } else if (queued
        && matches!(
            meta.status,
            Status::Running | Status::Starting | Status::Busy
        ))
        || (meta.status == Status::Busy
            && hub
                .session_last_activity(target)
                .is_some_and(|last| last.elapsed() < std::time::Duration::from_mins(2)))
    {
        Delegation::Progressing
    } else {
        Delegation::Unknown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heartbeat_report_separates_request_roles_and_parent_write_totals() {
        let event = |id: &str, short: u64, long: u64| CacheEvent {
            agent_no: 1,
            session_id: "sess-1".into(),
            event_id: id.into(),
            owner_user_id: "owner".into(),
            provider: "claude-code".into(),
            account_id: "account".into(),
            native_session_id: Some("native".into()),
            turn_id: Some("turn".into()),
            at_ms: 1,
            kind: "request_observed".into(),
            payload: serde_json::json!({"route": "messages", "write_5m": short, "write_1h": long})
                .to_string(),
        };
        let report = summarize(
            vec![
                event("attempt:one", 10, 20),
                event("attempt:two", 30, 40),
                event("aux:one", 100, 200),
                event("other:one", 300, 400),
                event("turn:one", 500, 600),
                event("unrecognized:one", 700, 800),
            ],
            0,
            2,
        );

        for samples in [&report["totals"], &report["accounts"][0]["samples"]] {
            assert_eq!(samples["requests"], 2);
            assert_eq!(samples["auxiliary_requests"], 1);
            assert_eq!(samples["other_requests"], 1);
            assert_eq!(samples["aggregate_turns"], 1);
            assert_eq!(samples["written_5m_tokens"], 40);
            assert_eq!(samples["written_1h_tokens"], 60);
        }
    }
}
