use serde::Serialize;
use std::sync::{
    Mutex, OnceLock,
    atomic::{AtomicU64, Ordering::*},
};

pub const BUCKETS: usize = 48;
pub const SLOTS: usize = 256;

pub(crate) struct Histogram {
    seq: AtomicU64,
    previous: Mutex<Distribution>,
    buckets: [AtomicU64; BUCKETS],
    sum: AtomicU64,
    qualifying: AtomicU64,
}
impl Default for Histogram {
    fn default() -> Self {
        Self {
            seq: AtomicU64::new(0),
            previous: Mutex::new(Distribution::default()),
            buckets: std::array::from_fn(|_| AtomicU64::new(0)),
            sum: AtomicU64::new(0),
            qualifying: AtomicU64::new(0),
        }
    }
}
impl Histogram {
    pub fn add(&self, ns: u64, qualifies: bool) {
        let i = (64 - ns.leading_zeros()).saturating_sub(1) as usize;
        // One SQLite worker writes; a bounded cumulative read never blocks it.
        self.seq.fetch_add(1, Relaxed);
        std::sync::atomic::fence(Release);
        self.buckets[i.min(BUCKETS - 1)].fetch_add(1, Relaxed);
        self.sum.fetch_add(ns, Relaxed);
        if qualifies {
            self.qualifying.fetch_add(1, Relaxed);
        }
        self.seq.fetch_add(1, Release);
    }
    fn try_drain(&self) -> Option<Distribution> {
        let mut prior = self.previous.lock().unwrap();
        for _ in 0..8 {
            let seq = self.seq.load(Acquire);
            if seq & 1 != 0 {
                continue;
            }
            let current = Distribution {
                buckets: self.buckets.iter().map(|v| v.load(Relaxed)).collect(),
                sum_ns: self.sum.load(Relaxed),
                qualifying: self.qualifying.load(Relaxed),
            };
            std::sync::atomic::fence(Acquire);
            if self.seq.load(Relaxed) != seq {
                continue;
            }
            let delta = Distribution {
                buckets: current
                    .buckets
                    .iter()
                    .enumerate()
                    .map(|(i, v)| v.wrapping_sub(prior.buckets.get(i).copied().unwrap_or_default()))
                    .collect(),
                sum_ns: current.sum_ns.wrapping_sub(prior.sum_ns),
                qualifying: current.qualifying.wrapping_sub(prior.qualifying),
            };
            *prior = current;
            return Some(delta);
        }
        // Defer a contested snapshot to the next drain, without losing samples.
        None
    }
    #[cfg(test)]
    pub fn drain(&self) -> Distribution {
        self.try_drain().unwrap_or_default()
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Distribution {
    pub buckets: Vec<u64>,
    pub sum_ns: u64,
    pub qualifying: u64,
}
impl Distribution {
    pub fn count(&self) -> u64 {
        self.buckets.iter().sum()
    }
    pub fn merge(&mut self, other: &Self) {
        self.buckets.resize(BUCKETS, 0);
        for (a, b) in self.buckets.iter_mut().zip(&other.buckets) {
            *a += b;
        }
        self.sum_ns += other.sum_ns;
        self.qualifying += other.qualifying;
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) struct Fingerprint {
    pub hash: u64,
    pub summary: [u8; 80],
    pub origin: [u8; 80],
}
impl Default for Fingerprint {
    fn default() -> Self {
        Self {
            hash: 0,
            summary: [0; 80],
            origin: [0; 80],
        }
    }
}
pub fn label(bytes: &[u8]) -> String {
    String::from_utf8_lossy(&bytes[..bytes.iter().position(|b| *b == 0).unwrap_or(bytes.len())])
        .into_owned()
}
impl Fingerprint {
    pub fn hash(sql: &[u8]) -> u64 {
        // Length-seeded word-at-a-time non-cryptographic hash. No pointer
        // cache: SQLite may reuse a finalized statement's address.
        let mut h = 0xcbf29ce484222325u64 ^ sql.len() as u64;
        let (words, remainder) = sql.as_chunks::<8>();
        for word in words {
            h = (h ^ u64::from_le_bytes(*word))
                .wrapping_mul(0x517cc1b727220a95)
                .rotate_left(5);
        }
        for b in remainder {
            h = (h ^ u64::from(*b)).wrapping_mul(0x100000001b3);
        }
        h
    }
    pub fn new(sql: &[u8], hash: u64, origin: [u8; 80]) -> Self {
        let mut summary = [0; 80];
        // Retain only the initial SQL verb and identifier-like template
        // tokens. Stop at quotes/numbers/comments, never copy literal values.
        for (n, b) in sql.iter().copied().take(summary.len()).enumerate() {
            if !(b.is_ascii_alphabetic() || b" _?=(),.*".contains(&b)) {
                break;
            }
            summary[n] = b;
        }
        Self {
            hash,
            summary,
            origin,
        }
    }
}
#[derive(Default)]
pub(crate) struct Cell {
    pub key: OnceLock<Fingerprint>,
    pub wait: Histogram,
    pub hold: Histogram,
    pub exec: Histogram,
    pub timed_out: AtomicU64,
}
#[derive(Clone, Debug, Default, Serialize)]
pub struct Row {
    pub fingerprint: u64,
    pub summary: String,
    pub origin: String,
    pub wait: Distribution,
    pub hold: Distribution,
    pub exec: Distribution,
    pub timed_out: u64,
    pub interesting: bool,
}
impl Cell {
    pub fn drain(&self) -> Row {
        let k = self.key.get().copied().unwrap_or_default();
        let wait = self.wait.try_drain().unwrap_or_default();
        let hold = self.hold.try_drain().unwrap_or_default();
        let exec = self.exec.try_drain().unwrap_or_default();
        let interesting = wait.qualifying > 0 || hold.qualifying > 0 || exec.qualifying > 0;
        Row {
            fingerprint: k.hash,
            summary: if k.hash == 0 {
                "other".into()
            } else {
                label(&k.summary)
            },
            origin: label(&k.origin),
            wait,
            hold,
            exec,
            timed_out: self.timed_out.swap(0, AcqRel),
            interesting,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;
    #[test]
    fn sqlite_observe_qualifying_sample_stays_with_delta() {
        let cell = Cell::default();
        cell.wait.add(1, false);
        assert!(!cell.drain().interesting);
        cell.wait.add(80_000_000, true);
        let row = cell.drain();
        assert_eq!(row.wait.count(), 1);
        assert!(row.interesting);
        assert!(!cell.drain().interesting);
    }
    #[test]
    fn sqlite_observe_histogram_drains_coherent_deltas() {
        let histogram = Histogram::default();
        let done = AtomicBool::new(false);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                for _ in 0..100000 {
                    histogram.add(137, true);
                }
                done.store(true, Release);
            });
            let mut count = 0;
            while !done.load(Acquire) {
                let d = histogram.drain();
                assert_eq!(d.sum_ns, d.count() * 137);
                assert_eq!(d.qualifying, d.count());
                count += d.count();
            }
            let d = histogram.drain();
            assert_eq!(d.sum_ns, d.count() * 137);
            assert_eq!(d.qualifying, d.count());
            assert_eq!(count + d.count(), 100000);
        });
    }
}
