//! Read-only projection of the live completion watches. An admitted Slot
//! bounds the lifetime of each registration, including its spawned task.
use super::*;
use crate::core::SessionMeta;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::AtomicU64;
use std::time::{SystemTime, UNIX_EPOCH};

type Key = (String, String);

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum WatchState {
    Queued,
    Running,
}

impl WatchState {
    pub(super) fn from_progress(progress: &PromptProgress) -> Self {
        match progress {
            PromptProgress::Running => Self::Running,
            _ => Self::Queued,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Attention {
    Approval,
    Question,
    Offline,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
pub(super) struct Observation {
    pub state: WatchState,
    pub attention: Option<Attention>,
}

#[derive(Clone, Serialize)]
struct WatchReminder {
    kind: Reminder,
    at_ms: u64,
}

#[derive(Clone, Serialize)]
struct Row {
    #[serde(skip)]
    token: u64,
    #[serde(skip)]
    owner: Option<String>,
    sender: String,
    target: String,
    prompt: String,
    kind: String,
    task_id: Option<String>,
    started_at_ms: u64,
    #[serde(flatten)]
    observed: Observation,
    last_reminder: Option<WatchReminder>,
}

#[derive(Default)]
pub(in crate::server) struct Registry {
    entries: parking_lot::Mutex<HashMap<Key, Row>>,
    sequence: AtomicU64,
    pub(super) inline_handoffs: parking_lot::Mutex<HashMap<Key, tokio::sync::oneshot::Sender<()>>>,
}

fn now_ms() -> u64 {
    u64::try_from(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis(),
    )
    .unwrap_or(u64::MAX)
}

impl Registry {
    pub fn has_open_watch_for_target(&self, target: &str) -> bool {
        self.entries.lock().keys().any(|(t, _)| t == target)
    }

    /// Hold the registry fence through the synchronous hibernation admission.
    /// A concurrent watch registration cannot slip between the final check
    /// and command enqueue.
    pub fn without_open_watch_for_target<T>(
        &self,
        target: &str,
        admit: impl FnOnce() -> T,
    ) -> Option<T> {
        let entries = self.entries.lock();
        if entries.keys().any(|(t, _)| t == target) {
            return None;
        }
        Some(admit())
    }

    fn add(
        &self,
        watch: &Watch,
        progress: &PromptProgress,
        task_id: Option<String>,
    ) -> (Key, u64, Option<String>) {
        let token = self.sequence.fetch_add(1, Ordering::Relaxed);
        let key = (watch.record.target.clone(), watch.record.prompt.clone());
        let prior = self.entries.lock().insert(
            key.clone(),
            Row {
                token,
                owner: watch.record.owner.clone(),
                sender: watch.record.sender.clone(),
                target: watch.record.target.clone(),
                prompt: watch.record.prompt.clone(),
                kind: watch.record.kind.clone(),
                task_id,
                started_at_ms: u64::try_from(watch.record.started_at_ms).unwrap_or_default(),
                observed: Observation {
                    state: WatchState::from_progress(progress),
                    attention: None,
                },
                last_reminder: None,
            },
        );
        (key, token, prior.map(|row| row.sender))
    }

    fn update(
        &self,
        key: &Key,
        token: u64,
        observed: Observation,
        reminder: Option<Reminder>,
    ) -> bool {
        let mut entries = self.entries.lock();
        let Some(row) = entries.get_mut(key).filter(|row| row.token == token) else {
            return false;
        };
        if row.observed == observed && reminder.is_none() {
            return false;
        }
        row.observed = observed;
        if let Some(kind) = reminder {
            row.last_reminder = Some(WatchReminder {
                kind,
                at_ms: now_ms(),
            });
        }
        true
    }

    fn remove(&self, key: &Key, token: u64) -> bool {
        let mut entries = self.entries.lock();
        if entries.get(key).is_some_and(|row| row.token == token) {
            entries.remove(key);
            return true;
        }
        false
    }

    fn publish(&self, hub: &Hub, sender: &str) {
        let entries = self.entries.lock();
        let owner = hub
            .session_info(sender)
            .and_then(|info| info.meta.owner_user_id);
        let summary = awaiting(
            entries
                .values()
                .filter(|row| row.sender == sender && row.owner == owner),
        );
        hub.set_peer_awaiting(sender, summary);
        hub.broadcast_peer_watches_updated(sender);
    }

    fn snapshot(&self, sender: &str, owner: Option<&str>) -> Vec<Row> {
        let mut rows: Vec<_> = self
            .entries
            .lock()
            .values()
            .filter(|row| row.sender == sender && row.owner.as_deref() == owner)
            .cloned()
            .collect();
        rows.sort_unstable_by_key(|row| row.token);
        rows
    }
}

fn awaiting<'a>(rows: impl Iterator<Item = &'a Row>) -> Option<cowboy::model::SessionAwaiting> {
    let mut summary = cowboy::model::SessionAwaiting {
        delegations: 0,
        oldest_started_at_ms: u64::MAX,
        needs_owner: false,
    };
    for row in rows {
        summary.delegations += 1;
        summary.oldest_started_at_ms = summary.oldest_started_at_ms.min(row.started_at_ms);
        summary.needs_owner |= row.observed.attention.is_some();
    }
    (summary.delegations > 0).then_some(summary)
}

pub(super) struct Registration {
    state: Arc<AppState>,
    _slot: Slot,
    sender: String,
    key: Key,
    token: u64,
}

impl Registration {
    pub(super) fn new(state: Arc<AppState>, slot: Slot, watch: &Watch) -> Self {
        let progress = state
            .hub
            .prompt_progress(&watch.record.target, &watch.record.prompt);
        let sender = watch.record.sender.clone();
        let task_id = state
            .hub
            .setting(&format!(
                "{}{}",
                crate::core::settings_keys::DELEGATION_TASK_PREFIX,
                watch.record.target
            ))
            .and_then(|setting| setting["task_id"].as_str().map(str::to_owned));
        let (key, token, previous_sender) = state.peer_watches.add(watch, &progress, task_id);
        state.peer_watches.publish(&state.hub, &sender);
        if let Some(previous) = previous_sender.filter(|previous| *previous != sender) {
            state.peer_watches.publish(&state.hub, &previous);
        }
        Self {
            state,
            _slot: slot,
            sender,
            key,
            token,
        }
    }

    pub(super) fn observe(&self, observed: Observation, reminder: Option<Reminder>) {
        if self
            .state
            .peer_watches
            .update(&self.key, self.token, observed, reminder)
        {
            self.state
                .peer_watches
                .publish(&self.state.hub, &self.sender);
        }
    }
}

impl Registration {
    pub(super) fn hide(&self) {
        if self.state.peer_watches.remove(&self.key, self.token) {
            self.state
                .peer_watches
                .publish(&self.state.hub, &self.sender);
        }
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        self.hide();
    }
}

fn read_snapshot(
    registry: &Registry,
    hub: &Hub,
    principal: &ProductPrincipal,
    sender: &str,
    preset_for: impl Fn(&SessionMeta) -> Option<String>,
) -> Response {
    let Some(info) = hub
        .session_info(sender)
        .filter(|info| principal_can_see_session_meta(principal, &info.meta))
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let owner = info.meta.owner_user_id;
    let watches: Vec<_> = registry
        .snapshot(sender, owner.as_deref())
        .into_iter()
        .filter_map(|row| {
            let target = hub.session_info(&row.target)?.meta;
            if target.owner_user_id != owner || !principal_can_see_session_meta(principal, &target)
            {
                return None;
            }
            Some(WatchView {
                row,
                preset: preset_for(&target),
            })
        })
        .collect();
    (
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({ "watches": watches })),
    )
        .into_response()
}

#[derive(Serialize)]
struct WatchView {
    #[serde(flatten)]
    row: Row,
    preset: Option<String>,
}

fn preset_for(state: &AppState, target: &SessionMeta) -> Option<String> {
    let package = state.provider_catalog.package(
        &target.provider,
        &target.provider_version,
        &target.provider_generation_digest,
    )?;
    package
        .manifest
        .configuration
        .presets
        .iter()
        .find(|preset| {
            !preset.values.is_empty()
                && preset.values.iter().all(|(id, expected)| {
                    state
                        .hub
                        .current_config_value(&target.id, id)
                        .as_ref()
                        .and_then(Value::as_str)
                        == Some(expected.as_str())
                })
        })
        .map(|preset| preset.name.clone())
}

pub(super) async fn read(
    State(state): State<Arc<AppState>>,
    Extension(authenticated): Extension<AuthenticatedProductRequest>,
    Path(sender): Path<String>,
) -> Response {
    read_snapshot(
        &state.peer_watches,
        &state.hub,
        &authenticated.principal,
        &sender,
        |target| preset_for(&state, target),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::admin::AdminRole;
    use crate::core::{SessionOrigin, SessionRegistration};
    use crate::execution_environment::ExecutionBinding;

    fn watch(sender: &str, target: &str, owner: &str) -> Watch {
        Watch::new(
            sender.into(),
            Some(owner.into()),
            target.into(),
            "prompt:1".into(),
            false,
        )
    }

    #[test]
    fn peer_watch_registry_tracks_changes_and_removes_only_its_own_entry() {
        let registry = Registry::default();
        let watch = watch("sender", "target", "owner");
        assert!(!registry.has_open_watch_for_target("target"));
        let (key, token, _) = registry.add(&watch, &PromptProgress::Queued, None);
        assert!(registry.has_open_watch_for_target("target"));
        assert!(!registry.has_open_watch_for_target("sender"));
        assert_eq!(registry.without_open_watch_for_target("target", || 1), None);
        let snapshot = registry.snapshot("sender", Some("owner"));
        assert_eq!(snapshot.len(), 1);
        let queued = snapshot[0].observed;
        assert!(queued.state == WatchState::Queued);
        assert!(!registry.update(&key, token, queued, None));
        assert!(registry.snapshot("other", Some("owner")).is_empty());
        assert!(registry.snapshot("sender", Some("new-owner")).is_empty());

        let running = Observation {
            state: WatchState::Running,
            attention: Some(Attention::Question),
        };
        assert!(registry.update(&key, token, running, Some(Reminder::Question)));
        let row = &registry.snapshot("sender", Some("owner"))[0];
        assert!(row.observed == running);
        let reminder = row.last_reminder.as_ref().unwrap();
        assert_eq!(reminder.kind, Reminder::Question);
        assert!(reminder.at_ms >= row.started_at_ms);
        let answered = Observation {
            attention: None,
            ..running
        };
        assert!(registry.update(&key, token, answered, None));
        assert!(
            registry.snapshot("sender", Some("owner"))[0]
                .last_reminder
                .is_some()
        );

        let (_, replacement, _) = registry.add(&watch, &PromptProgress::Running, None);
        assert!(!registry.remove(&key, token));
        assert!(!registry.update(&key, token, queued, None));
        assert!(registry.remove(&key, replacement));
        assert!(registry.snapshot("sender", Some("owner")).is_empty());
        assert!(!registry.has_open_watch_for_target("target"));
        assert_eq!(
            registry.without_open_watch_for_target("target", || 1),
            Some(1)
        );
    }

    #[test]
    fn peer_watch_awaiting_projection_recovers_and_clears_with_registry_entries() {
        let hub = Hub::new();
        create(&hub, "sender", "owner", None);
        create(&hub, "first", "owner", None);
        create(&hub, "second", "owner", None);
        let first = watch("sender", "first", "owner");
        let second = watch("sender", "second", "owner");
        let registry = Registry::default();
        let current = || hub.session_info("sender").unwrap().meta.awaiting;
        assert!(current().is_none());
        let (first_key, first_token, _) =
            registry.add(&first, &PromptProgress::Running, Some("task-1".into()));
        let (second_key, second_token, _) = registry.add(&second, &PromptProgress::Queued, None);
        registry.publish(&hub, "sender");
        assert_eq!(current().unwrap().delegations, 2);
        assert_eq!(
            current().unwrap().oldest_started_at_ms,
            first.record.started_at_ms.min(second.record.started_at_ms) as u64
        );
        assert!(!current().unwrap().needs_owner);
        registry.update(
            &second_key,
            second_token,
            Observation {
                state: WatchState::Queued,
                attention: Some(Attention::Offline),
            },
            None,
        );
        registry.publish(&hub, "sender");
        assert!(current().unwrap().needs_owner);
        registry.remove(&second_key, second_token);
        registry.publish(&hub, "sender");
        assert_eq!(current().unwrap().delegations, 1);
        assert!(!current().unwrap().needs_owner);
        registry.remove(&first_key, first_token);
        registry.publish(&hub, "sender");
        assert!(current().is_none());
    }

    fn create(hub: &Hub, id: &str, owner: &str, execution_binding: Option<ExecutionBinding>) {
        hub.create_session(SessionRegistration {
            id: id.into(),
            provider: "codex".into(),
            provider_version: String::new(),
            provider_generation_digest: String::new(),
            provider_account_id: Default::default(),
            provider_auth_generation: None,
            provider_behavior: None,
            machine_id: "hawk".into(),
            workspace_id: None,
            workspace_name: None,
            workspace_source_path: None,
            execution_binding,
            cwd: "/tmp".into(),
            title: String::new(),
            origin: SessionOrigin::Web,
            system: false,
            owner_user_id: Some(owner.into()),
            owner_username: None,
        });
    }

    fn automation_binding(id: &str) -> ExecutionBinding {
        let digest = format!("sha256:{}", "a".repeat(64));
        let binding = ExecutionBinding::from_record(json!({
            "schema": 1, "phase": "automation_run", "automation_id": "auto-1",
            "run_id": "run-1", "revision_id": "rev-1", "session_id": id,
            "execution_machine_id": "hawk", "runtime_machine_id": "hawk",
            "workspace_incarnation_id": "inc-1", "cwd": "/tmp", "profile": "read_only_v1",
            "provider_generation_digest": digest, "target_executor_digest": digest
        }));
        assert!(binding.automation_run().is_some());
        binding
    }

    #[tokio::test]
    async fn peer_watch_read_authorizes_sender_and_each_target() {
        let registry = Registry::default();
        let hub = Hub::new();
        create(&hub, "planner", "alice", None);
        create(&hub, "executor", "alice", None);
        create(&hub, "other", "bob", None);
        create(
            &hub,
            "automation",
            "alice",
            Some(automation_binding("automation")),
        );
        for target in ["executor", "automation", "other", "gone"] {
            registry.add(
                &watch("planner", target, "alice"),
                &PromptProgress::Queued,
                None,
            );
        }
        let principal = |id: &str, role| ProductPrincipal {
            user_id: id.into(),
            username: id.into(),
            role,
        };
        let reader = principal("bob", AdminRole::Viewer);
        let owner = principal("bob", AdminRole::Owner);
        let read = |principal| read_snapshot(&registry, &hub, principal, "planner", |_| None);
        assert_eq!(read(&reader).status(), StatusCode::NOT_FOUND);
        let response = read(&owner);
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let body = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&body).unwrap();
        let watches = body["watches"].as_array().unwrap();
        assert_eq!(watches.len(), 1);
        assert_eq!(watches[0]["target"], "executor");
        assert_eq!(watches[0]["state"], "queued");

        use crate::server::client_ws::{fanout_sends_shared_frame, project_outbound};
        let update = |id: &str| crate::core::Outbound::PeerWatchesUpdated {
            session_id: id.into(),
        };
        assert!(!fanout_sends_shared_frame(&owner, &update("automation")));
        assert!(
            project_outbound(&hub, &owner, &Default::default(), update("automation")).is_none()
        );
        assert!(project_outbound(&hub, &reader, &Default::default(), update("planner")).is_none());
        assert!(project_outbound(&hub, &owner, &Default::default(), update("planner")).is_some());
    }
}
