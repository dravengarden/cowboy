//! On startup, recover the peer watch's remaining time or submit a catch-up
//! based on the prompt evidence the Hub restored.
use super::*;

const STARTUP_DELAY: Duration = Duration::from_secs(10);
const STORE_BARRIER_TIMEOUT: Duration = Duration::from_secs(5);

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

pub(super) async fn retire(state: &AppState, record: &PeerWatch, notice_submitted: bool) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    if notice_submitted {
        // A busy sender's notice enters the write-behind queue. Retire only
        // once earlier writes have flushed, so a crash can replay the same id.
        let durable = match state.hub.store_barrier() {
            Some(ack) => matches!(
                tokio::time::timeout(STORE_BARRIER_TIMEOUT, ack).await,
                Ok(Ok(Ok(true)))
            ),
            None => false,
        };
        if !durable {
            tracing::warn!(sender = %record.sender, target = %record.target, "retaining peer watch after unconfirmed notice flush");
            return;
        }
    }
    if let Err(error) = retry(|| store.delete_peer_watch(record)).await {
        tracing::warn!(sender = %record.sender, target = %record.target, %error, "peer watch retirement unavailable");
    }
}

pub async fn recover(state: Arc<AppState>) {
    let Some(store) = state.store.as_ref() else {
        return;
    };
    // As in managed-call notice recovery, let restored state and Machine
    // connections converge before examining the Hub's prompt evidence.
    tokio::time::sleep(STARTUP_DELAY).await;
    let mut pending = match retry(|| store.peer_watches_before_generation(&GENERATION)).await {
        Ok(rows) => rows,
        Err(error) => {
            tracing::warn!(%error, "peer watch recovery unavailable");
            return;
        }
    };
    while !pending.is_empty() && !*state.shutdown.borrow() {
        let mut deferred = Vec::new();
        for record in pending {
            if *state.shutdown.borrow() {
                return;
            }
            if let Some(record) = recover_one(&state, record).await {
                deferred.push(record);
            }
        }
        pending = deferred;
        if !pending.is_empty() {
            tokio::time::sleep(POLL).await;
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
        _ => RestartAction::Unknown(progress.code()),
    }
}

/// Only lack of an in-memory slot defers examination to another pass.
async fn recover_one(state: &Arc<AppState>, record: PeerWatch) -> Option<PeerWatch> {
    let Some(title) = deliverable_title(&state.hub, &record) else {
        retire(state, &record, false).await;
        return None;
    };
    let progress = state.hub.prompt_progress(&record.target, &record.prompt);
    let elapsed = chrono::Utc::now()
        .timestamp_millis()
        .saturating_sub(record.started_at_ms);
    let elapsed = Duration::from_millis(u64::try_from(elapsed).unwrap_or_default());
    let watch = Watch {
        record,
        grace: None,
    };
    let submitted = match restart_action(progress, elapsed) {
        RestartAction::Watch { remaining, ran } => {
            let Ok(Some(slot)) = reserve() else {
                return Some(watch.record);
            };
            let registration = registry::Registration::new(Arc::clone(state), slot, &watch);
            spawn_watch(state, registration, watch, remaining, ran);
            return None;
        }
        RestartAction::Finished(outcome) => notify(state, &watch, &outcome),
        RestartAction::Unknown(progress) => {
            let record = &watch.record;
            let key = format!("{}:{}:restart", record.target, record.prompt);
            state.hub.submit_peer_notice(
                &record.sender,
                &key,
                catch_up_text(record, &title, progress),
            );
            true
        }
    };
    retire(state, &watch.record, submitted).await;
    None
}

fn catch_up_text(record: &PeerWatch, title: &str, state: &str) -> String {
    let PeerWatch { target, prompt, .. } = record;
    format!(
        "[Cowboy] Cowboy restarted while watching your message {prompt} to session {target}{title}; \
         the outcome is unknown. Current state: {state}. Read it with cowboy_read: \
         cowboy.sessions.history(\"{target}\",{{limit:6,chars:2000}}); send a new message with \
         notify:true if you need to keep watching."
    )
}

#[cfg(test)]
mod tests {
    use super::*;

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
            "[Cowboy] Cowboy restarted while watching your message prompt to session executor (Build export); the outcome is unknown. Current state: unknown. Read it with cowboy_read: cowboy.sessions.history(\"executor\",{limit:6,chars:2000}); send a new message with notify:true if you need to keep watching."
        );
    }
}
