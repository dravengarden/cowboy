//! Antigravity wrap-up steering ACP helpers: 1-slot coalesced hint handoff,
//! P2 initialize capability parsing/clamping, per-attempt nonce injection,
//! and reliable-first `cowboy/wrapUpHint` dispatch.

use agent_client_protocol::ConnectionTo;
use agent_client_protocol::v1::schema::{ContentBlock, PromptRequest, SessionId};
use agent_client_protocol::{Agent, JsonRpcNotification};
use parking_lot::Mutex;
use serde_json::{Map, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tokio::sync::{Notify, oneshot};

use crate::runtime_wire::{CURRENT_TURN_CAPABILITIES_UPDATE, DeliveryTarget};
use crate::wrap_up::{
    ANTIGRAVITY_NATIVE_STEERING_MIN_PROVIDER_VERSION, ATTEMPT_NONCE_META_KEY,
    NATIVE_STEERING_CAPABILITY_KEY, POST_EDIT_DIAGNOSTICS_CAPABILITY_KEY,
    WRAP_UP_STEERING_CAPABILITY_KEY, clamp_delivery_capabilities_for_provider_version,
    is_antigravity_provider,
};

/// ACP `initialize` `_meta` capability negotiated with adapters that support
/// clean turn-boundary recycling via `cowboy.recycle_worker: true`.
pub const CLEAN_RECYCLE_CAPABILITY_KEY: &str = "cowboy.dev/cleanRecycle";

/// Distinct `Status::Exited` detail published when a worker recycles cleanly
/// after a successful turn so eligible unpaused queued follow-ups auto-revive.
pub const CLEAN_RECYCLE_EXIT_DETAIL: &str = "provider_worker_recycled";

/// Metadata attached to ACP `initialize` advertising clean-recycle support.
#[must_use]
pub(crate) fn clean_recycle_initialize_meta() -> Map<String, Value> {
    let mut meta = Map::new();
    meta.insert(
        CLEAN_RECYCLE_CAPABILITY_KEY.to_owned(),
        serde_json::json!({ "v": 1 }),
    );
    meta
}

/// Single-slot O(1) coalesced handoff from `worker.rs` to `src/acp.rs`.
/// Newer targets overwrite older ones without growing any mailbox.
#[derive(Default)]
pub struct WrapUpHintSlot {
    pending: Mutex<Option<DeliveryTarget>>,
    notify: Notify,
}

impl WrapUpHintSlot {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set(&self, target: DeliveryTarget) {
        *self.pending.lock() = Some(target);
        self.notify.notify_one();
    }

    #[must_use]
    pub fn take(&self) -> Option<DeliveryTarget> {
        self.pending.lock().take()
    }

    /// Clear any queued hint whose `turn_id` matches `turn_id`.
    pub fn clear_if_turn(&self, turn_id: &str) {
        let mut guard = self.pending.lock();
        if guard
            .as_ref()
            .is_some_and(|target| target.turn_id == turn_id)
        {
            *guard = None;
        }
    }
}

/// Whether an adapter advertised `cowboy.dev/postEditDiagnostics` (`{ v: 1 }`)
/// on ACP `initialize._meta` in an unmanaged session, opting into a
/// diagnostics-only `cowboy.dev/attemptNonce` (stripped before vendor) without
/// enabling Antigravity wrap-up steering.
#[must_use]
pub(crate) fn initialize_capabilities_and_diagnostics(
    provider_id: &str,
    initialize_meta: Option<&Map<String, Value>>,
    managed_read_only: bool,
    raw_wrap_up_launch_eligible: bool,
    raw_native_steering_launch_eligible: bool,
) -> (serde_json::Value, (bool, bool)) {
    let (cap_update, raw_wrap_up_eligible) = initialize_capabilities_update_with_native_steering(
        provider_id,
        initialize_meta,
        managed_read_only,
        raw_wrap_up_launch_eligible,
        raw_native_steering_launch_eligible,
    );
    let diagnostics_nonce_eligible = raw_wrap_up_eligible
        || initialize_diagnostics_nonce_eligible(initialize_meta, managed_read_only);
    (
        cap_update,
        (raw_wrap_up_eligible, diagnostics_nonce_eligible),
    )
}

pub fn initialize_diagnostics_nonce_eligible(
    initialize_meta: Option<&Map<String, Value>>,
    managed_read_only: bool,
) -> bool {
    !managed_read_only
        && initialize_meta
            .and_then(|meta| meta.get(POST_EDIT_DIAGNOSTICS_CAPABILITY_KEY))
            .is_some_and(|value| value.get("v").and_then(Value::as_u64) == Some(1))
}

/// Start a prompt attempt and return `(attempt_nonce, active_turn_nonce)` for
/// `/diagnostics` post-edit binding. When `raw_wrap_up_eligible` is false but
/// `diagnostics_nonce_eligible` is true (e.g. Claude Code), mints a
/// diagnostics-only attempt nonce without arming `wrap_up.claim_hint_nonce`
/// (cleared when compacting).
pub(crate) fn begin_attempt_for_diagnostics(
    wrap_up: &ActiveWrapUp,
    raw_wrap_up_eligible: bool,
    diagnostics_nonce_eligible: bool,
) -> (Option<String>, Option<(String, String)>) {
    let attempt_nonce = if raw_wrap_up_eligible {
        wrap_up.begin_attempt(true)
    } else {
        let _ = wrap_up.begin_attempt(false);
        (diagnostics_nonce_eligible && !wrap_up.compacting)
            .then(|| uuid::Uuid::new_v4().simple().to_string())
    };
    let active_turn_nonce = match (
        wrap_up.turn_id.as_ref(),
        attempt_nonce.as_ref(),
        wrap_up.compacting,
    ) {
        (Some(turn_id), Some(nonce), false) => Some((turn_id.clone(), nonce.clone())),
        _ => None,
    };
    (attempt_nonce, active_turn_nonce)
}

/// Synchronously clear active turn-nonce binding and mark the current wrap-up
/// prompt cancelled when a whole-session `Cancel` arrives.
pub(crate) fn fence_cancel_session(active: Option<&ActiveWrapUp>, clear_nonce: impl FnOnce()) {
    clear_nonce();
    if let Some(p) = active {
        p.mark_cancelled();
    }
}

/// Synchronously fence any active wrap-up attempt and pending hint slot for
/// `turn_id` upon accepting `CancelTurn`, before the async target-check task runs.
pub fn fence_cancel_turn_hint(
    active: Option<&ActiveWrapUp>,
    slot: Option<&WrapUpHintSlot>,
    turn_id: &str,
) {
    if let Some(active) = active
        && active.turn_id.as_deref() == Some(turn_id)
    {
        active.mark_cancelled();
    }
    if let Some(slot) = slot {
        slot.clear_if_turn(turn_id);
    }
}

impl WrapUpHintSlot {
    pub async fn notified(&self) {
        self.notify.notified().await;
    }
}

/// Per-prompt wrap-up state attached to `ActivePrompt` inside `src/acp.rs`.
pub struct ActiveWrapUp {
    pub turn_id: Option<String>,
    pub compacting: bool,
    attempt_nonce: Mutex<Option<String>>,
    hint_sent: AtomicBool,
    cancelled: AtomicBool,
}

impl ActiveWrapUp {
    #[must_use]
    pub fn new(turn_id: Option<String>, compacting: bool) -> Self {
        Self {
            turn_id,
            compacting,
            attempt_nonce: Mutex::new(None),
            hint_sent: AtomicBool::new(false),
            cancelled: AtomicBool::new(false),
        }
    }

    /// Mint a fresh 128-bit hex nonce for a new attempt ONLY when
    /// `raw_wrap_up_eligible` is true; otherwise leave `None` (pre-P2 isolation).
    pub fn begin_attempt(&self, raw_wrap_up_eligible: bool) -> Option<String> {
        let nonce = raw_wrap_up_eligible.then(|| uuid::Uuid::new_v4().simple().to_string());
        *self.attempt_nonce.lock() = nonce.clone();
        self.hint_sent.store(false, Ordering::Release);
        nonce
    }

    pub fn mark_cancelled(&self) {
        self.cancelled.store(true, Ordering::Release);
    }

    #[must_use]
    pub fn claim_hint_nonce(&self, target_turn_id: &str) -> Option<String> {
        if self.compacting
            || self.cancelled.load(Ordering::Acquire)
            || self.turn_id.as_deref() != Some(target_turn_id)
        {
            return None;
        }
        let nonce = self.attempt_nonce.lock().clone()?;
        if self.hint_sent.swap(true, Ordering::AcqRel) {
            return None;
        }
        Some(nonce)
    }
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize, JsonRpcNotification)]
#[notification(method = "cowboy/wrapUpHint")]
#[serde(rename_all = "camelCase")]
pub struct WrapUpHintNotification {
    pub session_id: SessionId,
    pub attempt_nonce: String,
}

/// Parse ACP `initialize._meta` into the Cowboy capability update event and
/// return `(update_json, raw_wrap_up_eligible)`.
#[must_use]
pub fn initialize_capabilities_update(
    provider_id: &str,
    initialize_meta: Option<&Map<String, Value>>,
    managed_read_only: bool,
    launch_wrap_up_eligible: bool,
) -> (Value, bool) {
    initialize_capabilities_update_with_native_steering(
        provider_id,
        initialize_meta,
        managed_read_only,
        launch_wrap_up_eligible,
        false,
    )
}

/// Parse ACP `initialize._meta` into the Cowboy capability update event with
/// version-gated Antigravity native mid-turn steering verification.
#[must_use]
pub fn initialize_capabilities_update_with_native_steering(
    provider_id: &str,
    initialize_meta: Option<&Map<String, Value>>,
    managed_read_only: bool,
    launch_wrap_up_eligible: bool,
    launch_native_steering_eligible: bool,
) -> (Value, bool) {
    let mut supports_current_turn = !managed_read_only
        && initialize_meta
            .and_then(|meta| meta.get("steering"))
            .is_some_and(|steering| {
                steering.get("supported").and_then(Value::as_bool) == Some(true)
                    && steering.get("idleBehavior").and_then(Value::as_str)
                        == Some("promptRequired")
            });
    let mut next_checkpoint = supports_current_turn
        && initialize_meta
            .and_then(|meta| meta.get("steering"))
            .and_then(|steering| steering.get("priorities"))
            .and_then(Value::as_array)
            .is_some_and(|priorities| priorities.iter().any(|priority| priority == "next"));
    let verified_antigravity_native_steering = is_antigravity_provider(provider_id)
        && !managed_read_only
        && launch_native_steering_eligible
        && initialize_meta
            .and_then(|meta| meta.get(NATIVE_STEERING_CAPABILITY_KEY))
            .is_some_and(|value| {
                value.get("v").and_then(Value::as_u64) == Some(1)
                    && value.get("adapter").and_then(Value::as_str)
                        == Some("cowboy-antigravity-acp")
            });
    let effective_version = verified_antigravity_native_steering
        .then_some(ANTIGRAVITY_NATIVE_STEERING_MIN_PROVIDER_VERSION);
    clamp_delivery_capabilities_for_provider_version(
        Some(provider_id),
        effective_version,
        &mut supports_current_turn,
        &mut next_checkpoint,
    );
    let handshake_wrap_up = is_antigravity_provider(provider_id)
        && !managed_read_only
        && launch_wrap_up_eligible
        && initialize_meta
            .and_then(|meta| meta.get(WRAP_UP_STEERING_CAPABILITY_KEY))
            .is_some_and(|value| {
                value.get("v").and_then(Value::as_u64) == Some(1)
                    && value.get("adapter").and_then(Value::as_str)
                        == Some("cowboy-antigravity-acp")
            });
    let update = serde_json::json!({
        "sessionUpdate": CURRENT_TURN_CAPABILITIES_UPDATE,
        "currentTurn": supports_current_turn,
        "nextCheckpoint": next_checkpoint,
        "wrapUpSteering": handshake_wrap_up,
    });
    (update, handshake_wrap_up)
}

/// Merge managed round metadata and (ONLY when `attempt_nonce` is `Some`) the
/// P2 Antigravity `cowboy.dev/attemptNonce` onto `PromptRequest`.
#[must_use]
pub fn attach_prompt_meta(
    mut request: PromptRequest,
    managed_meta: Option<&Map<String, Value>>,
    attempt_nonce: Option<&str>,
) -> PromptRequest {
    match (managed_meta, attempt_nonce) {
        (None, None) => request,
        (Some(meta), None) => {
            request = request.meta(meta.clone());
            request
        }
        (managed, Some(nonce)) => {
            let mut merged = managed.cloned().unwrap_or_default();
            merged.insert(
                ATTEMPT_NONCE_META_KEY.to_owned(),
                Value::String(nonce.to_owned()),
            );
            request = request.meta(merged);
            request
        }
    }
}

/// Receive the next reliable `AgentCommand` while giving recycle exit and
/// `cmd_rx` strict `biased;` priority over coalesced best-effort wrap-up hints.
pub async fn recv_command_or_hint<T, F>(
    cmd_rx: &mut tokio::sync::mpsc::UnboundedReceiver<T>,
    slot: Option<&WrapUpHintSlot>,
    recycle_requested: &AtomicBool,
    recycle_notify: &Notify,
    mut on_hint: F,
) -> Option<T>
where
    F: FnMut(&WrapUpHintSlot),
{
    loop {
        let recycled = recycle_notify.notified();
        tokio::pin!(recycled);
        if recycle_requested.load(Ordering::Acquire) {
            return None;
        }
        match slot {
            None => {
                tokio::select! {
                    biased;
                    () = &mut recycled => return None,
                    cmd = cmd_rx.recv() => return cmd,
                }
            }
            Some(slot) => {
                tokio::select! {
                    biased;
                    () = &mut recycled => return None,
                    cmd = cmd_rx.recv() => return cmd,
                    () = slot.notified() => on_hint(slot),
                }
            }
        }
    }
}

pub(crate) type PendingPromptPayload = (
    Vec<ContentBlock>,
    Option<String>,
    Option<String>,
    Option<oneshot::Sender<Result<String, String>>>,
);

/// Convert ACP content blocks into `(text, json_values)` for durable requeue.
pub(crate) fn prompt_blocks_to_requeue(blocks: &[ContentBlock]) -> (String, Vec<Value>) {
    let content: Vec<Value> = blocks
        .iter()
        .map(|b| serde_json::to_value(b).unwrap_or(Value::Null))
        .collect();
    let text = content
        .iter()
        .filter_map(|v| v.get("text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("\n");
    (text, content)
}

/// Return one accepted but undispatched prompt to the durable queue with its
/// original `cmid`, `command_id`, and content blocks (or resolve its oneshot caller).
pub(crate) fn salvage_one_prompt(
    blocks: Vec<ContentBlock>,
    cmid: Option<String>,
    command_id: Option<String>,
    completion: Option<oneshot::Sender<Result<String, String>>>,
    reason: &str,
    requeue: impl FnOnce(String, Vec<Value>, Option<String>, Option<String>),
) {
    if let Some(tx) = completion {
        let _ = tx.send(Err(reason.to_owned()));
        return;
    }
    let (text, content) = prompt_blocks_to_requeue(&blocks);
    requeue(text, content, cmid, command_id);
}

/// FIFO registry of prompts accepted from `cmd_rx` that have not yet acquired
/// `prompt_lock` and started. Every still-armed entry is salvaged on teardown
/// (clean recycle, crash, or shutdown) ahead of buffered `cmd_rx` prompts, and
/// requeued in reverse order so front-insertion restores exact original order.
pub(crate) type PeekedDispatchInputs = (Vec<ContentBlock>, Option<String>, Option<String>, bool);

#[derive(Default)]
pub(crate) struct UndispatchedPrompts {
    next_seq: AtomicU64,
    entries: Mutex<Vec<(u64, Option<u64>, PendingPromptPayload)>>,
}

impl UndispatchedPrompts {
    #[cfg(test)]
    pub(crate) fn push(&self, payload: PendingPromptPayload) -> u64 {
        self.push_with_ack(payload, None)
    }

    pub(crate) fn push_with_ack(
        &self,
        payload: PendingPromptPayload,
        ack_uncertain: Option<u64>,
    ) -> u64 {
        let seq = self.next_seq.fetch_add(1, Ordering::Relaxed);
        self.entries.lock().push((seq, ack_uncertain, payload));
        seq
    }

    /// Inspect an armed prompt's dispatch inputs without disarming it, keeping
    /// the entry salvageable across async config/memory/steering waits (R4-#1).
    pub(crate) fn peek_dispatch_inputs(&self, seq: u64) -> Option<PeekedDispatchInputs> {
        let entries = self.entries.lock();
        let (_, _, (blocks, cmid, command_id, completion)) =
            entries.iter().find(|(id, _, _)| *id == seq)?;
        Some((
            blocks.clone(),
            cmid.clone(),
            command_id.clone(),
            completion.is_some(),
        ))
    }

    pub(crate) fn contains(&self, seq: u64) -> bool {
        self.entries.lock().iter().any(|(id, _, _)| *id == seq)
    }

    pub(crate) fn take(&self, seq: u64) -> Option<PendingPromptPayload> {
        let mut entries = self.entries.lock();
        let pos = entries.iter().position(|(id, _, _)| *id == seq)?;
        Some(entries.remove(pos).2)
    }

    /// Atomically extract `seq` plus every subsequent armed prompt whose
    /// admission check fails, in FIFO arrival order, so salvaging them in
    /// reverse preserves exact queue ordering under `Hub::requeue_prompt` (R4-#13).
    pub(crate) fn take_rejected_fifo(
        &self,
        seq: u64,
        mut is_rejected: impl FnMut(Option<u64>) -> bool,
    ) -> Vec<PendingPromptPayload> {
        let mut entries = self.entries.lock();
        let Some(pos) = entries.iter().position(|(id, _, _)| *id == seq) else {
            return Vec::new();
        };
        let mut rejected = vec![entries.remove(pos).2];
        let mut idx = pos;
        while idx < entries.len() {
            if is_rejected(entries[idx].1) {
                rejected.push(entries.remove(idx).2);
            } else {
                idx += 1;
            }
        }
        rejected
    }

    pub(crate) fn drain_fifo(&self) -> Vec<PendingPromptPayload> {
        let mut entries = self.entries.lock();
        std::mem::take(&mut *entries)
            .into_iter()
            .map(|(_, _, payload)| payload)
            .collect()
    }
}

/// Salvage a FIFO slice of rejected/undispatched prompts in reverse order so
/// `Hub::requeue_prompt`'s front-insertion restores exact original FIFO order.
pub(crate) fn salvage_fifo_prompts(
    fifo: Vec<PendingPromptPayload>,
    reason: &str,
    mut requeue: impl FnMut(String, Vec<Value>, Option<String>, Option<String>),
) {
    for (blocks, cmid, command_id, completion) in fifo.into_iter().rev() {
        salvage_one_prompt(
            blocks,
            cmid,
            command_id,
            completion,
            reason,
            |t, c, id, cid| {
                requeue(t, c, id, cid);
            },
        );
    }
}

/// Close command admission BEFORE draining so racing senders fail with
/// `SendError`, collect all armed `undispatched` prompts followed by all
/// buffered `cmd_rx` prompts in FIFO arrival order (using `.recv().await` so
/// concurrent sends that reserved a slot before `close()` cannot be skipped by
/// `try_recv()` — R4-#2), and requeue them in reverse order so
/// `Hub::requeue_prompt`'s front-insertion restores exact FIFO order.
pub(crate) async fn salvage_all_prompts<T>(
    cmd_rx: &mut tokio::sync::mpsc::UnboundedReceiver<T>,
    undispatched: &UndispatchedPrompts,
    reason: &str,
    mut extract: impl FnMut(T) -> Option<PendingPromptPayload>,
    requeue: impl FnMut(String, Vec<Value>, Option<String>, Option<String>),
) {
    cmd_rx.close();
    let mut fifo = undispatched.drain_fifo();
    while let Some(cmd) = cmd_rx.recv().await {
        if let Some(payload) = extract(cmd) {
            fifo.push(payload);
        }
    }
    salvage_fifo_prompts(fifo, reason, requeue);
}

/// Drain the coalesced 1-slot wrap-up hint and forward `cowboy/wrapUpHint` to
/// the ACP agent only when every session/turn/nonce/compaction invariant holds.
pub fn dispatch_pending_wrap_up_hint<F>(
    slot: &WrapUpHintSlot,
    managed_read_only: bool,
    target_matches: F,
    acp_id: &SessionId,
    active: Option<&ActiveWrapUp>,
    cx: &ConnectionTo<Agent>,
) where
    F: FnOnce(&DeliveryTarget) -> bool,
{
    let Some(target) = slot.take() else {
        return;
    };
    if managed_read_only || !target_matches(&target) {
        return;
    }
    let Some(active) = active else {
        return;
    };
    let Some(attempt_nonce) = active.claim_hint_nonce(&target.turn_id) else {
        return;
    };
    if !encoded_acp_wrap_up_hint_within_limit(acp_id, &attempt_nonce) {
        return;
    }
    let _ = cx.send_notification(WrapUpHintNotification {
        session_id: acp_id.clone(),
        attempt_nonce,
    });
}

/// Measure the complete JSON-RPC `cowboy/wrapUpHint` notification wire frame
/// (with the provider-supplied native `sessionId`) against the 512-byte cap so
/// an oversized native session ID cannot bloat the shared ACP stdin lane.
#[must_use]
pub fn encoded_acp_wrap_up_hint_within_limit(acp_id: &SessionId, attempt_nonce: &str) -> bool {
    let envelope = serde_json::json!({
        "jsonrpc": "2.0",
        "method": "cowboy/wrapUpHint",
        "params": {
            "sessionId": acp_id,
            "attemptNonce": attempt_nonce,
        }
    });
    crate::wrap_up::wrap_up_hint_within_size_limit(&envelope)
}

fn validate_uncertain_effect_method(raw: Option<&str>) -> Option<&str> {
    raw.filter(|method| {
        !method.is_empty()
            && method.len() <= 64
            && method
                .bytes()
                .all(|byte| byte.is_ascii_graphic() || byte == b' ')
    })
}

/// Extract a validated `cowboy.uncertain_effect` method from an ACP prompt
/// response `_meta` map (`result._meta.cowboy.uncertain_effect`).
pub(crate) fn proxy_uncertain_effect_from_meta(
    meta: Option<&serde_json::Map<String, Value>>,
) -> Option<&str> {
    let raw = meta?.get("cowboy")?.get("uncertain_effect")?.as_str();
    validate_uncertain_effect_method(raw)
}

/// Extract a validated `cowboy.uncertain_effect` method from an ACP prompt
/// error `data` value (`error.data.cowboy.uncertain_effect`).
pub(crate) fn proxy_uncertain_effect_from_error_data(data: Option<&Value>) -> Option<&str> {
    let raw = data?.get("cowboy")?.get("uncertain_effect")?.as_str();
    validate_uncertain_effect_method(raw)
}

/// Extract reconciled multi-attempt usage carried in typed ACP error metadata
/// (`error.data.cowboy.turn_usage`) when an adapter fails after consuming tokens.
pub(crate) fn turn_usage_from_error_data(
    provider: &str,
    data: Option<&Value>,
) -> Option<crate::agent_model::TurnUsage> {
    let raw = data?.get("cowboy")?.get("turn_usage")?;
    let usage: agent_client_protocol::v1::schema::Usage =
        serde_json::from_value(raw.clone()).ok()?;
    crate::agent_model::TurnUsage::from_acp_for_provider(provider, &usage)
}

/// True when an ACP prompt response `_meta` carries `cowboy.recycle_worker: true`,
/// asking the worker to treat the adapter's subsequent clean idle exit as `Exited`.
pub(crate) fn meta_requests_worker_recycle(meta: Option<&Map<String, Value>>) -> bool {
    meta.and_then(|map| map.get("cowboy"))
        .and_then(|cowboy| cowboy.get("recycle_worker"))
        .and_then(Value::as_bool)
        == Some(true)
}

/// Latch `recycle_requested` synchronously before publishing turn completion.
pub(crate) fn latch_recycle_meta(
    meta: Option<&Map<String, Value>>,
    recycle_requested: &AtomicBool,
) -> bool {
    let recycle = meta_requests_worker_recycle(meta);
    if recycle {
        recycle_requested.store(true, Ordering::Release);
    }
    recycle
}

/// Either wake the session loop to exit cleanly for worker recycle or transition
/// back to `Running` to drain the next queued prompt.
pub(crate) fn finish_or_recycle(
    recycle: bool,
    recycle_notify: &Notify,
    set_running: impl FnOnce(),
) {
    if recycle {
        recycle_notify.notify_waiters();
    } else {
        set_running();
    }
}

/// Complete a prompt cancelled before native ACP dispatch.
pub(crate) fn finish_prestart_cancelled(
    completion: Option<oneshot::Sender<Result<String, String>>>,
    on_done: impl FnOnce(),
) {
    if let Some(tx) = completion {
        let _ = tx.send(Err("prompt cancelled before it started".to_owned()));
    }
    on_done();
}

/// Evaluate a subprocess exit after draining any buffered terminal ACP reply.
pub(crate) async fn settle_subprocess_exit<F, E>(
    conn: F,
    clean_exit: bool,
    status: &str,
    has_prompt: impl Fn() -> bool,
    recycle_requested: &AtomicBool,
    last_terminal_reply: &AtomicBool,
    record_unconfirmed: impl FnOnce(),
) -> anyhow::Result<()>
where
    F: std::future::Future<Output = Result<(), E>>,
{
    let had_prompt = has_prompt();
    if had_prompt || (clean_exit && !recycle_requested.load(Ordering::Acquire)) {
        let _ = tokio::time::timeout(std::time::Duration::from_millis(250), conn).await;
    }
    if !has_prompt() && clean_exit && recycle_requested.load(Ordering::Acquire) {
        return Ok(());
    }
    if had_prompt && (has_prompt() || !last_terminal_reply.load(Ordering::Acquire)) {
        record_unconfirmed();
    }
    Err(anyhow::anyhow!(
        "agent subprocess exited mid-session ({status})"
    ))
}

/// Whether an ACP `session/update` represents genuine turn progress rather than
/// a capability/heartbeat frame.
pub(crate) fn is_turn_progress_update(update: &Value) -> bool {
    match update.get("sessionUpdate").and_then(Value::as_str) {
        Some("usage_update" | "session_info_update" | "available_commands_update") => false,
        Some(_) | None => true,
    }
}

/// True when an ACP `Error` indicates a transport/pipe failure rather than a
/// terminal JSON-RPC error response from the peer or proxy (Finding 8).
pub(crate) fn is_acp_transport_error(error: &agent_client_protocol::Error) -> bool {
    if agent_client_protocol::is_incoming_transport_closed(error)
        || agent_client_protocol::is_connection_terminated(error)
    {
        return true;
    }
    if error.data.is_some() {
        return false;
    }
    if error.code == agent_client_protocol::ErrorCode::INTERNAL_ERROR {
        let lower = error.message.to_ascii_lowercase();
        if lower.contains("closed")
            || lower.contains("eof")
            || lower.contains("broken pipe")
            || lower.contains("connection")
            || lower.contains("transport")
            || lower.contains("disconnect")
            || lower.contains("reset by peer")
            || lower.contains("channel")
        {
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn antigravity_clamps_current_turn_and_gates_wrap_up_on_signed_launch() {
        let mut meta = Map::new();
        meta.insert(
            "steering".into(),
            serde_json::json!({"supported": true, "idleBehavior": "promptRequired", "priorities": ["next"]}),
        );
        meta.insert(
            WRAP_UP_STEERING_CAPABILITY_KEY.into(),
            serde_json::json!({"v": 1, "adapter": "cowboy-antigravity-acp"}),
        );

        let (update, eligible) =
            initialize_capabilities_update("antigravity", Some(&meta), false, true);
        assert_eq!(update["currentTurn"], false);
        assert_eq!(update["nextCheckpoint"], false);
        assert_eq!(update["wrapUpSteering"], true);
        assert!(eligible);

        assert!(encoded_acp_wrap_up_hint_within_limit(
            &SessionId::new("native-session-1"),
            "0123456789abcdef0123456789abcdef"
        ));
        assert!(!encoded_acp_wrap_up_hint_within_limit(
            &SessionId::new("x".repeat(500)),
            "0123456789abcdef0123456789abcdef"
        ));
        let slot = WrapUpHintSlot::new();
        slot.set(DeliveryTarget {
            worker_epoch: "e1".into(),
            turn_id: "t1".into(),
        });
        slot.clear_if_turn("t2");
        assert!(slot.take().is_some());
        slot.set(DeliveryTarget {
            worker_epoch: "e1".into(),
            turn_id: "t1".into(),
        });
        slot.clear_if_turn("t1");
        assert!(slot.take().is_none());

        // Pre-P2 launch refuses wrap-up even if untrusted init meta spoofs it.
        let (pre_p2, pre_eligible) =
            initialize_capabilities_update("antigravity", Some(&meta), false, false);
        assert_eq!(pre_p2["wrapUpSteering"], false);
        assert!(!pre_eligible);

        // Managed read-only session never enables wrap-up.
        let (managed, managed_eligible) =
            initialize_capabilities_update("antigravity", Some(&meta), true, true);
        assert_eq!(managed["wrapUpSteering"], false);
        assert!(!managed_eligible);

        let mut unversioned = Map::new();
        unversioned.insert(
            WRAP_UP_STEERING_CAPABILITY_KEY.into(),
            serde_json::json!({"supported": true}),
        );
        let (bad, bad_eligible) =
            initialize_capabilities_update("antigravity", Some(&unversioned), false, true);
        assert_eq!(bad["wrapUpSteering"], false);
        assert!(!bad_eligible);

        // Verified native steering (>= 0.2.79 + cowboy.dev/nativeSteering tag)
        // admits currentTurn while keeping nextCheckpoint clamped to false.
        let mut native_meta = meta.clone();
        native_meta.insert(
            NATIVE_STEERING_CAPABILITY_KEY.into(),
            serde_json::json!({"v": 1, "adapter": "cowboy-antigravity-acp"}),
        );
        let (admitted, _) = initialize_capabilities_update_with_native_steering(
            "antigravity",
            Some(&native_meta),
            false,
            false,
            true,
        );
        assert_eq!(admitted["currentTurn"], true);
        assert_eq!(admitted["nextCheckpoint"], false);
        assert_eq!(admitted["wrapUpSteering"], false);

        // Missing adapter marker or ineligible launch stays fail-closed.
        let (no_tag, _) = initialize_capabilities_update_with_native_steering(
            "antigravity",
            Some(&meta),
            false,
            true,
            true,
        );
        assert_eq!(no_tag["currentTurn"], false);

        let (ineligible, _) = initialize_capabilities_update_with_native_steering(
            "antigravity",
            Some(&native_meta),
            false,
            true,
            false,
        );
        assert_eq!(ineligible["currentTurn"], false);

        let (managed_native, _) = initialize_capabilities_update_with_native_steering(
            "antigravity",
            Some(&native_meta),
            true,
            true,
            true,
        );
        assert_eq!(managed_native["currentTurn"], false);
    }

    #[test]
    fn active_wrap_up_enforces_pre_p2_isolation_and_single_send_per_attempt() {
        let pre_p2 = ActiveWrapUp::new(Some("t1".into()), false);
        assert!(pre_p2.begin_attempt(false).is_none());
        assert!(pre_p2.claim_hint_nonce("t1").is_none());

        let p2 = ActiveWrapUp::new(Some("t1".into()), false);
        let n1 = p2.begin_attempt(true).expect("fresh nonce");
        assert_eq!(n1.len(), 32);
        assert!(p2.claim_hint_nonce("t2").is_none());
        assert_eq!(p2.claim_hint_nonce("t1").as_deref(), Some(n1.as_str()));
        // Second claim in same attempt is suppressed (at most 1 hint per attempt).
        assert!(p2.claim_hint_nonce("t1").is_none());
        // Retry mints a fresh nonce and rearms single-send.
        let n2 = p2.begin_attempt(true).expect("fresh retry nonce");
        assert_ne!(n1, n2);
        assert_eq!(p2.claim_hint_nonce("t1").as_deref(), Some(n2.as_str()));

        // Compaction turns never claim a hint.
        let compact = ActiveWrapUp::new(Some("t3".into()), true);
        assert!(compact.begin_attempt(true).is_some());
        assert!(compact.claim_hint_nonce("t3").is_none());
    }

    #[test]
    fn attach_prompt_meta_injects_nonce_only_when_present() {
        let base = PromptRequest::new(SessionId::new("s1"), vec![]);
        let pre_p2 = attach_prompt_meta(base.clone(), None, None);
        assert!(pre_p2.meta.is_none());

        let p2 = attach_prompt_meta(base, None, Some("abc123"));
        assert_eq!(
            p2.meta.unwrap().get(ATTEMPT_NONCE_META_KEY),
            Some(&Value::String("abc123".into()))
        );
    }

    #[test]
    fn proxy_uncertain_effect_extraction_validates_meta_and_error_data() {
        let mut meta = serde_json::Map::new();
        meta.insert(
            "cowboy".into(),
            serde_json::json!({"uncertain_effect": "process/start"}),
        );
        assert_eq!(
            proxy_uncertain_effect_from_meta(Some(&meta)),
            Some("process/start")
        );
        let err_data = serde_json::json!({"cowboy": {"uncertain_effect": "fs/writeFile"}});
        assert_eq!(
            proxy_uncertain_effect_from_error_data(Some(&err_data)),
            Some("fs/writeFile")
        );
        let bad = serde_json::json!({"cowboy": {"uncertain_effect": "bad\ncontrol"}});
        assert_eq!(proxy_uncertain_effect_from_error_data(Some(&bad)), None);
        let empty = serde_json::json!({"cowboy": {"uncertain_effect": ""}});
        assert_eq!(proxy_uncertain_effect_from_error_data(Some(&empty)), None);
    }
    #[test]
    fn diagnostics_only_capability_mints_attempt_nonce_without_enabling_wrap_up_steering() {
        let mut meta = Map::new();
        meta.insert(
            POST_EDIT_DIAGNOSTICS_CAPABILITY_KEY.to_owned(),
            serde_json::json!({"v": 1}),
        );
        assert!(initialize_diagnostics_nonce_eligible(Some(&meta), false));
        assert!(!initialize_diagnostics_nonce_eligible(Some(&meta), true));
        assert!(!initialize_diagnostics_nonce_eligible(None, false));

        // Non-Antigravity provider stays ineligible for wrap-up steering.
        let (update, raw_wrap_up) =
            initialize_capabilities_update("claude-code", Some(&meta), false, false);
        assert_eq!(update["wrapUpSteering"], false);
        assert!(!raw_wrap_up);

        let active = ActiveWrapUp::new(Some("turn-claude-1".to_owned()), false);
        let (nonce, active_turn) = begin_attempt_for_diagnostics(&active, false, true);
        let nonce = nonce.expect("diagnostics-only nonce minted");
        assert_eq!(nonce.len(), 32);
        assert_eq!(active_turn, Some(("turn-claude-1".to_owned(), nonce)));
        // Wrap-up hint lane remains strictly disarmed.
        assert_eq!(active.claim_hint_nonce("turn-claude-1"), None);

        // Compacting turns never mint a diagnostics-only nonce.
        let compacting = ActiveWrapUp::new(Some("turn-compact".to_owned()), true);
        assert_eq!(
            begin_attempt_for_diagnostics(&compacting, false, true),
            (None, None)
        );
    }

    #[test]
    fn turn_usage_from_error_data_and_worker_recycle_meta_parse_strictly() {
        let valid_err = serde_json::json!({
            "cowboy": {
                "turn_usage": {
                    "totalTokens": 120,
                    "inputTokens": 100,
                    "outputTokens": 20,
                    "cachedReadTokens": 40
                }
            }
        });
        let usage = turn_usage_from_error_data("antigravity", Some(&valid_err)).expect("valid");
        assert_eq!(usage.total_tokens, 120);
        assert_eq!(usage.input_tokens, 100);
        assert_eq!(usage.output_tokens, 20);
        assert_eq!(usage.cached_input_tokens, Some(40));

        let bad_err = serde_json::json!({
            "cowboy": { "turn_usage": { "totalTokens": 10, "inputTokens": 99, "outputTokens": 20 } }
        });
        assert!(turn_usage_from_error_data("antigravity", Some(&bad_err)).is_none());
        assert!(turn_usage_from_error_data("antigravity", None).is_none());

        let mut recycle_meta = Map::new();
        recycle_meta.insert(
            "cowboy".to_owned(),
            serde_json::json!({ "recycle_worker": true }),
        );
        assert!(meta_requests_worker_recycle(Some(&recycle_meta)));
        assert!(!meta_requests_worker_recycle(None));
    }

    #[tokio::test]
    async fn settle_subprocess_exit_drains_buffered_recycle_reply_and_rejects_unrequested_exit() {
        let prompt_open = Arc::new(AtomicBool::new(true));
        let recycle = Arc::new(AtomicBool::new(false));
        let terminal = Arc::new(AtomicBool::new(false));
        let unconfirmed = Arc::new(AtomicBool::new(false));

        let p_drain = Arc::clone(&prompt_open);
        let r_drain = Arc::clone(&recycle);
        let t_drain = Arc::clone(&terminal);
        let conn = async move {
            tokio::task::yield_now().await;
            p_drain.store(false, Ordering::Release);
            t_drain.store(true, Ordering::Release);
            r_drain.store(true, Ordering::Release);
            Ok::<(), ()>(())
        };
        let settled = settle_subprocess_exit(
            conn,
            true,
            "exit status: 0",
            || prompt_open.load(Ordering::Acquire),
            &recycle,
            &terminal,
            || unconfirmed.store(true, Ordering::Release),
        )
        .await;
        assert!(
            settled.is_ok(),
            "clean recycle reply buffered in conn must settle Ok(())"
        );
        assert!(!unconfirmed.load(Ordering::Acquire));

        // Clean exit without recycle_worker must still error as unexpected exit.
        let idle = AtomicBool::new(false);
        let no_recycle = AtomicBool::new(false);
        let no_terminal = AtomicBool::new(false);
        let err = settle_subprocess_exit(
            async { Ok::<(), ()>(()) },
            true,
            "exit status: 0",
            || idle.load(Ordering::Acquire),
            &no_recycle,
            &no_terminal,
            || {},
        )
        .await;
        assert!(err.is_err());
    }

    #[tokio::test]
    async fn salvage_all_prompts_closes_rx_salvages_armed_and_preserves_fifo_order() {
        let undispatched = UndispatchedPrompts::default();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let block = |s: &str| {
            vec![ContentBlock::Text(
                agent_client_protocol::v1::schema::TextContent::new(s),
            )]
        };
        let seq_disarmed = undispatched.push((
            block("started"),
            Some("cmid-0".into()),
            Some("cmd-0".into()),
            None,
        ));
        let seq_b = undispatched.push((
            block("prompt-B"),
            Some("cmid-B".into()),
            Some("cmd-B".into()),
            None,
        ));
        let _seq_c = undispatched.push((block("prompt-C"), None, Some("cmd-C".into()), None));
        // Prompt 0 started and disarmed itself before teardown; B and C stay armed.
        assert!(undispatched.take(seq_disarmed).is_some());
        assert!(undispatched.take(seq_disarmed).is_none());
        let _ = seq_b;
        // Prompts D and E remain buffered in cmd_rx.
        tx.send((
            block("prompt-D"),
            Some("cmid-D".into()),
            Some("cmd-D".into()),
            None,
        ))
        .unwrap();
        tx.send((block("prompt-E"), None, Some("cmd-E".into()), None))
            .unwrap();

        // Simulate Hub::requeue_prompt front-insertion into a queue that already has F.
        let mut durable_queue = vec![(
            "prompt-F".to_owned(),
            Some("cmid-F".to_owned()),
            Some("cmd-F".to_owned()),
        )];
        salvage_all_prompts(
            &mut rx,
            &undispatched,
            "teardown",
            Some,
            |text, _content, cmid, cmd_id| {
                durable_queue.insert(0, (text, cmid, cmd_id));
            },
        )
        .await;
        // R3-#1: cmd_rx MUST be closed so any racing send fails with SendError.
        assert!(
            tx.send((block("late"), None, Some("cmd-late".into()), None))
                .is_err(),
            "salvage_all_prompts must close cmd_rx before returning"
        );
        // R3-#2 & R3-#19: Armed prompts + rx prompts restored in exact original FIFO order ahead of F.
        assert_eq!(
            durable_queue,
            vec![
                (
                    "prompt-B".to_owned(),
                    Some("cmid-B".to_owned()),
                    Some("cmd-B".to_owned())
                ),
                ("prompt-C".to_owned(), None, Some("cmd-C".to_owned())),
                (
                    "prompt-D".to_owned(),
                    Some("cmid-D".to_owned()),
                    Some("cmd-D".to_owned())
                ),
                ("prompt-E".to_owned(), None, Some("cmd-E".to_owned())),
                (
                    "prompt-F".to_owned(),
                    Some("cmid-F".to_owned()),
                    Some("cmd-F".to_owned())
                ),
            ]
        );
    }

    #[test]
    fn undispatched_prompts_peek_keeps_entry_armed_and_rejected_batch_preserves_fifo() {
        let undispatched = UndispatchedPrompts::default();
        let block = |s: &str| {
            vec![ContentBlock::Text(
                agent_client_protocol::v1::schema::TextContent::new(s),
            )]
        };
        let seq_b = undispatched.push_with_ack(
            (
                block("B"),
                Some("cmid-B".into()),
                Some("cmd-B".into()),
                None,
            ),
            Some(0),
        );
        let seq_c =
            undispatched.push_with_ack((block("C"), None, Some("cmd-C".into()), None), Some(0));
        let seq_d = undispatched.push_with_ack(
            (
                block("D"),
                Some("cmid-D".into()),
                Some("cmd-D".into()),
                None,
            ),
            Some(2),
        );

        // R4-#1: peeking dispatch inputs must leave entry armed for teardown salvage.
        let (peek_blocks, peek_cmid, peek_cmd, has_comp) =
            undispatched.peek_dispatch_inputs(seq_b).expect("armed B");
        assert_eq!(peek_blocks.len(), 1);
        assert_eq!(peek_cmid.as_deref(), Some("cmid-B"));
        assert_eq!(peek_cmd.as_deref(), Some("cmd-B"));
        assert!(!has_comp);
        assert!(undispatched.contains(seq_b));

        // R4-#13: failing admission at B extracts B and subsequent failing C atomically,
        // leaving D (ack=2 >= 1) armed, and reverse salvage preserves exact FIFO order.
        let rejected = undispatched.take_rejected_fifo(seq_b, |ack| ack.unwrap_or(0) < 1);
        assert_eq!(rejected.len(), 2);
        assert!(!undispatched.contains(seq_b));
        assert!(!undispatched.contains(seq_c));
        assert!(undispatched.contains(seq_d));

        let mut durable_queue = vec![("tail".to_owned(), None, None)];
        salvage_fifo_prompts(rejected, "uncertain", |text, _content, cmid, cmd_id| {
            durable_queue.insert(0, (text, cmid, cmd_id));
        });
        assert_eq!(
            durable_queue,
            vec![
                ("B".to_owned(), Some("cmid-B".into()), Some("cmd-B".into())),
                ("C".to_owned(), None, Some("cmd-C".into())),
                ("tail".to_owned(), None, None),
            ]
        );
    }
}
