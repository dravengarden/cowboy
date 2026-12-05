//! Durable in-flight prompt handoff, atomic salvage requeue, and epoch-bound
//! dispatch guard release for [`Hub`] (R5-H1, R5-H2, R5-M7).

use super::*;
use crate::core::hub_managed_calls::{DeferredPendingFlush, StoreAckRx};
use crate::store::{
    InFlightPromptMutation, InFlightPromptOp, apply_mutation_to_state, apply_op_to_state,
    encode_persisted_in_flight_state, parse_persisted_in_flight_state, persisted_in_flight_key,
};

pub struct PromptSalvageRequest {
    pub session_id: String,
    pub text: String,
    pub content: Vec<serde_json::Value>,
    pub cmid: Option<String>,
    pub origin: Option<crate::prompt_origin::DeliveryOrigin>,
    pub initiator: Option<crate::prompt_origin::DeliveryOrigin>,
    pub expected_in_flight_epoch: Option<u64>,
    pub command_id: String,
    pub receipt_key: String,
    pub require_tracked: bool,
}

pub struct PendingPromptSalvage {
    hub: std::sync::Weak<HubInner>,
    active: bool,
    session_id: String,
    added_message: Option<QueuedMessage>,
    cmid: Option<String>,
    expected_in_flight_epoch: Option<u64>,
    op: InFlightPromptOp,
}

impl Drop for PendingPromptSalvage {
    fn drop(&mut self) {
        if !self.active {
            return;
        }
        self.active = false;
        if let Some(inner) = self.hub.upgrade() {
            let hub = Hub { inner };
            let sessions = hub.inner.sessions.lock();
            let mut claims = hub.inner.notice_claims.lock();
            if let Some(s) = sessions.get(&self.session_id) {
                let durable_queue = Hub::durable_queue_snapshot(s);
                hub.finish_in_flight_pending_commit(
                    &self.session_id,
                    &durable_queue,
                    &s.drafts,
                    &mut claims,
                );
            } else {
                claims.in_flight_pending_commits.remove(&self.session_id);
            }
        }
    }
}

pub enum UndeliveredPromptSalvage {
    /// Applied immediately in memory (no durable store writer attached).
    NoStore { applied: bool },
    /// Persistence queue full or closed; caller must not ACK the receipt.
    Rejected(&'static str),
    /// Atomic SQL transaction admitted to FIFO store writer; await ack before commit/ACK.
    Pending(Box<PendingPromptSalvage>, StoreAckRx),
}

impl Hub {
    /// Per-process Controller boot identity for binding in-flight dispatch epochs
    /// so post-restart salvage receipts never clear a new Controller's guard (R5-M7).
    #[must_use]
    pub fn boot_id(&self) -> &str {
        self.inner.boot_epoch.as_str()
    }

    /// Current `in_flight_epoch` when a dispatch currently owns the session guard.
    #[must_use]
    pub fn current_in_flight_epoch(&self, session_id: &str) -> Option<u64> {
        self.inner
            .sessions
            .lock()
            .get(session_id)
            .filter(|s| s.in_flight)
            .map(|s| s.in_flight_epoch)
    }

    pub(super) fn durable_queue_snapshot(s: &Session) -> Vec<QueuedMessage> {
        let mut queue = s.queue.clone();
        if let Some((epoch, head)) = s.durable_handoff_head.as_ref()
            && *epoch == s.in_flight_epoch
            && s.in_flight
            && !head.cmid.as_deref().is_some_and(|cid| {
                queue
                    .iter()
                    .any(|existing| existing.cmid.as_deref() == Some(cid))
            })
            && !queue.iter().any(|existing| existing.id == head.id)
        {
            let index = usize::from(s.explicit_head());
            queue.insert(index.min(queue.len()), head.clone());
        }
        queue
    }

    pub(super) fn clear_durable_handoff_head_if_matching(
        s: &mut Session,
        expected_epoch: Option<u64>,
    ) -> bool {
        let should_clear = match (s.durable_handoff_head.as_ref(), expected_epoch) {
            (Some((epoch, _)), Some(expected)) => *epoch == expected,
            (Some(_), None) => true,
            (None, _) => false,
        };
        if should_clear {
            s.durable_handoff_head = None;
        }
        should_clear
    }

    pub(super) fn release_matching_in_flight_guard(
        s: &mut Session,
        cmid: Option<&str>,
        expected_epoch: Option<u64>,
    ) {
        let owns_current_guard = match expected_epoch {
            Some(epoch) => s.in_flight_epoch == epoch,
            None => cmid.is_some_and(|c| {
                s.dispatched_cmids
                    .iter()
                    .any(|seen| seen.cmid == c && seen.epoch == s.in_flight_epoch)
            }),
        };
        if owns_current_guard {
            s.in_flight = false;
            s.dispatch_pending = None;
            Self::clear_durable_handoff_head_if_matching(s, Some(s.in_flight_epoch));
        }
        if let Some(c) = cmid {
            s.dispatched_cmids.retain(|seen| {
                !(seen.cmid == c && expected_epoch.is_none_or(|epoch| seen.epoch == epoch))
            });
            let still_dispatched_newer = s
                .dispatched_cmids
                .iter()
                .any(|seen| seen.cmid == c && expected_epoch.is_some_and(|e| seen.epoch != e));
            if !still_dispatched_newer {
                hub_dispatch_origin::remove_pending_echo(s, c);
            }
        }
    }

    /// Mirror an already-committed `InFlightPromptOp` into Hub's in-memory settings
    /// cache without emitting a duplicate `StoreWrite::PutSetting`.
    pub fn mirror_in_flight_op_memory_only(&self, session_id: &str, op: &InFlightPromptOp) {
        let key = persisted_in_flight_key(session_id);
        let mut settings = self.inner.settings.lock();
        let mut state = parse_persisted_in_flight_state(settings.get(&key));
        if apply_op_to_state(&mut state, op) {
            let encoded = encode_persisted_in_flight_state(&state);
            if encoded.is_null() {
                settings.remove(&key);
            } else {
                settings.insert(key, encoded);
            }
        }
    }

    /// Atomically admit a per-command durable in-flight prompt record AND transfer
    /// durable queue ownership out of `sessions.queue` in one FIFO SQL transaction
    /// BEFORE `send_pending` may transmit `CoreCommand::Prompt` (R5-H2).
    pub fn admit_durable_in_flight_prompt(
        &self,
        session_id: &str,
        command_id: &str,
        prompt: serde_json::Value,
    ) -> Result<Option<StoreAckRx>, &'static str> {
        let mut sessions = self.inner.sessions.lock();
        let (queue, drafts, prior_handoff) = if let Some(s) = sessions.get_mut(session_id) {
            let prior = s
                .durable_handoff_head
                .take_if(|(epoch, _)| *epoch == s.in_flight_epoch);
            (s.queue.clone(), s.drafts.clone(), prior)
        } else {
            (Vec::new(), Vec::new(), None)
        };
        let Some(tx) = self.inner.store_tx.as_ref() else {
            drop(sessions);
            let op = InFlightPromptOp::Upsert {
                command_id: command_id.to_owned(),
                prompt,
                update_pending_queue: false,
            };
            self.mirror_in_flight_op_memory_only(session_id, &op);
            return Ok(None);
        };
        let mut claims = self.inner.notice_claims.lock();
        let update_pending_queue =
            if let Some(deferred) = claims.in_flight_pending_commits.get_mut(session_id) {
                // Keep FIFO safety with an active conditional commit: mark dirty so its
                // completion flushes the shrunk queue, while still committing the
                // per-command record durably before wire transmission.
                deferred.dirty = true;
                false
            } else {
                sessions.contains_key(session_id)
            };
        let op = InFlightPromptOp::Upsert {
            command_id: command_id.to_owned(),
            prompt,
            update_pending_queue,
        };
        let (ack_id, rx) = self.inner.store_acks.allocate();
        let sent = tx.send(StoreWrite::UpdatePendingInFlight {
            session_id: session_id.to_owned(),
            queue,
            drafts,
            op,
            ack_id: Some(ack_id),
        });
        if !sent {
            self.inner.store_acks.cancel(ack_id);
            if let Some(prior) = prior_handoff
                && let Some(s) = sessions.get_mut(session_id)
            {
                s.durable_handoff_head = Some(prior);
            }
            return Err("persistence queue full or closed for in-flight prompt");
        }
        Ok(Some(rx))
    }

    /// Retire tracked in-flight prompt records in both in-memory cache and durable
    /// storage via FIFO `StoreWrite::MutateInFlightPrompts` without clobbering
    /// `seen_receipts` or unrelated concurrent commands.
    pub fn mutate_in_flight_prompts(&self, session_id: &str, mutation: InFlightPromptMutation) {
        let key = persisted_in_flight_key(session_id);
        let changed = {
            let mut settings = self.inner.settings.lock();
            let mut state = parse_persisted_in_flight_state(settings.get(&key));
            let changed = apply_mutation_to_state(&mut state, &mutation);
            if changed {
                let encoded = encode_persisted_in_flight_state(&state);
                if encoded.is_null() {
                    settings.remove(&key);
                } else {
                    settings.insert(key, encoded);
                }
            }
            changed
        };
        if let Some(tx) = self.inner.store_tx.as_ref() {
            // Always send when store is attached (even if in-memory cache was empty
            // across a race or before commit mirror) so SQL converges monotonically.
            let _ = changed;
            let _ = tx.send(StoreWrite::MutateInFlightPrompts {
                session_id: session_id.to_owned(),
                mutation,
            });
        }
    }

    /// Two-phase atomic non-notice `UndeliveredPrompt` salvage: commits receipt
    /// deduplication, tracked-prompt retirement, and `sessions.queue` insertion in
    /// ONE SQL transaction before mutating Hub or advancing `Frame::Ack` (R5-H1, R5-M7).
    ///
    /// Callers MUST hold [`Self::pending_commit_lock`] across preview, `ack_rx`,
    /// and [`Self::commit_undelivered_prompt_salvage`] / [`Self::abort_undelivered_prompt_salvage`].
    pub fn preview_and_send_undelivered_prompt_salvage(
        &self,
        req: PromptSalvageRequest,
    ) -> UndeliveredPromptSalvage {
        let PromptSalvageRequest {
            session_id,
            text,
            content,
            cmid,
            origin,
            initiator,
            expected_in_flight_epoch,
            command_id,
            receipt_key,
            require_tracked,
        } = req;
        let original = content.len();
        let content =
            crate::session_context::without_preamble(self, &session_id, cmid.as_deref(), content);
        let text = if content.len() < original {
            content
                .iter()
                .filter_map(|value| value.get("text").and_then(serde_json::Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        } else {
            text
        };
        let op = InFlightPromptOp::Salvage {
            command_id,
            receipt_key,
            require_tracked,
        };
        let mut sessions = self.inner.sessions.lock();
        let Some(s) = sessions.get_mut(&session_id) else {
            return UndeliveredPromptSalvage::NoStore { applied: false };
        };
        let already_queued = cmid
            .as_deref()
            .is_some_and(|c| s.queue.iter().any(|m| m.cmid.as_deref() == Some(c)));
        let added_message = (!already_queued).then(|| QueuedMessage {
            id: self.next_qid(),
            text,
            content,
            cmid: cmid.clone(),
            schedule: None,
            origin,
            initiator,
            explicit: None,
        });
        // Preserve any DIFFERENT newer prompt's durable handoff head in the persisted queue.
        let mut next_queue = if s
            .durable_handoff_head
            .as_ref()
            .is_some_and(|(epoch, _)| expected_in_flight_epoch != Some(*epoch))
        {
            Self::durable_queue_snapshot(s)
        } else {
            s.queue.clone()
        };
        if let Some(msg) = added_message.as_ref() {
            let index = usize::from(s.explicit_head());
            next_queue.insert(index.min(next_queue.len()), msg.clone());
        }
        let drafts = s.drafts.clone();

        let Some(tx) = self.inner.store_tx.as_ref() else {
            // Pure in-memory mode: enforce identical dedup + require_tracked semantics.
            let key = persisted_in_flight_key(&session_id);
            let applied = {
                let mut settings = self.inner.settings.lock();
                let mut state = parse_persisted_in_flight_state(settings.get(&key));
                let applied = apply_op_to_state(&mut state, &op);
                if applied {
                    let encoded = encode_persisted_in_flight_state(&state);
                    if encoded.is_null() {
                        settings.remove(&key);
                    } else {
                        settings.insert(key, encoded);
                    }
                }
                applied
            };
            if !applied {
                return UndeliveredPromptSalvage::NoStore { applied: false };
            }
            if let Some(msg) = added_message {
                let index = usize::from(s.explicit_head());
                s.queue.insert(index.min(s.queue.len()), msg);
            }
            Self::release_matching_in_flight_guard(s, cmid.as_deref(), expected_in_flight_epoch);
            let queue = s.queue.clone();
            let drafts = s.drafts.clone();
            drop(sessions);
            self.broadcast_pending_snapshot(&session_id, &queue, &drafts);
            self.try_drain(&session_id);
            return UndeliveredPromptSalvage::NoStore { applied: true };
        };

        let (ack_id, rx) = self.inner.store_acks.allocate();
        let sent = tx.send(StoreWrite::UpdatePendingInFlight {
            session_id: session_id.clone(),
            queue: next_queue,
            drafts,
            op: op.clone(),
            ack_id: Some(ack_id),
        });
        if !sent {
            self.inner.store_acks.cancel(ack_id);
            return UndeliveredPromptSalvage::Rejected(
                "persistence queue full or closed for undelivered prompt salvage",
            );
        }
        let mut claims = self.inner.notice_claims.lock();
        claims
            .in_flight_pending_commits
            .insert(session_id.clone(), DeferredPendingFlush::default());
        UndeliveredPromptSalvage::Pending(
            Box::new(PendingPromptSalvage {
                hub: Arc::downgrade(&self.inner),
                active: true,
                session_id,
                added_message,
                cmid,
                expected_in_flight_epoch,
                op,
            }),
            rx,
        )
    }

    pub fn commit_undelivered_prompt_salvage(&self, preview: &mut PendingPromptSalvage) {
        if !preview.active {
            return;
        }
        preview.active = false;
        self.mirror_in_flight_op_memory_only(&preview.session_id, &preview.op);
        let (queue, drafts) = {
            let mut sessions = self.inner.sessions.lock();
            let Some(s) = sessions.get_mut(&preview.session_id) else {
                self.inner
                    .notice_claims
                    .lock()
                    .in_flight_pending_commits
                    .remove(&preview.session_id);
                return;
            };
            if let Some(msg) = preview.added_message.as_ref() {
                let already = preview
                    .cmid
                    .as_deref()
                    .is_some_and(|c| s.queue.iter().any(|m| m.cmid.as_deref() == Some(c)));
                if !already {
                    let index = usize::from(s.explicit_head());
                    s.queue.insert(index.min(s.queue.len()), msg.clone());
                }
            }
            Self::release_matching_in_flight_guard(
                s,
                preview.cmid.as_deref(),
                preview.expected_in_flight_epoch,
            );
            let queue = s.queue.clone();
            let durable_queue = Self::durable_queue_snapshot(s);
            let drafts = s.drafts.clone();
            let mut claims = self.inner.notice_claims.lock();
            self.finish_in_flight_pending_commit(
                &preview.session_id,
                &durable_queue,
                &drafts,
                &mut claims,
            );
            (queue, drafts)
        };
        self.broadcast_pending_snapshot(&preview.session_id, &queue, &drafts);
        self.try_drain(&preview.session_id);
    }

    pub fn abort_undelivered_prompt_salvage(&self, preview: &mut PendingPromptSalvage) {
        if !preview.active {
            return;
        }
        preview.active = false;
        let sessions = self.inner.sessions.lock();
        let mut claims = self.inner.notice_claims.lock();
        if let Some(s) = sessions.get(&preview.session_id) {
            let durable_queue = Self::durable_queue_snapshot(s);
            self.finish_in_flight_pending_commit(
                &preview.session_id,
                &durable_queue,
                &s.drafts,
                &mut claims,
            );
        } else {
            claims.in_flight_pending_commits.remove(&preview.session_id);
        }
    }
}

pub(super) fn estimated_in_flight_write_bytes(
    session_id: &str,
    queue: &[QueuedMessage],
    drafts: &[QueuedMessage],
    op: &InFlightPromptOp,
) -> usize {
    let op_bytes = match op {
        InFlightPromptOp::Upsert {
            command_id, prompt, ..
        } => command_id
            .len()
            .saturating_add(estimated_json_bytes(prompt)),
        InFlightPromptOp::Salvage {
            command_id,
            receipt_key,
            ..
        } => command_id.len().saturating_add(receipt_key.len()),
    };
    queue.iter().chain(drafts.iter()).fold(
        session_id.len().saturating_add(64).saturating_add(op_bytes),
        |size, message| {
            size.saturating_add(message.id.len())
                .saturating_add(message.text.len())
                .saturating_add(message.cmid.as_deref().map_or(0, str::len))
                .saturating_add(message.content.iter().fold(64usize, |size, block| {
                    size.saturating_add(estimated_json_bytes(block))
                }))
        },
    )
}
