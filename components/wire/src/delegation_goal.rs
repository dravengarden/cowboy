//! Additive metadata for Codex delegated goals. The durable prompt queue and
//! the Controller/Machine/Worker Prompt frames already carry ACP content
//! blocks verbatim. Keep the goal on that exact initial text block until ACP
//! dispatch, so requeues and retained peers cannot lose or replay a separate
//! goal-setting command.

use agent_client_protocol::v1::schema::{ContentBlock, PromptRequest, TextContent};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const GOAL_META_KEY: &str = "cowboyGoal";
pub const GOAL_TURN_META_KEY: &str = "cowboyGoalTurn";
/// Ordinary session_info_update is transient in Cowboy's history reducer.
/// Keep the same goal facts in a dedicated, additive durable update.
pub const GOAL_EVIDENCE_UPDATE: &str = "cowboy_goal_update";
const DELEGATION_GOAL_KEY: &str = "cowboyDelegationGoal";
pub const MAX_GOAL_OBJECTIVE_CHARS: usize = 1500;
/// Exact positive integer range shared with the JavaScript ACP adapter.
pub const MAX_GOAL_TOKEN_BUDGET: u64 = 9_007_199_254_740_991;

#[must_use]
pub fn is_creation_prompt(session: &str, cmid: Option<&str>) -> bool {
    cmid.and_then(|id| {
        id.strip_prefix("initial:")
            .or_else(|| id.strip_prefix("execution-initial:"))
    }) == Some(session)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DelegationGoal {
    pub objective: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_budget: Option<u64>,
}

impl DelegationGoal {
    #[must_use]
    pub fn valid(&self) -> bool {
        !self.objective.trim().is_empty()
            && self.objective.chars().count() <= MAX_GOAL_OBJECTIVE_CHARS
            && self
                .token_budget
                .is_none_or(|budget| (1..=MAX_GOAL_TOKEN_BUDGET).contains(&budget))
    }

    #[must_use]
    pub fn initial_block(&self, prompt: String) -> ContentBlock {
        ContentBlock::Text(
            TextContent::new(prompt).meta(
                [(DELEGATION_GOAL_KEY.to_owned(), json!(self))]
                    .into_iter()
                    .collect::<serde_json::Map<_, _>>(),
            ),
        )
    }

    #[must_use]
    pub fn prompt_blocks(prompt: String, goal: Option<&Self>) -> Vec<ContentBlock> {
        vec![match goal {
            Some(goal) => goal.initial_block(prompt),
            None => ContentBlock::from(prompt),
        }]
    }

    /// Strip the private carrier before echo and provider dispatch. Only the
    /// creation prompt of an ordinary Codex executor can consume it.
    /// Additional context blocks may precede the original initial text.
    pub fn take(blocks: &mut [ContentBlock], allowed: bool) -> Option<Self> {
        let mut goal = None;
        for block in blocks {
            let ContentBlock::Text(text) = block else {
                continue;
            };
            let Some(meta) = text.meta.as_mut() else {
                continue;
            };
            if let Some(value) = meta.remove(DELEGATION_GOAL_KEY) {
                if allowed && goal.is_none() {
                    goal = serde_json::from_value::<Self>(value)
                        .ok()
                        .filter(Self::valid);
                }
                if meta.is_empty() {
                    text.meta = None;
                }
            }
        }
        goal
    }

    #[must_use]
    pub fn attach(&self, mut request: PromptRequest) -> PromptRequest {
        request
            .meta
            .get_or_insert_with(serde_json::Map::new)
            .insert(GOAL_META_KEY.to_owned(), json!(self));
        request
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GoalStatus {
    Active,
    Paused,
    Blocked,
    Limited,
    Complete,
    Cleared,
}

#[must_use]
pub fn goal_status(update: &Value) -> Option<GoalStatus> {
    if !is_goal_update(update) {
        return None;
    }
    serde_json::from_value(update["_meta"][GOAL_META_KEY]["status"].clone()).ok()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GoalTurnPhase {
    Started,
    Completed,
}

/// Native continuations have no Cowboy prompt command or ledger turn. The
/// adapter marks their boundaries as session metadata, not synthetic prompt
/// acknowledgements.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalTurnBoundary {
    pub turn_id: String,
    pub phase: GoalTurnPhase,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stop_reason: Option<String>,
}

#[must_use]
pub fn goal_turn(update: &Value) -> Option<GoalTurnBoundary> {
    if !is_goal_update(update) {
        return None;
    }
    serde_json::from_value::<GoalTurnBoundary>(update["_meta"][GOAL_TURN_META_KEY].clone())
        .ok()
        .filter(|turn| !turn.turn_id.is_empty() && turn.turn_id.len() <= 128)
}

fn is_goal_update(update: &Value) -> bool {
    matches!(
        update["sessionUpdate"].as_str(),
        Some("session_info_update" | GOAL_EVIDENCE_UPDATE)
    )
}

/// The worker still forwards the original, clean ACP update live. This
/// projection is only the metadata a restarted Controller needs.
#[must_use]
pub fn durable_goal_update(update: &Value) -> Option<Value> {
    let mut meta = serde_json::Map::new();
    if goal_status(update).is_some() {
        meta.insert(
            GOAL_META_KEY.to_owned(),
            update["_meta"][GOAL_META_KEY].clone(),
        );
    }
    if let Some(boundary) = goal_turn(update) {
        meta.insert(GOAL_TURN_META_KEY.to_owned(), json!(boundary));
    }
    (!meta.is_empty()).then(|| json!({"sessionUpdate":GOAL_EVIDENCE_UPDATE,"_meta":meta}))
}

/// Exact executor contract lines, not a quote of the contract or prose
/// mentioning a status. Use the same predicate at the worker and Controller.
#[must_use]
pub fn terminal_delegation_status(text: &str) -> Option<&'static str> {
    let mut fence = None;
    let mut status = None;
    for line in text.lines().map(str::trim) {
        if let Some(marker) = ["```", "~~~"]
            .into_iter()
            .find(|marker| line.starts_with(marker))
        {
            if fence == Some(marker) {
                fence = None;
            } else if fence.is_none() {
                fence = Some(marker);
            }
            continue;
        }
        if fence.is_some() {
            continue;
        }
        status = match line {
            "STATUS: done" => Some("done"),
            "STATUS: done_with_concerns" => Some("done_with_concerns"),
            "STATUS: blocked" => Some("blocked"),
            "STATUS: needs_context" => Some("needs_context"),
            _ => status,
        };
    }
    status
}

/// Forward collection of the final assistant message of one native turn.
/// Session metadata (including its reconciled goal), usage and thoughts are
/// not message boundaries. New tool calls and distinct assistant IDs are;
/// late updates to an already-started tool must not erase a final report.
#[derive(Debug, Clone, Default)]
pub struct GoalReply {
    text: String,
    message_id: Option<String>,
}

impl GoalReply {
    pub fn observe(&mut self, update: &Value) {
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") => {
                if let Some(id) = update["messageId"].as_str()
                    && self.message_id.as_deref() != Some(id)
                {
                    self.text.clear();
                    self.message_id = Some(id.to_owned());
                }
                if let Some(text) = update.pointer("/content/text").and_then(Value::as_str) {
                    self.text.push_str(text);
                }
            }
            Some("tool_call") => *self = Self::default(),
            _ => {}
        }
    }

    #[must_use]
    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn take_text(&mut self) -> String {
        std::mem::take(self).text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delegation_goal_accepts_only_the_exact_initial_prompt_identity() {
        for cmid in ["initial:executor", "execution-initial:executor"] {
            assert!(is_creation_prompt("executor", Some(cmid)));
        }
        for cmid in [
            "initial:other",
            "execution-initial:other",
            "executor",
            "initial:executor-later",
        ] {
            assert!(!is_creation_prompt("executor", Some(cmid)));
        }
        assert!(!is_creation_prompt("executor", None));
    }

    #[test]
    fn delegation_goal_carrier_preserves_full_brief_and_existing_metadata() {
        let goal = DelegationGoal {
            objective: "Ship the task".into(),
            token_budget: Some(42_000),
        };
        let brief = "x".repeat(64 * 1024);
        let block = goal.initial_block(brief.clone());
        let mut command =
            json!({"command":"prompt","command_id":"cmd","turn_id":"turn","content":[block]});
        let decoded: crate::runtime_wire::WorkerCommand =
            serde_json::from_value(command.clone()).unwrap();
        let crate::runtime_wire::WorkerCommand::Prompt { content, .. } = decoded else {
            panic!("prompt");
        };
        let mut blocks: Vec<ContentBlock> = serde_json::from_value(Value::Array(content)).unwrap();
        assert_eq!(DelegationGoal::take(&mut blocks, true), Some(goal.clone()));
        assert_eq!(blocks, vec![ContentBlock::from(brief)]);
        let request = goal.attach(
            PromptRequest::new("native", blocks).meta(
                [("other".to_owned(), json!(true))]
                    .into_iter()
                    .collect::<serde_json::Map<_, _>>(),
            ),
        );
        let meta = request.meta.unwrap();
        assert_eq!(
            meta[GOAL_META_KEY],
            json!({"objective":"Ship the task","tokenBudget":42000})
        );
        assert_eq!(meta["other"], true);
        let mut blocks: Vec<ContentBlock> =
            serde_json::from_value(command["content"].take()).unwrap();
        assert_eq!(DelegationGoal::take(&mut blocks, false), None);
        assert_eq!(
            serde_json::to_value(&blocks[0]).unwrap()["_meta"],
            Value::Null
        );
    }

    #[test]
    fn delegation_goal_terminal_status_requires_an_explicit_final_message_line() {
        for status in ["done", "done_with_concerns", "blocked", "needs_context"] {
            assert_eq!(
                terminal_delegation_status(&format!("Summary\nSTATUS: {status}\nEVIDENCE: abc")),
                Some(status)
            );
        }
        for text in [
            "STATUS: done | done_with_concerns | blocked | needs_context",
            "STATUS: done later",
            "I will report STATUS: done",
            "```text\nSTATUS: done\n```",
        ] {
            assert_eq!(terminal_delegation_status(text), None);
        }
        let mut reply = GoalReply::default();
        reply.observe(
            &json!({"sessionUpdate":"agent_message_chunk","content":{"text":"STATUS: do"}}),
        );
        reply.observe(&json!({"sessionUpdate":"agent_message_chunk","content":{"text":"ne"}}));
        reply.observe(&json!({"sessionUpdate":"session_info_update","_meta":{"cowboyGoal":{"status":"active"}}}));
        reply.observe(&json!({"sessionUpdate":"tool_call_update","toolCallId":"earlier","status":"completed"}));
        assert_eq!(terminal_delegation_status(reply.text()), Some("done"));
        reply.observe(&json!({"sessionUpdate":"tool_call","toolCallId":"after"}));
        assert_eq!(terminal_delegation_status(reply.text()), None);
    }
}
