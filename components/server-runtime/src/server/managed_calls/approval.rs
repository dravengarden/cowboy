//! Agent calls a session's policy refused, waiting for a person.
//!
//! An agent whose call is refused because calls are off (or its target is not
//! allowed) keeps resubmitting the same request while it waits. Each refusal
//! refreshes one prompt per parent session that aggregates every waiting
//! request. Every waiting request has a stable `approval_request_id`, and the
//! prompt carries the `request_ids` it presents and a `prompt_revision` that
//! advances whenever that set changes. A decision applies only to the
//! presented requests still waiting: one that arrived after the person saw
//! the prompt never inherits an earlier "once" and gets a refreshed prompt
//! instead (docs/background-tasks.md §5). A request nobody resubmits drops out
//! after `WAITING_TTL`, so the prompt disappears when the agent stops waiting,
//! and a recorded decision older than `DECIDED_TTL` is not applied. Nothing
//! here is durable: a Controller restart forgets pending prompts and the
//! agents ask again.

use std::collections::{BTreeSet, HashMap};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{Value, json};

use super::super::background_tasks::CallOrigin;
use crate::managed_calls::Request;

pub const PRESET_APPROVAL_REASON: &str = "preset_approval_required";

const WAITING_TTL: Duration = Duration::from_secs(15);
const MCP_WAITING_TTL: Duration = Duration::from_secs(15 * 60);
const DECIDED_TTL: Duration = Duration::from_secs(30 * 60);
const MAX_WAITING: usize = 32;
const MAX_SHOWN: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    /// Admit the waiting requests without changing the session's policy.
    Once,
    /// Turn calls on for this session and allow the requested agents.
    Session,
    Decline,
}

/// What a refused request may do now.
#[derive(Debug, PartialEq, Eq)]
pub enum Gate {
    Approved,
    Declined,
    Pending,
}

/// Separate approval scopes so a `calls_disabled`/`policy_denied` approval
/// never silently authorizes a restricted preset (such as `astra-max`).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
enum ApprovalScope {
    Policy,
    Preset(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct ApprovalKey {
    request_id: String,
    scope: ApprovalScope,
}

/// Deferred MCP call held while waiting for owner approval of a restricted
/// preset; launched automatically on Allow or notified on Decline.
#[derive(Clone)]
pub struct DeferredCall {
    pub approval_id: String,
    pub requested: String,
    pub request: Request,
    pub preset: Option<String>,
    pub origin: CallOrigin,
}

/// Result of applying a human decision to the presented waiting requests.
pub struct DecidedBatch {
    /// Agents whose `calls_disabled`/`policy_denied` requests were decided.
    /// Only these may widen SessionTools on `Decision::Session`.
    pub policy_agents: Vec<String>,
    /// Deferred MCP calls whose preset approval was decided.
    pub deferred: Vec<DeferredCall>,
}

struct Waiting {
    approval_id: String,
    agent: String,
    purpose: Value,
    summary: String,
    reason: &'static str,
    preset: Option<String>,
    ttl: Duration,
    deferred: Option<DeferredCall>,
    seen: Instant,
}

#[derive(Default)]
struct Parent {
    waiting: HashMap<ApprovalKey, Waiting>,
    order: Vec<ApprovalKey>,
    /// Decided key -> (decision, when, its approval request id).
    decided: HashMap<ApprovalKey, (Decision, Instant, String)>,
    /// Advances whenever the waiting set changes.
    revision: u64,
}

impl Parent {
    fn prune(&mut self, now: Instant) {
        let before = self.waiting.len();
        self.waiting
            .retain(|_, waiting| now.duration_since(waiting.seen) < waiting.ttl);
        if self.waiting.len() != before {
            self.revision += 1;
        }
        self.order.retain(|key| self.waiting.contains_key(key));
        self.decided
            .retain(|_, (_, at, _)| now.duration_since(*at) < DECIDED_TTL);
    }

    fn is_empty(&self) -> bool {
        self.waiting.is_empty() && self.decided.is_empty()
    }
}

#[derive(Default)]
pub struct Approvals {
    parents: Mutex<HashMap<String, Parent>>,
}

fn approval_id() -> String {
    let mut bytes = [0u8; 12];
    rand::RngCore::fill_bytes(&mut rand::rngs::OsRng, &mut bytes);
    format!(
        "apr-{}",
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    )
}

/// A short, human label: the request's labels when it has any, else the
/// first line of its instruction.
fn summary(request: &Request) -> String {
    let text = if request.labels.is_empty() {
        request
            .instruction
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or_default()
            .to_owned()
    } else {
        request
            .labels
            .iter()
            .map(|(key, value)| format!("{key}={value}"))
            .collect::<Vec<_>>()
            .join(" ")
    };
    let mut short: String = text.chars().take(120).collect();
    if short.len() < text.len() {
        short.push('…');
    }
    short
}

impl Approvals {
    /// Record a policy-refused request (`calls_disabled` / `policy_denied`) and
    /// report what a person decided for it.
    pub fn refused(
        &self,
        parent: &str,
        request: &Request,
        agent: &str,
        reason: &'static str,
    ) -> Gate {
        self.refused_scoped(
            parent,
            request,
            agent,
            reason,
            ApprovalScope::Policy,
            None,
            None,
        )
        .0
    }

    /// Check whether a person already decided a restricted-preset approval for
    /// `(parent, request_id, preset)` without creating a new waiting prompt.
    pub fn check_preset(&self, parent: &str, request_id: &str, preset: &str) -> Option<Gate> {
        let now = Instant::now();
        let mut parents = self.parents.lock();
        let entry = parents.get_mut(parent)?;
        entry.prune(now);
        let key = ApprovalKey {
            request_id: request_id.to_owned(),
            scope: ApprovalScope::Preset(preset.to_owned()),
        };
        entry
            .decided
            .get(&key)
            .map(|(decision, _, _)| match decision {
                Decision::Decline => Gate::Declined,
                Decision::Once | Decision::Session => Gate::Approved,
            })
    }

    /// Record a restricted-preset request (`preset_approval_required`) and
    /// report what a person decided for it plus its `approval_request_id`.
    pub fn refused_preset(
        &self,
        parent: &str,
        request: &Request,
        agent: &str,
        preset: &str,
        deferred: Option<DeferredCall>,
    ) -> (Gate, Option<String>) {
        self.refused_scoped(
            parent,
            request,
            agent,
            PRESET_APPROVAL_REASON,
            ApprovalScope::Preset(preset.to_owned()),
            Some(preset.to_owned()),
            deferred,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn refused_scoped(
        &self,
        parent: &str,
        request: &Request,
        agent: &str,
        reason: &'static str,
        scope: ApprovalScope,
        preset: Option<String>,
        deferred: Option<DeferredCall>,
    ) -> (Gate, Option<String>) {
        let now = Instant::now();
        let ttl = if deferred.is_some() {
            MCP_WAITING_TTL
        } else {
            WAITING_TTL
        };
        let key = ApprovalKey {
            request_id: request.request_id.clone(),
            scope,
        };
        let mut parents = self.parents.lock();
        let entry = parents.entry(parent.to_owned()).or_default();
        entry.prune(now);
        match entry.decided.get(&key) {
            Some((Decision::Decline, _, id)) => return (Gate::Declined, Some(id.clone())),
            Some((_, _, id)) => return (Gate::Approved, Some(id.clone())),
            None => {}
        }
        if let Some(waiting) = entry.waiting.get_mut(&key) {
            waiting.seen = now;
            waiting.reason = reason;
            waiting.ttl = waiting.ttl.max(ttl);
            if waiting.deferred.is_none()
                && let Some(mut deferred) = deferred
            {
                deferred.approval_id = waiting.approval_id.clone();
                waiting.deferred = Some(deferred);
            }
            return (Gate::Pending, Some(waiting.approval_id.clone()));
        }
        if entry.waiting.len() >= MAX_WAITING {
            // Still pending for this agent, just not listed.
            return (Gate::Pending, None);
        }
        let id = approval_id();
        let deferred = deferred.map(|mut d| {
            d.approval_id = id.clone();
            d
        });
        entry.order.push(key.clone());
        entry.revision += 1;
        entry.waiting.insert(
            key,
            Waiting {
                approval_id: id.clone(),
                agent: agent.to_owned(),
                purpose: serde_json::to_value(request.purpose).unwrap_or(Value::Null),
                summary: summary(request),
                reason,
                preset,
                ttl,
                deferred,
                seen: now,
            },
        );
        (Gate::Pending, Some(id))
    }

    /// An admitted request no longer needs its decision. Returns the approval
    /// request id a person decided for it, if one did (preferring a preset
    /// approval id when both scopes were decided for the same request).
    pub fn admitted(&self, parent: &str, request_id: &str) -> Option<String> {
        let mut parents = self.parents.lock();
        let entry = parents.get_mut(parent)?;
        let matching_decided: Vec<ApprovalKey> = entry
            .decided
            .keys()
            .filter(|key| key.request_id == request_id)
            .cloned()
            .collect();
        let mut preset_id = None;
        let mut policy_id = None;
        for key in matching_decided {
            if let Some((_, _, id)) = entry.decided.remove(&key) {
                match key.scope {
                    ApprovalScope::Preset(_) => preset_id = Some(id),
                    ApprovalScope::Policy => policy_id = Some(id),
                }
            }
        }
        let before = entry.waiting.len();
        entry.waiting.retain(|key, _| key.request_id != request_id);
        if entry.waiting.len() != before {
            entry.revision += 1;
        }
        entry.order.retain(|key| key.request_id != request_id);
        if entry.is_empty() {
            parents.remove(parent);
        }
        preset_id.or(policy_id)
    }

    /// Apply a decision. With `presented`, only the presented requests that
    /// are still waiting are decided; later arrivals stay pending. Without it
    /// (a Web client older than the binding) every waiting request is decided,
    /// as before. Returns the decided batch, or `None` when none of the
    /// targeted requests is waiting any more.
    pub fn decide_batch(
        &self,
        parent: &str,
        decision: Decision,
        presented: Option<&[String]>,
    ) -> Option<DecidedBatch> {
        let now = Instant::now();
        let mut parents = self.parents.lock();
        let entry = parents.get_mut(parent)?;
        entry.prune(now);
        let targeted: Vec<ApprovalKey> = entry
            .order
            .iter()
            .filter(|key| {
                entry.waiting.get(*key).is_some_and(|waiting| {
                    presented.is_none_or(|presented| presented.contains(&waiting.approval_id))
                })
            })
            .cloned()
            .collect();
        if targeted.is_empty() {
            return None;
        }
        let mut policy_agents = BTreeSet::new();
        let mut deferred = Vec::new();
        for key in targeted {
            if let Some(waiting) = entry.waiting.remove(&key) {
                if matches!(key.scope, ApprovalScope::Policy) {
                    policy_agents.insert(waiting.agent);
                }
                if let Some(call) = waiting.deferred {
                    deferred.push(call);
                }
                entry
                    .decided
                    .insert(key, (decision, now, waiting.approval_id));
            }
        }
        entry.order.retain(|key| entry.waiting.contains_key(key));
        entry.revision += 1;
        Some(DecidedBatch {
            policy_agents: policy_agents.into_iter().collect(),
            deferred,
        })
    }

    #[cfg(test)]
    pub fn decide(
        &self,
        parent: &str,
        decision: Decision,
        presented: Option<&[String]>,
    ) -> Option<Vec<String>> {
        self.decide_batch(parent, decision, presented)
            .map(|batch| batch.policy_agents)
    }

    /// Whether a person is still being asked about this request.
    pub fn waiting(&self, parent: &str, request_id: &str) -> bool {
        let now = Instant::now();
        let mut parents = self.parents.lock();
        parents.get_mut(parent).is_some_and(|entry| {
            entry.prune(now);
            entry.waiting.keys().any(|key| key.request_id == request_id)
        })
    }

    /// Parent session IDs that currently have at least one live waiting prompt
    /// (used to push active approvals when a WebSocket client connects).
    pub fn active_parents(&self) -> Vec<String> {
        let now = Instant::now();
        let mut parents = self.parents.lock();
        parents.retain(|_, entry| {
            entry.prune(now);
            !entry.is_empty()
        });
        parents
            .iter()
            .filter(|(_, entry)| !entry.waiting.is_empty())
            .map(|(parent, _)| parent.clone())
            .collect()
    }

    /// The parent's prompt, or `None` when nothing waits.
    pub fn view(&self, parent: &str, caller: &str) -> Option<Value> {
        let now = Instant::now();
        let mut parents = self.parents.lock();
        let entry = parents.get_mut(parent)?;
        entry.prune(now);
        if entry.waiting.is_empty() {
            if entry.is_empty() {
                parents.remove(parent);
            }
            return None;
        }
        let waiting: Vec<&Waiting> = entry
            .order
            .iter()
            .filter_map(|key| entry.waiting.get(key))
            .collect();
        let agents: BTreeSet<&str> = waiting.iter().map(|item| item.agent.as_str()).collect();
        // Session-wide off outranks target policy denial, which outranks preset approval.
        let reason = if waiting.iter().any(|item| item.reason == "calls_disabled") {
            "calls_disabled"
        } else if waiting.iter().any(|item| item.reason == "policy_denied") {
            "policy_denied"
        } else {
            PRESET_APPROVAL_REASON
        };
        let ttl_ms = waiting
            .iter()
            .map(|item| {
                item.ttl
                    .saturating_sub(now.duration_since(item.seen))
                    .as_millis() as u64
            })
            .max()
            .unwrap_or(WAITING_TTL.as_millis() as u64)
            .max(1);
        Some(json!({
            "schema": 1,
            "caller": caller,
            "reason": reason,
            "requests": waiting.len(),
            "agents": agents,
            "items": waiting.iter().take(MAX_SHOWN).map(|item| {
                let mut obj = json!({
                    "approval_request_id": item.approval_id,
                    "agent": item.agent,
                    "purpose": item.purpose,
                    "summary": item.summary,
                });
                if let Some(preset) = item.preset.as_deref() {
                    obj["preset"] = json!(preset);
                }
                obj
            }).collect::<Vec<_>>(),
            // Every request this prompt presents, including those beyond the
            // shown items: a decision binds to exactly this set.
            "request_ids": waiting.iter().map(|item| item.approval_id.as_str()).collect::<Vec<_>>(),
            "prompt_revision": entry.revision,
            "ttl_ms": ttl_ms,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(id: &str) -> Request {
        serde_json::from_value(json!({
            "schema": 1,
            "request_id": id,
            "purpose": "review",
            "instruction": "\n  Review the change\nmore",
            "context": {"scope": "current-worktree"},
            "access": "read-only",
            "conversation": {"mode": "fresh"},
        }))
        .unwrap()
    }

    #[test]
    fn waiting_requests_share_one_prompt_and_one_decision() {
        let approvals = Approvals::default();
        assert_eq!(
            approvals.refused("p", &request("r1"), "codex", "calls_disabled"),
            Gate::Pending
        );
        assert_eq!(
            approvals.refused("p", &request("r2"), "claude-code", "policy_denied"),
            Gate::Pending
        );
        assert_eq!(
            approvals.refused("p", &request("r1"), "codex", "calls_disabled"),
            Gate::Pending
        );
        let view = approvals.view("p", "claude-code").unwrap();
        assert_eq!(view["requests"], 2);
        assert_eq!(view["reason"], "calls_disabled");
        assert_eq!(view["items"][0]["summary"], "Review the change");
        assert_eq!(
            approvals.decide("p", Decision::Once, None),
            Some(vec!["claude-code".to_owned(), "codex".to_owned()])
        );
        assert!(approvals.view("p", "claude-code").is_none());
        assert_eq!(
            approvals.refused("p", &request("r1"), "codex", "calls_disabled"),
            Gate::Approved
        );
        assert!(
            approvals
                .admitted("p", "r1")
                .is_some_and(|id| id.starts_with("apr-"))
        );
        // Admission consumes a once-approval.
        assert_eq!(
            approvals.refused("p", &request("r1"), "codex", "calls_disabled"),
            Gate::Pending
        );
        assert_eq!(
            approvals
                .decide("p", Decision::Decline, None)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            approvals.refused("p", &request("r1"), "codex", "calls_disabled"),
            Gate::Declined
        );
        assert!(approvals.decide("other", Decision::Once, None).is_none());
    }

    // T10: a request that arrives after the prompt was presented is not
    // admitted by the earlier "once"; it gets a refreshed prompt.
    #[test]
    fn t10_a_decision_binds_to_the_presented_requests_only() {
        let approvals = Approvals::default();
        approvals.refused("p", &request("r1"), "codex", "calls_disabled");
        let shown = approvals.view("p", "claude-code").unwrap();
        let presented: Vec<String> = shown["request_ids"]
            .as_array()
            .unwrap()
            .iter()
            .map(|id| id.as_str().unwrap().to_owned())
            .collect();
        assert_eq!(presented.len(), 1);
        assert_eq!(
            shown["items"][0]["approval_request_id"],
            presented[0].as_str()
        );
        let revision = shown["prompt_revision"].as_u64().unwrap();
        // r2 arrives after the person saw the prompt.
        approvals.refused("p", &request("r2"), "claude-code", "calls_disabled");
        let refreshed = approvals.view("p", "claude-code").unwrap();
        assert!(refreshed["prompt_revision"].as_u64().unwrap() > revision);
        assert_eq!(
            approvals.decide("p", Decision::Once, Some(&presented)),
            Some(vec!["codex".to_owned()])
        );
        assert_eq!(
            approvals.refused("p", &request("r1"), "codex", "calls_disabled"),
            Gate::Approved
        );
        assert_eq!(
            approvals.refused("p", &request("r2"), "claude-code", "calls_disabled"),
            Gate::Pending,
            "the late request did not inherit the once"
        );
        let after = approvals.view("p", "claude-code").unwrap();
        assert_eq!(after["requests"], 1);
        assert_eq!(after["items"][0]["agent"], "claude-code");
        // A stale presented set (nothing it names still waits) decides nothing.
        assert_eq!(
            approvals.decide("p", Decision::Once, Some(&presented)),
            None
        );
        assert_eq!(
            approvals.refused("p", &request("r2"), "claude-code", "calls_disabled"),
            Gate::Pending
        );
    }

    #[test]
    fn t10_expired_prompts_and_decisions_are_not_actionable() {
        let approvals = Approvals::default();
        approvals.refused("p", &request("r1"), "codex", "calls_disabled");
        let presented: Vec<String> = approvals.view("p", "codex").unwrap()["request_ids"]
            .as_array()
            .unwrap()
            .iter()
            .map(|id| id.as_str().unwrap().to_owned())
            .collect();
        {
            let mut parents = approvals.parents.lock();
            let entry = parents.get_mut("p").unwrap();
            for waiting in entry.waiting.values_mut() {
                waiting.seen = Instant::now().checked_sub(WAITING_TTL).unwrap();
            }
        }
        assert!(
            approvals.view("p", "codex").is_none(),
            "an expired prompt disappears"
        );
        assert_eq!(
            approvals.decide("p", Decision::Once, Some(&presented)),
            None
        );
        approvals.refused("p", &request("r3"), "codex", "calls_disabled");
        approvals.decide("p", Decision::Once, None).unwrap();
        {
            let mut parents = approvals.parents.lock();
            let entry = parents.get_mut("p").unwrap();
            for decided in entry.decided.values_mut() {
                decided.1 = Instant::now().checked_sub(DECIDED_TTL).unwrap();
            }
        }
        assert_eq!(
            approvals.refused("p", &request("r3"), "codex", "calls_disabled"),
            Gate::Pending,
            "a decision older than 30 minutes is not applied"
        );
    }

    #[test]
    fn preset_approval_is_isolated_from_policy_approval_and_carries_deferred_call() {
        let approvals = Approvals::default();
        let req = request("r-astra");
        // Policy approval (`calls_disabled`) for r-astra must NOT satisfy preset approval.
        assert_eq!(
            approvals.refused("p", &req, "codex", "calls_disabled"),
            Gate::Pending
        );
        approvals.decide("p", Decision::Once, None).unwrap();
        assert_eq!(
            approvals.refused("p", &req, "codex", "calls_disabled"),
            Gate::Approved
        );
        assert_eq!(approvals.check_preset("p", "r-astra", "astra-max"), None);

        // Now ask for Astra Max preset approval with a deferred MCP call.
        let deferred = DeferredCall {
            approval_id: String::new(),
            requested: "codex".into(),
            request: req.clone(),
            preset: Some("astra-max".into()),
            origin: CallOrigin::Mcp {
                action: "review.start".into(),
                operation: "r-astra".into(),
            },
        };
        let (gate, apr_id) =
            approvals.refused_preset("p", &req, "codex", "astra-max", Some(deferred));
        assert_eq!(gate, Gate::Pending);
        let apr_id = apr_id.expect("approval id");
        assert!(approvals.active_parents().contains(&"p".to_owned()));
        let view = approvals.view("p", "claude-code").unwrap();
        assert_eq!(view["reason"], PRESET_APPROVAL_REASON);
        assert_eq!(view["items"][0]["preset"], "astra-max");
        assert!(view["ttl_ms"].as_u64().unwrap() > WAITING_TTL.as_millis() as u64);

        // Even if an older client sends Decision::Session, preset approvals never widen policy_agents.
        let batch = approvals
            .decide_batch("p", Decision::Session, Some(std::slice::from_ref(&apr_id)))
            .unwrap();
        assert!(batch.policy_agents.is_empty());
        assert_eq!(batch.deferred.len(), 1);
        assert_eq!(batch.deferred[0].approval_id, apr_id);
        assert_eq!(batch.deferred[0].preset.as_deref(), Some("astra-max"));
        assert!(approvals.active_parents().is_empty());

        // Check returns Approved for astra-max (not for a different preset).
        assert_eq!(
            approvals.check_preset("p", "r-astra", "astra-max"),
            Some(Gate::Approved)
        );
        assert_eq!(approvals.check_preset("p", "r-astra", "fable-max"), None);
        // Consuming admission returns the preset approval id and clears both scopes.
        assert_eq!(
            approvals.admitted("p", "r-astra").as_deref(),
            Some(apr_id.as_str())
        );
        assert_eq!(approvals.check_preset("p", "r-astra", "astra-max"), None);
    }
}
