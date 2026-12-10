use std::collections::{HashMap, HashSet, VecDeque};

use agent_client_protocol::Error;
use agent_client_protocol::v1::schema::{SessionConfigOption, SessionUpdate};
use agent_client_protocol::v2::schema;
use base64::Engine as _;
use serde_json::{Value, json};

use super::cast;
use crate::acp::{ClientState, Event, background_pins, handle_session_notification};
use crate::runtime_wire::worker_task::{EntityType, Status, Task};

const MESSAGE_WINDOW: usize = 1024;

#[derive(Default)]
pub(super) struct Projection {
    seen: HashSet<(String, String)>,
    order: VecDeque<(String, String)>,
    tools: HashSet<(String, String)>,
    terminal_tools: HashMap<(String, String), String>,
}

impl Projection {
    fn mark_message(&mut self, owner: &str, id: &str) -> bool {
        let key = (owner.to_owned(), id.to_owned());
        if !self.seen.insert(key.clone()) {
            return false;
        }
        if self.order.len() == MESSAGE_WINDOW
            && let Some(old) = self.order.pop_front()
        {
            self.seen.remove(&old);
        }
        self.order.push_back(key);
        true
    }

    pub(super) fn normalize(&mut self, owner: &str, update: schema::SessionUpdate) -> Vec<Value> {
        let Ok(mut raw) = serde_json::to_value(update) else {
            return Vec::new();
        };
        match raw["sessionUpdate"].as_str() {
            // Optional session-cursor metadata names positions in the v2
            // timeline. Our v1 reader has no negotiated cursor support.
            Some("cursor_update") => return Vec::new(),
            Some("user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk") => {
                if let Some(id) = raw["messageId"].as_str() {
                    self.mark_message(owner, id);
                }
            }
            Some(kind @ ("user_message" | "agent_message" | "agent_thought")) => {
                let Some(id) = raw["messageId"].as_str() else {
                    return vec![raw];
                };
                let Some(blocks) = raw["content"].as_array() else {
                    return vec![raw];
                };
                if self.mark_message(owner, id) {
                    let chunk = format!("{kind}_chunk");
                    return blocks
                        .iter()
                        .map(|content| {
                            json!({
                                "sessionUpdate": chunk,
                                "messageId": id,
                                "content": content,
                                "_meta": raw["_meta"],
                            })
                        })
                        .collect();
                }
                // The content was already projected as chunks for v1 readers.
                return Vec::new();
            }
            Some("available_commands_update") => normalize_commands(&mut raw["availableCommands"]),
            Some("config_option_update") => normalize_config_options(&mut raw["configOptions"]),
            Some("terminal_update" | "terminal_output_chunk") => {
                return self.terminal(owner, &raw);
            }
            Some("tool_call_content_chunk") => {
                let identifier = raw["toolCallId"].clone();
                let content = raw["content"].clone();
                raw = json!({ "sessionUpdate": "tool_call_update", "toolCallId": identifier,
                    "content": [content], "_meta": raw["_meta"] });
                if let Some(id) = raw["toolCallId"].as_str() {
                    self.record_terminal_refs(owner, id, &raw);
                }
            }
            Some("tool_call" | "tool_call_update") => {
                if let Some(id) = raw["toolCallId"].as_str() {
                    let first = self.new_tool(owner, id);
                    self.record_terminal_refs(owner, id, &raw);
                    if first && raw["sessionUpdate"] == "tool_call_update" {
                        raw["sessionUpdate"] = json!("tool_call");
                        if !raw["title"].is_string() {
                            raw["title"] = json!("Agent tool");
                        }
                    }
                }
            }
            _ => {}
        }
        vec![raw]
    }

    fn new_tool(&mut self, owner: &str, id: &str) -> bool {
        if self.tools.len() >= MESSAGE_WINDOW {
            self.tools.clear();
            self.terminal_tools.clear();
        }
        self.tools.insert((owner.into(), id.into()))
    }

    fn record_terminal_refs(&mut self, owner: &str, id: &str, raw: &Value) {
        let content = raw["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|block| block["type"] == "terminal")
            .filter_map(|block| block["terminalId"].as_str());
        let meta = raw
            .pointer("/_meta/terminal_info/terminal_id")
            .and_then(Value::as_str);
        for terminal in content.chain(meta) {
            self.terminal_tools
                .insert((owner.into(), terminal.into()), id.into());
        }
    }

    fn terminal(&mut self, owner: &str, raw: &Value) -> Vec<Value> {
        let Some(terminal_id) = raw["terminalId"].as_str() else {
            return vec![raw.clone()];
        };
        let key = (owner.to_owned(), terminal_id.to_owned());
        let matched = self
            .terminal_tools
            .get(&key)
            .cloned()
            .or_else(|| self.tools.contains(&key).then(|| terminal_id.to_owned()));
        // Before the tool is announced the terminal is provisionally standalone.
        // Transcript readers reconcile that earlier row once the tool arrives.
        let id = matched
            .clone()
            .unwrap_or_else(|| format!("acp-terminal:{terminal_id}"));
        let mut updates = Vec::new();
        if matched.is_none() && self.new_tool(owner, &id) {
            updates.push(json!({
                "sessionUpdate": "tool_call", "toolCallId": id, "kind": "execute",
                "status": "in_progress", "title": raw["command"].as_str().unwrap_or("Agent terminal"),
                "_meta": {"terminal_info": {"terminal_id": terminal_id, "cwd": raw["cwd"]}},
            }));
        }
        if let Some(data) = raw["data"]
            .as_str()
            .or_else(|| raw["output"]["data"].as_str())
            && let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(data)
        {
            let output_key = if raw.get("output").is_some() {
                "terminal_output"
            } else {
                "terminal_output_delta"
            };
            updates.push(json!({
                "sessionUpdate": "tool_call_update", "toolCallId": id,
                "_meta": { output_key: {"terminal_id": terminal_id, "data": String::from_utf8_lossy(&bytes)}},
            }));
        }
        if let Some(exit) = raw["exitStatus"].as_object() {
            let code = exit.get("exitCode");
            let signal = exit.get("signal");
            let status = if code.and_then(Value::as_i64) == Some(0) {
                "completed"
            } else {
                "failed"
            };
            let mut update = json!({
                "sessionUpdate": "tool_call_update", "toolCallId": id,
                "_meta": {"terminal_exit": {"terminal_id": terminal_id, "exit_code": code, "signal": signal}},
            });
            // A terminal exit is not necessarily the end of its owning tool.
            // Let the adapter settle that tool and attach its final result.
            if matched.is_none() {
                update["status"] = json!(status);
            }
            updates.push(update);
        }
        updates
    }
}

fn normalize_commands(commands: &mut Value) {
    if let Some(commands) = commands.as_array_mut() {
        for cmd in commands {
            if let Some(cmd) = cmd.as_object_mut() {
                cmd.remove("type");
                if let Some(input) = cmd.get_mut("input").and_then(Value::as_object_mut) {
                    input.remove("type");
                }
            }
        }
    }
}

fn normalize_config_options(options: &mut Value) {
    let Some(options) = options.as_array_mut() else {
        return;
    };
    for option in options.iter_mut().filter_map(Value::as_object_mut) {
        if let Some(id) = option.remove("configId") {
            option.insert("id".into(), id);
        }
        if option.get("type").and_then(Value::as_str) == Some("boolean")
            && !option.contains_key("currentValue")
            && let Some(current) = option.remove("value")
        {
            option.insert("currentValue".into(), current);
        }
    }
}

pub(in crate::acp) fn config_options(
    options: Vec<schema::SessionConfigOption>,
) -> Result<Vec<SessionConfigOption>, Error> {
    let mut value: Value = cast(options)?;
    normalize_config_options(&mut value);
    cast(value)
}

pub(in crate::acp) fn report_commands(
    state: &ClientState,
    commands: Vec<schema::AvailableCommand>,
) -> Result<(), Error> {
    let mut commands: Value = cast(commands)?;
    normalize_commands(&mut commands);
    let update: SessionUpdate =
        cast(json!({"sessionUpdate": "available_commands_update", "availableCommands": commands}))?;
    let owner = state.activity.lock().native_session_id.clone();
    if let Some(owner) = owner {
        handle_session_notification(
            state,
            &agent_client_protocol::v1::schema::SessionNotification::new(owner, update),
        );
    } else {
        state.sink.push(
            &state.session_id,
            Event::Update {
                update: cast(update)?,
            },
        );
    }
    Ok(())
}

pub(super) fn background(
    state: &ClientState,
    owner: &str,
    root: bool,
    update: &schema::StateUpdate,
) {
    let count = update
        .background()
        .map(|entries| u32::try_from(entries.len()).unwrap_or(u32::MAX));
    let mut activity = state.activity.lock();
    if root && let Some(count) = count {
        activity.native_background_tasks = count;
    }
    activity
        .pins
        .observe(owner, background_pins::Source::NativeAcp, count);
    background_pins::report_background_tasks(state, &mut activity);
}

pub(super) fn background_entry(entry: &schema::BackgroundWork) -> Option<Task> {
    let (entity_type, id, title) = match entry {
        schema::BackgroundWork::Terminal(value) => (
            EntityType::Terminal,
            value.terminal_id.0.as_ref(),
            "Agent terminal",
        ),
        schema::BackgroundWork::ToolCall(value) => (
            EntityType::Tool,
            value.tool_call_id.0.as_ref(),
            "Background tool",
        ),
        // Subagents have their own observed row and title.
        _ => return None,
    };
    if id.is_empty() || id.len() > 256 {
        return None;
    }
    Some(Task {
        entity_type,
        task_id: id.into(),
        assignment_generation: None,
        can_cancel_terminal: false,
        status: Status::Running,
        title: title.into(),
        outcome: None,
        task_kind: None,
        background_confirmed: false,
        ended_at_ms: None,
        started_at_ms: None,
        due_at_ms: None,
        detail: None,
    })
}
