use super::*;
use crate::task_notifications::{Category, Occurrence};

const OFFLINE_AFTER: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub(super) struct Offline {
    since: Option<Instant>,
    alerted: bool,
}

pub(in crate::server) fn machine_offline(state: &AppState, target: &str) -> bool {
    state.hub.session_info(target).is_some_and(|info| {
        let unavailable = |machine: &str| {
            machine != "local" && state.machine_control.connection_age(machine).is_none()
        };
        unavailable(&info.meta.machine_id)
            || info
                .meta
                .execution_binding
                .as_ref()
                .and_then(|binding| binding.decode().ok())
                .is_some_and(|binding| unavailable(&binding.environment.machine_id))
    })
}

impl Offline {
    pub(super) async fn observe(
        &mut self,
        state: &AppState,
        record: &PeerWatch,
        now: Instant,
    ) -> bool {
        let offline = machine_offline(state, &record.target);
        if self.alert_due(offline, now) {
            self.alerted = owner_occurrence(
                state,
                record,
                Occurrence {
                    session_id: record.target.clone(),
                    dedupe_key: format!("peer-offline:{}:{}", record.target, record.prompt),
                    category: Category::Input,
                    destination: String::new(),
                    marker: String::new(),
                },
            )
            .await;
        }
        offline
    }
    fn alert_due(&mut self, offline: bool, now: Instant) -> bool {
        self.since = offline.then(|| self.since.unwrap_or(now));
        !self.alerted
            && self
                .since
                .is_some_and(|since| now.duration_since(since) >= OFFLINE_AFTER)
    }
}

pub(super) async fn request(state: &AppState, record: &PeerWatch, id: &str) -> bool {
    let seq = state.hub.snapshot(&record.target).and_then(|(rows, _)| {
        rows.iter().rev().find_map(|row| match &row.event {
            crate::core::Event::PermissionRequest { request_id, .. } if request_id == id => {
                Some(row.seq)
            }
            _ => None,
        })
    });
    let occurrence = seq.map_or_else(
        || Occurrence {
            session_id: record.target.clone(),
            dedupe_key: format!("peer-input:{}:{id}", record.target),
            category: Category::Input,
            destination: String::new(),
            marker: String::new(),
        },
        |seq| Occurrence::permission(&record.target, seq),
    );
    owner_occurrence(state, record, occurrence).await
}

async fn owner_occurrence(state: &AppState, record: &PeerWatch, occurrence: Occurrence) -> bool {
    if record.owner.is_none() || deliverable_title(&state.hub, record).is_none() {
        return false;
    }
    let Some(store) = &state.store else {
        return false;
    };
    if let Err(error) = store
        .record_occurrence(&occurrence, chrono::Utc::now().timestamp_millis())
        .await
    {
        tracing::warn!(target = %record.target, %error, "peer owner alert will retry");
        return false;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peer_watch_machine_offline_alert_requires_fifteen_continuous_minutes_and_fires_once() {
        let start = Instant::now();
        let at = |seconds| start + Duration::from_secs(seconds);
        let mut offline = Offline::default();
        assert!(!offline.alert_due(true, at(0)));
        assert!(!offline.alert_due(true, at(899)));
        assert!(!offline.alert_due(false, at(900)));
        assert!(!offline.alert_due(true, at(901)));
        assert!(!offline.alert_due(true, at(1800)));
        assert!(offline.alert_due(true, at(1801)));
        offline.alerted = true;
        assert!(!offline.alert_due(true, at(1802)));
        assert!(!offline.alert_due(false, at(1810)));
        assert!(!offline.alert_due(true, at(1811)));
        assert!(!offline.alert_due(true, at(2711)));
    }
}
