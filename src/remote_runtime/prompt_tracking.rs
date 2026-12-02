//! Controller-held in-flight prompt registry for [`super::RemoteRuntime`].
//!
//! Tracks exact `(command_id, turn_id, session_id, cmid, content, origin,
//! initiator)` handed off by this Controller BEFORE enqueueing into `pending`,
//! so worker `UndeliveredPrompt` receipts can restore Owner provenance ONLY
//! when matching an un-echoed, unfinished command this Controller actually
//! sent, using the Controller's own `content` rather than worker-supplied text.
//!
//! Entries stay live across `TurnStarted` (because the worker emits
//! `TurnStarted` before forwarding the prompt to the ACP thread, where
//! cold-start salvage emits `UndeliveredPrompt`) and retire on the matching
//! `user_message_chunk` echo, the matching `TurnEnded { turn_id }`, a
//! `CommandAck` rejection, `UndeliveredPrompt` consumption, or shutdown.

use std::collections::{HashMap, VecDeque};

use serde::{Deserialize, Serialize};

use crate::prompt_origin::DeliveryOrigin;
use crate::runtime_wire::RuntimeEvent;

use super::Shared;

const MAX_IN_FLIGHT_PROMPTS: usize = 2048;
const MAX_PERSISTED_IN_FLIGHT_PER_SESSION: usize = 32;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct InFlightPrompt {
    pub(super) session_id: String,
    pub(super) turn_id: String,
    pub(super) cmid: Option<String>,
    pub(super) content: Vec<serde_json::Value>,
    pub(super) origin: Option<DeliveryOrigin>,
    pub(super) initiator: Option<DeliveryOrigin>,
    /// Confirmed effective model captured at prompt dispatch for turn-bound
    /// 429 refusal attribution (`docs/antigravity-d3-background-commands.md` §7.2).
    pub(super) model: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct PersistedInFlightPrompt {
    command_id: String,
    prompt: InFlightPrompt,
}

#[derive(Default)]
pub(super) struct InFlightPrompts {
    entries: HashMap<String, InFlightPrompt>,
    order: VecDeque<String>,
    /// Turn-bound confirmed effective model keyed by `(session_id, turn_id)`.
    /// Survives `user_message_chunk` echo so `TurnEnded` receives the exact
    /// model that ran the turn even if the user switched models mid-turn.
    turn_models: HashMap<(String, String), Option<String>>,
    turn_model_order: VecDeque<(String, String)>,
}

impl InFlightPrompts {
    pub(super) fn record(&mut self, command_id: String, entry: InFlightPrompt) {
        let turn_key = (entry.session_id.clone(), entry.turn_id.clone());
        if self.turn_models.contains_key(&turn_key) {
            self.turn_model_order.retain(|k| k != &turn_key);
        }
        while self.turn_model_order.len() >= MAX_IN_FLIGHT_PROMPTS {
            if let Some(oldest) = self.turn_model_order.pop_front() {
                self.turn_models.remove(&oldest);
            }
        }
        self.turn_model_order.push_back(turn_key.clone());
        self.turn_models.insert(turn_key, entry.model.clone());

        if self.entries.contains_key(&command_id) {
            self.order.retain(|id| id != &command_id);
        }
        while self.order.len() >= MAX_IN_FLIGHT_PROMPTS {
            if let Some(oldest) = self.order.pop_front() {
                self.entries.remove(&oldest);
            }
        }
        self.order.push_back(command_id.clone());
        self.entries.insert(command_id, entry);
    }

    pub(super) fn take_turn_model(&mut self, session_id: &str, turn_id: &str) -> Option<String> {
        let key = (session_id.to_owned(), turn_id.to_owned());
        self.turn_model_order.retain(|k| k != &key);
        self.turn_models.remove(&key).flatten()
    }

    pub(super) fn take_command(&mut self, command_id: &str) -> Option<InFlightPrompt> {
        let entry = self.entries.remove(command_id)?;
        self.order.retain(|id| id != command_id);
        Some(entry)
    }

    pub(super) fn take_matching(
        &mut self,
        command_id: &str,
        session_id: &str,
        cmid: Option<&str>,
    ) -> Option<InFlightPrompt> {
        let matches = self
            .entries
            .get(command_id)
            .is_some_and(|entry| entry.session_id == session_id && entry.cmid.as_deref() == cmid);
        if !matches {
            return None;
        }
        self.take_command(command_id)
    }

    pub(super) fn retire_command(&mut self, command_id: &str) {
        let _ = self.take_command(command_id);
    }

    pub(super) fn retire_cmid(&mut self, session_id: &str, cmid: &str) {
        let matching_keys: Vec<String> = self
            .entries
            .iter()
            .filter(|(_, entry)| {
                entry.session_id == session_id && entry.cmid.as_deref() == Some(cmid)
            })
            .map(|(key, _)| key.clone())
            .collect();
        for key in matching_keys {
            self.entries.remove(&key);
            self.order.retain(|id| id != &key);
        }
    }

    pub(super) fn retire_turn(&mut self, session_id: &str, turn_id: &str) {
        let matching_keys: Vec<String> = self
            .entries
            .iter()
            .filter(|(_, entry)| entry.session_id == session_id && entry.turn_id == turn_id)
            .map(|(key, _)| key.clone())
            .collect();
        for key in matching_keys {
            self.entries.remove(&key);
            self.order.retain(|id| id != &key);
        }
    }

    pub(super) fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
        self.turn_models.clear();
        self.turn_model_order.clear();
    }
}

/// Confirmed effective model of `session_id` at prompt dispatch. Returns `None`
/// whenever a model switch is still in flight, unconfirmed, or disagrees
/// between durable preference and the agent's last reported options.
fn confirmed_dispatch_model(hub: &crate::core::Hub, session_id: &str) -> Option<String> {
    if hub.config_option_change_pending(session_id, "model") {
        return None;
    }
    let advertised = hub
        .persisted_config_options(session_id)
        .and_then(|options| {
            options
                .as_array()?
                .iter()
                .find(|opt| opt.get("id").and_then(serde_json::Value::as_str) == Some("model"))?
                .get("currentValue")?
                .as_str()
                .map(str::to_owned)
        })
        .filter(|m| !m.trim().is_empty());
    let preferred = hub
        .config_preferences(session_id)
        .and_then(|prefs| prefs.get("model")?.as_str().map(str::to_owned))
        .filter(|m| !m.trim().is_empty());
    match (advertised, preferred) {
        (Some(adv), Some(pref)) if adv == pref => Some(adv),
        (Some(adv), None) => Some(adv),
        _ => None,
    }
}

/// Non-owner provenance implied by a Controller-reserved `cmid` prefix, used
/// when a Controller-owned command's dispatch row was evicted from the bounded
/// in-memory Hub cache or when handling a post-restart fallback for a reserved
/// non-owner dispatch.
pub(super) fn reserved_origin_for_cmid(cmid: &str) -> Option<DeliveryOrigin> {
    if crate::agent_model::is_reserved_call_notice_cmid(cmid)
        || cmid.starts_with(crate::core::MANAGED_CALL_CMID_PREFIX)
    {
        Some(DeliveryOrigin::cowboy("managed_call"))
    } else if cmid.starts_with(crate::agent_model::PEER_NOTICE_PREFIX) {
        Some(DeliveryOrigin::cowboy("session_notice"))
    } else if cmid.starts_with("cowboy-superagent:") {
        Some(DeliveryOrigin::cowboy("superagent"))
    } else {
        None
    }
}

/// Build an [`InFlightPrompt`] from Hub provenance outside runtime locks so
/// callers can insert it into `shared.in_flight_prompts` (a leaf mutex) right
/// before inserting into `shared.pending`.
pub(super) fn prepare_sent_prompt(
    hub: &crate::core::Hub,
    session_id: &str,
    turn_id: &str,
    cmid: Option<&str>,
    content: &[serde_json::Value],
) -> InFlightPrompt {
    let (origin, initiator) = provenance_from_hub_or_reserved(hub, session_id, cmid);
    let model = confirmed_dispatch_model(hub, session_id);
    InFlightPrompt {
        session_id: session_id.to_owned(),
        turn_id: turn_id.to_owned(),
        cmid: cmid.map(str::to_owned),
        content: content.to_vec(),
        origin,
        initiator,
        model,
    }
}

fn persisted_key(session_id: &str) -> String {
    format!(
        "{}{session_id}",
        crate::core::settings_keys::SESSION_IN_FLIGHT_PROMPTS_PREFIX
    )
}

fn load_persisted(hub: &crate::core::Hub, session_id: &str) -> Vec<PersistedInFlightPrompt> {
    hub.setting(&persisted_key(session_id))
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

fn store_persisted(hub: &crate::core::Hub, session_id: &str, entries: &[PersistedInFlightPrompt]) {
    let value = if entries.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::to_value(entries).unwrap_or(serde_json::Value::Null)
    };
    hub.set_setting(persisted_key(session_id), value);
}

/// Durably record a Controller-owned in-flight prompt (including `cmid: None`)
/// so a post-restart `UndeliveredPrompt` can still authenticate `(command_id,
/// session_id, cmid)` and restore Controller-owned content and provenance (R4-#8).
pub(super) fn persist_in_flight_prompt(
    hub: &crate::core::Hub,
    session_id: &str,
    command_id: &str,
    prompt: &InFlightPrompt,
) {
    let mut entries = load_persisted(hub, session_id);
    entries.retain(|entry| entry.command_id != command_id);
    while entries.len() >= MAX_PERSISTED_IN_FLIGHT_PER_SESSION {
        entries.remove(0);
    }
    entries.push(PersistedInFlightPrompt {
        command_id: command_id.to_owned(),
        prompt: prompt.clone(),
    });
    store_persisted(hub, session_id, &entries);
}

pub(super) fn retire_persisted_command(hub: &crate::core::Hub, session_id: &str, command_id: &str) {
    let mut entries = load_persisted(hub, session_id);
    let before = entries.len();
    entries.retain(|entry| entry.command_id != command_id);
    if entries.len() != before {
        store_persisted(hub, session_id, &entries);
    }
}

fn retire_persisted_cmid(hub: &crate::core::Hub, session_id: &str, cmid: &str) {
    let mut entries = load_persisted(hub, session_id);
    let before = entries.len();
    entries.retain(|entry| entry.prompt.cmid.as_deref() != Some(cmid));
    if entries.len() != before {
        store_persisted(hub, session_id, &entries);
    }
}

fn retire_persisted_turn(hub: &crate::core::Hub, session_id: &str, turn_id: &str) {
    let mut entries = load_persisted(hub, session_id);
    let before = entries.len();
    entries.retain(|entry| entry.prompt.turn_id != turn_id);
    if entries.len() != before {
        store_persisted(hub, session_id, &entries);
    }
}

fn take_persisted_matching(
    hub: &crate::core::Hub,
    session_id: &str,
    command_id: &str,
    cmid: Option<&str>,
) -> Option<InFlightPrompt> {
    let mut entries = load_persisted(hub, session_id);
    let pos = entries.iter().position(|entry| {
        entry.command_id == command_id
            && entry.prompt.session_id == session_id
            && entry.prompt.cmid.as_deref() == cmid
    })?;
    let removed = entries.remove(pos);
    store_persisted(hub, session_id, &entries);
    Some(removed.prompt)
}

/// Retire a tracked prompt from both in-memory and durable Controller state.
pub(super) fn retire_command(shared: &Shared, session_id: &str, command_id: &str) {
    shared.in_flight_prompts.lock().retire_command(command_id);
    retire_persisted_command(&shared.hub, session_id, command_id);
}

/// Retire tracked in-flight prompts once the worker confirms delivery via a
/// matching `user_message_chunk` echo or finishes the turn via `TurnEnded`.
///
/// Intentionally does NOT retire on `TurnStarted`: the worker emits
/// `TurnStarted` before forwarding the prompt to the ACP thread, and cold-start
/// salvage emits `UndeliveredPrompt` after `TurnStarted`.
pub(super) fn observe_worker_event(shared: &Shared, session_id: &str, event: &RuntimeEvent) {
    match event {
        RuntimeEvent::TurnEnded { turn_id, .. } => {
            shared
                .in_flight_prompts
                .lock()
                .retire_turn(session_id, turn_id);
            retire_persisted_turn(&shared.hub, session_id, turn_id);
        }
        RuntimeEvent::Update {
            update,
            cmid: Some(id),
        } if update
            .get("sessionUpdate")
            .and_then(serde_json::Value::as_str)
            == Some("user_message_chunk") =>
        {
            shared.in_flight_prompts.lock().retire_cmid(session_id, id);
            retire_persisted_cmid(&shared.hub, session_id, id);
        }
        _ => {}
    }
}

/// Look up provenance for a Controller-owned `CoreCommand::Prompt` (from
/// `shared.pending`, never worker-authored) when rejected or parked on recovery.
pub(super) fn provenance_for_controller_command(
    shared: &Shared,
    session_id: &str,
    command_id: &str,
    cmid: Option<&str>,
) -> (Option<DeliveryOrigin>, Option<DeliveryOrigin>) {
    let tracked = shared.in_flight_prompts.lock().take_command(command_id);
    retire_persisted_command(&shared.hub, session_id, command_id);
    if let Some(tracked) = tracked
        && tracked.session_id == session_id
    {
        return (tracked.origin, tracked.initiator);
    }
    provenance_from_hub_or_reserved(&shared.hub, session_id, cmid)
}

pub(super) fn provenance_from_hub_or_reserved(
    hub: &crate::core::Hub,
    session_id: &str,
    cmid: Option<&str>,
) -> (Option<DeliveryOrigin>, Option<DeliveryOrigin>) {
    cmid.and_then(|id| hub.prompt_dispatch_record(session_id, id))
        .map(|record| (Some(record.origin), Some(record.trigger)))
        .or_else(|| {
            cmid.and_then(reserved_origin_for_cmid)
                .map(|origin| (Some(origin.clone()), Some(origin)))
        })
        .unwrap_or((None, None))
}

fn join_content_text(content: &[serde_json::Value]) -> String {
    content
        .iter()
        .filter_map(|value| value.get("text").and_then(serde_json::Value::as_str))
        .collect::<Vec<_>>()
        .join(
            "
",
        )
}

/// Handle a worker-reported `RuntimeEvent::UndeliveredPrompt` (non-`call-notice:`).
///
/// - If `(command_id, session_id, cmid)` matches an un-echoed entry this
///   Controller actually sent, consume that entry and requeue the Controller's
///   OWN `content` and recorded `(origin, initiator)` — ignoring worker text.
/// - Otherwise, if `cmid` is an un-echoed hydrated pending echo (e.g. across a
///   Controller restart), consume it once and:
///   - for `cowboy-superagent:`, abandon without requeue (matching
///     `Hub::requeue_prompt`'s no-replay supervision contract);
///   - for `call-notice:`, drop (call notices use durable `notice_recovery`);
///   - for other reserved prefixes (`managed-call:`, `session-notice:`), keep
///     the reserved `cmid` with its non-owner `reserved_origin_for_cmid`;
///   - for unreserved `cmid`s, downgrade to `Cowboy("worker_requeue")` and
///     strip `cmid = None` so worker-supplied text can never mint Owner
///     provenance or collide with immutable records.
/// - Otherwise (already echoed, forged, or replayed), drop without requeuing.
fn requeue_tracked_undelivered(
    hub: &crate::core::Hub,
    session_id: &str,
    command_id: &str,
    tracked: InFlightPrompt,
    error: String,
) {
    if tracked.cmid.as_deref().is_some_and(|id| {
        hub.is_cmid_already_echoed(session_id, id) || hub.is_cmid_parked_or_fenced(session_id, id)
    }) {
        tracing::warn!(
            session = %session_id,
            %command_id,
            "dropping UndeliveredPrompt for already-echoed or parked-draft dispatch"
        );
        return;
    }
    let text = join_content_text(&tracked.content);
    hub.requeue_prompt(
        session_id,
        text,
        tracked.content,
        tracked.cmid,
        tracked.origin,
        tracked.initiator,
    );
    hub.broadcast_error(Some(session_id.to_owned()), error);
}

pub(super) fn handle_undelivered_prompt(
    shared: &Shared,
    session_id: &str,
    command_id: &str,
    cmid: Option<&str>,
    content: Vec<serde_json::Value>,
    error: String,
) {
    if !shared.hub.accepts_runtime_projection(session_id) {
        return;
    }
    let tracked = if let Some(tracked) = shared
        .in_flight_prompts
        .lock()
        .take_matching(command_id, session_id, cmid)
    {
        retire_persisted_command(&shared.hub, session_id, command_id);
        Some(tracked)
    } else {
        take_persisted_matching(&shared.hub, session_id, command_id, cmid)
    };
    if let Some(tracked) = tracked {
        requeue_tracked_undelivered(&shared.hub, session_id, command_id, tracked, error);
        return;
    }
    handle_unverified_undelivered_prompt(&shared.hub, session_id, cmid, content, error);
}

/// Handle an `UndeliveredPrompt` when only `&Hub` is available (e.g. `apply_event`),
/// consulting durable `SESSION_IN_FLIGHT_PROMPTS_PREFIX` records before falling
/// back to the fail-closed unverified handler.
pub(super) fn handle_undelivered_from_hub_or_unverified(
    hub: &crate::core::Hub,
    session_id: &str,
    command_id: &str,
    cmid: Option<&str>,
    content: Vec<serde_json::Value>,
    error: String,
) {
    if !hub.accepts_runtime_projection(session_id) {
        return;
    }
    if let Some(tracked) = take_persisted_matching(hub, session_id, command_id, cmid) {
        requeue_tracked_undelivered(hub, session_id, command_id, tracked, error);
        return;
    }
    handle_unverified_undelivered_prompt(hub, session_id, cmid, content, error);
}

/// Fail-closed fallback for an `UndeliveredPrompt` without a matching
/// Controller-held in-flight command (post-restart or direct `apply_event`).
pub(super) fn handle_unverified_undelivered_prompt(
    hub: &crate::core::Hub,
    session_id: &str,
    cmid: Option<&str>,
    content: Vec<serde_json::Value>,
    error: String,
) {
    let Some(id) = cmid else {
        tracing::warn!(
            session = %session_id,
            "dropping unverified UndeliveredPrompt without cmid"
        );
        return;
    };
    if hub
        .take_pending_echo_for_undelivered(session_id, id)
        .is_none()
    {
        tracing::warn!(
            session = %session_id,
            cmid = %id,
            "dropping unverified or already-echoed UndeliveredPrompt"
        );
        return;
    }
    if id.starts_with("cowboy-superagent:") {
        hub.record_session_error(
            session_id,
            &format!("Super-agent delivery returned without replay: {id}"),
        );
        hub.abandon_superagent_prompt(session_id, id);
        hub.broadcast_error(Some(session_id.to_owned()), error);
        return;
    }
    if crate::agent_model::is_reserved_call_notice_cmid(id) {
        tracing::warn!(
            session = %session_id,
            cmid = %id,
            "dropping unverified call-notice UndeliveredPrompt outside notice_recovery"
        );
        return;
    }
    let text = join_content_text(&content);
    if let Some(reserved_origin) = reserved_origin_for_cmid(id) {
        hub.requeue_prompt(
            session_id,
            text,
            content,
            Some(id.to_owned()),
            Some(reserved_origin.clone()),
            Some(reserved_origin),
        );
    } else {
        let downgraded = DeliveryOrigin::cowboy("worker_requeue");
        hub.requeue_prompt(
            session_id,
            text,
            content,
            None,
            Some(downgraded.clone()),
            Some(downgraded),
        );
    }
    hub.broadcast_error(Some(session_id.to_owned()), error);
}
