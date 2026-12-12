//! Session-clustered statistics for Evals and in-situ experiments.

pub mod experiments;

mod charts;
mod histogram;
mod ratio;
mod rng;
mod shrinkage;

#[cfg(test)]
mod oracle;

pub use charts::{ControlChart, ControlLimits, laney_p_chart, xmr_chart};
pub use histogram::{
    ClusterHist, HistogramQuantile, Log2Hist, QuantileEstimate, histogram_quantile,
    quantile_difference, quantile_difference_while, quantile_estimate, quantile_estimate_while,
};
pub use ratio::{
    ClusterSums, RatioEstimate, difference, mean_per_unit, proportion_estimate, ratio_estimate,
};
pub use shrinkage::{
    BetaBinomialPrior, NormalPrior, Shrinkage, binomial_design_effect, eb_beta_binomial, eb_normal,
};

use serde::{Deserialize, Serialize};

/// Bump when an Evals estimator changes.
pub const ENGINE_VERSION: &str = "1";

/// An opaque session ID alone does not identify a cluster across incarnations.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct ClusterKey {
    pub session_id: String,
    pub session_created_at_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UnavailableReason {
    NoExposure,
    InsufficientUnits,
    Boundary,
    NonpositiveBaseline,
    EbUnsupported,
    DegenerateBaseline,
    InvalidInput,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Estimate {
    pub estimate: Option<f64>,
    pub ci: Option<[f64; 2]>,
    pub reason: Option<UnavailableReason>,
}

impl Estimate {
    fn unavailable(reason: UnavailableReason) -> Self {
        Self {
            estimate: None,
            ci: None,
            reason: Some(reason),
        }
    }

    fn with_interval(estimate: f64, ci: Option<[f64; 2]>) -> Self {
        Self {
            estimate: Some(estimate),
            ci,
            reason: ci.is_none().then_some(UnavailableReason::InsufficientUnits),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct DiffEstimate {
    pub absolute: Estimate,
    pub relative: Estimate,
}

impl DiffEstimate {
    fn unavailable(reason: UnavailableReason) -> Self {
        Self {
            absolute: Estimate::unavailable(reason),
            relative: Estimate::unavailable(reason),
        }
    }
}
