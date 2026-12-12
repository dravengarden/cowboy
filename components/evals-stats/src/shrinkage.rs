use serde::Serialize;

use crate::UnavailableReason;

mod beta_binomial;

pub use beta_binomial::eb_beta_binomial;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct BetaBinomialPrior {
    pub alpha: f64,
    pub beta: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct NormalPrior {
    pub mean: f64,
    pub tau_squared: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Shrinkage<P> {
    pub prior: Option<P>,
    /// Posterior estimates in input order. Excluded strata have no estimate.
    pub shrunk: Option<Vec<Option<f64>>>,
    pub reason: Option<UnavailableReason>,
}

impl<P> Shrinkage<P> {
    fn unsupported() -> Self {
        Self {
            prior: None,
            shrunk: None,
            reason: Some(UnavailableReason::EbUnsupported),
        }
    }

    fn fitted(prior: P, shrunk: Vec<Option<f64>>) -> Self {
        Self {
            prior: Some(prior),
            shrunk: Some(shrunk),
            reason: None,
        }
    }
}

/// Design effect relative to the unclustered binomial variance of the proportion.
#[must_use]
pub fn binomial_design_effect(events: f64, trials: f64, clustered_variance: f64) -> f64 {
    if trials <= 0.0 || events <= 0.0 || events >= trials {
        return 1.0;
    }
    let p = events / trials;
    let binomial_variance = p * (1.0 - p) / trials;
    if binomial_variance == 0.0 {
        1.0
    } else {
        (clustered_variance / binomial_variance).max(1.0)
    }
}

fn mean(values: impl ExactSizeIterator<Item = f64>) -> f64 {
    let n = values.len();
    values.sum::<f64>() / n as f64
}

fn dl_tau_squared(strata: &[(f64, f64)]) -> f64 {
    let exact: Vec<_> = strata
        .iter()
        .filter(|&&(_, variance)| variance == 0.0)
        .map(|&(x, _)| x)
        .collect();
    // Take the limit as all zero sampling variances approach zero together.
    if exact.len() >= 2 {
        let center = mean(exact.iter().copied());
        return exact.iter().map(|x| (x - center).powi(2)).sum::<f64>() / (exact.len() - 1) as f64;
    }

    // Scale the inverse-variance weights by the smallest positive variance.
    let scale = strata
        .iter()
        .map(|&(_, variance)| variance)
        .filter(|&variance| variance > 0.0)
        .fold(f64::INFINITY, f64::min);
    let weighted: Vec<_> = strata
        .iter()
        .filter(|&&(_, variance)| variance > 0.0)
        .map(|&(estimate, variance)| (estimate, scale / variance))
        .collect();
    let total_weight = weighted.iter().map(|&(_, weight)| weight).sum::<f64>();
    let (center, c) = if let Some(&estimate) = exact.first() {
        (estimate, 2.0 * total_weight)
    } else {
        let center = weighted.iter().map(|(x, w)| x * w).sum::<f64>() / total_weight;
        // Equivalent to sum(w) - sum(w^2) / sum(w), without cancellation.
        let mut seen_weight = 0.0;
        let mut pair_weights = 0.0;
        for &(_, weight) in &weighted {
            pair_weights += seen_weight * weight;
            seen_weight += weight;
        }
        (center, 2.0 * pair_weights / total_weight)
    };
    let dispersion = weighted
        .iter()
        .map(|(x, w)| (x - center).powi(2) * w)
        .sum::<f64>();
    ((dispersion - scale * (strata.len() - 1) as f64) / c).max(0.0)
}

fn normal_prior(strata: &[(f64, f64)]) -> Option<NormalPrior> {
    let tau_squared = dl_tau_squared(strata);
    let min_variance = strata
        .iter()
        .map(|&(_, variance)| variance)
        .fold(f64::INFINITY, f64::min);
    let scale = tau_squared + min_variance;
    let mean = if scale == 0.0 {
        let exact: Vec<_> = strata
            .iter()
            .filter_map(|&(x, v)| (v == 0.0).then_some(x))
            .collect();
        mean(exact.into_iter())
    } else {
        let (weighted, weights) = strata.iter().fold((0.0, 0.0), |(sum, weights), &(x, v)| {
            let weight = scale / (tau_squared + v);
            (sum + x * weight, weights + weight)
        });
        weighted / weights
    };
    (mean.is_finite() && tau_squared.is_finite()).then_some(NormalPrior { mean, tau_squared })
}

/// DerSimonian–Laird normal-normal shrinkage for `(estimate, standard_error)`.
/// With a zero sampling variance, the posterior equals the observed estimate.
#[must_use]
pub fn eb_normal(strata: &[(f64, Option<f64>)]) -> Shrinkage<NormalPrior> {
    let variances: Vec<_> = strata
        .iter()
        .map(|&(estimate, se)| {
            let se = se.filter(|&se| se.is_finite() && se >= 0.0 && estimate.is_finite())?;
            let variance = se.powi(2);
            variance.is_finite().then_some((estimate, variance))
        })
        .collect();
    let valid: Vec<_> = variances.iter().flatten().copied().collect();
    if valid.len() < 3 {
        return Shrinkage::unsupported();
    }
    let Some(prior) = normal_prior(&valid) else {
        return Shrinkage::unsupported();
    };
    let shrunk = variances
        .iter()
        .map(|stratum| {
            stratum.map(|(estimate, variance)| {
                if variance == 0.0 {
                    estimate
                } else {
                    let weight = prior.tau_squared / (variance + prior.tau_squared);
                    prior.mean + weight * (estimate - prior.mean)
                }
            })
        })
        .collect();
    Shrinkage::fitted(prior, shrunk)
}
