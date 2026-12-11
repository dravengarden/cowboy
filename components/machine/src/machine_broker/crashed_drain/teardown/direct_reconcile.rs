use super::*;
use crate::failure_signals::{observe, observed};
use signal_codes::SignalCode;

impl Broker {
    /// Strict Direct-mode exit proof: requires BOTH no live broker-tracked PID/tree,
    /// a known PID whose process + process group are gone (never skipping when
    /// `recorded_pid` is `None`!), AND durable containment `tree_exited` for named
    /// Direct launches (R3-H4).
    pub(in crate::machine_broker::crashed_drain) async fn confirm_direct_owner_gone(
        &self,
        session_id: &str,
        recorded_pid: Option<u32>,
    ) -> bool {
        if self.direct_worker_pids.lock().contains_key(session_id)
            || self.direct_worker_trees.lock().contains(session_id)
        {
            return false;
        }
        if !recorded_pid.is_some_and(direct_process_tree_gone) {
            return false;
        }
        let store = Arc::clone(&self.args.provider_store);
        let session = session_id.to_owned();
        tokio::task::spawn_blocking(move || {
            observe(
                store.reconcile_account_worker_boot(&session),
                SignalCode::CowboyCrashedDrainReconcileFailed,
                "reconcile_worker_boot",
            );
            match observed(
                store.account_worker_exit_current(&session),
                SignalCode::CowboyCrashedDrainReconcileFailed,
                "read_exit_receipt",
            ) {
                Ok(Some(receipt)) => receipt.tree_exited,
                Ok(None) => true,
                Err(_) => false,
            }
        })
        .await
        .inspect_err(|error| {
            signal_codes::record_failure(
                SignalCode::CowboyCrashedDrainReconcileFailed,
                "join_reconcile",
                if error.is_cancelled() {
                    "JoinCancelled"
                } else {
                    "JoinPanic"
                },
            )
        })
        .unwrap_or(false)
    }
}
