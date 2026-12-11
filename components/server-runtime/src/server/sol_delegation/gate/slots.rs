//! The count and reservation (including the transition into a registered
//! watch) share one short synchronous lock. No network or Store I/O holds it.
use super::*;
use crate::server::peer_notices;
use crate::store::agent_api_operations::peer_watches::PeerWatch;
use std::collections::HashMap;

#[derive(Default)]
pub(super) struct Slots {
    counts: Arc<parking_lot::Mutex<Counts>>,
    recovered: tokio::sync::OnceCell<()>,
}

#[derive(Default)]
struct Counts {
    in_flight: HashMap<String, usize>,
    // Durable open watches waiting for runtime reconciliation on restart.
    // They occupy the same slots until re-registered or terminally settled.
    recovering: Vec<PeerWatch>,
}

impl Counts {
    fn active(&self, state: &AppState, parent: &SessionMeta) -> usize {
        let mut targets = state
            .peer_watches
            .delegated_codex_targets(&state.hub, parent);
        for watch in &self.recovering {
            if watch.sender == parent.id
                && watch.owner == parent.owner_user_id
                && delegated_codex(
                    &state.hub,
                    &watch.sender,
                    watch.owner.as_deref(),
                    &watch.target,
                )
            {
                targets.insert(watch.target.clone());
            }
        }
        targets.len() + self.in_flight.get(&parent.id).copied().unwrap_or_default()
    }

    fn release_recovered(&mut self, watch: &PeerWatch) {
        self.recovering.retain(|other| {
            (
                other.sender.as_str(),
                other.target.as_str(),
                other.prompt.as_str(),
                other.generation.as_str(),
            ) != (
                watch.sender.as_str(),
                watch.target.as_str(),
                watch.prompt.as_str(),
                watch.generation.as_str(),
            )
        });
    }
}

/// A creation holds a reservation from admission until its watch is in the
/// registry. Early returns, cancellation and failed creation all drop it.
pub struct Reservation {
    counts: Arc<parking_lot::Mutex<Counts>>,
    parent: Option<String>,
    preset: String,
}

impl Reservation {
    fn release(&mut self, counts: &mut Counts) {
        let Some(parent) = self.parent.take() else {
            return;
        };
        let count = counts.in_flight.get_mut(&parent).expect("live reservation");
        *count -= 1;
        if *count == 0 {
            counts.in_flight.remove(&parent);
        }
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        if self.parent.is_some() {
            let counts = Arc::clone(&self.counts);
            self.release(&mut counts.lock());
        }
    }
}

pub(super) fn reserve(
    state: &AppState,
    parent: &SessionMeta,
    preset: &str,
) -> Result<Reservation, Value> {
    let counts = &state.sol_delegation_gate.slots.counts;
    let mut guard = counts.lock();
    if guard.active(state, parent) >= max_active(state) {
        return Err(reject(
            parent,
            Some(preset),
            BUSY,
            "All policy executor slots for this planning session are in use.",
        ));
    }
    *guard.in_flight.entry(parent.id.clone()).or_default() += 1;
    Ok(Reservation {
        counts: Arc::clone(counts),
        parent: Some(parent.id.clone()),
        preset: preset.to_owned(),
    })
}

pub(super) fn active(state: &AppState, parent: &SessionMeta) -> usize {
    state
        .sol_delegation_gate
        .slots
        .counts
        .lock()
        .active(state, parent)
}

pub(in crate::server) fn register<T>(
    state: &AppState,
    watch: &PeerWatch,
    mut reservation: Option<Reservation>,
    register: impl FnOnce() -> T,
) -> T {
    let mut counts = state.sol_delegation_gate.slots.counts.lock();
    let registration = register();
    if let Some(slot) = reservation.as_mut() {
        slot.release(&mut counts);
        if capture::enabled()
            && let Some(info) = state.hub.session_info(&watch.sender)
            && let Some(observation) = (Delegation {
                preset: Some(&slot.preset),
                state: Some("running"),
                ..Delegation::default()
            })
            .observe(
                "started",
                Some(&(&watch.target, &watch.prompt)),
                crate::usage::now_ms(),
                sol_context(&info.meta),
            )
        {
            observation.emit();
        }
        tracing::info!(
            event_name = signal_codes::SignalCode::CowboyDelegationStarted.as_str(),
            preset = slot.preset,
            "policy executor registered"
        );
    }
    registration
}

/// Read the durable restart records before the first policy admission (or
/// the background recovery pass, whichever comes first). Otherwise the
/// normal startup grace period would incorrectly expose empty capacity.
pub(in crate::server) async fn ensure_recovered(state: &AppState) -> anyhow::Result<()> {
    let slots = &state.sol_delegation_gate.slots;
    slots
        .recovered
        .get_or_try_init(|| async {
            let rows = peer_notices::recoverable_codex_watches(state).await?;
            slots.counts.lock().recovering = rows;
            Ok::<(), anyhow::Error>(())
        })
        .await?;
    Ok(())
}

pub(in crate::server) fn register_recovered<T>(
    state: &AppState,
    watch: &PeerWatch,
    register: impl FnOnce() -> T,
) -> T {
    let mut counts = state.sol_delegation_gate.slots.counts.lock();
    let registration = register();
    counts.release_recovered(watch);
    registration
}

pub(in crate::server) fn release_recovered(state: &AppState, watch: &PeerWatch) {
    state
        .sol_delegation_gate
        .slots
        .counts
        .lock()
        .release_recovered(watch);
}
