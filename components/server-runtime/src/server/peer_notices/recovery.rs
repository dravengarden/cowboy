//! On startup, recover the peer watch's remaining time or submit a catch-up
//! based on the prompt evidence the Hub restored.
use super::*;
use crate::server::startup_tasks::{
    RUNTIME_RECONCILIATION_MACHINE_ABSENCE_LIMIT, runtime_machine_settled,
};

const STARTUP_DELAY: Duration = Duration::from_secs(10);
const NOTICE_ACK_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_RETRY_DELAY: Duration = Duration::from_secs(30);

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(super) enum Terminal {
    Discard,
    Notice { key: String, text: String },
}

#[derive(serde::Serialize, serde::Deserialize)]
pub(super) struct SavedReminder {
    pub cmid: String,
    pub kind: Reminder,
    pub ids: Vec<String>,
}

impl SavedReminder {
    pub(super) fn new(key: &str, kind: Reminder, ids: Vec<String>) -> Self {
        Self {
            cmid: format!("{}{key}", crate::agent_model::PEER_NOTICE_PREFIX),
            kind,
            ids,
        }
    }

    pub(super) fn index(&self) -> Option<usize> {
        self.cmid
            .rsplit_once(':')?
            .1
            .strip_prefix('r')?
            .parse()
            .ok()
    }
}

pub(super) async fn save_reminders(
    state: &AppState,
    record: &PeerWatch,
    reminders: &[SavedReminder],
) -> bool {
    let Some(store) = &state.store else {
        return true;
    };
    let encoded = serde_json::to_string(reminders).expect("reminder metadata serializes");
    match store.save_peer_watch_reminders(record, &encoded).await {
        Ok(()) => true,
        Err(error) => {
            tracing::warn!(sender = %record.sender, %error, "peer reminder was not saved");
            false
        }
    }
}

async fn retry<T, F>(mut operation: impl FnMut() -> F) -> anyhow::Result<T>
where
    F: Future<Output = anyhow::Result<T>>,
{
    for delay in [100, 400, 1_600] {
        if let Ok(result) = operation().await {
            return Ok(result);
        }
        tokio::time::sleep(Duration::from_millis(delay)).await;
    }
    operation().await
}

pub(super) async fn persist(store: &Store, record: &PeerWatch) {
    if let Err(error) = retry(|| store.insert_peer_watch(record)).await {
        tracing::warn!(sender = %record.sender, target = %record.target, %error, "peer watch will run without confirmed restart recovery");
    }
}

async fn backoff(shutdown: &tokio::sync::watch::Receiver<bool>, delay: &mut Duration) -> bool {
    let mut shutdown = shutdown.clone();
    if *shutdown.borrow() {
        return false;
    }
    tokio::select! {
        () = tokio::time::sleep(*delay) => {
            *delay = (*delay * 2).min(MAX_RETRY_DELAY);
            true
        }
        _ = shutdown.wait_for(|stopping| *stopping) => false,
    }
}

/// A missing target still gets the ordinary gone-session treatment. A live
/// replacement must never inherit the previous session's notice.
pub(super) async fn same_recovered_sessions(
    store: &Store,
    hub: &Hub,
    record: &PeerWatch,
) -> anyhow::Result<bool> {
    if record.generation == GENERATION.as_str() {
        return Ok(true);
    }
    let births = store.peer_watch_session_births(record).await?;
    Ok(matches_session_births(
        record,
        births,
        hub.session_info(&record.target).is_some(),
    ))
}

fn matches_session_births(
    record: &PeerWatch,
    (sender, target): (Option<i64>, Option<i64>),
    target_live: bool,
) -> bool {
    sender.is_some()
        && sender == record.sender_created_at_ms
        && if target.is_some() {
            target == record.target_created_at_ms
        } else {
            !target_live
        }
}

async fn enqueue_confirmed(
    state: &AppState,
    store: &Store,
    record: &PeerWatch,
    key: &str,
    text: &str,
) -> anyhow::Result<()> {
    let commit = state.hub.pending_commit_lock(&record.sender).await;
    if deliverable_title(&state.hub, record).is_none() {
        return Ok(());
    }
    if state
        .hub
        .session_runtime_reconciliation_pending(&record.sender)
    {
        anyhow::bail!("peer notice sender is still reconciling");
    }
    let cmid = format!("{}{key}", crate::agent_model::PEER_NOTICE_PREFIX);
    if store.has_peer_notice_echo(&record.sender, &cmid).await?
        || !same_recovered_sessions(store, &state.hub, record).await?
    {
        return Ok(());
    }
    let write = state
        .hub
        .queue_durable_peer_notice(&record.sender, record.owner.as_deref(), &cmid, text)
        .ok_or_else(|| anyhow::anyhow!("peer notice queue write not yet admitted"))?;
    match tokio::time::timeout(NOTICE_ACK_TIMEOUT, write.ack).await {
        Ok(Ok(Ok(true))) => {
            drop(commit);
            cache_metrics_api::heartbeat::completed(state, record, &cmid);
            state.hub.drain_peer_notice(&record.sender, &write.row_id);
            Ok(())
        }
        _ => anyhow::bail!("peer notice queue row was not acknowledged"),
    }
}

struct RecoveryJob {
    record: PeerWatch,
    confirmed: bool,
}

impl RecoveryJob {
    fn new(record: PeerWatch) -> Self {
        Self {
            record,
            confirmed: false,
        }
    }

    fn prepare_terminal(&mut self, terminal: &Terminal) {
        self.record.terminal =
            Some(serde_json::to_string(terminal).expect("terminal notice serializes"));
    }

    async fn settle(&mut self, state: &AppState, store: &Store) -> anyhow::Result<()> {
        if !self.confirmed {
            let encoded = self
                .record
                .terminal
                .as_deref()
                .expect("terminal outcome captured");
            let terminal = serde_json::from_str::<Terminal>(encoded)?;
            store
                .save_peer_watch_terminal(&self.record, encoded)
                .await?;
            if let Terminal::Notice { key, text } = terminal {
                enqueue_confirmed(state, store, &self.record, &key, &text).await?;
            }
            self.confirmed = true;
        }
        store.delete_peer_watch(&self.record).await
    }
}

pub(super) async fn finish_live(state: &AppState, record: &PeerWatch, terminal: &Terminal) {
    let Some(store) = &state.store else {
        if let Terminal::Notice { key, text } = terminal
            && deliverable_title(&state.hub, record).is_some()
        {
            state
                .hub
                .submit_peer_notice(&record.sender, key, text.clone());
        }
        return;
    };
    let mut job = RecoveryJob::new(record.clone());
    job.prepare_terminal(terminal);
    let mut delay = POLL;
    while !*state.shutdown.borrow() {
        match job.settle(state, store).await {
            Ok(()) => return,
            Err(error) => {
                tracing::warn!(sender = %record.sender, target = %record.target, %error, "peer watch settlement will retry")
            }
        }
        if !backoff(&state.shutdown, &mut delay).await {
            return;
        }
    }
}

pub async fn recover(state: Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    let started = DeadlineClock::now();
    tokio::time::sleep(STARTUP_DELAY).await;
    let mut delay = POLL;
    let rows = loop {
        if *state.shutdown.borrow() {
            return;
        }
        match store.peer_watches_before_generation(&GENERATION).await {
            Ok(rows) => break rows,
            Err(error) => tracing::warn!(%error, "peer watch recovery scan will retry"),
        }
        if !backoff(&state.shutdown, &mut delay).await {
            return;
        }
    };
    let mut pending: Vec<_> = rows.into_iter().map(RecoveryJob::new).collect();
    delay = POLL;
    while !pending.is_empty() && !*state.shutdown.borrow() {
        let mut deferred = Vec::new();
        for job in pending {
            if *state.shutdown.borrow() {
                return;
            }
            if let Some(job) = recover_one(&state, store, job, started.elapsed()).await {
                deferred.push(job);
            }
        }
        pending = deferred;
        if !pending.is_empty() && !backoff(&state.shutdown, &mut delay).await {
            return;
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum RestartAction {
    Watch { remaining: Duration, ran: bool },
    Finished(Outcome),
    Unknown(&'static str),
}

fn restart_action(progress: PromptProgress, elapsed: Duration) -> RestartAction {
    let remaining = MAX_WATCH.saturating_sub(elapsed);
    if remaining.is_zero() {
        return RestartAction::Unknown(progress.code());
    }
    match progress {
        PromptProgress::Queued | PromptProgress::Running => RestartAction::Watch {
            remaining,
            ran: progress == PromptProgress::Running,
        },
        PromptProgress::Finished {
            stop_reason,
            echo_seq,
        } => RestartAction::Finished(Outcome::Finished {
            stop_reason,
            echo_seq,
        }),
        PromptProgress::Stopped(status) => RestartAction::Finished(Outcome::Stopped(status)),
        PromptProgress::Gone => RestartAction::Finished(Outcome::Gone),
        PromptProgress::Unknown => RestartAction::Unknown(progress.code()),
    }
}

/// Resolve each recovered watch once or defer it. Re-armed rows are owned
/// exclusively by their new watch task after leaving this recovery pass.
async fn recover_one(
    state: &Arc<AppState>,
    store: &Store,
    mut job: RecoveryJob,
    reconcile_age: Duration,
) -> Option<RecoveryJob> {
    match same_recovered_sessions(store, &state.hub, &job.record).await {
        Ok(true) => {}
        Ok(false) => match store.delete_peer_watch(&job.record).await {
            Ok(()) => return None,
            Err(error) => {
                tracing::warn!(sender = %job.record.sender, %error, "recycled peer watch retirement will retry");
                return Some(job);
            }
        },
        Err(error) => {
            tracing::warn!(sender = %job.record.sender, %error, "peer watch identity check will retry");
            return Some(job);
        }
    }
    if job.record.terminal.is_none() {
        let terminal = match recover_active(state, &job.record, reconcile_age).await {
            ActiveRecovery::Deferred => return Some(job),
            ActiveRecovery::Rearmed => return None,
            ActiveRecovery::Terminal(terminal) => terminal,
        };
        job.prepare_terminal(&terminal);
    }
    match job.settle(state, store).await {
        Ok(()) => None,
        Err(error) => {
            tracing::warn!(sender = %job.record.sender, target = %job.record.target, %error, "recovered peer watch settlement will retry");
            Some(job)
        }
    }
}

enum ActiveRecovery {
    Deferred,
    Rearmed,
    Terminal(Terminal),
}

async fn recover_active(
    state: &Arc<AppState>,
    record: &PeerWatch,
    reconcile_age: Duration,
) -> ActiveRecovery {
    let Some(title) = deliverable_title(&state.hub, record) else {
        return ActiveRecovery::Terminal(Terminal::Discard);
    };
    let checked_at = DeadlineClock::now();
    let elapsed = chrono::Utc::now()
        .timestamp_millis()
        .saturating_sub(record.started_at_ms);
    let elapsed = Duration::from_millis(u64::try_from(elapsed).unwrap_or_default());
    // A snapshot can settle the Hub's Busy marker before the Machine has
    // completed its replay. Give that connection its usual settlement window.
    let reconciling = state
        .hub
        .session_runtime_reconciliation_pending(&record.target)
        || state.hub.session_info(&record.target).is_some_and(|info| {
            !runtime_machine_settled(
                &state.machine_control,
                &info.meta.machine_id,
                reconcile_age >= RUNTIME_RECONCILIATION_MACHINE_ABSENCE_LIMIT,
            )
        });
    let resolved = match resolve_prompt_progress(state, &record.target, &record.prompt).await {
        Ok(resolved) => resolved,
        Err(error) => {
            tracing::warn!(target = %record.target, prompt = %record.prompt, %error,
                "peer watch recovery prompt evidence unavailable; recovery will retry");
            return ActiveRecovery::Deferred;
        }
    };
    if waits_for_runtime(&resolved.progress, elapsed, reconciling) {
        return ActiveRecovery::Deferred;
    }
    let watch = Watch {
        record: record.clone(),
        grace: None,
    };
    match restart_action(resolved.progress, elapsed) {
        RestartAction::Watch { remaining, ran } => {
            let Ok(Some(slot)) = reserve() else {
                return ActiveRecovery::Deferred;
            };
            let registration = registry::Registration::new(Arc::clone(state), slot, &watch);
            spawn_watch(
                state,
                registration,
                watch,
                checked_at + remaining,
                ran,
                None,
            );
            ActiveRecovery::Rearmed
        }
        RestartAction::Finished(outcome) => ActiveRecovery::Terminal(
            completion(state, &watch, &outcome, resolved.summary.as_ref())
                .await
                .0,
        ),
        RestartAction::Unknown(progress) => ActiveRecovery::Terminal(Terminal::Notice {
            key: format!("{}:{}:restart", record.target, record.prompt),
            text: catch_up_text(record, &title, progress),
        }),
    }
}

fn waits_for_runtime(progress: &PromptProgress, elapsed: Duration, reconciling: bool) -> bool {
    reconciling && elapsed < MAX_WATCH && !matches!(progress, PromptProgress::Finished { .. })
}

fn catch_up_text(record: &PeerWatch, title: &str, state: &str) -> String {
    let PeerWatch { target, prompt, .. } = record;
    format!(
        "[Cowboy] Cowboy restarted while watching your message {prompt} to session {target}{title}; \
         current state: {state}. Inspect it with cowboy_read: \
         cowboy.sessions.history(\"{target}\",{{limit:6,chars:2000}}) before deciding whether to follow up."
    )
}

#[cfg(test)]
mod tests {
    use super::super::tests as fixtures;
    use super::*;
    use crate::server::capability_exposure::test_support::OWNER_ID;

    fn old_record(target: &str) -> PeerWatch {
        let mut record = Watch::new(
            "planner".into(),
            Some(OWNER_ID.into()),
            target.into(),
            "brief".into(),
            false,
        )
        .record;
        record.generation = "previous-controller".into();
        record
    }

    #[tokio::test]
    async fn peer_watch_rearms_a_restored_running_or_queued_prompt() {
        let fixture = fixtures::fixture().await;
        fixture.add("planner", "codex", false).await;
        fixtures::store_long_turn(&fixture, "executor", false).await;
        let state = &fixture.state;
        let record = old_record("executor");
        let store = state.store.as_ref().unwrap();
        store.insert_peer_watch(&record).await.unwrap();
        let record = store
            .peer_watches_before_generation(&GENERATION)
            .await
            .unwrap()
            .pop()
            .unwrap();
        assert!(matches!(
            recover_active(state, &record, RUNTIME_RECONCILIATION_MACHINE_ABSENCE_LIMIT).await,
            ActiveRecovery::Rearmed
        ));
        assert!(state.peer_watches.has_open_watch_for_target("executor"));

        fixture.add("queued", "codex", false).await;
        state.hub.set_status("queued", Status::Busy, None);
        state.hub.submit(
            "queued",
            "brief".into(),
            Vec::new(),
            Some("brief".into()),
            &crate::prompt_origin::RequestCaller::Person,
        );
        assert!(matches!(
            recover_active(
                state,
                &old_record("queued"),
                RUNTIME_RECONCILIATION_MACHINE_ABSENCE_LIMIT
            )
            .await,
            ActiveRecovery::Rearmed
        ));
        assert!(state.peer_watches.has_open_watch_for_target("queued"));
    }

    fn assert_durable_notice(terminal: Terminal) {
        let Terminal::Notice { key, text } = terminal else {
            panic!("completion notice missing")
        };
        assert_eq!(key, "executor:brief");
        assert!(text.contains("finished the turn for your message brief: end_turn."));
        assert!(text.contains("durable final reply"));
        assert!(text.contains(&format!(
            "Turn facts: {} tool calls.",
            fixtures::LONG_TOOL_COUNT
        )));
        assert!(!text.contains("result is no longer in memory"));
    }

    #[tokio::test]
    async fn peer_watch_recovery_and_live_poll_defer_failed_reads_then_finish_from_store() {
        let fixture = fixtures::fixture().await;
        fixture.add("planner", "codex", false).await;
        fixtures::store_long_turn(&fixture, "executor", true).await;
        let state = &fixture.state;
        state.hub.set_setting(
            format!(
                "{}executor",
                crate::core::settings_keys::DELEGATION_TASK_PREFIX
            ),
            json!({"task_id":"build"}),
        );
        let record = old_record("executor");
        let store = state.store.as_ref().unwrap();
        // A missing table in this private fixture represents a transient
        // durable read failure, while the Hub cannot see the prompt's echo.
        store
            .execute_for_test("ALTER TABLE events RENAME TO unavailable_events")
            .await
            .unwrap();
        assert!(matches!(
            recover_active(state, &record, RUNTIME_RECONCILIATION_MACHINE_ABSENCE_LIMIT).await,
            ActiveRecovery::Deferred
        ));
        let watch = Watch {
            record,
            grace: None,
        };
        let registration =
            registry::Registration::new(state.clone(), reserve().unwrap().unwrap(), &watch);
        let mut inline = None;
        let mut live = Box::pin(watch_prompt(
            state,
            &registration,
            &watch,
            DeadlineClock::now() + Duration::from_secs(30),
            true,
            &mut inline,
        ));
        assert!(
            tokio::time::timeout(POLL + Duration::from_millis(500), &mut live)
                .await
                .is_err()
        );
        assert!(state.peer_watches.has_open_watch_for_target("executor"));
        store
            .execute_for_test("ALTER TABLE unavailable_events RENAME TO events")
            .await
            .unwrap();
        let terminal = tokio::time::timeout(POLL * 3, live).await.unwrap();
        assert_durable_notice(terminal);
        assert!(!state.peer_watches.has_open_watch_for_target("executor"));
        let ActiveRecovery::Terminal(terminal) = recover_active(
            state,
            &watch.record,
            RUNTIME_RECONCILIATION_MACHINE_ABSENCE_LIMIT,
        )
        .await
        else {
            panic!("finished watch did not recover its completion")
        };
        assert_durable_notice(terminal);
    }

    #[test]
    fn peer_watch_recovery_respects_evidence_and_original_deadline() {
        use PromptProgress as P;
        let age = Duration::from_secs(12);
        for (progress, ran) in [(P::Queued, false), (P::Running, true)] {
            assert_eq!(
                restart_action(progress, age),
                RestartAction::Watch {
                    remaining: MAX_WATCH - age,
                    ran,
                }
            );
        }
        let finished = P::Finished {
            stop_reason: "end_turn".into(),
            echo_seq: 7,
        };
        assert_eq!(
            restart_action(finished.clone(), age),
            RestartAction::Finished(Outcome::Finished {
                stop_reason: "end_turn".into(),
                echo_seq: 7,
            })
        );
        for progress in [
            P::Queued,
            P::Running,
            finished,
            P::Unknown,
            P::Stopped(Status::Crashed),
            P::Gone,
        ] {
            let code = progress.code();
            assert_eq!(
                restart_action(progress, MAX_WATCH),
                RestartAction::Unknown(code)
            );
        }
        assert_eq!(
            restart_action(P::Unknown, age),
            RestartAction::Unknown("unknown")
        );
        assert_eq!(
            restart_action(P::Stopped(Status::Crashed), age),
            RestartAction::Finished(Outcome::Stopped(Status::Crashed))
        );
        assert_eq!(
            restart_action(P::Gone, age),
            RestartAction::Finished(Outcome::Gone)
        );
    }

    #[tokio::test(start_paused = true)]
    async fn peer_watch_recovery_retry_is_bounded_and_stops_on_shutdown() {
        let (stop, shutdown) = tokio::sync::watch::channel(false);
        let mut delay = POLL;
        assert!(backoff(&shutdown, &mut delay).await);
        assert_eq!(delay, POLL * 2);
        delay = MAX_RETRY_DELAY;
        assert!(backoff(&shutdown, &mut delay).await);
        assert_eq!(delay, MAX_RETRY_DELAY);
        stop.send(true).unwrap();
        assert!(!backoff(&shutdown, &mut delay).await);
    }

    #[test]
    fn peer_watch_waits_for_a_reconciling_runtime_only_before_expiry() {
        assert!(waits_for_runtime(
            &PromptProgress::Unknown,
            Duration::from_secs(11),
            true
        ));
        assert!(!waits_for_runtime(
            &PromptProgress::Unknown,
            Duration::from_secs(11),
            false
        ));
        assert!(!waits_for_runtime(
            &PromptProgress::Unknown,
            MAX_WATCH,
            true
        ));
        assert!(!waits_for_runtime(
            &PromptProgress::Finished {
                stop_reason: "end_turn".into(),
                echo_seq: 7
            },
            Duration::ZERO,
            true
        ));
    }

    #[test]
    fn peer_watch_recovery_refuses_a_recycled_session_id() {
        let mut record = Watch::new(
            "planner".into(),
            None,
            "executor".into(),
            "prompt".into(),
            false,
        )
        .record;
        record.sender_created_at_ms = Some(1_000);
        record.target_created_at_ms = Some(2_000);
        assert!(matches_session_births(
            &record,
            (Some(1_000), Some(2_000)),
            true
        ));
        // The ids and owner are unchanged. Only the creation time differs.
        assert!(!matches_session_births(
            &record,
            (Some(3_000), Some(2_000)),
            true
        ));
        assert!(!matches_session_births(
            &record,
            (Some(1_000), Some(3_000)),
            true
        ));
        assert!(!matches_session_births(&record, (Some(1_000), None), true));
        assert!(matches_session_births(&record, (Some(1_000), None), false));
    }

    #[test]
    fn peer_watch_catch_up_names_the_prompt_and_current_state() {
        let record = Watch::new(
            "planner".into(),
            None,
            "executor".into(),
            "prompt".into(),
            false,
        )
        .record;
        assert_eq!(
            catch_up_text(&record, " (Build export)", "unknown"),
            "[Cowboy] Cowboy restarted while watching your message prompt to session executor (Build export); current state: unknown. Inspect it with cowboy_read: cowboy.sessions.history(\"executor\",{limit:6,chars:2000}) before deciding whether to follow up."
        );
    }
}
