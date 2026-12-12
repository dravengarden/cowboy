use serde::Serialize;

use crate::UnavailableReason;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ControlLimits {
    pub center: f64,
    /// Limits in plotted-day order. Missing observations have no limits.
    pub limits: Vec<Option<[f64; 2]>>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ControlChart {
    pub control: Option<ControlLimits>,
    pub reason: Option<UnavailableReason>,
}

impl ControlChart {
    fn degenerate() -> Self {
        Self {
            control: None,
            reason: Some(UnavailableReason::DegenerateBaseline),
        }
    }

    fn with_limits(center: f64, limits: Vec<Option<[f64; 2]>>) -> Self {
        Self {
            control: Some(ControlLimits { center, limits }),
            reason: None,
        }
    }
}

fn moving_range(values: &[f64]) -> f64 {
    if values.len() < 2 {
        return 0.0;
    }
    values
        .windows(2)
        .map(|pair| (pair[1] - pair[0]).abs())
        .sum::<f64>()
        / (values.len() - 1) as f64
}

fn day_has_exposure(&(events, trials): &(f64, f64)) -> bool {
    trials > 0.0 && trials.is_finite() && (0.0..=trials).contains(&events)
}

/// Laney p' limits for daily `(events, trials)`, using the moving range
/// of the baseline z scores. Supply both slices in chronological order.
#[must_use]
pub fn laney_p_chart(baseline: &[(f64, f64)], points: &[(f64, f64)]) -> ControlChart {
    let days = || baseline.iter().filter(|day| day_has_exposure(day));
    let (events, trials) = days().fold((0.0, 0.0), |(y, x), &(events, trials)| {
        (y + events, x + trials)
    });
    let center = events / trials;
    if !(center > 0.0 && center < 1.0) {
        return ControlChart::degenerate();
    }
    let binomial_se = |trials: f64| (center * (1.0 - center) / trials).sqrt();
    let z: Vec<_> = days()
        .map(|&(events, trials)| (events / trials - center) / binomial_se(trials))
        .collect();
    let sigma_z = moving_range(&z) / 1.128;
    if sigma_z == 0.0 || !sigma_z.is_finite() {
        return ControlChart::degenerate();
    }
    let limits = points
        .iter()
        .map(|day| {
            day_has_exposure(day).then(|| {
                let margin = 3.0 * sigma_z * binomial_se(day.1);
                [(center - margin).max(0.0), (center + margin).min(1.0)]
            })
        })
        .collect();
    ControlChart::with_limits(center, limits)
}

/// Individuals-chart limits from baseline daily estimates in chronological order.
#[must_use]
pub fn xmr_chart(baseline: &[Option<f64>], points: &[Option<f64>]) -> ControlChart {
    let baseline: Vec<_> = baseline
        .iter()
        .flatten()
        .copied()
        .filter(|x| x.is_finite())
        .collect();
    let mr = moving_range(&baseline);
    if mr == 0.0 || !mr.is_finite() {
        return ControlChart::degenerate();
    }
    let center = baseline.iter().sum::<f64>() / baseline.len() as f64;
    let margin = 2.66 * mr;
    let limits = points
        .iter()
        .map(|point| {
            point
                .filter(|x| x.is_finite())
                .map(|_| [center - margin, center + margin])
        })
        .collect();
    ControlChart::with_limits(center, limits)
}
