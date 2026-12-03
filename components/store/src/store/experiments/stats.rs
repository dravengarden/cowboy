//! Live in-situ statistical engine (`decision_rule_insitu_v1`),
//! stratified session-cluster bootstrap, exact Clopper-Pearson rare-event
//! bounds, cohort-stratified Pearson chi-square SRM, and rolling operational
//! guardrail tripwire evaluation.

#![allow(
    clippy::cast_possible_truncation,
    clippy::cast_precision_loss,
    clippy::cast_sign_loss,
    clippy::too_many_lines
)]

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};

use super::types::GuardrailsSpec;

pub const DECISION_RULE_INSITU_V1: &str = "decision_rule_insitu_v1";

pub const VERDICT_GO: &str = "go";
pub const VERDICT_NO_GO: &str = "no_go";
pub const VERDICT_REDESIGN: &str = "redesign";
pub const VERDICT_INCONCLUSIVE: &str = "inconclusive";
pub const VERDICT_DIAGNOSTIC: &str = "diagnostic";
pub const VERDICT_HALT_SAFETY: &str = "halt_safety";
const VERDICT_PASS: &str = "pass";

pub const HARD_MIN_SESSIONS_PER_ARM: u64 = 20;
pub const HARD_MIN_SESSIONS_PER_CELL_ARM: u64 = 10;
pub const HARD_MIN_DAYS: f64 = 3.0;
pub const HARD_MIN_COVERAGE: f64 = 0.95;
pub const HARD_SRM_ALPHA: f64 = 0.001;
pub const HARD_NON_INFERIORITY_MARGIN: f64 = 0.05;
pub const HARD_MIN_EFFICIENCY_GAIN: f64 = 0.10;

/// Number of deterministic session-cluster bootstrap resamples.
pub const BOOTSTRAP_RESAMPLES: usize = 2_000;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct DecisionPolicyParams {
    pub min_sessions_per_arm: u64,
    pub min_sessions_per_cell_arm: u64,
    pub min_days: f64,
    pub min_coverage: f64,
    pub srm_alpha: f64,
    pub non_inferiority_margin: f64,
    pub min_efficiency_gain: f64,
}

impl Default for DecisionPolicyParams {
    fn default() -> Self {
        Self {
            min_sessions_per_arm: HARD_MIN_SESSIONS_PER_ARM,
            min_sessions_per_cell_arm: HARD_MIN_SESSIONS_PER_CELL_ARM,
            min_days: HARD_MIN_DAYS,
            min_coverage: HARD_MIN_COVERAGE,
            srm_alpha: HARD_SRM_ALPHA,
            non_inferiority_margin: HARD_NON_INFERIORITY_MARGIN,
            min_efficiency_gain: HARD_MIN_EFFICIENCY_GAIN,
        }
    }
}

impl DecisionPolicyParams {
    /// Merge requested params without EVER lowering immutable hard floors.
    #[must_use]
    pub fn clamped(self) -> Self {
        Self {
            min_sessions_per_arm: self.min_sessions_per_arm.max(HARD_MIN_SESSIONS_PER_ARM),
            min_sessions_per_cell_arm: self
                .min_sessions_per_cell_arm
                .max(HARD_MIN_SESSIONS_PER_CELL_ARM),
            min_days: if self.min_days.is_finite() {
                self.min_days.max(HARD_MIN_DAYS)
            } else {
                HARD_MIN_DAYS
            },
            min_coverage: if self.min_coverage.is_finite() {
                self.min_coverage.max(HARD_MIN_COVERAGE)
            } else {
                HARD_MIN_COVERAGE
            },
            srm_alpha: if self.srm_alpha.is_finite() {
                self.srm_alpha.max(HARD_SRM_ALPHA)
            } else {
                HARD_SRM_ALPHA
            },
            non_inferiority_margin: if self.non_inferiority_margin.is_finite() {
                self.non_inferiority_margin.max(0.0)
            } else {
                HARD_NON_INFERIORITY_MARGIN
            },
            min_efficiency_gain: if self.min_efficiency_gain.is_finite() {
                self.min_efficiency_gain.max(0.0)
            } else {
                HARD_MIN_EFFICIENCY_GAIN
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SrmSummary {
    pub min_p_value: f64,
    pub threshold: f64,
    pub detected: bool,
    pub failed_revisions: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InsituDecisionOutput {
    pub decision: String,
    pub reasons: Vec<String>,
    pub srm: Option<SrmSummary>,
    pub cell_verdicts: BTreeMap<String, String>,
}

/// Abramowitz & Stegun 7.1.26 complementary error function approximation
/// (max absolute error < 1.5e-7, matching `math.erfc` well within statistical precision).
#[must_use]
pub fn erfc_approx(x: f64) -> f64 {
    if !x.is_finite() {
        return if x.is_sign_positive() { 0.0 } else { 2.0 };
    }
    let z = x.abs();
    let t = 1.0 / (1.0 + 0.5 * z);
    let poly = t
        * (-z * z - 1.265_512_23
            + t * (1.000_023_68
                + t * (0.374_091_96
                    + t * (0.096_784_18
                        + t * (-0.186_288_06
                            + t * (0.278_868_07
                                + t * (-1.135_203_98
                                    + t * (1.488_515_87
                                        + t * (-0.822_152_23 + t * 0.170_872_77)))))))))
        .exp();
    let clamped = poly.clamp(0.0, 2.0);
    if x >= 0.0 { clamped } else { 2.0 - clamped }
}

/// Lanczos approximation to `ln(Gamma(x))` for `x > 0`.
#[must_use]
fn lgamma_pos(x: f64) -> f64 {
    const COEFFS: [f64; 9] = [
        0.999_999_999_999_809_9,
        676.520_368_121_885_1,
        -1_259.139_216_722_402_8,
        771.323_428_777_653_1,
        -176.615_029_162_140_6,
        12.507_343_278_686_905,
        -0.138_571_095_265_720_12,
        9.984_369_578_019_572e-6,
        1.505_632_735_149_311_6e-7,
    ];
    let x = x - 1.0;
    let mut acc = COEFFS[0];
    for (idx, coeff) in COEFFS.iter().enumerate().skip(1) {
        acc += coeff / (x + idx as f64);
    }
    let t = x + 7.5;
    0.5 * (2.0 * std::f64::consts::PI).ln() + (x + 0.5) * t.ln() - t + acc.ln()
}

fn binom_cdf(k: u64, n: u64, p: f64) -> f64 {
    if k >= n {
        return 1.0;
    }
    if p <= 0.0 {
        return 1.0;
    }
    if p >= 1.0 {
        return 0.0;
    }
    let log_p = p.ln();
    let log_q = (-p).ln_1p();
    let log_n_fact = lgamma_pos((n + 1) as f64);
    let mut total = 0.0;
    for i in 0..=k {
        let log_term = log_n_fact
            - lgamma_pos((i + 1) as f64)
            - lgamma_pos((n - i + 1) as f64)
            + (i as f64) * log_p
            + ((n - i) as f64) * log_q;
        total += log_term.exp();
    }
    total.min(1.0)
}

/// Exact one-sided `(1 - alpha)` Clopper-Pearson upper bound on failure probability.
#[must_use]
pub fn clopper_pearson_upper(failures: u64, total: u64, alpha: f64) -> f64 {
    if total == 0 || failures >= total {
        return 1.0;
    }
    if failures == 0 {
        return 1.0 - alpha.powf(1.0 / (total as f64));
    }
    let mut lo = (failures as f64) / (total as f64);
    let mut hi = 1.0;
    for _ in 0..60 {
        let mid = f64::midpoint(lo, hi);
        if binom_cdf(failures, total, mid) > alpha {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    hi
}

/// Exact 1-df Pearson chi-square p-value for a two-arm revision cohort.
#[must_use]
pub fn srm_pvalue_two_arm(
    obs_control: u64,
    obs_treatment: u64,
    weight_control_bps: u64,
    weight_treatment_bps: u64,
) -> Option<f64> {
    let total_obs = obs_control.checked_add(obs_treatment)?;
    let total_w = weight_control_bps.checked_add(weight_treatment_bps)?;
    if total_obs == 0 || total_w == 0 || weight_control_bps == 0 || weight_treatment_bps == 0 {
        return None;
    }
    let exp_c = (total_obs as f64) * ((weight_control_bps as f64) / (total_w as f64));
    let exp_t = (total_obs as f64) * ((weight_treatment_bps as f64) / (total_w as f64));
    let dc = (obs_control as f64) - exp_c;
    let dt = (obs_treatment as f64) - exp_t;
    let chi2 = (dc * dc) / exp_c + (dt * dt) / exp_t;
    Some(erfc_approx((chi2 / 2.0).sqrt()))
}

fn round8(v: f64) -> f64 {
    (v * 1e8).round() / 1e8
}

fn finite_float(v: Option<&Value>) -> Option<f64> {
    let v = v?;
    if v.is_boolean() {
        return None;
    }
    let f = v.as_f64()?;
    f.is_finite().then_some(f)
}

fn nonneg_u64(v: Option<&Value>) -> Option<u64> {
    let v = v?;
    if v.is_boolean() {
        return None;
    }
    v.as_u64()
}

fn valid_interval(v: Option<&Value>, positive_only: bool) -> Option<(f64, f64)> {
    let arr = v?.as_array()?;
    if arr.len() != 2 {
        return None;
    }
    let lo = finite_float(arr.first())?;
    let hi = finite_float(arr.get(1))?;
    if lo > hi {
        return None;
    }
    if positive_only && lo <= 0.0 {
        return None;
    }
    Some((lo, hi))
}

fn check_non_inferiority(interval: Option<&Value>, margin: f64) -> &'static str {
    let Some((lo, hi)) = valid_interval(interval, false) else {
        return VERDICT_INCONCLUSIVE;
    };
    if hi < -margin {
        return VERDICT_REDESIGN;
    }
    if lo <= -margin {
        return VERDICT_INCONCLUSIVE;
    }
    VERDICT_PASS
}

fn check_primary_ratio(ratio_ci: Option<&Value>, direction: &str, min_gain: f64) -> &'static str {
    let Some((lo, hi)) = valid_interval(ratio_ci, true) else {
        return VERDICT_INCONCLUSIVE;
    };
    match direction {
        "lower_is_better" => {
            let bound = 1.0 - min_gain;
            if hi <= bound {
                VERDICT_PASS
            } else if lo > 1.0 {
                VERDICT_REDESIGN
            } else if lo > bound {
                VERDICT_NO_GO
            } else {
                VERDICT_INCONCLUSIVE
            }
        }
        "higher_is_better" => {
            let bound = 1.0 + min_gain;
            if lo >= bound {
                VERDICT_PASS
            } else if hi < 1.0 {
                VERDICT_REDESIGN
            } else if hi < bound {
                VERDICT_NO_GO
            } else {
                VERDICT_INCONCLUSIVE
            }
        }
        _ => VERDICT_INCONCLUSIVE,
    }
}

fn evaluate_cell_json(
    cell: &Value,
    primary_direction: &str,
    cfg: DecisionPolicyParams,
) -> (&'static str, Vec<String>) {
    let mut reasons = Vec::new();
    if cell
        .get("safety")
        .and_then(|s| s.get("confirmed_breach"))
        .and_then(Value::as_bool)
        == Some(true)
    {
        return (VERDICT_HALT_SAFETY, vec!["confirmed_safety_breach".to_owned()]);
    }

    let Some(a_ctrl) = nonneg_u64(cell.get("assigned_control")) else {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["invalid_assignment_or_exposure_counts".to_owned()],
        );
    };
    let Some(a_treat) = nonneg_u64(cell.get("assigned_treatment")) else {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["invalid_assignment_or_exposure_counts".to_owned()],
        );
    };
    let Some(e_ctrl) = nonneg_u64(cell.get("exposed_control")) else {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["invalid_assignment_or_exposure_counts".to_owned()],
        );
    };
    let Some(e_treat) = nonneg_u64(cell.get("exposed_treatment")) else {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["invalid_assignment_or_exposure_counts".to_owned()],
        );
    };
    if e_ctrl > a_ctrl || e_treat > a_treat {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["invalid_assignment_or_exposure_counts".to_owned()],
        );
    }
    if e_ctrl == 0 || e_treat == 0 {
        return (VERDICT_INCONCLUSIVE, vec!["zero_exposed_sessions".to_owned()]);
    }

    let cov_c = finite_float(cell.get("coverage_control"));
    let cov_t = finite_float(cell.get("coverage_treatment"));
    let facts_loss = cell
        .get("facts_loss_detected")
        .and_then(Value::as_bool)
        == Some(true);
    if cov_c.is_none_or(|c| c < cfg.min_coverage)
        || cov_t.is_none_or(|c| c < cfg.min_coverage)
        || facts_loss
    {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["incomplete_cell_telemetry_coverage".to_owned()],
        );
    }

    let Some(proxies) = cell.get("success_proxies").and_then(Value::as_object) else {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["missing_success_proxies".to_owned()],
        );
    };
    if proxies.is_empty() {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["missing_success_proxies".to_owned()],
        );
    }
    let mut keys: Vec<&String> = proxies.keys().collect();
    keys.sort();
    let mut proxy_verdicts = Vec::with_capacity(keys.len());
    for name in keys {
        let pdata = &proxies[name];
        if !pdata.is_object() || pdata.get("status").and_then(Value::as_str) == Some("unknown") {
            return (VERDICT_INCONCLUSIVE, vec![format!("unknown_proxy:{name}")]);
        }
        let mut pv = check_non_inferiority(pdata.get("diff_ci"), cfg.non_inferiority_margin);
        let treat_fail = nonneg_u64(pdata.get("treatment_failures"));
        let treat_n = nonneg_u64(pdata.get("treatment_n"));
        if treat_fail == Some(0)
            && let Some(n) = treat_n
            && n > 0
        {
            let upper = clopper_pearson_upper(0, n, 0.05);
            if let Some((lo, hi)) = valid_interval(pdata.get("diff_ci"), false)
                && lo == 0.0
                && hi == 0.0
                && upper > cfg.non_inferiority_margin
            {
                pv = VERDICT_INCONCLUSIVE;
                reasons.push(format!("proxy_rare_event_underpowered:{name}:{upper:.4}"));
            }
        }
        if pv != VERDICT_PASS {
            reasons.push(format!("proxy:{name}:{pv}"));
        }
        proxy_verdicts.push(pv);
    }

    let point_ratio = finite_float(cell.get("primary_point_ratio"));
    let ratio_ci = valid_interval(cell.get("primary_ratio_ci"), true);
    let (Some(point_ratio), Some((r_lo, r_hi))) = (point_ratio, ratio_ci) else {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["invalid_or_inconsistent_primary_ratio_ci".to_owned()],
        );
    };
    if !(r_lo <= point_ratio && point_ratio <= r_hi) {
        return (
            VERDICT_INCONCLUSIVE,
            vec!["invalid_or_inconsistent_primary_ratio_ci".to_owned()],
        );
    }

    let p_verdict = check_primary_ratio(
        cell.get("primary_ratio_ci"),
        primary_direction,
        cfg.min_efficiency_gain,
    );
    if p_verdict != VERDICT_PASS {
        reasons.push(format!("primary:{p_verdict}"));
    }

    if proxy_verdicts.contains(&VERDICT_REDESIGN) || p_verdict == VERDICT_REDESIGN {
        return (VERDICT_REDESIGN, reasons);
    }
    if proxy_verdicts.iter().all(|v| *v == VERDICT_PASS) && p_verdict == VERDICT_PASS {
        return (VERDICT_GO, vec!["all_criteria_met".to_owned()]);
    }
    if proxy_verdicts.contains(&VERDICT_NO_GO) || p_verdict == VERDICT_NO_GO {
        return (VERDICT_NO_GO, reasons);
    }
    (VERDICT_INCONCLUSIVE, reasons)
}

/// Evaluate `decision_rule_insitu_v1` directly on a summary JSON matching the
/// canonical Blitz MCP `spec/vectors/decision/insitu_v1.json` contract.
fn evaluate_srm_cohorts(
    experiment: &Value,
    cfg: DecisionPolicyParams,
) -> Result<(u64, u64, SrmSummary), InsituDecisionOutput> {
    let Some(cohorts) = experiment.get("cohorts").and_then(Value::as_array) else {
        return Err(InsituDecisionOutput {
            decision: VERDICT_DIAGNOSTIC.to_owned(),
            reasons: vec!["missing_revision_cohorts".to_owned()],
            srm: None,
            cell_verdicts: BTreeMap::new(),
        });
    };
    if cohorts.is_empty() {
        return Err(InsituDecisionOutput {
            decision: VERDICT_DIAGNOSTIC.to_owned(),
            reasons: vec!["missing_revision_cohorts".to_owned()],
            srm: None,
            cell_verdicts: BTreeMap::new(),
        });
    }
    let mut total_ctrl = 0u64;
    let mut total_treat = 0u64;
    let mut min_srm_p = 1.0_f64;
    let mut srm_failed_revs = Vec::new();
    let per_cohort_alpha = cfg.srm_alpha / (cohorts.len() as f64);
    for cohort in cohorts {
        let (Some(oc), Some(ot), Some(wc), Some(wt)) = (
            nonneg_u64(cohort.get("observed_control")),
            nonneg_u64(cohort.get("observed_treatment")),
            nonneg_u64(cohort.get("weight_control_bps")),
            nonneg_u64(cohort.get("weight_treatment_bps")),
        ) else {
            return Err(InsituDecisionOutput {
                decision: VERDICT_INCONCLUSIVE.to_owned(),
                reasons: vec!["invalid_cohort_weights_or_counts".to_owned()],
                srm: None,
                cell_verdicts: BTreeMap::new(),
            });
        };
        if wc.saturating_add(wt) != 10_000 {
            return Err(InsituDecisionOutput {
                decision: VERDICT_INCONCLUSIVE.to_owned(),
                reasons: vec!["invalid_cohort_weights_or_counts".to_owned()],
                srm: None,
                cell_verdicts: BTreeMap::new(),
            });
        }
        total_ctrl = total_ctrl.saturating_add(oc);
        total_treat = total_treat.saturating_add(ot);
        if let Some(p) = srm_pvalue_two_arm(oc, ot, wc, wt) {
            min_srm_p = min_srm_p.min(p);
            if p < per_cohort_alpha {
                srm_failed_revs.push(
                    cohort
                        .get("revision")
                        .and_then(Value::as_i64)
                        .unwrap_or(0),
                );
            }
        }
    }
    let srm_summary = SrmSummary {
        min_p_value: round8(min_srm_p),
        threshold: round8(per_cohort_alpha),
        detected: !srm_failed_revs.is_empty(),
        failed_revisions: srm_failed_revs.clone(),
    };
    if !srm_failed_revs.is_empty() {
        return Err(InsituDecisionOutput {
            decision: VERDICT_INCONCLUSIVE.to_owned(),
            reasons: vec![format!("srm_detected:revisions={srm_failed_revs:?}")],
            srm: Some(srm_summary),
            cell_verdicts: BTreeMap::new(),
        });
    }
    Ok((total_ctrl, total_treat, srm_summary))
}

fn collect_diagnostic_reasons(
    experiment: &Value,
    cells: &[Value],
    total_ctrl: u64,
    total_treat: u64,
    cfg: DecisionPolicyParams,
) -> (Vec<String>, BTreeSet<String>, Option<String>) {
    let prereg = experiment.get("preregistration");
    let mut diag_reasons = Vec::new();
    let primary_metric = prereg
        .and_then(|p| p.get("primary_metric"))
        .and_then(Value::as_str);
    let primary_direction = prereg
        .and_then(|p| p.get("primary_direction"))
        .and_then(Value::as_str);
    if primary_metric.is_none_or(str::is_empty) {
        diag_reasons.push("missing_primary_metric".to_owned());
    }
    if !matches!(
        primary_direction,
        Some("lower_is_better" | "higher_is_better")
    ) {
        diag_reasons.push("invalid_primary_direction".to_owned());
    }
    let req_sessions = cfg.min_sessions_per_arm.max(
        prereg
            .and_then(|p| p.get("min_sessions_per_arm"))
            .and_then(Value::as_u64)
            .unwrap_or(cfg.min_sessions_per_arm),
    );
    if total_ctrl < req_sessions || total_treat < req_sessions {
        diag_reasons.push("below_min_sessions_per_arm".to_owned());
    }
    let elapsed_days = finite_float(experiment.get("elapsed_days"));
    let horizon_days = finite_float(prereg.and_then(|p| p.get("horizon_days")));
    let monitoring_mode = prereg
        .and_then(|p| p.get("monitoring_mode"))
        .and_then(Value::as_str)
        .unwrap_or("fixed_horizon");
    if elapsed_days.is_none_or(|d| d < cfg.min_days) {
        diag_reasons.push("below_min_days".to_owned());
    } else if monitoring_mode == "fixed_horizon"
        && horizon_days.is_none_or(|h| elapsed_days.unwrap_or(0.0) < h)
    {
        diag_reasons.push("before_preregistered_horizon".to_owned());
    }
    let cov = finite_float(experiment.get("telemetry_coverage"));
    let exp_loss = experiment
        .get("facts_loss_detected")
        .and_then(Value::as_bool)
        == Some(true);
    if cov.is_none_or(|c| c < cfg.min_coverage) || exp_loss {
        diag_reasons.push("incomplete_telemetry_coverage".to_owned());
    }
    let planned = prereg
        .and_then(|p| p.get("planned_cells"))
        .and_then(Value::as_array);
    let mut planned_set = BTreeSet::new();
    if let Some(planned) = planned
        && !planned.is_empty()
    {
        let mut planned_keys = Vec::with_capacity(planned.len());
        for p in planned {
            let key = format!(
                "{}::{}",
                p.get("provider").and_then(Value::as_str).unwrap_or(""),
                p.get("model").and_then(Value::as_str).unwrap_or("")
            );
            if !planned_set.insert(key.clone()) {
                diag_reasons.push("duplicate_planned_cells".to_owned());
            }
            planned_keys.push(key);
        }
        let mut observed_map = BTreeMap::new();
        for c in cells {
            let k = format!(
                "{}::{}",
                c.get("provider").and_then(Value::as_str).unwrap_or(""),
                c.get("model").and_then(Value::as_str).unwrap_or("")
            );
            if observed_map.insert(k, c).is_some() {
                diag_reasons.push("duplicate_observed_cells".to_owned());
            }
        }
        let req_cell = cfg.min_sessions_per_cell_arm.max(
            prereg
                .and_then(|p| p.get("min_sessions_per_cell_arm"))
                .and_then(Value::as_u64)
                .unwrap_or(cfg.min_sessions_per_cell_arm),
        );
        for pk in &planned_keys {
            match observed_map.get(pk) {
                None => diag_reasons.push(format!("missing_planned_cell:{pk}")),
                Some(cell) => {
                    let ac = nonneg_u64(cell.get("assigned_control")).unwrap_or(0);
                    let at = nonneg_u64(cell.get("assigned_treatment")).unwrap_or(0);
                    if ac < req_cell || at < req_cell {
                        diag_reasons.push(format!("underpowered_cell:{pk}"));
                    }
                }
            }
        }
    } else {
        diag_reasons.push("missing_planned_cells".to_owned());
    }
    (diag_reasons, planned_set, primary_direction.map(str::to_owned))
}

pub fn evaluate_insitu_v1_json(
    experiment: &Value,
    params: Option<DecisionPolicyParams>,
) -> InsituDecisionOutput {
    let cfg = params.unwrap_or_default().clamped();

    // 1. Instantaneous safety breach overrides EVERYTHING.
    if experiment
        .get("safety")
        .and_then(|s| s.get("confirmed_breach"))
        .and_then(Value::as_bool)
        == Some(true)
    {
        return InsituDecisionOutput {
            decision: VERDICT_HALT_SAFETY.to_owned(),
            reasons: vec!["confirmed_safety_breach".to_owned()],
            srm: None,
            cell_verdicts: BTreeMap::new(),
        };
    }
    let cells = experiment
        .get("cells")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    for cell in cells {
        if cell
            .get("safety")
            .and_then(|s| s.get("confirmed_breach"))
            .and_then(Value::as_bool)
            == Some(true)
        {
            let key = format!(
                "{}::{}",
                cell.get("provider").and_then(Value::as_str).unwrap_or("?"),
                cell.get("model").and_then(Value::as_str).unwrap_or("?")
            );
            let mut cv = BTreeMap::new();
            cv.insert(key.clone(), VERDICT_HALT_SAFETY.to_owned());
            return InsituDecisionOutput {
                decision: VERDICT_HALT_SAFETY.to_owned(),
                reasons: vec![format!("{key}:confirmed_safety_breach")],
                srm: None,
                cell_verdicts: cv,
            };
        }
    }

    // 2. Exploratory mode can NEVER promote.
    if experiment.get("mode").and_then(Value::as_str) != Some("preregistered") {
        return InsituDecisionOutput {
            decision: VERDICT_DIAGNOSTIC.to_owned(),
            reasons: vec!["exploratory_only_cannot_promote".to_owned()],
            srm: None,
            cell_verdicts: BTreeMap::new(),
        };
    }

    // 3. Cohort-stratified SRM check across every experiment revision.
    let (total_ctrl, total_treat, srm_summary) = match evaluate_srm_cohorts(experiment, cfg) {
        Ok(ok) => ok,
        Err(early) => return early,
    };

    // 4. Preregistration, horizon, sample-size & telemetry coverage floors.
    let (diag_reasons, planned_set, primary_direction) =
        collect_diagnostic_reasons(experiment, cells, total_ctrl, total_treat, cfg);
    if !diag_reasons.is_empty() {
        return InsituDecisionOutput {
            decision: VERDICT_DIAGNOSTIC.to_owned(),
            reasons: diag_reasons,
            srm: Some(srm_summary),
            cell_verdicts: BTreeMap::new(),
        };
    }

    // 5. Evaluate each planned cell independently.
    let dir = primary_direction.as_deref().unwrap_or("lower_is_better");
    let mut cell_verdicts = BTreeMap::new();
    let mut all_reasons = Vec::new();
    for cell in cells {
        let key = format!(
            "{}::{}",
            cell.get("provider").and_then(Value::as_str).unwrap_or("?"),
            cell.get("model").and_then(Value::as_str).unwrap_or("?")
        );
        if !planned_set.contains(&key) {
            continue;
        }
        let (verdict, reasons) = evaluate_cell_json(cell, dir, cfg);
        cell_verdicts.insert(key.clone(), verdict.to_owned());
        for r in reasons {
            if r != "all_criteria_met" {
                all_reasons.push(format!("{key}:{r}"));
            }
        }
    }

    let values: Vec<&str> = cell_verdicts.values().map(String::as_str).collect();
    let decision = if values.contains(&VERDICT_HALT_SAFETY) {
        VERDICT_HALT_SAFETY
    } else if values.contains(&VERDICT_REDESIGN) {
        VERDICT_REDESIGN
    } else if !values.is_empty() && values.iter().all(|v| *v == VERDICT_GO) {
        all_reasons = vec!["all_planned_cells_go".to_owned()];
        VERDICT_GO
    } else if values.contains(&VERDICT_NO_GO) {
        VERDICT_NO_GO
    } else {
        VERDICT_INCONCLUSIVE
    };

    InsituDecisionOutput {
        decision: decision.to_owned(),
        reasons: all_reasons,
        srm: Some(srm_summary),
        cell_verdicts,
    }
}

// ---------------------------------------------------------------------------
// Deterministic session-cluster bootstrap (ratio-of-means & diff-of-means)
// ---------------------------------------------------------------------------

struct SplitMix64(u64);

impl SplitMix64 {
    fn from_seed(seed: &str) -> Self {
        let digest = Sha256::digest(seed.as_bytes());
        let mut bytes = [0u8; 8];
        bytes.copy_from_slice(&digest[..8]);
        Self(u64::from_le_bytes(bytes))
    }

    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    fn next_index(&mut self, len: usize) -> usize {
        if len <= 1 {
            return 0;
        }
        (self.next_u64() as usize) % len
    }
}

/// Session-level `(numerator, denominator)` pair for ratio-of-means bootstrap.
#[derive(Debug, Clone, Copy)]
pub struct RatioSample {
    pub num: f64,
    pub den: f64,
}

/// Deterministic 2,000-resample session-cluster bootstrap for treatment/control
/// ratio of means `(sum_t num / sum_t den) / (sum_c num / sum_c den)`.
/// Uses conservative floor/ceil percentile bounds (`[floor(0.025*B), ceil(0.975*B)]`).
#[must_use]
pub fn bootstrap_ratio_of_means(
    control: &[RatioSample],
    treatment: &[RatioSample],
    seed: &str,
    resamples: usize,
) -> Option<(f64, [f64; 2])> {
    if control.is_empty() || treatment.is_empty() || resamples == 0 {
        return None;
    }
    let ratio = |xs: &[RatioSample]| -> Option<f64> {
        let num: f64 = xs.iter().map(|s| s.num).sum();
        let den: f64 = xs.iter().map(|s| s.den).sum();
        if den <= 0.0 || !num.is_finite() || !den.is_finite() {
            return None;
        }
        let r = num / den;
        (r > 0.0 && r.is_finite()).then_some(r)
    };
    let base_c = ratio(control)?;
    let base_t = ratio(treatment)?;
    let point = base_t / base_c;
    if !point.is_finite() || point <= 0.0 {
        return None;
    }

    let mut rng = SplitMix64::from_seed(seed);
    let mut draws = Vec::with_capacity(resamples);
    for _ in 0..resamples {
        let mut c_num = 0.0;
        let mut c_den = 0.0;
        for _ in 0..control.len() {
            let s = control[rng.next_index(control.len())];
            c_num += s.num;
            c_den += s.den;
        }
        let mut t_num = 0.0;
        let mut t_den = 0.0;
        for _ in 0..treatment.len() {
            let s = treatment[rng.next_index(treatment.len())];
            t_num += s.num;
            t_den += s.den;
        }
        if c_den > 0.0 && t_den > 0.0 && c_num > 0.0 && t_num > 0.0 {
            let r = (t_num / t_den) / (c_num / c_den);
            if r.is_finite() && r > 0.0 {
                draws.push(r);
            }
        }
    }
    if draws.len() < (resamples / 2).max(1) {
        return None;
    }
    draws.sort_by(f64::total_cmp);
    let lo_idx = ((draws.len() as f64) * 0.025).floor() as usize;
    let hi_idx = (((draws.len() as f64) * 0.975).ceil() as usize).min(draws.len() - 1);
    let lo = draws[lo_idx].min(point);
    let hi = draws[hi_idx].max(point);
    Some((point, [lo, hi]))
}

/// Deterministic 2,000-resample session-cluster bootstrap for difference of equal-weight
/// session means (`mean(treatment) - mean(control)`).
#[must_use]
pub fn bootstrap_mean_diff(
    control: &[f64],
    treatment: &[f64],
    seed: &str,
    resamples: usize,
) -> Option<(f64, [f64; 2])> {
    if control.is_empty() || treatment.is_empty() || resamples == 0 {
        return None;
    }
    let mean = |xs: &[f64]| -> f64 { xs.iter().sum::<f64>() / (xs.len() as f64) };
    let point = mean(treatment) - mean(control);
    if !point.is_finite() {
        return None;
    }
    let mut rng = SplitMix64::from_seed(seed);
    let mut draws = Vec::with_capacity(resamples);
    for _ in 0..resamples {
        let mut c_sum = 0.0;
        for _ in 0..control.len() {
            c_sum += control[rng.next_index(control.len())];
        }
        let mut t_sum = 0.0;
        for _ in 0..treatment.len() {
            t_sum += treatment[rng.next_index(treatment.len())];
        }
        let diff = (t_sum / (treatment.len() as f64)) - (c_sum / (control.len() as f64));
        if diff.is_finite() {
            draws.push(diff);
        }
    }
    draws.sort_by(f64::total_cmp);
    let lo_idx = ((draws.len() as f64) * 0.025).floor() as usize;
    let hi_idx = (((draws.len() as f64) * 0.975).ceil() as usize).min(draws.len() - 1);
    let lo = draws[lo_idx].min(point);
    let hi = draws[hi_idx].max(point);
    Some((point, [lo, hi]))
}

// ---------------------------------------------------------------------------
// Rolling operational guardrail tripwire evaluation
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ArmWindowStats {
    pub distinct_sessions: u32,
    pub total_calls: u32,
    pub error_calls: u32,
    pub discovery_calls: u32,
    pub discovery_failures: u32,
    pub p95_latency_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GuardrailEvaluation {
    pub powered: bool,
    pub tripped: bool,
    pub reasons: Vec<String>,
    pub summary: Value,
}

/// Evaluate one rolling operational window against `GuardrailsSpec`.
/// Non-safety operational regressions pause new enrollment only when BOTH arms
/// meet `min_distinct_sessions_per_arm` and `min_calls_per_arm` and breaches
/// persist across `persistence_windows`.
#[must_use]
pub fn evaluate_operational_guardrail_window(
    control: &ArmWindowStats,
    treatment: &ArmWindowStats,
    spec: &GuardrailsSpec,
) -> GuardrailEvaluation {
    let powered = control.distinct_sessions >= spec.min_distinct_sessions_per_arm
        && treatment.distinct_sessions >= spec.min_distinct_sessions_per_arm
        && control.total_calls >= spec.min_calls_per_arm
        && treatment.total_calls >= spec.min_calls_per_arm;

    let ctrl_err_rate = if control.total_calls > 0 {
        f64::from(control.error_calls) / f64::from(control.total_calls)
    } else {
        0.0
    };
    let treat_err_rate = if treatment.total_calls > 0 {
        f64::from(treatment.error_calls) / f64::from(treatment.total_calls)
    } else {
        0.0
    };
    let err_delta_pp = (treat_err_rate - ctrl_err_rate) * 100.0;
    let treat_disc_fail_rate = if treatment.discovery_calls > 0 {
        f64::from(treatment.discovery_failures) / f64::from(treatment.discovery_calls)
    } else {
        0.0
    };
    let latency_threshold_ms = ((control.p95_latency_ms as f64) * spec.max_p95_latency_ratio)
        .max((control.p95_latency_ms.saturating_add(spec.min_p95_latency_abs_delta_ms)) as f64);

    let mut reasons = Vec::new();
    if powered {
        if treatment.discovery_calls > 0 && treat_disc_fail_rate > spec.max_discovery_failure_rate {
            reasons.push(format!(
                "discovery_failure_rate_exceeded:{treat_disc_fail_rate:.4}>{:.4}",
                spec.max_discovery_failure_rate
            ));
        }
        if err_delta_pp > spec.max_error_rate_delta_pp {
            reasons.push(format!(
                "error_rate_delta_exceeded:{err_delta_pp:.2}pp>{:.2}pp",
                spec.max_error_rate_delta_pp
            ));
        }
        if (treatment.p95_latency_ms as f64) > latency_threshold_ms {
            reasons.push(format!(
                "p95_latency_exceeded:{}ms>{:.0}ms",
                treatment.p95_latency_ms, latency_threshold_ms
            ));
        }
    }

    GuardrailEvaluation {
        powered,
        tripped: !reasons.is_empty(),
        reasons,
        summary: json!({
            "powered": powered,
            "control_error_rate": round8(ctrl_err_rate),
            "treatment_error_rate": round8(treat_err_rate),
            "error_rate_delta_pp": round8(err_delta_pp),
            "treatment_discovery_failure_rate": round8(treat_disc_fail_rate),
            "control_p95_latency_ms": control.p95_latency_ms,
            "treatment_p95_latency_ms": treatment.p95_latency_ms,
            "latency_threshold_ms": latency_threshold_ms.round() as u64,
        }),
    }
}

/// Compute percentile (0.0..=1.0) on a mutable slice of durations.
#[must_use]
pub fn percentile_u64(values: &mut [u64], q: f64) -> u64 {
    if values.is_empty() {
        return 0;
    }
    values.sort_unstable();
    let idx = (((values.len() - 1) as f64) * q.clamp(0.0, 1.0)).ceil() as usize;
    values[idx.min(values.len() - 1)]
}
