//! Compatibility Session reservation for transaction admission boundaries.
//! The existing pending-commit serial order remains the authority during
//! conversion; no new durable format is enabled by this primitive.
use super::{ClearEpoch, Hub, Status};

/// Held before entering an external account/Session transaction. The
/// transaction callback consumes this value without calling back into Hub.
pub struct SessionAdmissionReservation {
    session_id: String,
    revision: Option<(Status, u64)>,
    clear: Option<ClearEpoch>,
    _order: tokio::sync::OwnedMutexGuard<()>,
}

/// A proof returned by a successful guarded transaction. The guard remains
/// held through the caller's post-unlock projection; a failed transaction
/// drops it without projecting. This is not a durable admission receipt.
pub struct SessionAdmissionProof(SessionAdmissionReservation);

impl SessionAdmissionReservation {
    #[must_use]
    pub fn consume(self) -> SessionAdmissionProof {
        SessionAdmissionProof(self)
    }
}

impl SessionAdmissionProof {
    /// Revalidate the currently ordered lifecycle and Clear generation before
    /// projecting a committed observation. Specific binding/epoch checks
    /// remain in the authoritative runtime handler.
    #[must_use]
    pub fn current(&self, hub: &Hub) -> bool {
        hub.status_revision(&self.0.session_id) == self.0.revision
            && hub.clear_epoch(&self.0.session_id) == self.0.clear
    }
}

impl Hub {
    /// Acquire authority before any Store/account lock. No tail read or
    /// projection takes place in this reservation.
    pub async fn reserve_session_admission(&self, id: &str) -> Option<SessionAdmissionReservation> {
        let order = self.pending_commit_lock(id).await;
        let revision = self.status_revision(id)?;
        let clear = self.clear_epoch(id)?;
        Some(SessionAdmissionReservation {
            session_id: id.to_owned(),
            revision: Some(revision),
            clear: Some(clear),
            _order: order,
        })
    }

    /// Scope creation to its allocated ID before the account transaction.
    /// In particular an account-stop ACK for the newly persisted row must not
    /// bypass the pending order before the Hub projection exists.
    pub async fn reserve_session_creation(&self, id: &str) -> Option<SessionAdmissionReservation> {
        let order = self.pending_commit_lock(id).await;
        if self.session_info(id).is_some() {
            return None;
        }
        Some(SessionAdmissionReservation {
            session_id: id.to_owned(),
            revision: None,
            clear: None,
            _order: order,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn compatibility_reservation_keeps_pending_order_and_rejects_stale_revision() {
        let hub = Hub::new();
        hub.create_local_session(
            "s".into(),
            "codex".into(),
            "/tmp".into(),
            "fixture".into(),
            crate::core::SessionOrigin::Api,
            false,
        );
        let reservation = hub.reserve_session_admission("s").await.unwrap();
        let proof = reservation.consume();
        assert!(proof.current(&hub));
        assert!(
            tokio::time::timeout(
                std::time::Duration::from_millis(2),
                hub.pending_commit_lock("s")
            )
            .await
            .is_err()
        );
        hub.set_status("s", Status::Exited, None);
        assert!(!proof.current(&hub));
        drop(proof);
        assert!(hub.reserve_session_admission("s").await.is_some());
    }
}
