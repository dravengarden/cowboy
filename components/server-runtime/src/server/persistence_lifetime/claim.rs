//! One pure Store claim, owned until its task has actually exited.
use super::super::*;
use crate::store::SqliteExecutionScope;
use crate::store::native_conversation_purges::NativeConversationPurgeClaim;
use parking_lot::Mutex;
use tokio::sync::{Notify, oneshot};
use tokio::task::{JoinError, JoinHandle};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(in crate::server) enum ClaimExecutionLoss {
    Closed,
    Busy,
    Cancelled,
    Lost,
}

type Claim = Result<anyhow::Result<NativeConversationPurgeClaim>, ClaimExecutionLoss>;

enum Reply {
    Result(Box<Claim>),
    Panic(Box<dyn std::any::Any + Send>),
}

struct Request {
    store: Store,
    operation: String,
    now_ms: i64,
    lease_ms: i64,
    observation: SqliteExecutionScope,
    reply: oneshot::Sender<Reply>,
}

struct Slot {
    id: u64,
    request: Option<Request>,
    cancelled: bool,
}

#[derive(Default)]
struct Admission {
    closed: bool,
    sequence: u64,
    slot: Option<Slot>,
}

#[derive(Default)]
struct Shared {
    admission: Mutex<Admission>,
    changed: Notify,
}

#[derive(Clone, Default)]
pub(in crate::server) struct PurgeClaims(Arc<Shared>);

impl PurgeClaims {
    pub(in crate::server) async fn claim(
        &self,
        store: &Store,
        operation: &str,
        now_ms: i64,
        lease_ms: i64,
    ) -> Claim {
        self.submit(store, operation, now_ms, lease_ms)?
            .result()
            .await
    }

    fn submit(
        &self,
        store: &Store,
        operation: &str,
        now_ms: i64,
        lease_ms: i64,
    ) -> Result<Ticket, ClaimExecutionLoss> {
        let mut admission = self.0.admission.lock();
        if admission.closed {
            return Err(ClaimExecutionLoss::Closed);
        }
        if admission.slot.is_some() {
            return Err(ClaimExecutionLoss::Busy);
        }
        admission.sequence = admission.sequence.wrapping_add(1);
        let id = admission.sequence;
        let (reply, result) = oneshot::channel();
        admission.slot = Some(Slot {
            id,
            cancelled: false,
            request: Some(Request {
                store: store.clone(),
                operation: operation.to_owned(),
                now_ms,
                lease_ms,
                observation: SqliteExecutionScope::capture(),
                reply,
            }),
        });
        drop(admission);
        self.0.changed.notify_one();
        Ok(Ticket {
            claims: self.clone(),
            id,
            result,
        })
    }

    pub(super) fn close(&self) {
        let mut admission = self.0.admission.lock();
        admission.closed = true;
        if admission
            .slot
            .as_ref()
            .is_some_and(|slot| slot.request.is_some())
        {
            // No task owns this request yet. A taken request keeps its slot
            // until the supervisor joins the task.
            admission.slot = None;
        }
        drop(admission);
        self.0.changed.notify_one();
    }

    fn interruption(&self, id: u64) -> Option<ClaimExecutionLoss> {
        let admission = self.0.admission.lock();
        Self::loss(&admission, id)
    }

    fn loss(admission: &Admission, id: u64) -> Option<ClaimExecutionLoss> {
        if admission.closed {
            return Some(ClaimExecutionLoss::Closed);
        }
        match admission.slot.as_ref() {
            Some(slot) if slot.id == id => slot.cancelled.then_some(ClaimExecutionLoss::Cancelled),
            _ => Some(ClaimExecutionLoss::Lost),
        }
    }

    pub(super) async fn changed(&self) {
        self.0.changed.notified().await;
    }

    pub(super) fn start_pending(&self) -> Option<ActiveClaim> {
        let (id, request) = {
            let mut admission = self.0.admission.lock();
            let slot = admission.slot.as_mut()?;
            let request = slot.request.take()?;
            (slot.id, request)
        };
        let Request {
            store,
            operation,
            now_ms,
            lease_ms,
            observation,
            reply,
        } = request;
        let claims = self.clone();
        // The first poll takes the same admission lock as close/cancel.
        // Cancellation after this grant is an in-flight cancellation.
        let task = tokio::spawn(async move {
            if let Some(loss) = claims.interruption(id) {
                return Err(loss);
            }
            Ok(observation
                .run(store.claim_native_conversation_purge(&operation, now_ms, lease_ms))
                .await)
        });
        Some(ActiveClaim { id, task, reply })
    }

    fn release_after_join(&self, id: u64) -> Option<ClaimExecutionLoss> {
        let mut admission = self.0.admission.lock();
        let loss = Self::loss(&admission, id);
        if admission.slot.as_ref().is_some_and(|slot| slot.id == id) {
            admission.slot = None;
        }
        loss
    }
}

struct Ticket {
    claims: PurgeClaims,
    id: u64,
    result: oneshot::Receiver<Reply>,
}

impl Ticket {
    async fn result(mut self) -> Claim {
        match (&mut self.result).await {
            Ok(Reply::Result(result)) => *result,
            Ok(Reply::Panic(panic)) => std::panic::resume_unwind(panic),
            Err(_) => Err(self
                .claims
                .interruption(self.id)
                .unwrap_or(ClaimExecutionLoss::Lost)),
        }
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        let mut admission = self.claims.0.admission.lock();
        if let Some(slot) = admission.slot.as_mut()
            && slot.id == self.id
        {
            slot.cancelled = true;
            self.claims.0.changed.notify_one();
        }
    }
}

pub(super) struct ActiveClaim {
    id: u64,
    task: JoinHandle<Claim>,
    reply: oneshot::Sender<Reply>,
}

impl ActiveClaim {
    pub(super) fn cancel_if_requested(&self, claims: &PurgeClaims) {
        if claims.interruption(self.id).is_some() {
            self.task.abort();
        }
    }

    pub(super) async fn join(&mut self) -> Result<Claim, JoinError> {
        (&mut self.task).await
    }

    pub(super) fn settle(self, claims: &PurgeClaims, joined: Result<Claim, JoinError>) {
        // Release before waking the sweeper. The next due row can submit
        // immediately and must not see the completed claim as Busy.
        let loss = claims.release_after_join(self.id);
        let reply = match joined {
            Err(error) if error.is_panic() => {
                tracing::error!("isolated SQLite purge claim panicked");
                Reply::Panic(error.into_panic())
            }
            result => Reply::Result(Box::new(match loss {
                Some(loss) => Err(loss),
                None => result.unwrap_or(Err(ClaimExecutionLoss::Lost)),
            })),
        };
        let _ = self.reply.send(reply);
    }
}

#[cfg(test)]
mod tests {
    use super::super::wal_tests::{WATCHDOG, pending_purge, wal_store};
    use super::*;
    use crate::store::fixtures::{SqliteWriteLatch, session};
    use crate::store::native_conversation_purges::PURGE_CLAIM_LEASE_MS;

    #[tokio::test]
    async fn sqlite_claim_slot_remains_busy_until_cancelled_task_is_reaped() {
        let dir = tempfile::tempdir().unwrap();
        let store = wal_store(&dir).await;
        let id = pending_purge(&store, "sess-claim-cancelled").await;
        let now = chrono::Utc::now().timestamp_millis() + 1000;
        let claims = PurgeClaims::default();
        let submit = || claims.submit(&store, &id, now, PURGE_CLAIM_LEASE_MS);

        // Cancel while handed off but before the first execution poll.
        drop(submit().unwrap());
        let mut never_started = claims.start_pending().unwrap();
        let joined = never_started.join().await.unwrap();
        assert!(matches!(joined, Err(ClaimExecutionLoss::Cancelled)));
        assert!(matches!(submit(), Err(ClaimExecutionLoss::Busy)));
        never_started.settle(&claims, Ok(joined));

        // Cancel the actual Store transaction while it holds the WAL lock.
        let latch = SqliteWriteLatch::new("native_conversation_purges::claim_sqlite");
        let ticket = latch.scope(async { submit().unwrap() }).await;
        let mut task = claims.start_pending().unwrap();
        tokio::time::timeout(WATCHDOG, latch.reached())
            .await
            .unwrap();
        drop(ticket);
        task.cancel_if_requested(&claims);
        tokio::time::timeout(WATCHDOG, latch.exited())
            .await
            .unwrap();
        assert!(
            matches!(submit(), Err(ClaimExecutionLoss::Busy)),
            "future Drop does not free the slot"
        );
        let joined = task.join().await;
        assert!(joined.as_ref().is_err_and(|error| error.is_cancelled()));
        task.settle(&claims, joined);
        tokio::time::timeout(
            WATCHDOG,
            store.insert_session(&session("sess-after-purge-rollback")),
        )
        .await
        .unwrap()
        .unwrap();
        let due = store
            .list_due_native_conversation_purges(i64::MAX, 16)
            .await
            .unwrap();
        assert_eq!(due[0].state, "pending");
        assert_eq!(due[0].attempts, 0);

        let queued = submit().unwrap();
        claims.close();
        assert!(matches!(
            queued.result().await,
            Err(ClaimExecutionLoss::Closed)
        ));
        assert!(claims.start_pending().is_none());
        assert!(matches!(submit(), Err(ClaimExecutionLoss::Closed)));
    }

    #[tokio::test]
    async fn sqlite_claim_lost_commit_recovers_original_lease_and_attempt() {
        let dir = tempfile::tempdir().unwrap();
        let store = wal_store(&dir).await;
        let id = pending_purge(&store, "sess-claim-uncertain").await;
        let now = chrono::Utc::now().timestamp_millis() + 1000;
        let claims = PurgeClaims::default();
        let latch = SqliteWriteLatch::new("native_conversation_purges::committed");
        let observer = latch
            .scope(async {
                claims
                    .submit(&store, &id, now, PURGE_CLAIM_LEASE_MS)
                    .unwrap()
            })
            .await;
        let mut task = claims.start_pending().unwrap();
        tokio::time::timeout(WATCHDOG, latch.reached())
            .await
            .unwrap();
        drop(observer);
        task.cancel_if_requested(&claims);
        let joined = task.join().await;
        task.settle(&claims, joined);

        let row = store
            .list_due_native_conversation_purges(i64::MAX, 16)
            .await
            .unwrap()
            .pop()
            .unwrap();
        assert_eq!(
            (row.operation_id.as_str(), row.state.as_str(), row.attempts),
            (id.as_str(), "purging", 1)
        );
        let observer = claims
            .submit(
                &store,
                &id,
                row.next_attempt_at_ms + 1,
                PURGE_CLAIM_LEASE_MS,
            )
            .unwrap();
        let mut task = claims.start_pending().unwrap();
        let joined = task.join().await;
        task.settle(&claims, joined);
        let result = observer.result().await.unwrap().unwrap();
        let NativeConversationPurgeClaim::Claimed {
            record,
            recovered: true,
        } = result
        else {
            panic!("same durable lease should be recovered");
        };
        assert_eq!((record.operation_id, record.attempts), (id, 2));
    }
}
