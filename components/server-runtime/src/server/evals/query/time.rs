use cowboy::analytical_query::{
    CURSOR_ERROR, MIN_WINDOW_MS, ResolvedTimeRange, TimeRangeLimits, TimeRangeQuery, TimeSource,
};
use serde::{Deserialize, Serialize};

use crate::store::eval_facts::EVAL_DAY_MS;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub(in crate::server::evals) struct Bounds {
    pub from_ms: i64,
    pub to_ms: i64,
}

impl Bounds {
    pub fn new(from_ms: i64, to_ms: i64) -> Self {
        Self { from_ms, to_ms }
    }

    pub fn previous(self, duration_ms: i64) -> Self {
        Self::new((self.from_ms - duration_ms).max(0), self.from_ms)
    }

    pub fn days(self) -> i64 {
        (self.to_ms - self.from_ms) / EVAL_DAY_MS
    }

    pub fn buckets(self, step: i64) -> impl Iterator<Item = i64> {
        (0..(self.to_ms - self.from_ms + step - 1) / step)
            .map(move |index| self.from_ms + index * step)
    }
}

#[derive(Clone, Serialize)]
pub(in crate::server::evals) struct Window {
    #[serde(flatten)]
    pub range: ResolvedTimeRange,
    pub aligned: bool,
}

impl Window {
    pub fn bounds(&self) -> Bounds {
        Bounds::new(self.range.from_ms, self.range.to_ms)
    }

    pub fn resolve(
        time: TimeRangeQuery<'_>,
        now: i64,
        default: &'static str,
        days: i64,
        step: i64,
    ) -> Result<Self, &'static str> {
        let limits = TimeRangeLimits {
            min_window_ms: MIN_WINDOW_MS,
            max_window_ms: days * EVAL_DAY_MS,
            default_window: default,
        };
        Ok(Self::align(time.resolve(now, limits)?, step))
    }

    pub fn align(range: ResolvedTimeRange, step: i64) -> Self {
        let to_ms = if range.source == TimeSource::Range {
            round_up(range.to_ms, step)
        } else {
            // Relative windows include the current UTC bucket, even at its first instant.
            round_down(range.to_ms, step) + step
        };
        let from_ms = if range.source == TimeSource::Range {
            round_down(range.from_ms, step)
        } else {
            (to_ms - round_up(range.duration_ms, step)).max(0)
        };
        Self {
            aligned: (from_ms, to_ms) != (range.from_ms, range.to_ms),
            range: range.at_bounds(from_ms, to_ms),
        }
    }

    pub fn resolve_cursor(
        time: TimeRangeQuery<'_>,
        now: i64,
        default: &'static str,
        max_days: i64,
        pinned_at: i64,
        bounds: Bounds,
    ) -> Result<Self, &'static str> {
        if pinned_at < 0 || pinned_at > now {
            return Err(CURSOR_ERROR);
        }
        if time.window.is_none() && time.from_ms.is_none() && time.to_ms.is_none() {
            if bounds.from_ms < 0
                || bounds.to_ms <= bounds.from_ms
                || bounds.days() > max_days
                || bounds.from_ms % EVAL_DAY_MS != 0
                || bounds.to_ms % EVAL_DAY_MS != 0
                || bounds.to_ms > round_down(pinned_at, EVAL_DAY_MS) + EVAL_DAY_MS
            {
                return Err(CURSOR_ERROR);
            }
            let Ok(window) = Self::resolve(time, pinned_at, default, max_days, EVAL_DAY_MS) else {
                return Err(CURSOR_ERROR);
            };
            return Ok(Self {
                range: window.range.at_bounds(bounds.from_ms, bounds.to_ms),
                aligned: true,
            });
        }
        let Ok(window) = Self::resolve(time, pinned_at, default, max_days, EVAL_DAY_MS) else {
            return Err(CURSOR_ERROR);
        };
        if window.bounds() != bounds {
            return Err(CURSOR_ERROR);
        }
        Ok(window)
    }
}

pub(in crate::server::evals) fn round_down(at: i64, step: i64) -> i64 {
    at - at.rem_euclid(step)
}

fn round_up(at: i64, step: i64) -> i64 {
    round_down(at + step - 1, step)
}
