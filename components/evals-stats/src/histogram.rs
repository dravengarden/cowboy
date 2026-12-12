use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::rng::SplitMix64;
use crate::{ClusterKey, DiffEstimate, Estimate, UnavailableReason};

const RESOLUTION: &str = "log2";
const RESAMPLES: usize = 1_000;
const BUCKETS: usize = u64::BITS as usize + 1;

/// Rollup bucket counts. Bucket zero is zero; bucket b > 0 spans
/// `[2^(b-1), 2^b - 1]` for b up to 64.
pub type Log2Hist = BTreeMap<u32, u64>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClusterHist {
    pub key: ClusterKey,
    pub histogram: Log2Hist,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct HistogramQuantile {
    pub estimate: Option<f64>,
    pub resolution: &'static str,
    pub reason: Option<UnavailableReason>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct QuantileEstimate {
    #[serde(flatten)]
    pub summary: Estimate,
    pub resolution: &'static str,
}

type Counts = [u128; BUCKETS];
type SparseCounts = Vec<(usize, u128)>;
type ClusterCounts<'a> = BTreeMap<&'a ClusterKey, SparseCounts>;

fn accumulate(counts: &mut Counts, buckets: &SparseCounts) {
    for &(bucket, count) in buckets {
        counts[bucket] += count;
    }
}

fn quantile(counts: &Counts, q: f64) -> Option<f64> {
    let total = counts.iter().sum::<u128>();
    if total == 0 {
        return None;
    }
    let rank = q * total as f64;
    let mut before = 0;
    for (bucket, &count) in counts.iter().enumerate().filter(|&(_, count)| *count > 0) {
        let through = before + count;
        if rank <= through as f64 {
            if bucket == 0 {
                return Some(0.0);
            }
            let lower = (1u64 << (bucket - 1)) as f64;
            let upper = ((1u128 << bucket) - 1) as f64;
            let fraction = (rank - before as f64) / count as f64;
            let value = lower * (fraction * (upper / lower).log2()).exp2();
            return Some(value.clamp(lower, upper));
        }
        before = through;
    }
    None
}

fn cluster_counts(clusters: &[ClusterHist]) -> Option<ClusterCounts<'_>> {
    let mut grouped = BTreeMap::<_, BTreeMap<usize, u128>>::new();
    for cluster in clusters {
        for (&bucket, &count) in &cluster.histogram {
            if bucket as usize >= BUCKETS {
                return None;
            }
            if count > 0 {
                *grouped
                    .entry(&cluster.key)
                    .or_default()
                    .entry(bucket as usize)
                    .or_default() += u128::from(count);
            }
        }
    }
    Some(
        grouped
            .into_iter()
            .map(|(key, buckets)| (key, buckets.into_iter().collect()))
            .collect(),
    )
}

fn merged<'a>(histograms: impl IntoIterator<Item = &'a SparseCounts>) -> Counts {
    let mut counts = [0; BUCKETS];
    for histogram in histograms {
        accumulate(&mut counts, histogram);
    }
    counts
}

fn valid_quantile(q: f64) -> bool {
    (0.0..=1.0).contains(&q)
}

/// Point quantile using log-linear interpolation within the selected bucket.
#[must_use]
pub fn histogram_quantile(histogram: &Log2Hist, q: f64) -> HistogramQuantile {
    let mut counts = [0; BUCKETS];
    let valid = valid_quantile(q) && histogram.keys().all(|&bucket| (bucket as usize) < BUCKETS);
    let (estimate, reason) = if valid {
        for (&bucket, &count) in histogram {
            counts[bucket as usize] = u128::from(count);
        }
        let estimate = quantile(&counts, q);
        (
            estimate,
            estimate.is_none().then_some(UnavailableReason::NoExposure),
        )
    } else {
        (None, Some(UnavailableReason::InvalidInput))
    };
    HistogramQuantile {
        estimate,
        reason,
        resolution: RESOLUTION,
    }
}

fn percentiles(draws: &mut [f64]) -> Option<[f64; 2]> {
    if draws.is_empty() {
        return None;
    }
    draws.sort_unstable_by(f64::total_cmp);
    // Inverse empirical CDF. Use integer ranks to keep percentile ties exact.
    let lo = draws.len().div_ceil(40) - 1;
    let hi = (39 * draws.len()).div_ceil(40) - 1;
    Some([draws[lo], draws[hi]])
}

fn resample<T>(
    clusters: &[T],
    seed: &str,
    mut keep_going: impl FnMut() -> bool,
    mut visit: impl FnMut(&mut dyn Iterator<Item = &T>),
) -> Option<()> {
    let mut rng = SplitMix64::from_seed(seed);
    for _ in 0..RESAMPLES {
        keep_going().then_some(())?;
        let mut draw = (0..clusters.len()).map(|_| {
            let index = (rng.next_u64() % clusters.len() as u64) as usize;
            &clusters[index]
        });
        visit(&mut draw);
    }
    Some(())
}

/// Quantile over the merged histogram with a session-cluster percentile interval.
#[must_use]
pub fn quantile_estimate(clusters: &[ClusterHist], q: f64, seed: &str) -> QuantileEstimate {
    quantile_estimate_while(clusters, q, seed, || true).expect("uninterrupted estimate")
}

/// Quantile with a cancellation check before each bootstrap replication.
pub fn quantile_estimate_while(
    clusters: &[ClusterHist],
    q: f64,
    seed: &str,
    keep_going: impl FnMut() -> bool,
) -> Option<QuantileEstimate> {
    let summary = if let Some(counts) = cluster_counts(clusters).filter(|_| valid_quantile(q)) {
        cluster_quantile(&counts, q, seed, keep_going)?
    } else {
        Estimate::unavailable(UnavailableReason::InvalidInput)
    };
    Some(QuantileEstimate {
        summary,
        resolution: RESOLUTION,
    })
}

fn cluster_quantile(
    clusters: &ClusterCounts<'_>,
    q: f64,
    seed: &str,
    keep_going: impl FnMut() -> bool,
) -> Option<Estimate> {
    let Some(point) = quantile(&merged(clusters.values()), q) else {
        return Some(Estimate::unavailable(UnavailableReason::NoExposure));
    };
    let mut draws = Vec::with_capacity(RESAMPLES);
    if clusters.len() >= 2 {
        let histograms: Vec<_> = clusters.values().collect();
        resample(&histograms, seed, keep_going, |draw| {
            let counts = merged(draw.copied());
            if let Some(value) = quantile(&counts, q) {
                draws.push(value);
            }
        })?;
    }
    Some(Estimate::with_interval(point, percentiles(&mut draws)))
}

/// Paired percentile intervals. Each draw resamples the union of exposed
/// incarnations once. Draws without exposure on either side have no difference.
#[must_use]
pub fn quantile_difference(
    a: &[ClusterHist],
    b: &[ClusterHist],
    q: f64,
    seed: &str,
) -> DiffEstimate {
    quantile_difference_while(a, b, q, seed, || true).expect("uninterrupted comparison")
}

/// Paired difference with a cancellation check before each bootstrap replication.
pub fn quantile_difference_while(
    a: &[ClusterHist],
    b: &[ClusterHist],
    q: f64,
    seed: &str,
    keep_going: impl FnMut() -> bool,
) -> Option<DiffEstimate> {
    let (Some(a), Some(b), true) = (cluster_counts(a), cluster_counts(b), valid_quantile(q)) else {
        return Some(DiffEstimate::unavailable(UnavailableReason::InvalidInput));
    };
    let (Some(a_point), Some(b_point)) = (
        quantile(&merged(a.values()), q),
        quantile(&merged(b.values()), q),
    ) else {
        return Some(DiffEstimate::unavailable(UnavailableReason::NoExposure));
    };

    let mut union = BTreeMap::<_, (Option<&SparseCounts>, Option<&SparseCounts>)>::new();
    for (key, histogram) in &a {
        union.entry(*key).or_default().0 = Some(histogram);
    }
    for (key, histogram) in &b {
        union.entry(*key).or_default().1 = Some(histogram);
    }
    let relative = a_point > 0.0 && b_point > 0.0;
    let mut absolute_draws = Vec::with_capacity(RESAMPLES);
    let mut relative_draws = Vec::with_capacity(RESAMPLES);
    if union.len() >= 2 {
        let histograms: Vec<_> = union.into_values().collect();
        resample(&histograms, seed, keep_going, |draw| {
            let mut a_counts = [0; BUCKETS];
            let mut b_counts = [0; BUCKETS];
            for &(a, b) in draw {
                if let Some(histogram) = a {
                    accumulate(&mut a_counts, histogram);
                }
                if let Some(histogram) = b {
                    accumulate(&mut b_counts, histogram);
                }
            }
            if let (Some(a), Some(b)) = (quantile(&a_counts, q), quantile(&b_counts, q)) {
                absolute_draws.push(b - a);
                if relative && a > 0.0 && b > 0.0 {
                    relative_draws.push(b / a - 1.0);
                }
            }
        })?;
    }
    Some(DiffEstimate {
        absolute: Estimate::with_interval(b_point - a_point, percentiles(&mut absolute_draws)),
        relative: if relative {
            Estimate::with_interval(b_point / a_point - 1.0, percentiles(&mut relative_draws))
        } else {
            Estimate::unavailable(UnavailableReason::NonpositiveBaseline)
        },
    })
}
