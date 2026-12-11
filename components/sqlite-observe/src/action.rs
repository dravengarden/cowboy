//! Attribute a non-SQL action while a caller exclusively owns a transaction.
use crate::hooks::{ConnState, connection_state};
use sqlx::SqliteConnection;
use std::{
    marker::PhantomData,
    sync::{Arc, atomic::Ordering::Relaxed},
    time::Instant,
};

/// The connection is borrowed throughout the action, preventing SQL on it
/// during this interval. Observation failures never fail the action.
pub struct ActionTimer<'a> {
    state: Option<Arc<ConnState>>,
    start: Instant,
    _conn: PhantomData<&'a mut SqliteConnection>,
}

impl<'a> ActionTimer<'a> {
    pub async fn start(conn: &'a mut SqliteConnection) -> Self {
        let requested = Instant::now();
        let state = connection_state(conn)
            .await
            .ok()
            .flatten()
            .filter(|state| state.holds_write_lock());
        let start = Instant::now();
        if let Some(state) = &state {
            // The worker handoff/lock_handle await was previously omitted
            // from action time. Keep it separate; neither is SQL execution.
            state
                .action_setup_ns
                .fetch_add(start.duration_since(requested).as_nanos() as u64, Relaxed);
        }
        Self {
            state,
            start,
            _conn: PhantomData,
        }
    }
}

impl Drop for ActionTimer<'_> {
    fn drop(&mut self) {
        if let Some(state) = &self.state {
            state
                .action_ns
                .fetch_add(self.start.elapsed().as_nanos() as u64, Relaxed);
        }
    }
}
