//! Presentation-only parent and detach state for the ordinary Sessions sidebar.
//! The persisted delegation contracts, creator grants and fork ancestry remain
//! the authorities for their own (non-presentation) operations.

use super::{Hub, Session, SessionMeta, SessionOrigin, settings_keys};
use crate::model::SessionParentRelation;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(PartialEq, Eq)]
struct ParentProjection {
    parent: Option<String>,
    relation: Option<SessionParentRelation>,
    task: Option<String>,
    detached: bool,
}

impl ParentProjection {
    fn from_settings(id: &str, settings: &HashMap<String, Value>) -> Self {
        let setting = |prefix| settings.get(&format!("{prefix}{id}"));
        let text = |value: &Value| value.as_str().filter(|s| !s.is_empty()).map(str::to_owned);
        let delegation = setting(settings_keys::DELEGATION_TASK_PREFIX);
        let (parent, relation, task) =
            if let Some(parent) = delegation.and_then(|value| text(&value["planner"])) {
                (
                    Some(parent),
                    Some(SessionParentRelation::Delegation),
                    delegation.and_then(|value| text(&value["task_id"])),
                )
            } else {
                let parent = setting(settings_keys::SESSION_CREATED_BY_PREFIX)
                    .and_then(text)
                    .or_else(|| setting(settings_keys::SESSION_SPAWNED_FROM_PREFIX).and_then(text));
                let relation = parent.as_ref().map(|_| SessionParentRelation::Spawned);
                (parent, relation, None)
            };
        Self {
            parent,
            relation,
            task,
            detached: setting(settings_keys::SESSION_SIDEBAR_DETACHED_PREFIX)
                .and_then(Value::as_bool)
                .unwrap_or(false),
        }
    }

    fn differs_from(&self, meta: &SessionMeta) -> bool {
        self.parent != meta.parent_session_id
            || self.relation != meta.parent_relation
            || self.task != meta.delegation_task_id
            || self.detached != meta.sidebar_detached
    }

    fn apply(self, meta: &mut SessionMeta) {
        meta.parent_session_id = self.parent;
        meta.parent_relation = self.relation;
        meta.delegation_task_id = self.task;
        meta.sidebar_detached = self.detached;
    }
}

fn sidebar_parent(meta: &SessionMeta) -> Option<&str> {
    meta.parent_session_id
        .as_deref()
        .or(meta.forked_from.as_deref())
}

fn eligible(meta: &SessionMeta) -> bool {
    !meta.closing
        && meta.trashed_at_ms.is_none()
        && !meta.sidebar_detached
        && !meta.is_orchestrated_child()
        && meta
            .execution_binding
            .as_ref()
            .is_none_or(|binding| binding.managed().is_none() && binding.automation_run().is_none())
        // Trigger runs belong to the separate Triggers tree, including legacy
        // external-intake rows without a structured trigger projection.
        && (meta.system
            || (meta.trigger.is_none()
                && !(meta.origin == SessionOrigin::Api && meta.title.starts_with("[External Intake:"))))
}

/// The top-most surviving eligible ancestor. A missing, detached, hidden or
/// differently owned ancestor ends the walk; corrupt cycles never fold.
fn root_parent<'a>(
    sessions: &'a HashMap<String, Session>,
    child: &'a SessionMeta,
    visible: &impl Fn(&SessionMeta) -> bool,
) -> Option<&'a SessionMeta> {
    if !eligible(child) || !visible(child) {
        return None;
    }
    let mut parent_id = sidebar_parent(child)?;
    let mut seen = HashSet::from([child.id.as_str()]);
    let mut root = None;
    while let Some(parent) = sessions.get(parent_id).map(|session| &session.meta) {
        if parent.owner_user_id != child.owner_user_id || !eligible(parent) || !visible(parent) {
            break;
        }
        if !seen.insert(parent.id.as_str()) {
            return None;
        }
        root = Some(parent);
        let Some(next) = sidebar_parent(parent) else {
            break;
        };
        parent_id = next;
    }
    root
}

/// Changing this edge can also split or join the subtrees immediately below
/// it. Invalidate their old/new roots as well as this row's own old/new root.
fn projection_roots(sessions: &HashMap<String, Session>, changed: &str) -> HashSet<String> {
    let Some(meta) = sessions.get(changed).map(|session| &session.meta) else {
        return HashSet::new();
    };
    let mut roots: HashSet<_> = root_parent(sessions, meta, &|_| true)
        .map(|parent| parent.id.clone())
        .into_iter()
        .collect();
    for child in sessions.values().map(|session| &session.meta) {
        if eligible(child)
            && child.owner_user_id == meta.owner_user_id
            && sidebar_parent(child) == Some(changed)
        {
            roots.insert(
                root_parent(sessions, child, &|_| true)
                    .unwrap_or(child)
                    .id
                    .clone(),
            );
        }
    }
    roots
}

impl Hub {
    /// Hydrate a row before startup publishes it, using the already loaded
    /// settings. Neither the sessions table nor lineage storage needs a change.
    pub fn hydrate_session_sidebar_meta(&self, meta: &mut SessionMeta) {
        ParentProjection::from_settings(&meta.id, &self.inner.settings.lock()).apply(meta);
    }

    /// Once an Agent API creation records its creator/delegation, project that
    /// relationship onto the live row and wake the relevant input readers.
    pub fn refresh_session_sidebar_meta(&self, id: &str) {
        let mut sessions = self.inner.sessions.lock();
        let Some(session) = sessions.get(id) else {
            return;
        };
        let projection = ParentProjection::from_settings(id, &self.inner.settings.lock());
        if !projection.differs_from(&session.meta) {
            return;
        }
        let before = projection_roots(&sessions, id);
        let session = sessions.get_mut(id).expect("locked session");
        projection.apply(&mut session.meta);
        self.checkpoint_startup_history(session);
        self.publish_sidebar_projection(&sessions, id, before);
    }

    /// Adopt a detach value after the HTTP writer has persisted it. Do not
    /// enqueue a duplicate setting write: the ordered HTTP writer owns this key.
    /// A concurrently removed session cannot acquire a new live setting.
    pub fn project_sidebar_detached(&self, id: &str, detached: bool) -> bool {
        let mut sessions = self.inner.sessions.lock();
        let Some(session) = sessions.get(id) else {
            return false;
        };
        self.inner.settings.lock().insert(
            format!("{}{id}", settings_keys::SESSION_SIDEBAR_DETACHED_PREFIX),
            Value::Bool(detached),
        );
        if session.meta.sidebar_detached != detached {
            let before = projection_roots(&sessions, id);
            sessions
                .get_mut(id)
                .expect("locked session")
                .meta
                .sidebar_detached = detached;
            self.publish_sidebar_projection(&sessions, id, before);
        }
        true
    }

    fn publish_sidebar_projection(
        &self,
        sessions: &HashMap<String, Session>,
        id: &str,
        mut before: HashSet<String>,
    ) {
        self.broadcast_session_locked(sessions, id);
        before.extend(projection_roots(sessions, id));
        for root in before {
            self.broadcast_peer_watches_updated(&root);
        }
    }

    /// Metadata of every ordinary child folded under this root, in list order.
    /// The visibility predicate also applies to every link of the parent walk.
    #[must_use]
    pub fn sidebar_children(
        &self,
        root: &str,
        visible: impl Fn(&SessionMeta) -> bool,
    ) -> Vec<SessionMeta> {
        let sessions = self.inner.sessions.lock();
        let Some(parent) = sessions.get(root).map(|session| &session.meta) else {
            return Vec::new();
        };
        if !eligible(parent) || !visible(parent) {
            return Vec::new();
        }
        let folders = self.inner.folders.lock();
        let actor = crate::session_folders::FolderActor {
            user_id: parent.owner_user_id.clone(),
            sees_all: false,
        };
        let folder = |meta: &SessionMeta| {
            folders.display_folder(
                &actor,
                &meta.id,
                super::session_continuation::sidebar_project(meta),
            )
        };
        let parent_folder = folder(parent);
        self.inner
            .order
            .lock()
            .iter()
            .filter_map(|id| sessions.get(id).map(|session| &session.meta))
            .filter(|child| {
                child.owner_user_id == parent.owner_user_id
                    && root_parent(&sessions, child, &visible)
                        .is_some_and(|ancestor| ancestor.id == root)
                    && folder(child) == parent_folder
            })
            .map(|meta| {
                let mut meta = meta.clone();
                meta.startup_failed = sessions[&meta.id].startup_failed();
                meta
            })
            .collect()
    }

    /// An input projection changed. This only invalidates the root's UI read;
    /// it never submits a prompt, grants approval or wakes an agent process.
    pub(super) fn broadcast_sidebar_parent_inputs(&self, child: &str) {
        let sessions = self.inner.sessions.lock();
        if let Some(parent) = sessions
            .get(child)
            .and_then(|session| root_parent(&sessions, &session.meta, &|_| true))
        {
            self.broadcast_peer_watches_updated(&parent.id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{Event, FanoutFrame, Outbound};
    use serde_json::json;
    use std::sync::Arc;
    use tokio::sync::broadcast;

    fn meta(id: &str, owner: &str) -> SessionMeta {
        serde_json::from_value(json!({
            "id": id, "owner_user_id": owner, "title": id, "cwd": "/tmp",
            "provider": "codex", "status": "busy", "origin": "web"
        }))
        .unwrap()
    }

    fn add(hub: &Hub, id: &str, owner: &str, parent: Option<&str>) {
        let mut child = meta(id, owner);
        child.parent_session_id = parent.map(str::to_owned);
        child.parent_relation = parent.map(|_| SessionParentRelation::Spawned);
        assert!(hub.project_persisted_session(child));
    }

    fn children(hub: &Hub, root: &str) -> Vec<String> {
        hub.sidebar_children(root, |meta| meta.owner_user_id.as_deref() == Some("owner"))
            .into_iter()
            .map(|meta| meta.id)
            .collect()
    }

    fn updates(rx: &mut broadcast::Receiver<Arc<FanoutFrame>>) -> Vec<String> {
        std::iter::from_fn(|| rx.try_recv().ok())
            .filter_map(|frame| match frame.outbound() {
                Outbound::PeerWatchesUpdated { session_id } => Some(session_id.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn session_parent_settings_priority_and_live_projection() {
        let hub = Hub::new();
        for id in ["planner", "creator", "spawner", "child"] {
            add(&hub, id, "owner", None);
        }
        hub.set_forked_from("child", Some("fork-source".into()));
        let entries = [
            (settings_keys::SESSION_SPAWNED_FROM_PREFIX, json!("spawner")),
            (settings_keys::SESSION_CREATED_BY_PREFIX, json!("creator")),
            (
                settings_keys::DELEGATION_TASK_PREFIX,
                json!({"planner":"planner", "task_id":"t1"}),
            ),
        ];
        for (prefix, value) in &entries {
            hub.set_setting(format!("{prefix}child"), value.clone());
            hub.refresh_session_sidebar_meta("child");
            let current = hub.session_info("child").unwrap().meta;
            if *prefix == settings_keys::DELEGATION_TASK_PREFIX {
                assert_eq!(current.parent_session_id.as_deref(), Some("planner"));
                assert_eq!(
                    current.parent_relation,
                    Some(SessionParentRelation::Delegation)
                );
                assert_eq!(current.delegation_task_id.as_deref(), Some("t1"));
            } else {
                assert_eq!(current.parent_session_id.as_deref(), value.as_str());
                assert_eq!(
                    current.parent_relation,
                    Some(SessionParentRelation::Spawned)
                );
                assert!(current.delegation_task_id.is_none());
            }
            assert_eq!(current.forked_from.as_deref(), Some("fork-source"));
        }
        let mut rx = hub.subscribe();
        assert!(hub.project_sidebar_detached("child", true));
        let frame = rx.try_recv().unwrap();
        assert!(matches!(frame.outbound(),
            Outbound::SessionUpdated { session }
            if session.id == "child" && session.sidebar_detached));
        assert_eq!(updates(&mut rx), ["planner"]);
        let mut restored = meta("child", "owner");
        hub.hydrate_session_sidebar_meta(&mut restored);
        assert_eq!(restored.parent_session_id.as_deref(), Some("planner"));
        assert_eq!(restored.delegation_task_id.as_deref(), Some("t1"));
        assert!(restored.sidebar_detached);
        assert!(children(&hub, "planner").is_empty());

        // Reattach is only a layout operation. Even with a separate fork
        // lineage, all source settings and the delegation task remain.
        assert!(hub.project_sidebar_detached("child", false));
        assert_eq!(updates(&mut rx), ["planner"]);
        assert_eq!(children(&hub, "planner"), ["child"]);
        for (prefix, expected) in entries {
            assert_eq!(hub.setting(&format!("{prefix}child")), Some(expected));
        }
        assert_eq!(
            hub.session_info("child")
                .unwrap()
                .meta
                .forked_from
                .as_deref(),
            Some("fork-source")
        );
        assert!(!hub.project_sidebar_detached("missing", true));
        assert!(hub.setting("session_sidebar_detached:missing").is_none());
    }

    #[test]
    fn session_parent_resolves_surviving_root_without_crossing_owner_visibility_or_cycles() {
        let hub = Hub::new();
        add(&hub, "root", "owner", None);
        add(&hub, "child", "owner", Some("root"));
        add(&hub, "fork", "owner", None);
        hub.set_forked_from("fork", Some("child".into()));
        add(&hub, "grandchild", "owner", Some("fork"));
        add(&hub, "foreign", "other", Some("root"));
        add(&hub, "wrong-owner-chain", "owner", Some("foreign"));
        add(&hub, "cycle-a", "owner", Some("cycle-b"));
        add(&hub, "cycle-b", "owner", Some("cycle-a"));
        add(&hub, "cycle-leaf", "owner", Some("cycle-a"));
        add(&hub, "missing", "owner", Some("gone"));
        add(&hub, "orphan-child", "owner", Some("missing"));
        assert_eq!(children(&hub, "root"), ["child", "fork", "grandchild"]);
        assert_eq!(children(&hub, "missing"), ["orphan-child"]);
        assert!(children(&hub, "cycle-a").is_empty());
        assert!(children(&hub, "cycle-b").is_empty());
        assert!(hub.sidebar_children("root", |m| m.id != "child").is_empty());
        // Closing root hoists its direct child; Trash or deletion likewise
        // ends the walk at the closest surviving ancestor.
        hub.set_closing("root", true);
        assert!(children(&hub, "root").is_empty());
        assert_eq!(children(&hub, "child"), ["fork", "grandchild"]);
        hub.set_closing("root", false);
        let mut rx = hub.subscribe();
        assert!(hub.project_sidebar_detached("child", true));
        let roots: HashSet<_> = updates(&mut rx).into_iter().collect();
        assert_eq!(roots, HashSet::from(["root".into(), "fork".into()]));
        assert!(children(&hub, "root").is_empty());
        assert_eq!(children(&hub, "fork"), ["grandchild"]);
        assert!(hub.project_sidebar_detached("child", false));
        assert_eq!(children(&hub, "root"), ["child", "fork", "grandchild"]);
    }

    #[test]
    fn session_parent_child_inputs_follow_the_effective_sidebar_folder() {
        let hub = Hub::new();
        add(&hub, "root", "owner", None);
        add(&hub, "child", "owner", Some("root"));
        let actor = crate::session_folders::FolderActor {
            user_id: Some("owner".into()),
            sees_all: false,
        };
        hub.sync_apply_as(
            &actor,
            "folders",
            "create".into(),
            "create",
            &json!({"id":"elsewhere","name":"Elsewhere"}),
        )
        .unwrap();
        hub.sync_apply_as(
            &actor,
            "folders",
            "move".into(),
            "place",
            &json!({"session_ids":["child"],"folder":"elsewhere"}),
        )
        .unwrap();
        assert!(children(&hub, "root").is_empty());
        assert!(!hub.session_info("child").unwrap().meta.sidebar_detached);
        hub.sync_apply_as(
            &actor,
            "folders",
            "move-back".into(),
            "place",
            &json!({"session_ids":["child"],"folder":null}),
        )
        .unwrap();
        assert_eq!(children(&hub, "root"), ["child"]);
    }

    #[test]
    fn session_parent_pending_requests_and_call_approvals_wake_the_root_without_watches() {
        let hub = Hub::new();
        add(&hub, "root", "owner", None);
        add(&hub, "middle", "owner", Some("root"));
        add(&hub, "child", "owner", Some("middle"));
        let mut rx = hub.subscribe();
        let ask = |id: &str, title: &str| Event::PermissionRequest {
            request_id: id.into(),
            tool_call: json!({"title":title}),
            options: json!([]),
        };
        hub.push("child", ask("p", "Permission"));
        assert_eq!(updates(&mut rx), ["root"]);
        // Same number of requests, but a changed description still wakes
        // the parent; native snapshot id replacement must do so too.
        hub.push("child", ask("p", "Changed"));
        assert_eq!(updates(&mut rx), ["root"]);
        hub.reconcile_session_attention("child", &["outside-tail".into()]);
        assert_eq!(updates(&mut rx), ["root"]);
        hub.reconcile_session_attention("child", &["replacement".into()]);
        assert_eq!(updates(&mut rx), ["root"]);
        hub.reconcile_session_attention("child", &["replacement".into()]);
        assert!(updates(&mut rx).is_empty());
        hub.push(
            "child",
            Event::PermissionResolved {
                request_id: "replacement".into(),
                option_id: None,
            },
        );
        assert_eq!(updates(&mut rx), ["root"]);
        hub.broadcast_call_approval("child", Some(json!({"prompt_revision":1})));
        assert_eq!(updates(&mut rx), ["root"]);
        hub.broadcast_call_approval("child", None);
        assert_eq!(updates(&mut rx), ["root"]);
        assert!(hub.project_sidebar_detached("child", true));
        assert_eq!(updates(&mut rx), ["root"]);
        hub.push("child", ask("q", "Detached child"));
        hub.broadcast_call_approval("child", Some(json!({})));
        assert!(updates(&mut rx).is_empty());
    }
}
