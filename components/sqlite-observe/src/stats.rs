use serde::Serialize;
use std::sync::{
    OnceLock,
    atomic::{AtomicBool, AtomicU64, Ordering::*},
};

pub const BUCKETS: usize = 48;
pub const SLOTS: usize = 256;

pub(crate) struct Histogram {
    buckets: [AtomicU64; BUCKETS],
    sum: AtomicU64,
}
impl Default for Histogram {
    fn default() -> Self {
        Self {
            buckets: std::array::from_fn(|_| AtomicU64::new(0)),
            sum: AtomicU64::new(0),
        }
    }
}
impl Histogram {
    pub fn add(&self, ns: u64) {
        let i = (64 - ns.leading_zeros()).saturating_sub(1) as usize;
        self.buckets[i.min(BUCKETS - 1)].fetch_add(1, Relaxed);
        self.sum.fetch_add(ns, Relaxed);
    }
    pub fn drain(&self) -> Distribution {
        Distribution {
            buckets: self.buckets.iter().map(|v| v.swap(0, AcqRel)).collect(),
            sum_ns: self.sum.swap(0, AcqRel),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Distribution {
    pub buckets: Vec<u64>,
    pub sum_ns: u64,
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
    pub interesting: AtomicBool,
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
        Row {
            fingerprint: k.hash,
            summary: if k.hash == 0 {
                "other".into()
            } else {
                label(&k.summary)
            },
            origin: label(&k.origin),
            wait: self.wait.drain(),
            hold: self.hold.drain(),
            exec: self.exec.drain(),
            timed_out: self.timed_out.swap(0, AcqRel),
            interesting: self.interesting.swap(false, AcqRel),
        }
    }
}
