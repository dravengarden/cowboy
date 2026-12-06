//! Legacy Sol delegation state. Keep the schema and exact prompt-bound text
//! for mixed releases, delivery reconciliation and native-context retirement.
//! No new guidance claims are made.

use crate::{agent_model::Event, model::Envelope};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The old per-session opt-in. It survives only as a native-context
/// transition marker, including on a native fork of a legacy session.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct LegacySetting {
    pub schema: u16,
    pub revision: u64,
    pub enabled: bool,
}

impl Default for LegacySetting {
    fn default() -> Self {
        Self {
            schema: 1,
            revision: 0,
            enabled: false,
        }
    }
}

impl LegacySetting {
    pub fn decode(raw: Value) -> Option<Self> {
        let document: Self = serde_json::from_value(raw).ok()?;
        (document.schema == 1).then_some(document)
    }
}

pub fn setting_key(id: &str) -> String {
    format!(
        "{}{id}",
        crate::model::settings_keys::SESSION_SOL_DELEGATION_PREFIX
    )
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeliveryState {
    pub delivered: Option<bool>,
    pub epoch: u64,
    pub claimed: Option<Claim>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Claim {
    pub cmid: String,
    pub target: bool,
    /// The exact (wrapped) block handed to the native agent, including when
    /// the Controller restarts with a different version of the guidance.
    pub text: String,
}

pub fn key(id: &str) -> String {
    format!(
        "{}{id}",
        crate::model::settings_keys::SESSION_SOL_DELEGATION_DELIVERY_PREFIX
    )
}

impl DeliveryState {
    /// Either a confirmed delta or an unresolved claim indicates that
    /// legacy guidance may still be present in the native context. An empty
    /// delivery document retained for its epoch is not a transition marker.
    pub fn has_legacy_state(&self) -> bool {
        self.delivered.is_some() || self.claimed.is_some()
    }

    pub fn claim_for(&self, cmid: Option<&str>) -> Option<&Claim> {
        self.claimed
            .as_ref()
            .filter(|claim| cmid == Some(claim.cmid.as_str()))
    }
}

fn is_claimed_block(block: &Value, claim: &Claim) -> bool {
    block["type"] == "text" && block["text"].as_str() == Some(claim.text.as_str())
}

/// Remove at most one block, and only at the trailing position. The caller
/// supplies the record for the returned prompt's own cmid, not an arbitrary
/// string that happens to look like a reminder.
pub fn strip_claimed(content: &mut Vec<Value>, state: &DeliveryState) -> bool {
    if state.claimed.as_ref().is_some_and(|claim| {
        content
            .last()
            .is_some_and(|block| is_claimed_block(block, claim))
    }) {
        content.pop();
        true
    } else {
        false
    }
}

pub fn reset_on_boundary(state: &mut DeliveryState) {
    state.epoch = state.epoch.saturating_add(1);
    state.delivered = None;
    state.claimed = None;
}

fn update_kind(event: &Event) -> Option<&str> {
    match event {
        Event::Update { update } => update["sessionUpdate"].as_str(),
        _ => None,
    }
}

pub fn is_agent_output(event: &Event) -> bool {
    matches!(
        update_kind(event),
        Some("agent_message_chunk" | "agent_thought_chunk" | "tool_call")
    )
}

fn turn_boundary(event: &Event) -> bool {
    matches!(event, Event::TurnEnd { .. })
        || matches!(
            update_kind(event),
            Some("context_cleared" | crate::context_rollover::MARKER)
        )
}

fn ordinary_echo(envelope: &Envelope) -> Option<&Value> {
    match &envelope.event {
        Event::Update { update }
            if update["sessionUpdate"] == "user_message_chunk"
                && update
                    .pointer("/_meta/cowboyDelivery")
                    .and_then(Value::as_str)
                    != Some("current_turn") =>
        {
            Some(update)
        }
        _ => None,
    }
}

/// The worker tags the first echoed block with the dispatch cmid; its
/// continuation blocks (including the trailing reminder) can be untagged.
/// A later turn, a context boundary or an unrelated echo cannot confirm a
/// claim. Steers are part of the current turn, never carriers themselves.
pub fn confirm_on_agent_output(
    state: &mut DeliveryState,
    history: &[Envelope],
    event: &Event,
) -> bool {
    if !is_agent_output(event) {
        return false;
    }
    let Some(claim) = state.claimed.as_ref() else {
        return false;
    };
    let mut carried = false;
    for envelope in history.iter().rev() {
        if turn_boundary(&envelope.event) {
            return false;
        }
        let Some(update) = ordinary_echo(envelope) else {
            continue;
        };
        carried |= is_claimed_block(&update["content"], claim);
        if let Some(cmid) = envelope.cmid.as_deref() {
            if cmid != claim.cmid || !carried {
                return false;
            }
            state.delivered = Some(claim.target);
            state.claimed = None;
            return true;
        }
    }
    false
}

/// Repair the interval where an answer was recorded before its delivery
/// confirmation reached the store. No inference from status or provenance
/// alone: an actual carrying echo and subsequent output must be present.
pub fn confirm_from_history(state: &mut DeliveryState, history: &[Envelope]) -> bool {
    let Some(claim) = state.claimed.as_ref() else {
        return false;
    };
    let Some(start) = history.iter().rposition(|entry| {
        entry.cmid.as_deref() == Some(claim.cmid.as_str()) && ordinary_echo(entry).is_some()
    }) else {
        return false;
    };
    for (index, entry) in history.iter().enumerate().skip(start + 1) {
        if turn_boundary(&entry.event) || (entry.cmid.is_some() && ordinary_echo(entry).is_some()) {
            return false;
        }
        if confirm_on_agent_output(state, &history[start..index], &entry.event) {
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{Hub, SessionOrigin};
    use serde_json::json;

    fn pending() -> DeliveryState {
        DeliveryState {
            epoch: 7,
            delivered: None,
            claimed: Some(Claim {
                cmid: "carrying".into(),
                target: true,
                text: "<system-reminder>\nCowboy delegation: saved text\n</system-reminder>".into(),
            }),
        }
    }

    fn block(text: &str) -> Value {
        json!({"type":"text","text":text})
    }

    fn event(kind: &str) -> Event {
        Event::Update {
            update: json!({"sessionUpdate":kind}),
        }
    }

    fn echo(cmid: Option<&str>, text: &str, steer: bool) -> Envelope {
        let mut update = json!({"sessionUpdate":"user_message_chunk","content":block(text)});
        if steer {
            update["_meta"] = json!({"cowboyDelivery":"current_turn"});
        }
        Envelope {
            session_id: "s".into(),
            seq: 0,
            cmid: cmid.map(str::to_owned),
            event: Event::Update { update },
        }
    }

    #[test]
    fn sol_delegation_delivery_strips_exactly_one_suffix_for_its_own_cmid() {
        let hub = Hub::new();
        hub.create_local_session(
            "s".into(),
            "codex".into(),
            "/tmp".into(),
            "test".into(),
            SessionOrigin::Web,
            false,
        );
        let state = pending();
        let reminder = block(&state.claimed.as_ref().unwrap().text);
        hub.load_settings(vec![(key("s"), json!(state))]);

        let repeated = vec![
            reminder.clone(),
            block("authored"),
            reminder.clone(),
            reminder.clone(),
        ];
        let stripped =
            crate::session_context::without_preamble(&hub, "s", Some("carrying"), repeated.clone());
        assert_eq!(stripped, repeated[..3]);
        for cmid in [None, Some("another")] {
            assert_eq!(
                crate::session_context::without_preamble(&hub, "s", cmid, repeated.clone()),
                repeated
            );
        }

        let interior = vec![reminder, block("not a generated suffix")];
        assert_eq!(
            crate::session_context::without_preamble(&hub, "s", Some("carrying"), interior.clone()),
            interior
        );
    }

    #[test]
    fn sol_delegation_delivery_confirmation_belongs_to_the_carrying_turn() {
        let state = pending();
        let saved = &state.claimed.as_ref().unwrap().text;
        let carrier = vec![
            echo(Some("carrying"), "question", false),
            echo(None, saved, false),
        ];
        let with_end = |event| {
            let mut log = carrier.clone();
            log.push(Envelope {
                session_id: "s".into(),
                seq: 2,
                cmid: None,
                event,
            });
            log
        };
        let unrelated = [
            vec![],
            vec![
                echo(Some("other"), "question", false),
                echo(None, saved, false),
            ],
            vec![echo(Some("carrying"), "question", false)], // no trailing reminder
            vec![echo(Some("carrying"), saved, true)],       // steering never carries
            with_end(Event::TurnEnd {
                stop_reason: "cancelled".into(),
                usage: None,
            }),
            with_end(event("context_cleared")),
            with_end(event(crate::context_rollover::MARKER)),
        ];
        for history in unrelated {
            let mut test = state.clone();
            assert!(!confirm_on_agent_output(
                &mut test,
                &history,
                &event("agent_message_chunk")
            ));
            assert_eq!(test, state);
        }
        let mut later = carrier.clone();
        later.push(echo(Some("new-prompt"), "different", false));
        assert!(!confirm_on_agent_output(
            &mut state.clone(),
            &later,
            &event("tool_call")
        ));
        let mut steered = carrier;
        steered.push(echo(Some("steer"), "direction", true));
        for kind in ["agent_message_chunk", "agent_thought_chunk", "tool_call"] {
            let mut confirmed = state.clone();
            assert!(confirm_on_agent_output(
                &mut confirmed,
                &steered,
                &event(kind)
            ));
            assert_eq!(confirmed.delivered, Some(true));
            assert_eq!(confirmed.epoch, 7);
            assert!(confirmed.claimed.is_none());
        }
        for kind in ["usage_update", "plan", "tool_call_update"] {
            let mut test = state.clone();
            assert!(!confirm_on_agent_output(&mut test, &steered, &event(kind)));
            assert_eq!(test, state);
        }
    }
}
