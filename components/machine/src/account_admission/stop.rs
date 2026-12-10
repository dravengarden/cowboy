//! Stop fences are committed before taking any session, native observation
//! or auth lock. No admission mutex is held during process effects or awaits.

use super::*;
use std::time::Duration;

pub struct StopTicket {
    admissions: Admissions,
    key: String,
    record: Reservation,
    previous: Vec<Arc<Activity>>,
    activity: Arc<Activity>,
}

impl Drop for StopTicket {
    fn drop(&mut self) {
        self.activity.done.send_replace(true);
    }
}

impl Admissions {
    pub fn begin_stop(&self, holder: &Holder) -> Result<StopTicket> {
        let key = policy::key(&SerializedAccount::new(
            &holder.busy.provider,
            &holder.busy.account_id,
        ));
        let gate = self.gate(&key);
        let _dispatch = gate.dispatch.lock();
        let mut state = gate.state.lock();
        let mut record = self
            .record(&key)?
            .context("account admission no longer held")?;
        ensure!(
            record.operation_id == holder.busy.operation_id && record.fence == holder.fence,
            "account admission holder changed"
        );
        if record.state == AdmissionState::Stopping
            && state
                .active
                .iter()
                .any(|(fence, activity)| *fence == record.fence && !*activity.done.borrow())
        {
            return Err(record.busy().into());
        }
        record.fence = self.next_fence(&key, record.fence)?;
        record.state = AdmissionState::Stopping;
        record.replacing = false;
        self.persist(&key, &record)?;
        state
            .active
            .retain(|(_, activity)| !*activity.done.borrow());
        let previous: Vec<_> = state.active.iter().map(|(_, a)| a.clone()).collect();
        for prior in &previous {
            prior.cancel.send_replace(true);
        }
        let activity = Arc::new(Activity::default());
        state.active.push((record.fence, activity.clone()));
        Ok(StopTicket {
            admissions: self.clone(),
            key,
            record,
            previous,
            activity,
        })
    }

    /// The broker's explicit owner session-stop and account-stop routes also
    /// use this exact fence; a dormant or Concurrent session has no holder.
    pub fn begin_worker_stop(&self, key: &SessionAgentKey) -> Result<Option<StopTicket>> {
        self.worker_holder(key)?
            .map(|holder| self.begin_stop(&holder))
            .transpose()
    }
}

impl StopTicket {
    pub fn holder(&self) -> Holder {
        self.record.holder()
    }

    fn check(&self) -> Result<()> {
        let gate = self.admissions.gate(&self.key);
        let _guard = gate.state.lock();
        ensure!(
            self.admissions
                .record(&self.key)?
                .is_some_and(|record| record.same(&self.record)),
            "account admission stop superseded"
        );
        Ok(())
    }

    async fn wait_previous(&self) -> Result<()> {
        tokio::time::timeout(Duration::from_secs(30), async {
            for activity in &self.previous {
                let mut done = activity.done.subscribe();
                let _ = done.wait_for(|done| *done).await;
            }
        })
        .await
        .context("account operation stop is unconfirmed")
    }

    /// First revoke the old operation's spawn authority, then let the caller
    /// stop the Session or cancel login I/O. This direct proof also covers
    /// the launcher-before-unit interval across a resident restart.
    pub async fn stop_processes(&self, providers: &impl ExitEvidence) -> Result<()> {
        self.check()?;
        if self.record.holder_kind == HolderKind::Logout {
            // Logout is itself an owner-requested cleanup: await completion,
            // never convert its cancellation into a confirmed logout.
            self.wait_previous().await?;
        }
        reconcile::prove_exit(providers, &self.record, true).await
    }

    pub async fn finish(self, providers: &impl ExitEvidence) -> Result<()> {
        if self.record.holder_kind != HolderKind::Worker {
            self.wait_previous().await?;
        }
        self.check()?;
        reconcile::prove_exit(providers, &self.record, true).await?;
        self.admissions.release(&self.key, &self.record)
    }
}

impl StopTicket {
    pub async fn settle_worker_journal(&self, providers: &impl ExitEvidence) -> Result<()> {
        self.check()?;
        reconcile::prove_exit(providers, &self.record, true).await?;
        reconcile::settle_worker_journal(providers, &self.record).await
    }
}
