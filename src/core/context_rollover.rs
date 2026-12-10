//! Hub state behind a context renewal (see [`crate::context_rollover`]).
use super::{Envelope, Event, Hub, SessionMeta, Status, StoreWrite, configuration_behavior};

/// Verified evidence from a live gateway `provider-cache-status` check bound
/// to the exact Machine, gateway configuration, session activity instant, and
/// worker epoch captured before the RPC.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeepaliveInactiveProof {
    pub machine_id: String,
    pub configuration: cowboy_provider_sdk::ConfigurationBehavior,
    pub last_activity: std::time::Instant,
    pub worker_epoch: String,
}
use crate::context_rollover::{Digest, MARKER};

/// Separate diagnostic sample. A restored unversioned usage value cannot prove
/// which native context generated it. The production field is still managed
/// by the original ACP usage path.
pub(super) struct UsageEvidence {
    native_id: String,
    provider_generation: String,
    used: u64,
}

/// Whether the agent reported usage while the current compaction ran. A
/// Provider that measures the compacted context (Codex recomputes it before
/// the compaction's completion, Claude Code reports the retained tokens at
/// its boundary) needs nothing more; one that reports nothing (`agy` runs
/// `/compact` as an ordinary prompt) leaves its pre-compaction reading, which
/// the completion then marks as history. Transient: a Controller restart
/// mid-compaction only marks a reading stale that a later report replaces.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum CompactionUsage {
    Idle,
    Running {
        reported: bool,
    },
    /// A compaction whose reports during it measure the history being
    /// summarized: Antigravity's proxy synthesizes these (`agy-compact-`
    /// IDs) around an ordinary prompt, and a proxy before
    /// `cowboy-antigravity-acp` 1.0.25 still relays that prompt's usage.
    /// Such a report is still the current reading (until the compaction
    /// completes it measures the uncompacted context the session holds), so
    /// it applies; it only never counts as a report of the compacted context.
    Unmeasured,
}

/// The ID prefix of a compaction Antigravity's proxy synthesizes.
const PROMPT_COMPACTION_PREFIX: &str = "agy-compact-";

/// The lifecycle step a session event takes for [`CompactionUsage`].
enum CompactionStep {
    Started { unmeasured: bool },
    Completed,
    Ended,
}

fn compaction_step(event: &Event) -> Option<CompactionStep> {
    match event {
        Event::Update { update } if update["sessionUpdate"] == "compaction_update" => {
            match update["status"].as_str()? {
                "in_progress" => Some(CompactionStep::Started {
                    unmeasured: update["compactionId"]
                        .as_str()
                        .is_some_and(|id| id.starts_with(PROMPT_COMPACTION_PREFIX)),
                }),
                "completed" => Some(CompactionStep::Completed),
                _ => Some(CompactionStep::Ended),
            }
        }
        Event::TurnEnd { .. } => Some(CompactionStep::Ended),
        _ => None,
    }
}

#[derive(Clone, Copy)]
pub(super) enum HistoryBoundary {
    Unknown,
    Known(Option<u64>),
}

impl HistoryBoundary {
    pub(super) fn from_log(log: &[Envelope], reached_start: bool) -> Self {
        log.iter()
            .rev()
            .find_map(|entry| Self::from_event(&entry.event))
            .unwrap_or(if reached_start {
                Self::Known(None)
            } else {
                Self::Unknown
            })
    }

    pub(super) fn from_event(event: &Event) -> Option<Self> {
        let Event::Update { update } = event else {
            return None;
        };
        match update["sessionUpdate"].as_str()? {
            MARKER => Some(Self::Known(update["before"].as_u64())),
            kind if crate::context_rollover::is_boundary_update(kind) => Some(Self::Known(None)),
            _ => None,
        }
    }

    fn matches(self, boundary: u64) -> Option<bool> {
        match self {
            Self::Unknown => None,
            Self::Known(committed) => Some(committed == Some(boundary)),
        }
    }
}

impl Hub {
    /// Follow a compaction's lifecycle from the session's own events. A
    /// completion with no usage reported since the compaction began marks the
    /// reading stale (persisted, so a reload or restart shows the same): the
    /// meter shows it as unknown and no renewal decision reads it, until the
    /// agent's next real `usage_update` replaces it.
    pub(super) fn observe_compaction(&self, session_id: &str, event: &Event) {
        let Some(step) = compaction_step(event) else {
            return;
        };
        {
            let mut sessions = self.inner.sessions.lock();
            let Some(s) = sessions.get_mut(session_id) else {
                return;
            };
            let previous = std::mem::replace(&mut s.compaction_usage, CompactionUsage::Idle);
            match step {
                CompactionStep::Started { unmeasured } => {
                    s.compaction_usage = if unmeasured {
                        CompactionUsage::Unmeasured
                    } else {
                        CompactionUsage::Running { reported: false }
                    };
                    return;
                }
                CompactionStep::Ended => return,
                CompactionStep::Completed
                    if previous == (CompactionUsage::Running { reported: true }) =>
                {
                    return;
                }
                CompactionStep::Completed => {}
            }
            let Some(usage) = s
                .meta
                .usage
                .as_mut()
                .filter(|usage| !usage.stale_after_compaction())
            else {
                return;
            };
            usage.compacted_at_ms = Some(crate::logs::now_ms());
            s.usage_evidence = None;
            // Queued under the session lock, so a concurrent Clear's reset
            // cannot be overtaken in storage by this reading.
            if let Some(tx) = self.inner.store_tx.as_ref() {
                let _ = tx.send(StoreWrite::UpdateSessionUsage {
                    session_id: session_id.to_owned(),
                    usage: Some(usage.clone()),
                });
            }
        }
        self.broadcast_session(session_id);
    }

    /// A committed boundary stays known when the hot tail rolls forward.
    /// A restored, truncated tail may need the newest durable marker.
    pub fn observes_rollover_boundary(&self, session_id: &str, boundary: u64) -> Option<bool> {
        self.inner
            .sessions
            .lock()
            .get(session_id)?
            .history_boundary
            .matches(boundary)
    }

    /// Fill an unknown restored slot. A Clear or newer marker received during
    /// the lookup always wins over the store read.
    pub fn restore_observed_rollover_boundary(
        &self,
        session_id: &str,
        committed: Option<u64>,
        boundary: u64,
    ) -> bool {
        let mut sessions = self.inner.sessions.lock();
        let Some(session) = sessions.get_mut(session_id) else {
            return false;
        };
        if let HistoryBoundary::Unknown = session.history_boundary {
            session.history_boundary = HistoryBoundary::Known(committed);
        }
        session.history_boundary.matches(boundary) == Some(true)
    }

    /// Record the agent-reported context-window usage (ACP `usage_update`):
    /// `used` tokens of a `size`-token window. Broadcast, and persisted as the
    /// session's last reading so a dormant session still shows it after a
    /// Controller restart. Deduped — the agent re-emits identical usage several times per
    /// turn, so we only broadcast when the numbers actually move, keeping the
    /// session-list churn (and mobile bandwidth) down.
    ///
    /// A `0`/`0` reading carries no observation: a freshly launched worker
    /// seeds its snapshot that way before the agent reports anything. Applying
    /// it after a resume (Provider update, reload, crash recovery) would erase
    /// the resumed context's real size, so idle hibernation and context
    /// rollover would treat a large expired context as empty. Only Clear and
    /// renewal, which discard the native context, reset the reading.
    pub fn set_session_usage(&self, session_id: &str, mut usage: crate::agent_model::SessionUsage) {
        if usage.used == 0 && usage.size == 0 {
            return;
        }
        let changed = {
            let mut sessions = self.inner.sessions.lock();
            match sessions.get_mut(session_id) {
                Some(s) => {
                    let stored = s.meta.usage.as_ref();
                    // Per-model accounting republished onto the last reading
                    // keeps that reading's observation time: it measures
                    // nothing new, so it keeps a stale mark and proves no
                    // report during a compaction.
                    let republished = stored.is_some_and(|stored| {
                        stored.observed_at_ms != 0
                            && stored.observed_at_ms == usage.observed_at_ms
                            && (stored.used, stored.size) == (usage.used, usage.size)
                    });
                    let stale_mark = stored.and_then(|stored| stored.compacted_at_ms);
                    // A counter-only snapshot (a worker reconnecting) repeats
                    // what the worker last saw, not a measurement of the
                    // compacted context; only a live report replaces a stale one.
                    let fresh = !usage.raw.is_null() && !republished;
                    if fresh {
                        s.last_model_activity = Some(std::time::Instant::now());
                    }
                    if fresh && let CompactionUsage::Running { reported } = &mut s.compaction_usage
                    {
                        *reported = true;
                    }
                    if !fresh && stale_mark.is_some() {
                        if !republished {
                            return;
                        }
                        usage.compacted_at_ms = stale_mark;
                    }
                    if !republished
                        && let Some(native_id) = s.meta.agent_session_id.as_ref()
                        && !s.meta.provider_generation_digest.is_empty()
                        && usage.size > 0
                    {
                        s.usage_evidence = Some(UsageEvidence {
                            native_id: native_id.clone(),
                            provider_generation: s.meta.provider_generation_digest.clone(),
                            used: usage.used,
                        });
                    }
                    // A counter-only snapshot repeating the stored counters is no
                    // newer observation; replacing the reading would drop its raw
                    // Provider fields (an Antigravity account plan, for one).
                    if usage.raw.is_null()
                        && s.meta.usage.as_ref().is_some_and(|stored| {
                            (stored.used, stored.size) == (usage.used, usage.size)
                        })
                    {
                        return;
                    }
                    if s.meta.usage.as_ref() == Some(&usage) {
                        return;
                    }
                    s.meta.context_used = usage.used;
                    s.meta.context_size = usage.size;
                    s.meta.usage = Some(usage.clone());
                    // Queued under the session lock, ordered with Clear's reset.
                    if let Some(tx) = self.inner.store_tx.as_ref() {
                        let _ = tx.send(StoreWrite::UpdateSessionUsage {
                            session_id: session_id.to_owned(),
                            usage: Some(usage),
                        });
                    }
                    true
                }
                _ => false,
            }
        };
        if changed {
            self.broadcast_session(session_id);
        }
    }

    /// Only return a reading from the same observed native context and Provider
    /// generation as the decision snapshot. Includes a real zero reading.
    pub fn verified_context_usage(&self, expected: &SessionMeta) -> Option<u64> {
        let sessions = self.inner.sessions.lock();
        let session = sessions.get(&expected.id)?;
        let evidence = session.usage_evidence.as_ref()?;
        let native_id = expected.agent_session_id.as_deref()?;
        (evidence.native_id == native_id
            && session.meta.agent_session_id.as_deref() == Some(native_id)
            && evidence.provider_generation == expected.provider_generation_digest
            && session.meta.provider_generation_digest == evidence.provider_generation)
            .then_some(evidence.used)
    }

    /// The digest of the session's current native context from the held log
    /// tail, or `None` for an unknown session, with the durable cursor to read
    /// its opening request from when the tail no longer holds it.
    #[must_use]
    pub fn rollover_digest(&self, session_id: &str) -> Option<(Digest, Option<u64>)> {
        let sessions = self.inner.sessions.lock();
        let session = sessions.get(session_id)?;
        Some((
            crate::context_rollover::digest(&session.log, session.reached_start),
            crate::context_rollover::opening_cursor(&session.log, session.reached_start),
        ))
    }

    /// Whether the renewal bounded by `before` still awaits its first answer:
    /// the newest context boundary is its marker and no agent output follows.
    #[must_use]
    pub fn renewal_pending(&self, session_id: &str, before: u64) -> bool {
        let sessions = self.inner.sessions.lock();
        let Some(session) = sessions.get(session_id) else {
            return false;
        };
        for envelope in session.log.iter().rev() {
            let Event::Update { update } = &envelope.event else {
                continue;
            };
            match update
                .get("sessionUpdate")
                .and_then(serde_json::Value::as_str)
            {
                Some(MARKER) => {
                    return update.get("before").and_then(serde_json::Value::as_u64)
                        == Some(before);
                }
                Some("agent_message_chunk" | "agent_thought_chunk" | "tool_call") => return false,
                Some(kind) if crate::context_rollover::is_boundary_update(kind) => return false,
                _ => {}
            }
        }
        // The marker fell out of the held tail with no answer after it.
        !session.reached_start
    }

    /// Whether the current native context has received a user turn; a
    /// renewal or Clear starts a new one.
    #[must_use]
    pub fn context_has_user_message(&self, session_id: &str) -> bool {
        self.inner
            .sessions
            .lock()
            .get(session_id)
            .is_some_and(super::current_context_has_user_message)
    }

    /// Drop the renewal divider into the timeline and return its sequence,
    /// the exclusive boundary of the earlier history. Unlike Clear, every
    /// earlier event stays.
    pub fn mark_context_rolled_over(
        &self,
        session_id: &str,
        before: u64,
        idle_ms: u64,
        context_used: u64,
    ) -> Option<u64> {
        let at = chrono::Utc::now().timestamp_millis();
        self.push(
            session_id,
            Event::Update {
                update: serde_json::json!({
                    "sessionUpdate": MARKER,
                    "at": at,
                    "before": before,
                    "idleMs": idle_ms,
                    "contextUsed": context_used,
                }),
            },
        );
        self.last_event_seq(session_id)
    }
}

impl Hub {
    /// A parent turn end after the task's anchor, with no inference from worker
    /// exit or idleness. When the anchor or intervening history is gone, leave
    /// the observation unknown.
    pub fn parent_ended_during_wait(&self, id: &str, task_key: &str) -> Option<bool> {
        let sessions = self.inner.sessions.lock();
        let session = sessions.get(id)?;
        let mut ended = false;
        let mut previous = session.log.last()?.seq.saturating_add(1);
        let mut gap = false;
        for envelope in session.log.iter().rev() {
            gap |= envelope.seq.saturating_add(1) != previous;
            previous = envelope.seq;
            match &envelope.event {
                Event::TurnEnd { stop_reason, .. } => {
                    // These are the successful native PromptResponse outcomes,
                    // excluding fabricated cancellation and failed dispatch.
                    ended |= matches!(
                        stop_reason.as_str(),
                        "EndTurn" | "MaxTokens" | "MaxTurnRequests"
                    );
                }
                Event::Update { update }
                    if crate::transcript_anchors::anchor_key(update).as_deref()
                        == Some(task_key) =>
                {
                    if update
                        .pointer("/origin/kind")
                        .and_then(serde_json::Value::as_str)
                        == Some("repaired")
                    {
                        return None;
                    }
                    return (ended || !gap).then_some(ended);
                }
                _ => {}
            }
        }
        None
    }
}

impl Hub {
    /// How long ago this Controller last appended an event to the session.
    #[must_use]
    pub fn session_idle_for(&self, session_id: &str) -> Option<std::time::Duration> {
        self.inner
            .sessions
            .lock()
            .get(session_id)
            .map(|session| session.last_activity.elapsed())
    }

    /// Time since the latest observed model activity, independent of tool progress.
    #[must_use]
    pub fn session_model_idle_for(&self, session_id: &str) -> Option<std::time::Duration> {
        self.inner
            .sessions
            .lock()
            .get(session_id)?
            .last_model_activity
            .map(|at| at.elapsed())
    }

    /// Monotonic timestamp of the Controller's latest activity on `session_id`,
    /// used to bind pre-lock gateway checks against concurrent turns.
    #[must_use]
    pub fn session_last_activity(&self, session_id: &str) -> Option<std::time::Instant> {
        self.inner
            .sessions
            .lock()
            .get(session_id)
            .map(|session| session.last_activity)
    }

    /// Monotonic generation for context-rollover policy changes (both global
    /// owner preferences and per-session overrides).
    #[must_use]
    pub fn rollover_policy_epoch(&self) -> u64 {
        self.inner
            .rollover_policy_epoch
            .load(std::sync::atomic::Ordering::Acquire)
    }

    pub fn bump_rollover_policy_epoch(&self) {
        self.inner
            .rollover_policy_epoch
            .fetch_add(1, std::sync::atomic::Ordering::AcqRel);
    }

    /// Capture `(machine_id, configuration, last_activity)` when explicit paid
    /// `DeepSeek` keepalive is configured on `session_id`; returns `None` when
    /// keepalive is not configured.
    #[must_use]
    pub fn keepalive_probe_target(
        &self,
        session_id: &str,
    ) -> Option<(
        String,
        cowboy_provider_sdk::ConfigurationBehavior,
        std::time::Instant,
    )> {
        let sessions = self.inner.sessions.lock();
        let s = sessions.get(session_id)?;
        let configuration =
            configuration_behavior(&s.meta.provider, s.meta.provider_behavior.as_ref());
        if crate::managed_config::cache_protection(&configuration, &s.config_preferences)
            != Some(true)
        {
            return None;
        }
        Some((s.meta.machine_id.clone(), configuration, s.last_activity))
    }

    /// Atomically validate idle-rollover hibernation admission under the same
    /// Hub session mutex that serializes prompt submission, scheduled drafts,
    /// pause/resume, and queue draining.
    pub fn admit_idle_hibernation(
        &self,
        session_id: &str,
        min_idle: std::time::Duration,
        min_context_tokens: impl Into<Option<u64>>,
        expected_policy_epoch: u64,
        keepalive_proof: Option<&KeepaliveInactiveProof>,
    ) -> Result<(), String> {
        let sessions = self.inner.sessions.lock();
        if self.rollover_policy_epoch() != expected_policy_epoch {
            return Err("context renewal policy changed before hibernation".to_owned());
        }
        let Some(s) = sessions.get(session_id) else {
            return Err(format!("unknown session {session_id:?}"));
        };
        if s.meta.status != Status::Running
            || s.in_flight
            || !s.queue.is_empty()
            || s.worker_background.worker_pins() != Some(0)
            || s.meta.background_tasks > 0
        {
            return Err("session is active or has queued work".to_owned());
        }
        if min_context_tokens
            .into()
            .is_some_and(|min| s.meta.context_usage_stale() || s.meta.context_used < min)
        {
            return Err("session context does not qualify for renewal".to_owned());
        }
        if s.last_activity.elapsed() < min_idle {
            return Err("session became active before hibernation".to_owned());
        }
        let configuration =
            configuration_behavior(&s.meta.provider, s.meta.provider_behavior.as_ref());
        if crate::managed_config::cache_protection(&configuration, &s.config_preferences)
            == Some(true)
        {
            let verified_inactive = keepalive_proof.is_some_and(|proof| {
                s.meta.machine_id == proof.machine_id
                    && configuration == proof.configuration
                    && s.last_activity == proof.last_activity
            });
            if !verified_inactive {
                return Err("session has explicit paid cache keepalive enabled".to_owned());
            }
        }
        Ok(())
    }

    /// The dispatcher already owns the next prompt. Unlike the sweep, its
    /// in-flight guard (and any later queued work) must survive hibernation.
    /// Only admit while the prompt is still in preflight, not after handoff
    /// to the worker.
    pub fn admit_dispatch_rollover_hibernation(
        &self,
        session_id: &str,
        min_idle: std::time::Duration,
        min_context_tokens: u64,
        expected_policy_epoch: u64,
        keepalive_proof: Option<&KeepaliveInactiveProof>,
    ) -> Result<(), String> {
        let sessions = self.inner.sessions.lock();
        if self.rollover_policy_epoch() != expected_policy_epoch {
            return Err("context renewal policy changed before hibernation".to_owned());
        }
        let Some(s) = sessions.get(session_id) else {
            return Err(format!("unknown session {session_id:?}"));
        };
        if s.meta.status != Status::Running
            || !s.in_flight
            || s.dispatch_pending.is_none()
            || s.worker_background.worker_pins() != Some(0)
            || s.meta.background_tasks > 0
            || s.meta.closing
            || s.meta.system
        {
            return Err("session is not idle with a prompt in preflight".to_owned());
        }
        if s.meta.context_usage_stale() || s.meta.context_used < min_context_tokens {
            return Err("session context does not qualify for renewal".to_owned());
        }
        if s.last_activity.elapsed() < min_idle {
            return Err("session became active before hibernation".to_owned());
        }
        let configuration =
            configuration_behavior(&s.meta.provider, s.meta.provider_behavior.as_ref());
        if crate::managed_config::cache_protection(&configuration, &s.config_preferences)
            == Some(true)
            && !keepalive_proof.is_some_and(|proof| {
                s.meta.machine_id == proof.machine_id
                    && configuration == proof.configuration
                    && s.last_activity == proof.last_activity
            })
        {
            return Err("session has explicit paid cache keepalive enabled".to_owned());
        }
        Ok(())
    }
}

/// Whether a restored exited session was durably marked hibernated (surviving Clear)
/// or ended with a hibernated lifecycle event.
pub(super) fn restored_hibernated(
    hub: &Hub,
    id: &str,
    status: super::Status,
    log: &[Envelope],
) -> bool {
    let key = format!("{}{id}", super::settings_keys::SESSION_HIBERNATED_PREFIX);
    status == super::Status::Exited
        && (hub.setting(&key).and_then(|v| v.as_bool()) == Some(true)
            || log.iter().rev().find_map(|env| match &env.event {
                Event::Lifecycle { status, detail } => Some((*status, detail.as_deref())),
                _ => None,
            }) == Some((super::Status::Exited, Some("hibernated"))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::runtime_reconciliation_tests::restored_busy;

    #[test]
    fn rollover_hibernation_without_a_context_floor_still_requires_idle_admission() {
        let hub = Hub::new();
        let id = "delegated";
        hub.restore_reconciling_runtime(vec![restored_busy(id)]);
        let idle = std::time::Duration::from_mins(30);
        let epoch = hub.rollover_policy_epoch();
        let admit = |floor| hub.admit_idle_hibernation(id, idle, floor, epoch, None);
        {
            let mut sessions = hub.inner.sessions.lock();
            let s = sessions.get_mut(id).unwrap();
            s.meta.status = Status::Running;
            s.in_flight = false;
            s.last_activity = std::time::Instant::now() - std::time::Duration::from_mins(31);
            // A live worker that reported no background work.
            s.reset_worker_background(true);
            s.meta.context_used = 10_000;
            s.meta.usage = Some(crate::agent_model::SessionUsage {
                used: 10_000,
                size: 100_000,
                raw: serde_json::Value::Null,
                observed_at_ms: 1,
                compacted_at_ms: Some(2),
            });
        }
        assert!(admit(Some(80_000)).is_err());
        assert!(
            admit(Some(0)).is_err(),
            "ordinary hibernation still refuses stale usage"
        );
        assert!(admit(None).is_ok());
        hub.set_background_tasks(id, 1);
        assert!(admit(None).is_err());
        hub.set_background_tasks(id, 0);
        hub.set_status(id, Status::Busy, None);
        assert!(admit(None).is_err());
        hub.set_status(id, Status::Running, None);
        {
            let mut sessions = hub.inner.sessions.lock();
            let s = sessions.get_mut(id).unwrap();
            s.last_activity = std::time::Instant::now() - std::time::Duration::from_mins(29);
        }
        assert!(admit(None).is_err());
    }

    #[test]
    fn dispatch_rollover_hibernation_requires_owned_idle_preflight_not_an_active_turn() {
        let hub = Hub::new();
        let id = "parent";
        hub.restore_reconciling_runtime(vec![restored_busy(id)]);
        let idle = std::time::Duration::from_mins(60);
        let epoch = hub.rollover_policy_epoch();
        let admit = || hub.admit_dispatch_rollover_hibernation(id, idle, 80_000, epoch, None);
        {
            let mut sessions = hub.inner.sessions.lock();
            let s = sessions.get_mut(id).unwrap();
            s.meta.status = Status::Running;
            s.in_flight = true;
            s.dispatch_pending = Some(s.in_flight_epoch);
            s.last_activity = std::time::Instant::now() - idle - std::time::Duration::from_secs(1);
            s.reset_worker_background(true);
            s.meta.context_used = 100_000;
            s.meta.usage = None;
        }
        hub.submit(
            id,
            "next queued prompt".into(),
            vec![],
            Some("next".into()),
            &crate::prompt_origin::RequestCaller::Person,
        );
        assert!(
            admit().is_ok(),
            "a later queued prompt does not own this worker"
        );
        assert!(
            hub.admit_idle_hibernation(id, idle, 80_000, epoch, None)
                .is_err()
        );
        hub.set_background_tasks(id, 1);
        assert!(admit().is_err());
        hub.set_background_tasks(id, 0);
        hub.set_status(id, Status::Busy, None);
        assert!(admit().is_err());
        hub.set_status(id, Status::Running, None);
        {
            let mut sessions = hub.inner.sessions.lock();
            let s = sessions.get_mut(id).unwrap();
            s.meta.closing = true;
        }
        assert!(admit().is_err());
        {
            let mut sessions = hub.inner.sessions.lock();
            let s = sessions.get_mut(id).unwrap();
            s.meta.closing = false;
            s.dispatch_pending = None;
        }
        assert!(
            admit().is_err(),
            "the in-flight prompt already reached its worker"
        );
        {
            let mut sessions = hub.inner.sessions.lock();
            let s = sessions.get_mut(id).unwrap();
            s.dispatch_pending = Some(s.in_flight_epoch);
            s.in_flight = true;
        }
        hub.bump_rollover_policy_epoch();
        assert!(admit().is_err(), "the policy snapshot is stale");
    }

    #[test]
    fn committed_boundary_outlives_hot_tail_and_a_clear_fences_durable_lookup() {
        let hub = Hub::new();
        let mut restored = restored_busy("session");
        restored.reached_start = false;
        hub.restore_reconciling_runtime(vec![restored]);
        assert_eq!(hub.observes_rollover_boundary("session", 12), None);
        assert!(hub.restore_observed_rollover_boundary("session", Some(12), 12));
        assert_eq!(hub.observes_rollover_boundary("session", 13), Some(false));
        hub.mark_context_rolled_over("session", 13, 1, 2).unwrap();
        hub.inner
            .sessions
            .lock()
            .get_mut("session")
            .unwrap()
            .log
            .clear();
        assert_eq!(hub.observes_rollover_boundary("session", 13), Some(true));
        hub.clear_transcript("session");
        assert!(!hub.restore_observed_rollover_boundary("session", Some(13), 13));
        assert_eq!(hub.observes_rollover_boundary("session", 13), Some(false));
    }
}

#[cfg(test)]
#[test]
fn history_boundary_and_renewal_pending_recognize_agent_switched() {
    let hub = Hub::new();
    hub.restore_reconciling_runtime(vec![
        crate::core::runtime_reconciliation_tests::restored_busy("switched"),
    ]);
    let marker = Event::Update {
        update: serde_json::json!({"sessionUpdate":crate::context_rollover::AGENT_SWITCH_UPDATE,"resumesNative":true}),
    };
    assert!(matches!(
        HistoryBoundary::from_event(&marker),
        Some(HistoryBoundary::Known(None))
    ));
    hub.mark_context_rolled_over("switched", 13, 1, 2);
    hub.push("switched", marker);
    assert!(!hub.renewal_pending("switched", 13));
}
