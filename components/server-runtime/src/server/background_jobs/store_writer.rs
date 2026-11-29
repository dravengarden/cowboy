//! Write-behind store writer batching, transcript anchor rebasing, and
//! acknowledged lineage-freeze / clear serialization.

use std::collections::VecDeque;
use std::time::Duration;

use super::super::*;
use super::apply_non_event_write;

/// Cap retained failed fire-and-forget units so a sustained DB outage cannot
/// grow memory unboundedly.
const MAX_PENDING_UNITS: usize = 2048;
const IDLE_RETRY_INITIAL_MS: u64 = 250;
const IDLE_RETRY_MAX_MS: u64 = 2000;

fn store_write_session_id(write: &StoreWrite) -> Option<&str> {
    match write {
        StoreWrite::InsertSession(meta) | StoreWrite::ReloadProvider(meta) => Some(&meta.id),
        StoreWrite::AppendEvent(env) => Some(&env.session_id),
        StoreWrite::UpdateStatus { session_id, .. }
        | StoreWrite::RecordSessionError { session_id, .. }
        | StoreWrite::UpdateTitle { session_id, .. }
        | StoreWrite::UpdateCwd { session_id, .. }
        | StoreWrite::SetAgentSessionId { session_id, .. }
        | StoreWrite::ClearAgentSession { session_id, .. }
        | StoreWrite::UpdateConfigOptions { session_id, .. }
        | StoreWrite::UpdateConfigPreferences { session_id, .. }
        | StoreWrite::UpdateSessionUsage { session_id, .. }
        | StoreWrite::ClearEvents { session_id, .. }
        | StoreWrite::DeleteSession(session_id)
        | StoreWrite::FreezeLineagePrefix { session_id, .. }
        | StoreWrite::UpdatePending { session_id, .. }
        | StoreWrite::UpdateMobileReviewState { session_id, .. }
        | StoreWrite::UpsertWakeup { session_id, .. }
        | StoreWrite::DeleteWakeup { session_id } => Some(session_id),
        StoreWrite::RecordTurnCompletion(row) => Some(&row.session_id),
        StoreWrite::Barrier { .. }
        | StoreWrite::RecordOccurrence(_)
        | StoreWrite::UpdateWorkspaceOrder { .. }
        | StoreWrite::UpdateSessionOrder { .. }
        | StoreWrite::ReplaceSessionFolders { .. }
        | StoreWrite::UpdateSessionPlacement { .. }
        | StoreWrite::SetSessionsTrashed { .. }
        | StoreWrite::PutSetting { .. } => None,
    }
}

/// Coalesces adjacent idempotent per-session metadata updates (`status`,
/// `agent_session_id`, `config_options`, `last_usage`) so reconnect/replay
/// bursts commit in one transaction while preserving strict FIFO ordering
/// against interleaved events and non-metadata writes.
struct PendingSessionMetadata {
    entries: BTreeMap<String, crate::store::SessionMetadataBatchEntry>,
}

impl PendingSessionMetadata {
    fn new() -> Self {
        Self {
            entries: BTreeMap::new(),
        }
    }

    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    fn has_for_session(&self, session_id: &str) -> bool {
        self.entries.contains_key(session_id)
    }

    fn record(&mut self, write: StoreWrite) {
        match write {
            StoreWrite::UpdateStatus { session_id, status } => {
                self.entries
                    .entry(session_id.clone())
                    .or_insert_with(|| crate::store::SessionMetadataBatchEntry {
                        session_id,
                        ..Default::default()
                    })
                    .status = Some(status);
            }
            StoreWrite::SetAgentSessionId {
                session_id,
                agent_session_id,
            } => {
                if agent_session_id
                    .as_deref()
                    .is_some_and(|id| id.contains('\0'))
                {
                    tracing::warn!(
                        session = %session_id,
                        "dropping malformed SetAgentSessionId containing NUL byte"
                    );
                    return;
                }
                self.entries
                    .entry(session_id.clone())
                    .or_insert_with(|| crate::store::SessionMetadataBatchEntry {
                        session_id,
                        ..Default::default()
                    })
                    .agent_session_id = crate::store::NullableFieldUpdate::Set(agent_session_id);
            }
            StoreWrite::UpdateConfigOptions {
                session_id,
                options,
            } => {
                self.entries
                    .entry(session_id.clone())
                    .or_insert_with(|| crate::store::SessionMetadataBatchEntry {
                        session_id,
                        ..Default::default()
                    })
                    .config_options = Some(options);
            }
            StoreWrite::UpdateSessionUsage { session_id, usage } => {
                self.entries
                    .entry(session_id.clone())
                    .or_insert_with(|| crate::store::SessionMetadataBatchEntry {
                        session_id,
                        ..Default::default()
                    })
                    .last_usage = crate::store::NullableFieldUpdate::Set(usage);
            }
            _ => {
                unreachable!("only coalesced session metadata writes enter PendingSessionMetadata")
            }
        }
    }

    async fn flush(&mut self, store: &Store) -> bool {
        if self.entries.is_empty() {
            return true;
        }
        let entries: Vec<crate::store::SessionMetadataBatchEntry> =
            std::mem::take(&mut self.entries).into_values().collect();
        let mut last_error = None;
        for attempt in 0..4 {
            match store.apply_session_metadata_batch(&entries).await {
                Ok(()) => return true,
                Err(error) => {
                    last_error = Some(error);
                    tokio::time::sleep(Duration::from_millis(50 * (1 << attempt))).await;
                }
            }
        }
        if let Some(error) = last_error {
            tracing::error!(
                %error,
                sessions = entries.len(),
                "store writer exhausted session-metadata batch retries"
            );
        }
        for entry in entries {
            self.entries.insert(entry.session_id.clone(), entry);
        }
        false
    }
}

struct PendingEventBatch {
    events: BTreeMap<(String, u64), Envelope>,
    highwaters: HashMap<String, u64>,
    anchors: Vec<crate::transcript_anchors::AnchorWrite>,
    occurrences: Vec<crate::task_notifications::Occurrence>,
}

impl PendingEventBatch {
    fn new() -> Self {
        Self {
            events: BTreeMap::new(),
            highwaters: HashMap::new(),
            anchors: Vec::new(),
            occurrences: Vec::new(),
        }
    }

    fn is_empty(&self) -> bool {
        self.events.is_empty()
            && self.highwaters.is_empty()
            && self.anchors.is_empty()
            && self.occurrences.is_empty()
    }

    fn has_uncommitted_for(&self, session_id: &str) -> bool {
        self.events.keys().any(|(sid, _)| sid == session_id)
            || self.highwaters.contains_key(session_id)
            || self.anchors.iter().any(|a| a.session_id == session_id)
    }

    async fn flush(&mut self, store: &Store, reducer: &mut EventReducer) -> bool {
        flush_event_batch(
            store,
            reducer,
            &mut self.events,
            &mut self.highwaters,
            &mut self.anchors,
            &mut self.occurrences,
        )
        .await
    }
}

/// Strictly-FIFO durable units queued in arrival order. Adjacent event batches
/// coalesce into one `Events` unit and adjacent session metadata writes coalesce
/// into one `Metadata` unit, while any barrier (`Other`, or an alternating
/// `Events`/`Metadata` boundary) seals the preceding unit so later writes can
/// never overtake an earlier session insert, pre-turn metadata, or failed batch.
enum PendingUnit {
    Events(PendingEventBatch),
    Metadata(PendingSessionMetadata),
    Other(StoreWrite),
}

struct PendingQueue {
    units: VecDeque<PendingUnit>,
}

impl PendingQueue {
    fn new() -> Self {
        Self {
            units: VecDeque::new(),
        }
    }

    fn is_empty(&self) -> bool {
        self.units.is_empty()
    }

    fn at_capacity(&self) -> bool {
        self.units.len() >= MAX_PENDING_UNITS
    }

    fn has_uncommitted_for(&self, session_id: &str) -> bool {
        self.units.iter().any(|unit| match unit {
            PendingUnit::Events(batch) => batch.has_uncommitted_for(session_id),
            PendingUnit::Metadata(meta) => meta.has_for_session(session_id),
            PendingUnit::Other(write) => store_write_session_id(write) == Some(session_id),
        })
    }

    fn pending_anchor(&self, session_id: &str, key: &str) -> Option<u64> {
        self.units.iter().rev().find_map(|unit| match unit {
            PendingUnit::Events(batch) => batch
                .anchors
                .iter()
                .rev()
                .find(|write| write.session_id == session_id && write.key == key)
                .map(|write| write.seq),
            PendingUnit::Metadata(_) | PendingUnit::Other(_) => None,
        })
    }

    fn tail_events_mut(&mut self) -> &mut PendingEventBatch {
        if !matches!(self.units.back(), Some(PendingUnit::Events(_))) {
            self.units
                .push_back(PendingUnit::Events(PendingEventBatch::new()));
        }
        match self.units.back_mut() {
            Some(PendingUnit::Events(batch)) => batch,
            _ => unreachable!("tail was just ensured to be PendingUnit::Events"),
        }
    }

    fn push_metadata(&mut self, write: StoreWrite) {
        if let Some(PendingUnit::Metadata(meta)) = self.units.back_mut() {
            meta.record(write);
            return;
        }
        let mut meta = PendingSessionMetadata::new();
        meta.record(write);
        if !meta.is_empty() {
            self.units.push_back(PendingUnit::Metadata(meta));
        }
    }

    fn push_other(&mut self, write: StoreWrite) {
        self.units.push_back(PendingUnit::Other(write));
    }

    async fn drain(
        &mut self,
        store: &Store,
        reducer: &mut EventReducer,
        acks: Option<&crate::core::StoreAckSink>,
    ) -> bool {
        while let Some(front) = self.units.front_mut() {
            let committed = match front {
                PendingUnit::Events(batch) => batch.flush(store, reducer).await && batch.is_empty(),
                PendingUnit::Metadata(meta) => meta.flush(store).await && meta.is_empty(),
                PendingUnit::Other(write) => apply_non_event_write(store, write, acks).await,
            };
            if !committed {
                return false;
            }
            self.units.pop_front();
        }
        true
    }
}

/// Drain write-behind intents in small batches. Streaming text/tool updates are
/// reduced to stable rows before persistence, and transient usage/session-info
/// frames only advance the durable sequence watermark.
#[cfg(test)]
pub async fn run_store_writer(
    store: Store,
    rx: StoreReceiver,
    health: Arc<PersistenceHealth>,
    shutdown: watch::Receiver<bool>,
) {
    run_store_writer_with_acks(store, rx, health, shutdown, None).await;
}

pub async fn run_store_writer_with_acks(
    store: Store,
    rx: StoreReceiver,
    health: Arc<PersistenceHealth>,
    shutdown: watch::Receiver<bool>,
    acks: Option<crate::core::StoreAckSink>,
) {
    let mut initial_floors = Vec::new();
    match store.load_all_lineage_edges().await {
        Ok(edges) => {
            for edge in edges {
                if edge.segment_id.is_none() && !edge.display_detached && edge.before_seq > 0 {
                    initial_floors.push((edge.parent_session_id, edge.before_seq));
                }
            }
        }
        Err(error) => {
            tracing::error!(%error, "store writer failed to load lineage freeze floors");
            health.mark_failed_batch();
            if let Some(acks) = acks {
                acks.fail_all("store writer failed to load lineage state");
            }
            return;
        }
    }
    if let Ok(reserved_floors) = store.load_reserved_duplicate_freeze_floors().await {
        initial_floors.extend(reserved_floors);
    }
    run_store_writer_with_floors(store, rx, health, shutdown, acks, initial_floors).await;
}

pub async fn run_store_writer_with_floors(
    store: Store,
    mut rx: StoreReceiver,
    health: Arc<PersistenceHealth>,
    mut shutdown: watch::Receiver<bool>,
    acks: Option<crate::core::StoreAckSink>,
    initial_freeze_floors: Vec<(String, u64)>,
) {
    let mut reducer = EventReducer::default();
    for (session_id, before_seq) in initial_freeze_floors {
        reducer.set_freeze_floor(&session_id, before_seq);
    }
    // Retained across loop iterations in strict FIFO order so failed event,
    // metadata, and session/setting writes retry cleanly without reordering or
    // acknowledging a later Barrier / FreezeLineagePrefix early.
    let mut queue = PendingQueue::new();
    let mut retry_backoff_ms = IDLE_RETRY_INITIAL_MS;
    let mut draining = *shutdown.borrow();
    if draining {
        rx.close();
    }
    loop {
        if queue.at_capacity()
            && !draining
            && !queue.drain(&store, &mut reducer, acks.as_ref()).await
        {
            health.mark_failed_batch();
            tokio::select! {
                biased;
                changed = shutdown.changed() => {
                    if changed.is_err() || *shutdown.borrow() {
                        rx.close();
                        draining = true;
                    }
                }
                () = tokio::time::sleep(Duration::from_millis(IDLE_RETRY_INITIAL_MS)) => {}
            }
            continue;
        }
        let has_retained = !queue.is_empty();
        let first = tokio::select! {
            biased;
            changed = shutdown.changed(), if !draining => {
                if changed.is_err() || *shutdown.borrow() {
                    rx.close();
                    draining = true;
                }
                continue;
            }
            () = tokio::time::sleep(Duration::from_millis(retry_backoff_ms)), if !draining && has_retained => {
                if queue.drain(&store, &mut reducer, acks.as_ref()).await {
                    retry_backoff_ms = IDLE_RETRY_INITIAL_MS;
                } else {
                    health.mark_failed_batch();
                    retry_backoff_ms = retry_backoff_ms.saturating_mul(2).min(IDLE_RETRY_MAX_MS);
                }
                continue;
            }
            write = rx.recv() => write,
        };
        let Some(first) = first else { break };
        let mut bytes = crate::core::estimated_store_write_bytes(&first);
        let mut batch = vec![first];
        while batch.len() < 256 && bytes < crate::core::STORE_BATCH_MAX_BYTES {
            match tokio::time::timeout(Duration::from_millis(10), rx.recv()).await {
                Ok(Some(write)) => {
                    bytes = bytes.saturating_add(crate::core::estimated_store_write_bytes(&write));
                    batch.push(write);
                }
                Ok(None) | Err(_) => break,
            }
        }
        if apply_store_batch_with_acks(&store, &mut reducer, &mut queue, batch, acks.as_ref()).await
        {
            if queue.is_empty() {
                retry_backoff_ms = IDLE_RETRY_INITIAL_MS;
            }
        } else {
            health.mark_failed_batch();
        }
    }
    if !queue.drain(&store, &mut reducer, acks.as_ref()).await {
        health.mark_failed_batch();
    }
    if let Some(acks) = acks {
        acks.fail_all("store writer shut down");
    }
    tracing::info!("store writer shutting down (channel closed)");
}

#[cfg(test)]
pub async fn apply_store_batch(
    store: &Store,
    reducer: &mut EventReducer,
    writes: Vec<StoreWrite>,
) -> bool {
    let mut queue = PendingQueue::new();
    apply_store_batch_with_acks(store, reducer, &mut queue, writes, None).await
}

async fn apply_append_event(
    store: &Store,
    reducer: &mut EventReducer,
    queue: &mut PendingQueue,
    env: Envelope,
) {
    let anchor = match &env.event {
        Event::Update { update } => crate::transcript_anchors::anchor_key(update),
        _ => None,
    };
    let pending_anchor = anchor
        .as_deref()
        .and_then(|key| queue.pending_anchor(&env.session_id, key));
    let pending = queue.tail_events_mut();
    pending
        .occurrences
        .extend(notifications::occurrence_of(&env));
    pending
        .highwaters
        .entry(env.session_id.clone())
        .and_modify(|n| *n = (*n).max(env.seq.saturating_add(1)))
        .or_insert_with(|| env.seq.saturating_add(1));
    let mut unresolved = None;
    let floor = reducer.freeze_floor(&env.session_id);
    if let (Some(key), Some(seq)) = (anchor.as_deref(), pending_anchor) {
        if seq >= floor {
            reducer.adopt_anchor(&env.session_id, key, seq);
        } else {
            pending
                .anchors
                .push(crate::transcript_anchors::AnchorWrite {
                    session_id: env.session_id.clone(),
                    key: key.to_owned(),
                    seq: env.seq,
                    rebase: true,
                });
        }
    } else if let Some(key) = anchor.as_deref() {
        if reducer.knows_anchor(&env.session_id, key) {
            if reducer
                .anchor_seq(&env.session_id, key)
                .is_some_and(|seq| seq < floor)
            {
                pending
                    .anchors
                    .push(crate::transcript_anchors::AnchorWrite {
                        session_id: env.session_id.clone(),
                        key: key.to_owned(),
                        seq: env.seq,
                        rebase: true,
                    });
            }
        } else {
            match resolve_durable_anchor(store, &env.session_id, key).await {
                Ok(Some(seq)) if seq >= floor => reducer.adopt_anchor(&env.session_id, key, seq),
                Ok(Some(_)) => pending
                    .anchors
                    .push(crate::transcript_anchors::AnchorWrite {
                        session_id: env.session_id.clone(),
                        key: key.to_owned(),
                        seq: env.seq,
                        rebase: true,
                    }),
                Ok(None) => pending
                    .anchors
                    .push(crate::transcript_anchors::AnchorWrite {
                        session_id: env.session_id.clone(),
                        key: key.to_owned(),
                        seq: env.seq,
                        rebase: false,
                    }),
                Err(error) => {
                    tracing::warn!(%error, session = %env.session_id, key, "transcript anchor lookup failed");
                    unresolved = Some((env.session_id.clone(), key.to_owned()));
                }
            }
        }
    }
    if let Some(reduced) = reducer.reduce(env) {
        pending
            .events
            .insert((reduced.session_id.clone(), reduced.seq), reduced);
    }
    if let Some((session_id, key)) = unresolved {
        reducer.forget_anchor(&session_id, &key);
    }
}

async fn apply_clear_events(
    store: &Store,
    reducer: &mut EventReducer,
    queue: &mut PendingQueue,
    write: &StoreWrite,
    acks: Option<&crate::core::StoreAckSink>,
) -> bool {
    let StoreWrite::ClearEvents {
        session_id, ack_id, ..
    } = write
    else {
        return true;
    };
    let drained = queue.drain(store, reducer, acks).await;
    if queue.has_uncommitted_for(session_id) {
        if let (Some(id), Some(acks)) = (ack_id, acks) {
            acks.complete(
                *id,
                Err("Clear aborted: pending session writes could not be flushed".to_owned()),
            );
        }
        return false;
    }
    let cleared = retry_store_write(store, write).await;
    if cleared {
        reducer.clear_session(session_id);
    }
    if let (Some(id), Some(acks)) = (ack_id, acks) {
        acks.complete(
            *id,
            if cleared {
                Ok(true)
            } else {
                Err("Clear was not saved".to_owned())
            },
        );
    }
    drained && cleared
}

async fn apply_store_batch_with_acks(
    store: &Store,
    reducer: &mut EventReducer,
    queue: &mut PendingQueue,
    writes: Vec<StoreWrite>,
    acks: Option<&crate::core::StoreAckSink>,
) -> bool {
    let mut ok = true;
    for write in writes {
        match write {
            StoreWrite::FreezeLineagePrefix {
                session_id,
                before_seq,
                ack_id,
            } => {
                reducer.set_freeze_floor(&session_id, before_seq);
                if let Some(id) = ack_id {
                    let flushed = queue.drain(store, reducer, acks).await
                        && !queue.has_uncommitted_for(&session_id);
                    ok &= flushed;
                    if let Some(acks) = acks {
                        acks.complete(
                            id,
                            if flushed {
                                Ok(true)
                            } else {
                                Err("Pending writes could not be flushed before lineage freeze"
                                    .to_owned())
                            },
                        );
                    }
                }
            }
            StoreWrite::Barrier { ack_id } => {
                let all_durable = queue.drain(store, reducer, acks).await && queue.is_empty();
                ok &= all_durable;
                if let (Some(id), Some(acks)) = (ack_id, acks) {
                    acks.complete(
                        id,
                        if all_durable {
                            Ok(true)
                        } else {
                            Err("Pending store writes could not be persisted before barrier"
                                .to_owned())
                        },
                    );
                }
            }
            StoreWrite::RecordOccurrence(occurrence) => {
                queue.tail_events_mut().occurrences.push(occurrence);
            }
            StoreWrite::UpdateStatus { .. }
            | StoreWrite::SetAgentSessionId { .. }
            | StoreWrite::UpdateConfigOptions { .. }
            | StoreWrite::UpdateSessionUsage { .. } => {
                queue.push_metadata(write);
            }
            StoreWrite::AppendEvent(env) => {
                apply_append_event(store, reducer, queue, env).await;
            }
            StoreWrite::ClearEvents { .. } => {
                ok &= apply_clear_events(store, reducer, queue, &write, acks).await;
            }
            StoreWrite::UpdatePending {
                ack_id: Some(id), ..
            } => {
                let drained = queue.drain(store, reducer, acks).await;
                if !drained || !queue.is_empty() {
                    if let Some(acks) = acks {
                        acks.complete(
                            id,
                            Err("Blocked by an earlier failed durable write; retry shortly"
                                .to_owned()),
                        );
                    }
                    ok = false;
                } else {
                    ok &= apply_non_event_write(store, &write, acks).await;
                }
            }
            other => {
                queue.push_other(other);
            }
        }
    }
    ok &= queue.drain(store, reducer, acks).await;
    ok
}
