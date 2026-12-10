//! Restore metadata and transcript tails have separate types. A cold session
//! never masquerades as a loaded session with an empty log.
use super::*;

#[cfg(test)]
mod benchmark;
mod pins;

/// Persisted metadata needed for the phase-one Hub shell, with no events.
pub struct RestoreIndexRow {
    pub meta: SessionMeta,
    pub event_count: u64,
    pub next_seq: u64,
    pub queue: Vec<QueuedMessage>,
    pub drafts: Vec<QueuedMessage>,
    pub config_options: Option<serde_json::Value>,
    pub config_preferences: serde_json::Value,
    pub mobile_review_state: serde_json::Value,
    pub folder_id: Option<String>,
    pub last_event_at_ms: Option<i64>,
}

/// A loaded bounded canonical transcript. An empty vector here really means
/// the read completed; it is not an unloaded marker.
pub struct RestoreTail {
    pub events: Vec<Envelope>,
    pub reached_start: bool,
}

/// Startup result; the optional tail explicitly distinguishes cold sessions.
pub struct StartupSession {
    pub index: RestoreIndexRow,
    pub tail: Option<RestoreTail>,
}

impl RestoreIndexRow {
    /// Additional pins (watches, call parents, wakeups and recovery work)
    /// are supplied from the durable authorities by the startup coordinator.
    pub fn requires_tail(&self, pinned: &HashSet<String>) -> bool {
        pinned.contains(&self.meta.id)
            || matches!(
                self.meta.status,
                Status::Starting | Status::Running | Status::Busy
            )
            || !self.queue.is_empty()
            || self.drafts.iter().any(|row| row.schedule.is_some())
            // Legacy crashed rows may need the first-launch proof and
            // unresolved Provider recovery detail before anyone opens them.
            || self.meta.status == Status::Crashed
            // Native-id absence is ambiguous until the tail proves whether
            // this is an unused/cleared context or lost native context.
            || (self.meta.trashed_at_ms.is_none()
                && self.meta.agent_session_id.is_none()
                && self.event_count > 0)
    }

    fn with_tail(self, tail: RestoreTail) -> LoadedSession {
        LoadedSession {
            meta: self.meta,
            events: tail.events,
            event_count: self.event_count,
            reached_start: tail.reached_start,
            next_seq: self.next_seq,
            queue: self.queue,
            drafts: self.drafts,
            config_options: self.config_options,
            config_preferences: self.config_preferences,
            mobile_review_state: self.mobile_review_state,
            folder_id: self.folder_id,
            last_event_at_ms: self.last_event_at_ms,
        }
    }
}

impl Store {
    /// Read session metadata independently of any transcript payload. This
    /// startup API assumes the Controller's normal quiescent restore window.
    pub async fn load_restore_index(&self) -> Result<Vec<RestoreIndexRow>> {
        match &self.backend {
            StorageBackend::Postgres(backend) => backend.load_restore_index().await,
            StorageBackend::Sqlite(backend) => backend.load_restore_index().await,
        }
    }

    /// Read the tail matching an index row. The caller must fence writes and
    /// deletion/reset between reading the index and installing this tail.
    pub async fn load_restore_tail(&self, id: &str, event_count: u64) -> Result<RestoreTail> {
        match &self.backend {
            StorageBackend::Postgres(backend) => backend.load_restore_tail(id, event_count).await,
            StorageBackend::Sqlite(backend) => backend.load_restore_tail(id, event_count).await,
        }
    }

    /// Read only live/pinned tails, preserving the stable metadata order.
    /// The caller supplies the complete additional durable pin set.
    pub async fn load_startup_sessions(
        &self,
        pinned: &HashSet<String>,
    ) -> Result<Vec<StartupSession>> {
        self.load_selected(|index| index.requires_tail(pinned))
            .await
    }

    /// Compatibility API for callers that require all retained tails.
    pub async fn load_all(&self) -> Result<Vec<LoadedSession>> {
        self.load_selected(|_| true)
            .await?
            .into_iter()
            .map(|session| {
                let tail = session
                    .tail
                    .context("eager restore must include every tail")?;
                Ok(session.index.with_tail(tail))
            })
            .collect()
    }

    async fn load_selected(
        &self,
        needs_tail: impl Fn(&RestoreIndexRow) -> bool,
    ) -> Result<Vec<StartupSession>> {
        let index = self.load_restore_index().await?;
        attach_selected_tails(index, needs_tail, |id, count| async move {
            self.load_restore_tail(&id, count).await
        })
        .await
    }
}

async fn attach_selected_tails<F, Fut>(
    index: Vec<RestoreIndexRow>,
    needs_tail: impl Fn(&RestoreIndexRow) -> bool,
    mut read: F,
) -> Result<Vec<StartupSession>>
where
    F: FnMut(String, u64) -> Fut,
    Fut: std::future::Future<Output = Result<RestoreTail>>,
{
    use futures::{StreamExt as _, TryStreamExt as _};
    futures::stream::iter(index.into_iter().map(|index| {
        let tail = needs_tail(&index).then(|| read(index.meta.id.clone(), index.event_count));
        async move {
            let tail = match tail {
                Some(read) => Some(read.await?),
                None => None,
            };
            Ok(StartupSession { index, tail })
        }
    }))
    .buffered(4)
    .try_collect()
    .await
}

impl PostgresStorage {
    pub(super) async fn load_restore_index(&self) -> Result<Vec<RestoreIndexRow>> {
        let session_rows: Vec<SessionRow> = sql::query_as::<_, SessionRow>(&format!(
            "SELECT id, round(extract(epoch FROM created_at) * 1000)::bigint AS created_at_ms, provider, provider_version, provider_generation_digest, \
             provider_account_id, provider_auth_generation, provider_behavior, machine_id, workspace_id, workspace_name, workspace_source_path, \
             execution_binding, cwd, title, origin, status, agent_session_id, \
             system, next_seq, queue, drafts, \
             config_options, config_preferences, mobile_review_state, folder_id, trashed_at_ms, last_usage, \
             owner_user_id, \
             (SELECT username FROM users WHERE users.id = sessions.owner_user_id) AS owner_username, \
             (SELECT count(*) FROM events WHERE session_id = sessions.id) AS event_count, \
             (SELECT (extract(epoch FROM ts) * 1000)::bigint FROM events \
              WHERE session_id = sessions.id AND NOT (payload->>'kind' = 'lifecycle' \
                OR (payload->>'kind' = 'update' AND payload->'update'->>'sessionUpdate' IN ({}))) \
              ORDER BY seq DESC LIMIT 1) AS last_event_at_ms \
             FROM sessions WHERE deleted_at IS NULL ORDER BY position ASC NULLS LAST, created_at ASC",
            crate::model::NON_ACTIVITY_SESSION_UPDATES_SQL,
        ))
        .fetch_all(&self.pool)
        .await
        .context("SELECT sessions")?;

        let mut out = Vec::with_capacity(session_rows.len());
        for row in session_rows {
            let id = row.id.clone();
            let Ok(account_id) = row.provider_account_id.clone().try_into() else {
                tracing::warn!(session_id = %id, "Skipping session with invalid Provider account identity");
                continue;
            };
            let event_count = u64::try_from(row.event_count).unwrap_or(0);
            let last_event_at_ms = row.last_event_at_ms;
            let next_seq = u64::try_from(row.next_seq).unwrap_or(0);
            // Tolerate a malformed/legacy payload by degrading to empty rather
            // than failing the whole restore for one bad row.
            let queue: Vec<QueuedMessage> =
                serde_json::from_value(row.queue.clone()).unwrap_or_default();
            let drafts: Vec<QueuedMessage> =
                serde_json::from_value(row.drafts.clone()).unwrap_or_default();
            let config_options = row.config_options.clone();
            let config_preferences = if row.config_preferences.is_object() {
                row.config_preferences.clone()
            } else {
                serde_json::json!({})
            };
            let mobile_review_state = row.mobile_review_state.clone();
            let folder_id = row.folder_id.clone();
            out.push(RestoreIndexRow {
                meta: row.into_meta(account_id),
                event_count,
                next_seq,
                queue,
                drafts,
                config_options,
                config_preferences,
                mobile_review_state,
                folder_id,
                last_event_at_ms,
            });
        }
        Ok(out)
    }

    pub(super) async fn load_restore_tail(
        &self,
        id: &str,
        event_count: u64,
    ) -> Result<RestoreTail> {
        let event_rows: Vec<EventRow> = sql::query_as::<_, EventRow>(
            "WITH recent AS MATERIALIZED ( \
                     SELECT seq, payload FROM events \
                     WHERE session_id = $1 ORDER BY seq DESC LIMIT $2 \
                 ), sized AS ( \
                     SELECT seq, payload, \
                            row_number() OVER (ORDER BY seq DESC) AS recent_rank, \
                            sum(octet_length(payload::text) + $4) \
                                OVER (ORDER BY seq DESC) AS cumulative_bytes \
                     FROM recent \
                 ) \
                 SELECT sized.seq, sized.payload \
                 FROM sized \
                 WHERE sized.recent_rank = 1 OR sized.cumulative_bytes <= $3 \
                 ORDER BY sized.seq DESC",
        )
        .bind(id)
        .bind(i64::try_from(crate::model::HOT_TAIL).unwrap_or(i64::MAX))
        .bind(i64::try_from(crate::model::HOT_TAIL_MAX_BYTES).unwrap_or(i64::MAX))
        .bind(i64::try_from(id.len().saturating_add(64)).unwrap_or(i64::MAX))
        .fetch_all(&self.pool)
        .await
        .with_context(|| format!("SELECT events for {id}"))?;

        let mut reached_start = event_count <= u64::try_from(event_rows.len()).unwrap_or(u64::MAX);
        let mut events = Vec::with_capacity(event_rows.len());
        for er in event_rows.into_iter().rev() {
            let seq_for_log = er.seq;
            // Degrade a single undecodable event to a SKIP (with a warn), not a
            // hard error: one corrupt/legacy row must not fail the whole
            // `load_all` and so block the daemon from starting at all (that
            // bricks EVERY session — a blank UI for the user). Same
            // "tolerate one bad row" philosophy as queue/drafts
            // below. The skipped seq leaves a gap, which the client tolerates.
            let mut payload = er.payload;
            // The echoed prompt's cmid survives a restart so the restored
            // Hub can refuse a resent submit and a reloaded client can retire
            // its outbox entry from the snapshot.
            let cmid = crate::persistence::take_persisted_cmid(&mut payload);
            let event: Event = match serde_json::from_value(payload) {
                Ok(ev) => ev,
                Err(e) => {
                    tracing::warn!(
                        error = %e,
                        session = %id,
                        seq = seq_for_log,
                        "skipping undecodable event during restore",
                    );
                    continue;
                }
            };
            let seq = u64::try_from(er.seq).unwrap_or(0);
            events.push(Envelope {
                session_id: id.to_owned(),
                seq,
                event,
                cmid,
            });
        }
        if crate::persistence::bound_restored_hot_log(&mut events) {
            reached_start = false;
        }
        Ok(RestoreTail {
            events,
            reached_start,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn seed_sessions(store: &Store) {
        let mut all_events = Vec::new();
        let mut highwaters = HashMap::new();
        for (id, status) in [
            ("cold", Status::Exited),
            ("busy", Status::Busy),
            ("running", Status::Running),
            ("starting", Status::Starting),
            ("queued", Status::Exited),
            ("scheduled", Status::Exited),
            ("watch", Status::Exited),
        ] {
            let mut meta = fixtures::session(id);
            meta.status = status;
            meta.agent_session_id = Some(format!("native-{id}"));
            store.insert_session(&meta).await.unwrap();
            store
                .update_agent_session_id(id, meta.agent_session_id.as_deref())
                .await
                .unwrap();
            all_events.push(Envelope {
                session_id: id.to_owned(),
                seq: 0,
                cmid: Some(format!("cmid-{id}")),
                event: Event::Update {
                    update: serde_json::json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":id}}),
                },
            });
            highwaters.insert(id.to_owned(), 1);
        }
        let queued: QueuedMessage =
            serde_json::from_value(serde_json::json!({"id":"qid-a","text":"queued"})).unwrap();
        let scheduled: QueuedMessage = serde_json::from_value(
            serde_json::json!({"id":"qid-b","text":"scheduled","schedule":{"fire_at_ms":12345}}),
        )
        .unwrap();
        store
            .update_pending("queued", &[queued], &[])
            .await
            .unwrap();
        store
            .update_pending("scheduled", &[], &[scheduled])
            .await
            .unwrap();
        store
            .upsert_event_batch(&all_events, &highwaters)
            .await
            .unwrap();

        store.upsert_wakeup("watch", 12345, "wake").await.unwrap();
    }

    #[tokio::test]
    async fn selective_restore_loads_only_live_and_explicitly_pinned_tails() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", dir.path().join("artifacts"))
            .await
            .unwrap();
        store.migrate().await.unwrap();
        seed_sessions(&store).await;
        let pins = store.load_restore_recovery_pins().await.unwrap();
        assert_eq!(pins, HashSet::from(["watch".to_owned()]));
        let index = store.load_restore_index().await.unwrap();
        let mut read_ids = HashSet::new();
        let selected = attach_selected_tails(
            index,
            |row| row.requires_tail(&pins),
            |id, count| {
                read_ids.insert(id.clone());
                let store = &store;
                async move { store.load_restore_tail(&id, count).await }
            },
        )
        .await
        .unwrap();
        assert_eq!(
            read_ids,
            HashSet::from(
                [
                    "busy",
                    "running",
                    "starting",
                    "queued",
                    "scheduled",
                    "watch"
                ]
                .map(str::to_owned)
            )
        );
        let production = store.load_startup_sessions(&pins).await.unwrap();
        assert_eq!(
            production
                .iter()
                .map(|row| (&row.index.meta.id, row.tail.is_some()))
                .collect::<Vec<_>>(),
            selected
                .iter()
                .map(|row| (&row.index.meta.id, row.tail.is_some()))
                .collect::<Vec<_>>(),
        );
        assert_eq!(selected.len(), 7);
        for session in selected {
            let id = &session.index.meta.id;
            assert_eq!(session.index.event_count, 1);
            assert_eq!(session.index.next_seq, 1);
            assert!(session.index.last_event_at_ms.is_some());
            assert_eq!(session.tail.is_some(), id != "cold");
            let tail = match session.tail {
                Some(tail) => tail,
                None => store
                    .load_restore_tail(id, session.index.event_count)
                    .await
                    .unwrap(),
            };
            assert!(tail.reached_start);
            assert_eq!(tail.events.len(), 1);
            assert_eq!(
                tail.events[0].cmid.as_deref(),
                Some(format!("cmid-{id}").as_str())
            );
            assert_eq!(tail.events[0].seq, 0);
        }
    }
}
