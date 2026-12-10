//! Live requests are independent of the bounded transcript and read/unread state.
use super::{Event, Hub, Status};
use serde_json::{Value, json};
use std::collections::{BTreeMap, VecDeque};

pub use crate::model::SessionAttention;

const MAX_CACHED_INPUTS: usize = 8;
const MAX_INPUT_BYTES: usize = 4 * 1024;

#[derive(Default)]
pub(super) struct PendingActions {
    requests: BTreeMap<String, Request>,
    // Only a bounded presentation copy survives hot-tail eviction. The live
    // ids above, not this cache or a transcript row, determine what waits.
    metadata: VecDeque<(String, Value)>,
}

struct Request {
    question: Option<bool>,
    child: bool,
    subagent_id: Option<String>,
    tool: Option<String>,
}

impl PendingActions {
    pub(super) fn restored(
        log: &[super::Envelope],
        runtime: Option<&super::WorkerSnapshot>,
        meta: &mut super::SessionMeta,
    ) -> Self {
        let mut pending = Self::default();
        if let Some(worker) = runtime {
            for envelope in log {
                pending.observe(&envelope.event);
            }
            if !matches!(
                worker.state,
                super::WorkerState::Exited | super::WorkerState::Crashed
            ) {
                pending.reconcile(&worker.pending_permissions);
            } else {
                pending.requests.clear();
                pending.metadata.clear();
            }
        }
        meta.attention = pending.summary();
        pending
    }
    /// Whether the pending input projection changed, even if the summary
    /// counts are unchanged (a request id may be reused with new details).
    pub(super) fn observe(&mut self, event: &Event) -> bool {
        let count = self.requests.len();
        match event {
            Event::PermissionRequest {
                request_id,
                tool_call,
                options,
            } => {
                let input = &tool_call["rawInput"];
                let question = tool_call.pointer("/_cowboy/elicitation").is_some()
                    || (input["question"].is_string() && input["options"].is_array());
                self.requests.insert(
                    request_id.clone(),
                    Request {
                        question: Some(question),
                        child: tool_call
                            .pointer("/_cowboy/subagent")
                            .is_some_and(serde_json::Value::is_object),
                        subagent_id: tool_call
                            .pointer("/_cowboy/subagent/sessionId")
                            .and_then(serde_json::Value::as_str)
                            .map(str::to_owned),
                        tool: tool_call["toolCallId"].as_str().map(str::to_owned),
                    },
                );
                self.cache_metadata(request_id, input_metadata(tool_call, options, question));
            }
            Event::PermissionResolved { request_id, .. } => {
                self.requests.remove(request_id);
            }
            Event::TurnEnd { .. } => self.requests.retain(|_, request| request.child),
            Event::Lifecycle {
                status: Status::Exited | Status::Crashed | Status::Interrupted,
                ..
            } => self.requests.clear(),
            Event::Update { update } => {
                if update["sessionUpdate"] == "tool_call_update"
                    && matches!(update["status"].as_str(), Some("completed" | "failed"))
                    && let Some(tool) = update["toolCallId"].as_str()
                {
                    let update_child = update
                        .pointer("/_cowboy/subagent")
                        .is_some_and(serde_json::Value::is_object);
                    let update_subagent_id = update
                        .pointer("/_cowboy/subagent/sessionId")
                        .and_then(serde_json::Value::as_str);
                    self.requests.retain(|_, request| {
                        if request.tool.as_deref() != Some(tool) {
                            return true;
                        }
                        match (request.child, update_child) {
                            (false, false) => false,
                            (true, true) => {
                                match (request.subagent_id.as_deref(), update_subagent_id) {
                                    (Some(a), Some(b)) => a != b,
                                    _ => true,
                                }
                            }
                            _ => true,
                        }
                    });
                }
                if update["sessionUpdate"] == crate::context_rollover::CLEAR_UPDATE {
                    self.requests.clear();
                }
            }
            _ => {}
        }
        self.metadata
            .retain(|(id, _)| self.requests.contains_key(id));
        self.requests.len() != count || matches!(event, Event::PermissionRequest { .. })
    }

    fn cache_metadata(&mut self, id: &str, metadata: Value) {
        // Reused request ids must not inherit the old prompt's details. An
        // oversized prompt is available from the hot log, not partially
        // cached (in particular, never truncate an option id or form schema).
        self.metadata.retain(|(cached, _)| cached != id);
        if serde_json::to_vec(&metadata)
            .is_ok_and(|bytes| bytes.len().saturating_add(id.len()) <= MAX_INPUT_BYTES)
        {
            if self.metadata.len() == MAX_CACHED_INPUTS {
                self.metadata.pop_front();
            }
            self.metadata.push_back((id.to_owned(), metadata));
        }
    }

    pub(super) fn reconcile(&mut self, ids: &[String]) -> bool {
        let count = self.requests.len();
        self.requests.retain(|id, _| ids.contains(id));
        let removed = self.requests.len() != count;
        self.metadata
            .retain(|(id, _)| self.requests.contains_key(id));
        for id in ids {
            self.requests.entry(id.clone()).or_insert(Request {
                question: None,
                child: true,
                subagent_id: None,
                tool: None,
            });
        }
        removed || self.requests.len() != count
    }

    pub(super) fn summary(&self) -> SessionAttention {
        let questions = self
            .requests
            .values()
            .filter(|request| request.question == Some(true))
            .count();
        let other = self
            .requests
            .values()
            .filter(|request| request.question.is_none())
            .count();
        SessionAttention {
            approvals: self.requests.len() - questions - other,
            questions,
            other,
        }
    }
}

fn first_line(text: &str, max_chars: usize) -> String {
    text.split(['\r', '\n', '\u{85}', '\u{2028}', '\u{2029}'])
        .next()
        .unwrap_or_default()
        .trim()
        .chars()
        .take(max_chars)
        .collect()
}

fn input_metadata(tool_call: &Value, options: &Value, question: bool) -> Value {
    let default_title = if question {
        "Question"
    } else {
        "Permission requested"
    };
    let title = first_line(tool_call["title"].as_str().unwrap_or(default_title), 120);
    let mut summary = title.clone();
    if let Some((field, value)) = tool_call["rawInput"]
        .as_object()
        .and_then(|input| input.iter().next())
    {
        // The first argument's name is useful even for arbitrary tools. Only
        // show values for known display arguments: never copy file contents,
        // edit bodies, arbitrary objects, patches, or tool output into a row.
        let line = if matches!(
            field.as_str(),
            "command"
                | "cmd"
                | "description"
                | "path"
                | "file_path"
                | "filePath"
                | "cwd"
                | "directory"
                | "query"
                | "pattern"
                | "question"
                | "action"
                | "operation"
        ) && let Some(value) = value.as_str()
        {
            format!("{}: {}", first_line(field, 120), first_line(value, 120))
        } else {
            first_line(field, 120)
        };
        if !line.is_empty() {
            summary.push('\n');
            summary.extend(line.chars().take(239 - title.chars().count()));
        }
    }
    let options: Vec<_> = options
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|option| {
            Some(json!({
                "id": option["optionId"].as_str()?,
                "label": option["name"].as_str()?,
                "kind": option["kind"].as_str()?,
            }))
        })
        .collect();
    let mut metadata = json!({"title": title, "summary": summary, "options": options});
    if question && let Some(elicitation) = tool_call.pointer("/_cowboy/elicitation") {
        metadata["elicitation"] = elicitation.clone();
    }
    metadata
}

impl Hub {
    /// Ids of the session's pending requests for the human: tool approvals
    /// (including requests whose kind left the hot tail) and in-session
    /// questions. Presentation only, never approval authority.
    #[must_use]
    pub fn pending_attention_ids(&self, session_id: &str) -> Option<(Vec<String>, Vec<String>)> {
        let sessions = self.inner.sessions.lock();
        let session = sessions.get(session_id)?;
        let mut approvals = Vec::new();
        let mut questions = Vec::new();
        for (id, request) in &session.pending_actions.requests {
            if request.question == Some(true) {
                questions.push(id.clone());
            } else {
                approvals.push(id.clone());
            }
        }
        Some((approvals, questions))
    }

    /// Presentation for a delegated-task watch. Do not treat these copies as
    /// answer authority. When a request outlives both the hot tail and the
    /// bounded cache, retain its identity but give it no synthetic choices.
    #[must_use]
    pub fn pending_attention_inputs(&self, session_id: &str) -> Vec<Value> {
        let sessions = self.inner.sessions.lock();
        let Some(session) = sessions.get(session_id) else {
            return Vec::new();
        };
        if matches!(
            session.meta.status,
            Status::Exited | Status::Crashed | Status::Interrupted
        ) {
            return Vec::new();
        }
        let pending = &session.pending_actions;
        pending
            .requests
            .iter()
            .map(|(id, request)| {
                let question = request.question == Some(true);
                let mut input = pending
                    .metadata
                    .iter()
                    .find(|(cached, _)| cached == id)
                    .map(|(_, metadata)| metadata.clone())
                    .or_else(|| {
                        session.log.iter().rev().find_map(|row| match &row.event {
                            Event::PermissionRequest {
                                request_id,
                                tool_call,
                                options,
                            } if request_id == id => {
                                Some(input_metadata(tool_call, options, question))
                            }
                            _ => None,
                        })
                    })
                    .unwrap_or_else(|| input_metadata(&Value::Null, &Value::Null, question));
                input["kind"] = json!(if question { "question" } else { "permission" });
                input["child"] = json!(session_id);
                input["request_id"] = json!(id);
                input
            })
            .collect()
    }

    /// Correlate an input notification with the pending request, not just an
    /// unanswered row in history. A caller may supply an id read at the exact
    /// sequence in durable history when that row left the hot tail.
    #[must_use]
    pub fn pending_attention_request_at(
        &self,
        session_id: &str,
        seq: u64,
        durable_id: Option<&str>,
    ) -> Option<String> {
        let sessions = self.inner.sessions.lock();
        let session = sessions.get(session_id)?;
        if matches!(
            session.meta.status,
            Status::Exited | Status::Crashed | Status::Interrupted
        ) {
            return None;
        }
        let id = match session.log.binary_search_by_key(&seq, |row| row.seq) {
            Ok(index) => match &session.log[index].event {
                Event::PermissionRequest { request_id, .. } => request_id.as_str(),
                _ => return None,
            },
            Err(_) => durable_id?,
        };
        if !session.pending_actions.requests.contains_key(id)
            || session.log.iter().rev().any(|row| row.seq > seq &&
                matches!(&row.event, Event::PermissionRequest { request_id, .. } if request_id == id))
        {
            return None;
        }
        Some(id.to_owned())
    }

    /// Accepted native snapshots restore requests even when their transcript row
    /// has left the hot tail. This is presentation only, never approval authority.
    pub fn reconcile_session_attention(&self, session_id: &str, ids: &[String]) {
        let (changed, inputs_changed) = {
            let mut sessions = self.inner.sessions.lock();
            let Some(session) = sessions.get_mut(session_id) else {
                return;
            };
            // Recover question/tool descriptions from the retained tail after
            // a Controller restart; native ids decide which are still live.
            let mut inputs_changed = false;
            for envelope in session.log.iter().rev() {
                if let Event::PermissionRequest { request_id, .. } = &envelope.event
                    && ids.contains(request_id)
                    && !session.pending_actions.requests.contains_key(request_id)
                {
                    inputs_changed |= session.pending_actions.observe(&envelope.event);
                }
            }
            inputs_changed |= session.pending_actions.reconcile(ids);
            let summary = session.pending_actions.summary();
            let changed = session.meta.attention != summary;
            session.meta.attention = summary;
            (changed, inputs_changed)
        };
        if changed {
            self.broadcast_session(session_id);
        }
        if inputs_changed {
            self.broadcast_sidebar_parent_inputs(session_id);
        }
    }
}

pub(super) fn prepare_restored_log(
    log: &mut Vec<super::Envelope>,
    status: Status,
    persisted: bool,
    reached_start: &mut bool,
) -> usize {
    for envelope in log.iter_mut() {
        crate::persistence::compact_canonical_tool_output(envelope);
    }
    let mut bytes = log.iter().fold(0usize, |size, envelope| {
        size.saturating_add(super::estimated_envelope_bytes(envelope))
    });
    if persisted
        && super::trim_hot_log(log, &mut bytes, false, super::hot_tail_budget_bytes(status))
    {
        *reached_start = false;
    }
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request(id: &str, tool: serde_json::Value) -> Event {
        Event::PermissionRequest {
            request_id: id.into(),
            tool_call: tool,
            options: json!([]),
        }
    }

    #[test]
    fn session_attention_resolves_once_and_allows_reused_ids() {
        let mut pending = PendingActions::default();
        let ask = request("1", json!({"title":"Shell"}));
        pending.observe(&ask);
        pending.observe(&ask);
        assert_eq!(pending.summary().approvals, 1);
        let answer = Event::PermissionResolved {
            request_id: "1".into(),
            option_id: None,
        };
        pending.observe(&answer);
        pending.observe(&answer);
        assert!(pending.summary().is_empty());
        pending.observe(&ask);
        assert_eq!(pending.summary().approvals, 1);
    }

    #[test]
    fn session_attention_retains_child_questions_until_answer_or_worker_exit() {
        let mut pending = PendingActions::default();
        pending.observe(&request("parent", json!({})));
        pending.observe(&request(
            "child",
            json!({"_cowboy":{"subagent":{},"elicitation":{"mode":"form"}}}),
        ));
        pending.observe(
            &serde_json::from_value(json!({"kind":"turn_end","stop_reason":"end_turn"})).unwrap(),
        );
        assert_eq!(
            pending.summary(),
            SessionAttention {
                approvals: 0,
                questions: 1,
                other: 0,
            }
        );
        pending.observe(&Event::Lifecycle {
            status: Status::Exited,
            detail: None,
        });
        assert!(pending.summary().is_empty());
    }

    #[test]
    fn session_attention_parent_tool_completion_keeps_child_form() {
        let mut pending = PendingActions::default();
        pending.observe(&request(
            "child-q",
            json!({
                "toolCallId": "call_1",
                "_cowboy": {
                    "subagent": {"sessionId": "child-1", "title": "Helper"},
                    "elicitation": {"mode": "form"}
                }
            }),
        ));
        pending.observe(&request(
            "child-q2",
            json!({
                "toolCallId": "call_1",
                "_cowboy": {
                    "subagent": {"sessionId": "child-2", "title": "Other Helper"},
                    "elicitation": {"mode": "form"}
                }
            }),
        ));
        pending.observe(&request(
            "parent-p",
            json!({"toolCallId": "call_1", "title": "Parent tool"}),
        ));
        assert_eq!(
            pending.summary(),
            SessionAttention {
                approvals: 1,
                questions: 2,
                other: 0,
            }
        );
        // Parent tool completion with the same session-local toolCallId clears
        // only the parent's request and keeps both child forms pending.
        pending.observe(&Event::Update {
            update: json!({"sessionUpdate":"tool_call_update","toolCallId":"call_1","status":"completed"}),
        });
        assert_eq!(
            pending.summary(),
            SessionAttention {
                approvals: 0,
                questions: 2,
                other: 0,
            }
        );
        // A child-scoped completion clears only that matching child.
        pending.observe(&Event::Update {
            update: json!({
                "sessionUpdate": "tool_call_update",
                "toolCallId": "call_1",
                "status": "completed",
                "_cowboy": {"subagent": {"sessionId": "child-1"}}
            }),
        });
        assert_eq!(
            pending.summary(),
            SessionAttention {
                approvals: 0,
                questions: 1,
                other: 0,
            }
        );
    }

    #[test]
    fn session_attention_tool_completion_and_native_reconciliation() {
        let mut pending = PendingActions::default();
        pending.observe(&request(
            "q",
            json!({"toolCallId":"t", "rawInput":{"question":"Which?", "options":[]}}),
        ));
        pending.reconcile(&["q".into(), "outside-tail".into()]);
        assert_eq!(
            pending.summary(),
            SessionAttention {
                approvals: 0,
                questions: 1,
                other: 1,
            }
        );
        pending.observe(&Event::Update { update: json!({"sessionUpdate":"tool_call_update","toolCallId":"t","status":"completed"}) });
        assert_eq!(pending.summary().questions, 0);
        pending.reconcile(&[]);
        assert!(pending.summary().is_empty());
    }

    #[test]
    fn session_attention_is_in_connect_snapshot_and_not_cleared_by_reading() {
        let hub = Hub::new();
        let meta: super::super::SessionMeta = serde_json::from_value(
            json!({"id":"s", "provider":"codex", "cwd":"/tmp", "title":"Test", "status":"running"}),
        )
        .unwrap();
        assert!(hub.project_persisted_session(meta));
        hub.push("s", request("1", json!({"title":"Shell"})));
        assert_eq!(hub.session_list()[0].attention.approvals, 1);
        let _ = hub.snapshot("s");
        assert_eq!(hub.session_list()[0].attention.approvals, 1);
        hub.push(
            "s",
            Event::PermissionResolved {
                request_id: "1".into(),
                option_id: None,
            },
        );
        assert!(hub.session_list()[0].attention.is_empty());
    }

    #[test]
    fn session_attention_restores_only_requests_still_owned_by_native_worker() {
        use super::super::runtime_reconciliation_tests::{restored_busy, worker_snapshot};
        let hub = Hub::new();
        let mut restored = restored_busy("recover");
        restored.log.push(super::super::Envelope {
            session_id: "recover".into(),
            seq: 0,
            cmid: None,
            event: request(
                "question",
                json!({"rawInput":{"question":"Where?","options":[]}}),
            ),
        });
        let mut worker = worker_snapshot("recover", "epoch");
        worker.pending_permissions = vec!["question".into(), "trimmed".into()];
        hub.restore_with_workers(vec![restored], &[worker]);
        let attention = hub.session_list()[0].attention.clone();
        assert_eq!(attention.questions, 1);
        assert_eq!(attention.other, 1);
        hub.reconcile_session_attention("recover", &[]);
        assert!(hub.session_list()[0].attention.is_empty());
    }

    #[test]
    fn delegated_input_metadata_is_bounded_and_survives_hot_tail_eviction() {
        let health = std::sync::Arc::new(super::super::PersistenceHealth::default());
        let (sink, _writes) = super::super::StoreSink::channel(64, health);
        let hub = Hub::with_store(Some(sink));
        let meta = serde_json::from_value(
            json!({"id":"s", "provider":"codex", "cwd":"/tmp", "title":"Test", "status":"busy"}),
        )
        .unwrap();
        assert!(hub.project_persisted_session(meta));
        let options = json!([
            {"optionId":"once", "name":"Allow once", "kind":"allow_once"},
            {"optionId":"always", "name":"Allow", "kind":"allow_always"},
            {"optionId":"reject", "name":"Deny", "kind":"reject_once"}
        ]);
        hub.push("s", Event::PermissionRequest {
            request_id: "edit".into(),
            tool_call: json!({
                "title":"Write file", "rawInput":{"content":"PRIVATE FILE CONTENT","path":"/tmp/example"},
                "content": [{"type":"text","text":"PRIVATE OUTPUT"}]
            }),
            options: options.clone(),
        });
        let elicitation = json!({
            "mode":"form", "message":"Which?",
            "requestedSchema":{"type":"object","properties":{"answer":{"type":"string"}}}
        });
        hub.push(
            "s",
            Event::PermissionRequest {
                request_id: "question".into(),
                tool_call: json!({"title":"Which?", "_cowboy":{"elicitation":elicitation}}),
                options: options.clone(),
            },
        );
        // The actual hot-tail byte budget evicts both permission events.
        hub.push(
            "s",
            Event::Update {
                update: json!({"sessionUpdate":"agent_message_chunk",
                "content":{"type":"text","text":"x".repeat(crate::model::HOT_TAIL_MAX_BYTES + 1)}}),
            },
        );
        assert!(
            hub.inner.sessions.lock()["s"]
                .log
                .iter()
                .all(|row| { !matches!(row.event, Event::PermissionRequest { .. }) })
        );
        let inputs = hub.pending_attention_inputs("s");
        assert_eq!(inputs.len(), 2);
        assert_eq!(
            inputs[0],
            json!({
                "child":"s","kind":"permission","request_id":"edit",
                "title":"Write file","summary":"Write file\ncontent",
                "options":[
                    {"id":"once","label":"Allow once","kind":"allow_once"},
                    {"id":"always","label":"Allow","kind":"allow_always"},
                    {"id":"reject","label":"Deny","kind":"reject_once"}
                ]
            })
        );
        assert_eq!(inputs[1]["kind"], "question");
        assert_eq!(inputs[1]["elicitation"], elicitation);
        assert!(!inputs[0].to_string().contains("PRIVATE"));
        hub.push(
            "s",
            Event::PermissionResolved {
                request_id: "edit".into(),
                option_id: None,
            },
        );
        assert_eq!(hub.pending_attention_inputs("s").len(), 1);

        let mut pending = PendingActions::default();
        for n in 0..10 {
            pending.observe(&request(
                &n.to_string(),
                json!({"title":format!("Request {n}")}),
            ));
        }
        assert_eq!(pending.summary().approvals, 10);
        assert_eq!(pending.metadata.len(), MAX_CACHED_INPUTS);
        assert_eq!(pending.metadata.front().unwrap().0, "2");
        // An oversized *replacement* must not inherit the earlier metadata.
        pending.observe(&request(
            "9",
            json!({
                "_cowboy":{"elicitation":{"mode":"form","message":"x".repeat(MAX_INPUT_BYTES)}}
            }),
        ));
        assert!(pending.metadata.iter().all(|(id, data)| {
            id != "9" && serde_json::to_vec(data).unwrap().len() + id.len() <= MAX_INPUT_BYTES
        }));
        pending.reconcile(&[]);
        assert!(pending.metadata.is_empty());
    }

    #[test]
    fn delegated_input_summary_limits_unicode_and_newlines() {
        let metadata = input_metadata(
            &json!({"title":format!("{}\nother", "界".repeat(150)),
                "rawInput":{"command":format!("{}\rdiscard", "🚀".repeat(200))}}),
            &json!([]),
            false,
        );
        let summary = metadata["summary"].as_str().unwrap();
        assert_eq!(summary.chars().count(), 240);
        assert_eq!(summary.lines().count(), 2);
        assert!(!summary.contains("other") && !summary.contains("discard"));
        assert!(summary.lines().nth(1).unwrap().starts_with("command: "));
    }

    #[test]
    fn delegated_input_sequences_do_not_follow_resolved_or_reused_requests() {
        let hub = Hub::new();
        let meta = serde_json::from_value(
            json!({"id":"s", "provider":"codex", "cwd":"/tmp", "title":"Test", "status":"busy"}),
        )
        .unwrap();
        assert!(hub.project_persisted_session(meta));
        hub.push("s", request("1", json!({"title":"First"})));
        let first = hub.last_event_seq("s").unwrap();
        assert_eq!(
            hub.pending_attention_request_at("s", first, None)
                .as_deref(),
            Some("1")
        );
        hub.push(
            "s",
            Event::PermissionResolved {
                request_id: "1".into(),
                option_id: Some("allow".into()),
            },
        );
        assert!(hub.pending_attention_request_at("s", first, None).is_none());
        hub.push("s", request("1", json!({"title":"Second"})));
        assert!(
            hub.pending_attention_request_at("s", first, Some("1"))
                .is_none()
        );
        let second = hub.last_event_seq("s").unwrap();
        assert_eq!(
            hub.pending_attention_request_at("s", second, None)
                .as_deref(),
            Some("1")
        );
        assert_eq!(hub.pending_attention_inputs("s")[0]["title"], "Second");
        hub.push(
            "s",
            Event::TurnEnd {
                stop_reason: "end_turn".into(),
                usage: None,
            },
        );
        assert!(
            hub.pending_attention_request_at("s", second, None)
                .is_none()
        );
    }
}
