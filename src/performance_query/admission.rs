use parking_lot::Mutex;
use std::{
    collections::BTreeMap,
    sync::Arc,
    time::{Duration, Instant},
};

const CALLERS: usize = 128;
const TOTAL_IN_FLIGHT: usize = 4;
const PER_CALLER_IN_FLIGHT: usize = 2;

struct Caller {
    tokens: f64,
    last: Instant,
    in_flight: usize,
}

#[derive(Default)]
struct Counts {
    callers: BTreeMap<String, Caller>,
    in_flight: usize,
}

#[derive(Default)]
pub(crate) struct Admission(Arc<Mutex<Counts>>);

pub(crate) struct ReadPermit {
    state: Arc<Mutex<Counts>>,
    caller: String,
}

impl Admission {
    pub(crate) fn try_admit(&self, caller: &str, now: Instant) -> Option<ReadPermit> {
        let mut state = self.0.lock();
        state.callers.retain(|_, caller| {
            caller.in_flight > 0
                || now.saturating_duration_since(caller.last) < Duration::from_secs(300)
        });
        if state.in_flight >= TOTAL_IN_FLIGHT
            || (state.callers.len() >= CALLERS && !state.callers.contains_key(caller))
        {
            return None;
        }
        let limit = state.callers.entry(caller.to_owned()).or_insert(Caller {
            tokens: 4.0,
            last: now,
            in_flight: 0,
        });
        limit.tokens =
            (limit.tokens + now.saturating_duration_since(limit.last).as_secs_f64() * 2.0).min(4.0);
        limit.last = now;
        if limit.tokens < 1.0 || limit.in_flight >= PER_CALLER_IN_FLIGHT {
            return None;
        }
        limit.tokens -= 1.0;
        limit.in_flight += 1;
        state.in_flight += 1;
        Some(ReadPermit {
            state: Arc::clone(&self.0),
            caller: caller.to_owned(),
        })
    }
}

impl Drop for ReadPermit {
    fn drop(&mut self) {
        let mut state = self.state.lock();
        state.in_flight -= 1;
        if let Some(counts) = state.callers.get_mut(&self.caller) {
            counts.in_flight -= 1;
        }
    }
}
