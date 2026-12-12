use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::{ClusterKey, DiffEstimate, Estimate, UnavailableReason};

const NORMAL_95: f64 = 1.959_963_984_540_054;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClusterSums {
    pub key: ClusterKey,
    pub numerator: f64,
    pub denominator: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RatioEstimate {
    pub summary: Estimate,
    /// Clustered standard error on the point estimate's original scale.
    pub standard_error: Option<f64>,
    pub influences: BTreeMap<ClusterKey, f64>,
}

impl RatioEstimate {
    fn unavailable(reason: UnavailableReason) -> Self {
        Self {
            summary: Estimate::unavailable(reason),
            standard_error: None,
            influences: BTreeMap::new(),
        }
    }
}

fn cluster_se(influences: impl ExactSizeIterator<Item = f64>) -> Option<f64> {
    let units = influences.len();
    if units < 2 {
        return None;
    }
    let squared = influences.map(|value| value.powi(2)).sum::<f64>();
    Some((squared * (units as f64 / (units - 1) as f64)).sqrt())
}

fn normal_interval(center: f64, se: f64) -> [f64; 2] {
    let margin = NORMAL_95 * se;
    [center - margin, center + margin]
}

fn ratio(clusters: &[ClusterSums], per_unit: bool) -> RatioEstimate {
    // Fold once by incarnation so multiple contributions from a session count as one unit.
    let mut sums = BTreeMap::<_, (f64, f64)>::new();
    for cluster in clusters {
        let (numerator, denominator) = sums.entry(&cluster.key).or_default();
        *numerator += cluster.numerator;
        if per_unit {
            *denominator = 1.0;
        } else {
            *denominator += cluster.denominator;
        }
    }
    let numerator = sums.values().map(|(num, _)| num).sum::<f64>();
    let denominator = sums.values().map(|(_, den)| den).sum::<f64>();
    if denominator == 0.0 {
        return RatioEstimate::unavailable(UnavailableReason::NoExposure);
    }
    let estimate = numerator / denominator;
    if !estimate.is_finite() || !denominator.is_finite() {
        return RatioEstimate::unavailable(UnavailableReason::InvalidInput);
    }
    let influences: BTreeMap<_, _> = sums
        .into_iter()
        .map(|(key, (num, den))| (key.clone(), (num - estimate * den) / denominator))
        .collect();
    let standard_error = cluster_se(influences.values().copied());
    RatioEstimate {
        summary: Estimate::with_interval(
            estimate,
            standard_error.map(|se| normal_interval(estimate, se)),
        ),
        standard_error,
        influences,
    }
}

/// Ratio of totals with a clustered normal interval. Zero-denominator clusters still
/// contribute their numerator and influence when the total denominator is nonzero.
#[must_use]
pub fn ratio_estimate(clusters: &[ClusterSums]) -> RatioEstimate {
    ratio(clusters, false)
}

/// Ratio of totals with the clustered interval calculated on the logit scale.
#[must_use]
pub fn proportion_estimate(clusters: &[ClusterSums]) -> RatioEstimate {
    let mut result = ratio_estimate(clusters);
    let Some(p) = result.summary.estimate else {
        return result;
    };
    if !(0.0..=1.0).contains(&p) {
        return RatioEstimate::unavailable(UnavailableReason::InvalidInput);
    }
    if p == 0.0 || p == 1.0 {
        result.summary.ci = None;
        result.summary.reason = Some(UnavailableReason::Boundary);
    } else if let Some(se) = result.standard_error {
        let log_odds = p.ln() - (-p).ln_1p();
        result.summary.ci = Some(normal_interval(log_odds, se / (p * (1.0 - p))).map(logistic));
    }
    result
}

fn logistic(log_odds: f64) -> f64 {
    if log_odds >= 0.0 {
        1.0 / (1.0 + (-log_odds).exp())
    } else {
        let odds = log_odds.exp();
        odds / (1.0 + odds)
    }
}

/// Mean numerator over the supplied eligible session incarnations.
#[must_use]
pub fn mean_per_unit(clusters: &[ClusterSums]) -> RatioEstimate {
    ratio(clusters, true)
}

/// Absolute and relative changes from `a` to `b`, including the covariance
/// from session incarnations present on both sides.
#[must_use]
pub fn difference(a: &RatioEstimate, b: &RatioEstimate) -> DiffEstimate {
    let (Some(a_point), Some(b_point)) = (a.summary.estimate, b.summary.estimate) else {
        let missing = if a.summary.estimate.is_none() { a } else { b };
        return DiffEstimate::unavailable(
            missing
                .summary
                .reason
                .unwrap_or(UnavailableReason::NoExposure),
        );
    };
    let keys: BTreeSet<_> = a.influences.keys().chain(b.influences.keys()).collect();
    let pairs = || {
        keys.iter().map(|&key| {
            (
                a.influences.get(key).copied().unwrap_or_default(),
                b.influences.get(key).copied().unwrap_or_default(),
            )
        })
    };
    let change = b_point - a_point;
    let absolute = Estimate::with_interval(
        change,
        cluster_se(pairs().map(|(a, b)| b - a)).map(|se| normal_interval(change, se)),
    );
    let relative = if a_point <= 0.0 || b_point <= 0.0 {
        Estimate::unavailable(UnavailableReason::NonpositiveBaseline)
    } else {
        let ratio = b_point / a_point;
        let log_ratio = b_point.ln() - a_point.ln();
        let se = cluster_se(pairs().map(|(a, b)| b / b_point - a / a_point));
        Estimate::with_interval(
            ratio - 1.0,
            se.map(|se| normal_interval(log_ratio, se).map(f64::exp_m1)),
        )
    };
    DiffEstimate { absolute, relative }
}
