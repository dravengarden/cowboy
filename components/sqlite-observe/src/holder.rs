use crate::stats::Fingerprint;
use std::sync::atomic::{AtomicU64, Ordering::*};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Holder {
    pub connection: u64,
    pub fingerprint: u64,
    pub start_ns: u64,
    pub key_index: u64,
    pub key: Fingerprint,
}

#[derive(Default)]
pub struct Slot {
    seq: AtomicU64,
    connection: AtomicU64,
    fingerprint: AtomicU64,
    start_ns: AtomicU64,
    key_index: AtomicU64,
    summary: [AtomicU64; 10],
    origin: [AtomicU64; 10],
}

impl Slot {
    fn write(&self, f: impl FnOnce()) {
        let seq = loop {
            let s = self.seq.load(Relaxed);
            if s & 1 == 0
                && self
                    .seq
                    .compare_exchange_weak(s, s.wrapping_add(1), Acquire, Relaxed)
                    .is_ok()
            {
                break s;
            }
            std::hint::spin_loop();
        };
        std::sync::atomic::fence(Release);
        f();
        self.seq.store(seq.wrapping_add(2), Release);
    }

    pub fn publish(&self, h: Holder) {
        self.write(|| {
            self.connection.store(h.connection, Relaxed);
            self.fingerprint.store(h.fingerprint, Relaxed);
            self.start_ns.store(h.start_ns, Relaxed);
            self.key_index.store(h.key_index, Relaxed);
            for (dst, src) in self.summary.iter().zip(h.key.summary.as_chunks::<8>().0) {
                dst.store(u64::from_le_bytes(*src), Relaxed);
            }
            for (dst, src) in self.origin.iter().zip(h.key.origin.as_chunks::<8>().0) {
                dst.store(u64::from_le_bytes(*src), Relaxed);
            }
        });
    }

    pub fn clear(&self, id: u64) {
        self.write(|| {
            if self.connection.load(Relaxed) == id {
                self.connection.store(0, Relaxed);
                self.fingerprint.store(0, Relaxed);
                self.start_ns.store(0, Relaxed);
                self.key_index.store(0, Relaxed);
            }
        });
    }

    pub fn read(&self) -> Holder {
        for _ in 0..8 {
            let s = self.seq.load(Acquire);
            if s & 1 != 0 {
                continue;
            }
            let connection = self.connection.load(Relaxed);
            let fingerprint = self.fingerprint.load(Relaxed);
            let mut key = Fingerprint {
                hash: fingerprint,
                ..Default::default()
            };
            if connection != 0 {
                for (dst, src) in key
                    .summary
                    .as_chunks_mut::<8>()
                    .0
                    .iter_mut()
                    .zip(&self.summary)
                {
                    *dst = src.load(Relaxed).to_le_bytes();
                }
                for (dst, src) in key
                    .origin
                    .as_chunks_mut::<8>()
                    .0
                    .iter_mut()
                    .zip(&self.origin)
                {
                    *dst = src.load(Relaxed).to_le_bytes();
                }
            }
            let h = Holder {
                connection,
                fingerprint,
                start_ns: self.start_ns.load(Relaxed),
                key_index: self.key_index.load(Relaxed),
                key,
            };
            std::sync::atomic::fence(Acquire);
            if self.seq.load(Relaxed) == s {
                return h;
            }
        }
        Holder::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_observe_reader_gives_up_and_old_clear_cannot_erase_new_holder() {
        let slot = Slot::default();
        slot.publish(Holder {
            connection: 1,
            fingerprint: 2,
            start_ns: 3,
            key_index: 7,
            key: Default::default(),
        });
        slot.publish(Holder {
            connection: 4,
            fingerprint: 5,
            start_ns: 6,
            key_index: 8,
            key: Default::default(),
        });
        slot.clear(1);
        assert_eq!(slot.read().connection, 4);
        slot.seq.store(1, Relaxed);
        assert_eq!(slot.read(), Holder::default());
    }
}
