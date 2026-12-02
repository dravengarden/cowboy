//! Deterministic cron, IANA timezone DST gap/fold, interval anchor, jitter,
//! and misfire math (`docs/automations.md` §3.2).

use anyhow::{Result, bail, ensure};
use jiff::civil::DateTime;
use jiff::tz::{Disambiguation, TimeZone};
use jiff::{Timestamp, ToSpan as _};
use sha2::{Digest as _, Sha256};

use super::parse_duration_ms;
use super::spec::{IntervalAnchor, MisfirePolicy, TriggerKind, TriggerSpec};

/// Parsed 5-field cron expression (`minute hour dom month dow`) + IANA timezone.
#[derive(Debug, Clone)]
pub struct CronSchedule {
    minutes: [bool; 60],
    hours: [bool; 24],
    doms: [bool; 32],
    dom_wildcard: bool,
    months: [bool; 13],
    dows: [bool; 7],
    dow_wildcard: bool,
    tz: TimeZone,
}

impl CronSchedule {
    pub fn parse(expr: &str, tz_name: &str) -> Result<Self> {
        let tz = TimeZone::get(tz_name)
            .map_err(|err| anyhow::anyhow!("invalid IANA timezone `{tz_name}`: {err}"))?;
        let parts: Vec<&str> = expr.split_whitespace().collect();
        ensure!(
            parts.len() == 5,
            "cron expression `{expr}` must have exactly 5 fields (minute hour dom month dow)"
        );
        let (minutes, _) = parse_field::<60>(parts[0], 0, 59, false)?;
        let (hours, _) = parse_field::<24>(parts[1], 0, 23, false)?;
        let (doms, dom_wildcard) = parse_field::<32>(parts[2], 1, 31, false)?;
        let (months, _) = parse_field::<13>(parts[3], 1, 12, false)?;
        let (dows, dow_wildcard) = parse_field::<7>(parts[4], 0, 7, true)?;
        Ok(Self {
            minutes,
            hours,
            doms,
            dom_wildcard,
            months,
            dows,
            dow_wildcard,
            tz,
        })
    }

    fn matches_civil(&self, dt: DateTime) -> bool {
        let month = usize::try_from(dt.month()).unwrap_or(0);
        let day = usize::try_from(dt.day()).unwrap_or(0);
        let hour = usize::try_from(dt.hour()).unwrap_or(0);
        let minute = usize::try_from(dt.minute()).unwrap_or(0);
        let dow = usize::try_from(dt.weekday().to_sunday_zero_offset()).unwrap_or(0);
        if !self.months[month] || !self.hours[hour] || !self.minutes[minute] {
            return false;
        }
        let dom_match = self.doms[day];
        let dow_match = self.dows[dow];
        if self.dom_wildcard && self.dow_wildcard {
            true
        } else if self.dom_wildcard {
            dow_match
        } else if self.dow_wildcard {
            dom_match
        } else {
            dom_match || dow_match
        }
    }

    /// Compute the next nominal UTC slot strictly after `after_ms`.
    ///
    /// DST rules (`docs/automations.md` §3.2):
    /// - Spring-forward gap: nonexistent local wall times resolve via
    ///   `Disambiguation::Later` to the first valid post-gap instant and
    ///   coalesce with any real post-gap slot sharing that UTC instant.
    /// - Fall-back fold: repeated local wall times fire once on the first
    ///   (pre-transition) UTC occurrence via `Disambiguation::Earlier`.
    #[must_use]
    pub fn next_slot_after(&self, after_ms: i64) -> Option<i64> {
        let start_ts = Timestamp::from_millisecond(after_ms).ok()?;
        let start_zoned = start_ts.to_zoned(self.tz.clone());
        // Search from 2 hours before start_zoned's civil clock to handle fall-back
        // folds cleanly, then filter strictly to UTC instants > after_ms.
        let mut cur = start_zoned
            .datetime()
            .checked_sub(2.hours())
            .ok()?
            .with()
            .second(0)
            .subsec_nanosecond(0)
            .build()
            .ok()?;

        let limit_year = cur.year().saturating_add(8);
        let mut best_ms: Option<i64> = None;

        while cur.year() <= limit_year {
            let month = usize::try_from(cur.month()).unwrap_or(0);
            if !self.months[month] {
                let next_month = next_month_start(cur)?;
                cur = next_month;
                continue;
            }
            if !self.day_matches(cur) {
                cur = next_day_start(cur)?;
                continue;
            }
            let hour = usize::try_from(cur.hour()).unwrap_or(0);
            if !self.hours[hour] {
                cur = next_hour_start(cur)?;
                continue;
            }
            if self.matches_civil(cur) {
                let resolved_ms = self.resolve_civil_ms(cur);
                if let Some(ms) = resolved_ms
                    && ms > after_ms
                {
                    best_ms = Some(best_ms.map_or(ms, |prev| prev.min(ms)));
                    // Once our civil cursor is > 3 hours past best_ms, no later
                    // civil minute can map to an earlier UTC instant.
                    if let Some(best) = best_ms
                        && ms.saturating_sub(best) > 3 * 3_600_000
                    {
                        return best_ms;
                    }
                }
            }
            cur = cur.checked_add(1.minute()).ok()?;
        }
        best_ms
    }

    fn day_matches(&self, dt: DateTime) -> bool {
        let day = usize::try_from(dt.day()).unwrap_or(0);
        let dow = usize::try_from(dt.weekday().to_sunday_zero_offset()).unwrap_or(0);
        if self.dom_wildcard && self.dow_wildcard {
            true
        } else if self.dom_wildcard {
            self.dows[dow]
        } else if self.dow_wildcard {
            self.doms[day]
        } else {
            self.doms[day] || self.dows[dow]
        }
    }

    fn resolve_civil_ms(&self, dt: DateTime) -> Option<i64> {
        let amb = self.tz.to_ambiguous_zoned(dt);
        let zoned = match amb.offset() {
            jiff::tz::AmbiguousOffset::Gap { after, .. } => {
                // Spring-forward gap: snap to the exact transition instant
                // (first valid post-gap UTC instant), coalescing all skipped
                // slots and any colliding post-gap slot.
                let approx = amb.disambiguate(Disambiguation::Later).ok()?;
                let trans = self.tz.preceding(approx.timestamp()).next();
                if let Some(t) = trans
                    && t.offset() == after
                {
                    t.timestamp().to_zoned(self.tz.clone())
                } else {
                    approx
                }
            }
            jiff::tz::AmbiguousOffset::Fold { .. } => {
                amb.disambiguate(Disambiguation::Earlier).ok()?
            }
            jiff::tz::AmbiguousOffset::Unambiguous { .. } => amb.compatible().ok()?,
        };
        Some(zoned.timestamp().as_millisecond())
    }

    /// Estimate the shortest interval between consecutive firings (sampled over
    /// 64 consecutive slots from a reference timestamp) to enforce `min_interval`.
    #[must_use]
    pub fn min_interval_ms(&self) -> Option<i64> {
        // 2026-01-01T00:00:00Z
        let mut cursor = 1_767_225_600_000_i64;
        let mut prev: Option<i64> = None;
        let mut min_gap: Option<i64> = None;
        for _ in 0..64 {
            let next = self.next_slot_after(cursor)?;
            if let Some(p) = prev {
                let gap = next - p;
                if gap > 0 {
                    min_gap = Some(min_gap.map_or(gap, |g| g.min(gap)));
                }
            }
            prev = Some(next);
            cursor = next;
        }
        min_gap
    }
}

fn next_month_start(dt: DateTime) -> Option<DateTime> {
    let (year, month) = if dt.month() == 12 {
        (dt.year().checked_add(1)?, 1)
    } else {
        (dt.year(), dt.month() + 1)
    };
    DateTime::new(year, month, 1, 0, 0, 0, 0).ok()
}

fn next_day_start(dt: DateTime) -> Option<DateTime> {
    dt.date().tomorrow().ok()?.at(0, 0, 0, 0).into()
}

fn next_hour_start(dt: DateTime) -> Option<DateTime> {
    dt.checked_add(1.hour())
        .ok()?
        .with()
        .minute(0)
        .second(0)
        .subsec_nanosecond(0)
        .build()
        .ok()
}

fn parse_field<const N: usize>(
    raw: &str,
    min: usize,
    max: usize,
    wrap_seven_to_zero: bool,
) -> Result<([bool; N], bool)> {
    let mut table = [false; N];
    let wildcard = raw == "*";
    for item in raw.split(',') {
        ensure!(!item.is_empty(), "empty cron field item in `{raw}`");
        let (range_part, step) = match item.split_once('/') {
            Some((lhs, rhs)) => {
                let s: usize = rhs
                    .parse()
                    .map_err(|_| anyhow::anyhow!("invalid cron step `{rhs}`"))?;
                ensure!(s > 0, "cron step must be positive");
                (lhs, s)
            }
            None => (item, 1),
        };
        let (start, end) = if range_part == "*" {
            (min, if wrap_seven_to_zero { 6 } else { max })
        } else if let Some((a, b)) = range_part.split_once('-') {
            let start: usize = a
                .parse()
                .map_err(|_| anyhow::anyhow!("invalid cron bound `{a}`"))?;
            let end: usize = b
                .parse()
                .map_err(|_| anyhow::anyhow!("invalid cron bound `{b}`"))?;
            ensure!(
                start >= min && end <= max && start <= end,
                "cron range `{range_part}` out of bounds {min}..={max}"
            );
            (start, end)
        } else {
            let v: usize = range_part
                .parse()
                .map_err(|_| anyhow::anyhow!("invalid cron value `{range_part}`"))?;
            ensure!(
                v >= min && v <= max,
                "cron value `{v}` out of bounds {min}..={max}"
            );
            (v, v)
        };
        let mut cur = start;
        while cur <= end {
            let idx = if wrap_seven_to_zero && cur == 7 {
                0
            } else {
                cur
            };
            if idx < N {
                table[idx] = true;
            }
            cur += step;
        }
    }
    if !table.iter().any(|&v| v) {
        bail!("cron field `{raw}` matches no values");
    }
    Ok((table, wildcard))
}

/// Deterministic jitter offset in milliseconds derived from
/// `SHA-256(automation_id || nominal_slot_ms) % (jitter_seconds + 1) * 1000`.
#[must_use]
pub fn deterministic_jitter_ms(
    automation_id: &str,
    nominal_slot_ms: i64,
    jitter_seconds: u32,
) -> i64 {
    if jitter_seconds == 0 {
        return 0;
    }
    let mut hasher = Sha256::new();
    hasher.update(automation_id.as_bytes());
    hasher.update(b":");
    hasher.update(nominal_slot_ms.to_be_bytes());
    let digest = hasher.finalize();
    let sample = u64::from_be_bytes(digest[..8].try_into().unwrap_or([0; 8]));
    let span = u64::from(jitter_seconds) + 1;
    i64::try_from((sample % span) * 1_000).unwrap_or(0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NextSlot {
    pub nominal_slot_ms: i64,
    pub due_at_ms: i64,
}

/// Compute the next `(nominal_slot_ms, due_at_ms)` strictly after `after_ms`,
/// honoring `last_scheduled_slot_ms` monotonicity against backward clock steps.
pub fn compute_next_slot(
    automation_id: &str,
    trigger: &TriggerSpec,
    schedule_anchor_ms: i64,
    last_scheduled_slot_ms: Option<i64>,
    after_ms: i64,
) -> Result<Option<NextSlot>> {
    let floor_ms = last_scheduled_slot_ms.map_or(after_ms, |last| after_ms.max(last));
    let nominal = match trigger.kind {
        TriggerKind::Manual => return Ok(None),
        TriggerKind::Cron => {
            let expr = trigger
                .expr
                .as_deref()
                .ok_or_else(|| anyhow::anyhow!("missing cron expr"))?;
            let tz = trigger
                .timezone
                .as_deref()
                .ok_or_else(|| anyhow::anyhow!("missing cron timezone"))?;
            let cron = CronSchedule::parse(expr, tz)?;
            cron.next_slot_after(floor_ms)
        }
        TriggerKind::Interval => {
            let every_ms = parse_duration_ms(
                trigger
                    .every
                    .as_deref()
                    .ok_or_else(|| anyhow::anyhow!("missing interval duration"))?,
            )?;
            match trigger.interval_anchor {
                IntervalAnchor::AfterCompletion => {
                    let candidate = schedule_anchor_ms.saturating_add(every_ms);
                    Some(if candidate > floor_ms {
                        candidate
                    } else {
                        floor_ms.saturating_add(every_ms)
                    })
                }
                IntervalAnchor::FixedRate => {
                    if floor_ms < schedule_anchor_ms {
                        Some(schedule_anchor_ms)
                    } else {
                        let elapsed = floor_ms.saturating_sub(schedule_anchor_ms);
                        let steps = elapsed / every_ms + 1;
                        Some(schedule_anchor_ms.saturating_add(steps.saturating_mul(every_ms)))
                    }
                }
            }
        }
    };
    Ok(nominal.map(|slot| {
        let jitter = deterministic_jitter_ms(automation_id, slot, trigger.jitter_seconds);
        NextSlot {
            nominal_slot_ms: slot,
            due_at_ms: slot.saturating_add(jitter),
        }
    }))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MisfireDecision {
    NotDueYet,
    RunNow {
        nominal_slot_ms: i64,
        due_at_ms: i64,
    },
    SkippedMisfire {
        skipped_slot_ms: i64,
    },
}

/// Evaluate misfire strictly against `next_due_at_ms` (`docs/automations.md` §3.2)
/// so a restart between `next_slot_ms` and `next_due_at_ms` never misclassifies a
/// pending slot as missed.
pub fn evaluate_misfire(
    trigger: &TriggerSpec,
    next_slot_ms: i64,
    next_due_at_ms: i64,
    now_ms: i64,
) -> Result<MisfireDecision> {
    if now_ms < next_due_at_ms {
        return Ok(MisfireDecision::NotDueYet);
    }
    let lag = now_ms.saturating_sub(next_due_at_ms);
    // Small normal dispatch grace (60s) is always on-time even under policy=skip.
    if lag <= 60_000 {
        return Ok(MisfireDecision::RunNow {
            nominal_slot_ms: next_slot_ms,
            due_at_ms: next_due_at_ms,
        });
    }
    match trigger.misfire.policy {
        MisfirePolicy::Skip => Ok(MisfireDecision::SkippedMisfire {
            skipped_slot_ms: next_slot_ms,
        }),
        MisfirePolicy::RunOnceWithin => {
            let window_ms = parse_duration_ms(
                trigger
                    .misfire
                    .window
                    .as_deref()
                    .ok_or_else(|| anyhow::anyhow!("missing misfire window"))?,
            )?;
            if lag <= window_ms {
                Ok(MisfireDecision::RunNow {
                    nominal_slot_ms: next_slot_ms,
                    due_at_ms: next_due_at_ms,
                })
            } else {
                Ok(MisfireDecision::SkippedMisfire {
                    skipped_slot_ms: next_slot_ms,
                })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::automations::spec::{MisfireSpec, OverlapPolicy};

    #[test]
    fn dst_spring_forward_gap_coalesces_to_first_valid_post_gap_instant() {
        // America/New_York springs forward on 2026-03-08 02:00 -> 03:00 (UTC-5 -> UTC-4).
        // 02:30 does not exist; 2026-03-08T07:00:00Z is 03:00 EDT.
        let cron = CronSchedule::parse("30 2 * * *", "America/New_York").expect("cron");
        let before_gap_utc = "2026-03-08T06:00:00Z"
            .parse::<Timestamp>()
            .unwrap()
            .as_millisecond();
        let slot = cron.next_slot_after(before_gap_utc).expect("next slot");
        let expected_post_gap = "2026-03-08T07:00:00Z"
            .parse::<Timestamp>()
            .unwrap()
            .as_millisecond();
        assert_eq!(slot, expected_post_gap);
    }

    #[test]
    fn dst_fall_back_fold_fires_once_on_first_occurrence() {
        // America/New_York falls back on 2026-11-01 02:00 EDT -> 01:00 EST.
        // 01:30 occurs twice: 05:30Z (EDT, UTC-4) and 06:30Z (EST, UTC-5).
        let cron = CronSchedule::parse("30 1 * * *", "America/New_York").expect("cron");
        let before = "2026-11-01T05:00:00Z"
            .parse::<Timestamp>()
            .unwrap()
            .as_millisecond();
        let first = cron.next_slot_after(before).expect("first occurrence");
        let expected_first = "2026-11-01T05:30:00Z"
            .parse::<Timestamp>()
            .unwrap()
            .as_millisecond();
        assert_eq!(first, expected_first);

        // Next slot after 05:30Z must be the next day (2026-11-02 01:30 EST = 06:30Z),
        // NOT the repeated 2026-11-01 06:30Z fold!
        let second = cron.next_slot_after(first).expect("next day");
        let expected_next_day = "2026-11-02T06:30:00Z"
            .parse::<Timestamp>()
            .unwrap()
            .as_millisecond();
        assert_eq!(second, expected_next_day);
    }

    #[test]
    fn misfire_checks_due_at_ms_not_nominal_slot_and_jitter_is_deterministic() {
        let j1 = deterministic_jitter_ms("auto-1", 1_700_000_000_000, 60);
        let j2 = deterministic_jitter_ms("auto-1", 1_700_000_000_000, 60);
        assert_eq!(j1, j2);
        assert!((0..=60_000).contains(&j1));

        let trigger = TriggerSpec {
            kind: TriggerKind::Interval,
            expr: None,
            timezone: None,
            every: Some("1h".to_owned()),
            interval_anchor: IntervalAnchor::FixedRate,
            jitter_seconds: 60,
            misfire: MisfireSpec {
                policy: MisfirePolicy::RunOnceWithin,
                window: Some("10m".to_owned()),
            },
            overlap: OverlapPolicy::Skip,
        };
        // Between nominal slot and jittered due time -> NotDueYet!
        assert_eq!(
            evaluate_misfire(&trigger, 1_000_000, 1_045_000, 1_020_000).unwrap(),
            MisfireDecision::NotDueYet
        );
        // Within 10m window after due_at_ms -> RunNow!
        assert_eq!(
            evaluate_misfire(&trigger, 1_000_000, 1_045_000, 1_300_000).unwrap(),
            MisfireDecision::RunNow {
                nominal_slot_ms: 1_000_000,
                due_at_ms: 1_045_000
            }
        );
        // Past 10m window -> SkippedMisfire!
        assert_eq!(
            evaluate_misfire(&trigger, 1_000_000, 1_045_000, 2_000_000).unwrap(),
            MisfireDecision::SkippedMisfire {
                skipped_slot_ms: 1_000_000
            }
        );
    }
}
