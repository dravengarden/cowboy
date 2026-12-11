use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;
use tokio::time::sleep;

use super::{
    Classify, EvalSessionKey, IDLE, LedgerWrite, Result, SourceDecode, Step, Store,
    StoreUnavailable, cursor, now_ms,
};

const HOUR_MS: i64 = 3_600_000;
const RECONCILE_INTERVAL_MS: i64 = 6 * HOUR_MS;

#[derive(Default, Deserialize, Serialize)]
struct Reconcile {
    started_ms: Option<i64>,
    completed_through_ms: Option<i64>,
    after_id: String,
}

pub(super) struct Events {
    dirty: Option<mpsc::Receiver<EvalSessionKey>>,
    pending: Option<EvalSessionKey>,
    reconcile_first: bool,
    reconcile_on_start: bool,
}

impl Events {
    pub(super) fn new(dirty: Option<mpsc::Receiver<EvalSessionKey>>) -> Self {
        Self {
            dirty,
            pending: None,
            reconcile_first: true,
            reconcile_on_start: true,
        }
    }

    pub(super) async fn step(&mut self, store: &Store) -> Result<Step> {
        let mut scan: Reconcile = cursor(store, "turn").await?;
        if self.pending.is_none() {
            self.pending = self.dirty.as_mut().and_then(|dirty| dirty.try_recv().ok());
        }
        let now = now_ms();
        let reconcile = scan.started_ms.is_some()
            || self.reconcile_on_start
            || scan
                .completed_through_ms
                .is_none_or(|last| now.saturating_sub(last) >= RECONCILE_INTERVAL_MS);
        if reconcile && (self.reconcile_first || self.pending.is_none()) {
            self.reconcile_first = false;
            self.reconcile(store, &mut scan, now).await?;
            return Ok(Step::Work);
        }
        if !reconcile && self.pending.is_none() {
            // Wake on a committed TurnEnd, even while reconciliation is idle.
            match &mut self.dirty {
                Some(dirty) => tokio::select! {
                    notification = dirty.recv() => {
                        self.pending = notification;
                        if self.pending.is_none() {
                            self.dirty = None;
                        }
                    }
                    () = sleep(IDLE) => {}
                },
                None => sleep(IDLE).await,
            }
        }
        self.reconcile_first = true;
        let inserted = match &self.pending {
            Some(session) => {
                let expected =
                    (session.session_created_at_ms > 0).then_some(session.session_created_at_ms);
                let progress = store
                    .project_eval_session_batch(&session.session_id, expected)
                    .await
                    .classify(StoreUnavailable)?;
                if !progress.more {
                    self.pending = None;
                }
                progress.inserted
            }
            None => 0,
        };
        record(store, &scan, inserted).await?;
        Ok(Step::Work)
    }

    async fn reconcile(&mut self, store: &Store, scan: &mut Reconcile, now: i64) -> Result<()> {
        let started = *scan.started_ms.get_or_insert(now);
        let since = scan
            .completed_through_ms
            .unwrap_or(0)
            .saturating_sub(HOUR_MS)
            .max(0);
        let mut sessions = store
            .eval_reconcile_sessions(since, &scan.after_id, 1)
            .await
            .classify(StoreUnavailable)?;
        if let Some(session) = sessions.pop() {
            let progress = store
                .project_eval_session_batch(&session, None)
                .await
                .classify(StoreUnavailable)?;
            if !progress.more {
                scan.after_id = session;
            }
            record(store, scan, progress.inserted).await
        } else {
            scan.completed_through_ms = Some(started);
            scan.started_ms = None;
            scan.after_id.clear();
            record(store, scan, 0).await?;
            self.reconcile_on_start = false;
            Ok(())
        }
    }
}

async fn record(store: &Store, scan: &Reconcile, inserted: i64) -> Result<()> {
    let value = serde_json::to_value(scan).classify(SourceDecode)?;
    store
        .record_eval_event_progress(&value, inserted)
        .await
        .classify(LedgerWrite)
}
