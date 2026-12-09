use crate::{POOLS, hooks::ConnState};
use sqlx::{Sqlite, pool::PoolConnection};
use std::{
    sync::{Arc, Weak, atomic::Ordering::*},
    time::Duration,
};

/// Temporarily change only the busy handler's count-based limit. A fallback
/// connection must be explicitly restored, or it is closed rather than
/// returned to the pool with the wrong timeout.
pub struct BusyTimeoutGuard<'a> {
    conn: &'a mut PoolConnection<Sqlite>,
    observed: Option<(Arc<ConnState>, u32)>,
    fallback: Option<i64>,
}
impl<'a> BusyTimeoutGuard<'a> {
    pub async fn new(
        conn: &'a mut PoolConnection<Sqlite>,
        timeout: Duration,
    ) -> Result<Self, sqlx::Error> {
        let address = conn.lock_handle().await?.as_raw_handle().as_ptr() as usize;
        let observed = {
            let pools = POOLS.lock().unwrap();
            pools.iter().filter_map(Weak::upgrade).find_map(|p| {
                p.connections
                    .lock()
                    .unwrap()
                    .iter()
                    .filter_map(Weak::upgrade)
                    .find(|c| c.address == address && !c.closed.load(Acquire))
            })
        };
        let ms = timeout.as_millis().min(i32::MAX as u128) as u32;
        if let Some(state) = observed {
            let prior = state.timeout.swap(ms, AcqRel);
            return Ok(Self {
                conn,
                observed: Some((state, prior)),
                fallback: None,
            });
        }
        let prior = sqlx::query_scalar("PRAGMA busy_timeout")
            .fetch_one(&mut **conn)
            .await?;
        // Construct the guard before changing the connection, so cancellation
        // of the PRAGMA itself cannot return a modified connection to the pool.
        let guard = Self {
            conn,
            observed: None,
            fallback: Some(prior),
        };
        sqlx::query(&format!("PRAGMA busy_timeout = {ms}"))
            .execute(&mut **guard.conn)
            .await?;
        Ok(guard)
    }
    pub fn connection(&mut self) -> &mut PoolConnection<Sqlite> {
        self.conn
    }
    pub async fn restore(mut self) {
        if let Some(prior) = self.fallback
            && sqlx::query(&format!("PRAGMA busy_timeout = {prior}"))
                .execute(&mut **self.conn)
                .await
                .is_ok()
        {
            self.fallback = None;
        }
    }
}
impl Drop for BusyTimeoutGuard<'_> {
    fn drop(&mut self) {
        if let Some((state, prior)) = self.observed.take() {
            state.timeout.store(prior, Release);
        }
        if self.fallback.is_some() {
            self.conn.close_on_drop();
        }
    }
}
