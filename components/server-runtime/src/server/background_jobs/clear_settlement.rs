//! A Clear's outcome, settled by the store writer itself (docs/widget-html.md
//! §12.2). The writer is the only executor of Clear transactions and runs
//! them one at a time, and each one advances its session's transcript
//! generation in the same transaction. So the generation read before an
//! attempt, compared with the generation once no transaction can still
//! advance it, is this Clear's own receipt: a Clear the writer reported failed
//! (its retries exhausted, a commit reply lost) that did commit is applied
//! like one acknowledged at once, its reducer state reset before the
//! acknowledgement and before any later write of the session runs. A Clear
//! whose generation cannot be read first is not attempted.

use std::future::Future;
use std::time::Duration;

use crate::store::Store;

/// The longest wait between attempts to learn an outcome.
const SETTLE_RETRY_MAX: Duration = Duration::from_secs(5);

/// Run `attempt` (the Clear's transaction, with its retries) and settle its
/// outcome: `true` when the Clear committed, whatever `attempt` reported.
pub(super) async fn commit_clear(
    store: &Store,
    session_id: &str,
    attempt: impl Future<Output = bool>,
) -> bool {
    let before = match store.session_widget_generation(session_id).await {
        Ok(generation) => generation,
        Err(error) => {
            tracing::warn!(%error, session = %session_id, "Clear not attempted: generation unreadable");
            return false;
        }
    };
    if attempt.await {
        return true;
    }
    // A reported failure is not proof: PostgreSQL may have committed and
    // the reply been lost. Wait until the store answers; nothing else of this
    // writer runs meanwhile, so no later write of the session can land first.
    let mut wait = Duration::from_millis(100);
    loop {
        match store.settled_widget_generation(session_id).await {
            Ok(Some(generation)) => return generation > before,
            // The session is gone: nothing of it remains to clear.
            Ok(None) => return false,
            Err(error) => {
                tracing::warn!(%error, session = %session_id, "Clear outcome unknown; retrying");
            }
        }
        tokio::time::sleep(wait).await;
        wait = (wait * 2).min(SETTLE_RETRY_MAX);
    }
}

/// Sessions whose next committed Clear reports failure, as if its commit
/// reply were lost (tests).
#[cfg(test)]
static LOST_REPLIES: std::sync::LazyLock<parking_lot::Mutex<std::collections::HashSet<String>>> =
    std::sync::LazyLock::new(Default::default);

#[cfg(test)]
pub(super) fn lose_reply(session_id: &str) -> bool {
    LOST_REPLIES.lock().remove(session_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{Envelope, Event, StoreWrite};
    use crate::persistence::EventReducer;

    async fn store(session: &str) -> (tempfile::TempDir, Store) {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", directory.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        store
            .insert_session(&crate::store::fixtures::session(session))
            .await
            .unwrap();
        (directory, store)
    }

    fn tool(seq: u64, kind: &str) -> Envelope {
        Envelope {
            session_id: "s".to_owned(),
            seq,
            event: Event::Update {
                update: serde_json::json!({"sessionUpdate":kind,"toolCallId":"call-1",
                    "status":"in_progress","title":"t"}),
            },
            cmid: None,
        }
    }

    /// The generation is this Clear's receipt: a Clear that committed is
    /// settled as committed although its attempt reported failure; one that
    /// did not commit, or whose session is gone, is not.
    #[tokio::test]
    async fn a_lost_commit_reply_is_settled_from_the_generation() {
        let (_dir, store) = store("s").await;
        let committed = commit_clear(&store, "s", async {
            store.clear_events("s", 0).await.unwrap();
            false
        })
        .await;
        assert!(committed);
        assert!(!commit_clear(&store, "s", async { false }).await);
        assert!(!commit_clear(&store, "missing", async { false }).await);
        assert!(commit_clear(&store, "s", async { true }).await);
    }

    /// A Clear the writer reported failed although it committed resets the
    /// writer's reducer like an acknowledged one: an update of a call that
    /// survived the Clear is a new row, never folded into a sequence the
    /// Clear deleted.
    #[tokio::test]
    async fn a_recovered_clear_resets_the_writers_reducer() {
        let (_dir, store) = store("s").await;
        let mut reducer = EventReducer::default();
        assert!(reducer.reduce(tool(1, "tool_call")).is_some());
        LOST_REPLIES.lock().insert("s".to_owned());
        let ok = super::super::apply_store_batch(
            &store,
            &mut reducer,
            vec![StoreWrite::ClearEvents {
                session_id: "s".to_owned(),
                calls_before_ms: i64::MAX,
                fence: None,
                ack_id: None,
                turn_lost: None,
            }],
        )
        .await;
        assert!(ok, "the recovered Clear is acknowledged as committed");
        assert!(LOST_REPLIES.lock().is_empty(), "the reply was lost");
        assert_eq!(store.session_widget_generation("s").await.unwrap(), 1);
        let fresh = reducer
            .reduce(tool(2, "tool_call_update"))
            .expect("a fresh row");
        assert_eq!(fresh.seq, 2);
    }
}
