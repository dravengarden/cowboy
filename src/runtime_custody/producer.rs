//! Bounded asynchronous producer reservations, separate from durable quota.
//! No caller blocks the current-thread ACP executor or holds a lock while
//! awaiting capacity. The future activation path must also hold its exact
//! durable spool/effect reservation until custody/settlement is confirmed.
use anyhow::{Result, ensure};
use parking_lot::Mutex;
use std::sync::Arc;
use tokio::sync::Notify;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Class {
    Reliable,
    Settlement,
}
#[derive(Clone, Copy)]
pub struct Limit {
    pub bytes: usize,
    pub items: usize,
}
struct Pool {
    limit: Limit,
    bytes: usize,
    items: usize,
}
struct Inner {
    pools: Mutex<[Pool; 2]>,
    changed: Notify,
}
#[derive(Clone)]
pub struct ProducerCapacity(Arc<Inner>);
pub struct Reservation {
    inner: Arc<Inner>,
    index: usize,
    bytes: usize,
}
impl ProducerCapacity {
    pub fn new(reliable: Limit, settlement: Limit) -> Result<Self> {
        ensure!(
            reliable.bytes > 0
                && reliable.items > 0
                && settlement.bytes > 0
                && settlement.items > 0,
            "invalid producer limits"
        );
        Ok(Self(Arc::new(Inner {
            pools: Mutex::new([reliable, settlement].map(|limit| Pool {
                limit,
                bytes: 0,
                items: 0,
            })),
            changed: Notify::new(),
        })))
    }
    fn index(class: Class) -> usize {
        match class {
            Class::Reliable => 0,
            Class::Settlement => 1,
        }
    }
    /// Reserve before retaining/decoding an output; callers that need its
    /// exact encoded length later reserve the maximum envelope first.
    pub fn try_reserve(&self, class: Class, bytes: usize) -> Result<Option<Reservation>> {
        let index = Self::index(class);
        let mut pools = self.0.pools.lock();
        let pool = &mut pools[index];
        ensure!(
            bytes > 0 && bytes <= pool.limit.bytes,
            "producer frame exceeds capacity"
        );
        if pool.items >= pool.limit.items || bytes > pool.limit.bytes.saturating_sub(pool.bytes) {
            return Ok(None);
        }
        pool.items += 1;
        pool.bytes += bytes;
        Ok(Some(Reservation {
            inner: self.0.clone(),
            index,
            bytes,
        }))
    }
    pub async fn reserve(&self, class: Class, bytes: usize) -> Result<Reservation> {
        loop {
            let changed = self.0.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            if let Some(reservation) = self.try_reserve(class, bytes)? {
                return Ok(reservation);
            }
            changed.await;
        }
    }
}
impl Reservation {
    pub fn shrink(&mut self, actual: usize) -> Result<()> {
        ensure!(
            actual > 0 && actual <= self.bytes,
            "encoded frame exceeds reservation"
        );
        self.inner.pools.lock()[self.index].bytes -= self.bytes - actual;
        self.bytes = actual;
        self.inner.changed.notify_waiters();
        Ok(())
    }
}
impl Drop for Reservation {
    fn drop(&mut self) {
        let mut pools = self.inner.pools.lock();
        pools[self.index].items -= 1;
        pools[self.index].bytes -= self.bytes;
        drop(pools);
        self.inner.changed.notify_waiters();
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test(flavor = "current_thread")]
    async fn custody_producer_capacity_preserves_control_progress() {
        let capacity =
            ProducerCapacity::new(Limit { bytes: 8, items: 1 }, Limit { bytes: 4, items: 1 })
                .unwrap();
        let permit = capacity.reserve(Class::Reliable, 8).await.unwrap();
        let wait = capacity.reserve(Class::Reliable, 1);
        tokio::pin!(wait);
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(1), &mut wait)
                .await
                .is_err()
        );
        let mut settlement = capacity.reserve(Class::Settlement, 4).await.unwrap();
        settlement.shrink(2).unwrap();
        assert!(capacity.try_reserve(Class::Reliable, 1).unwrap().is_none());
        drop(permit);
        let _next = wait.await.unwrap();
    }
}
