use super::model::*;
use serde::Serialize;
use signal_codes::{Disposition, SignalCode};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy)]
pub(super) struct Policy {
    pub owner: &'static str,
    pub disposition: Disposition,
    /// Maximum failure observations in a complete 24 h window.
    pub budget: Option<f64>,
    pub locked_by: &'static [&'static str],
}
pub(super) fn policy(code: &str) -> Policy {
    let definition = SignalCode::parse(code)
        .unwrap_or(SignalCode::SignalsUnknownCode)
        .definition();
    Policy {
        owner: definition.owner,
        disposition: definition.disposition,
        budget: definition.budget,
        locked_by: definition.locked_by,
    }
}

fn bad(p: Policy, failures: u64) -> bool {
    match p.disposition {
        Disposition::Fix => failures > 0,
        Disposition::Budget => p.budget.is_some_and(|budget| failures as f64 > budget),
        _ => false,
    }
}

fn actionable(row: &Row, p: Policy, failures: u64) -> bool {
    row.submitted_code.is_some() || p.owner == "unassigned" || bad(p, failures)
}

fn traffic_code(code: &str, path: &str) -> Option<(&'static str, String)> {
    match SignalCode::parse(code)? {
        SignalCode::NetworkHttpFailed => {
            Some((SignalCode::NetworkHttpCompleted.as_str(), path.into()))
        }
        SignalCode::SignalsActionFailed => {
            Some((SignalCode::SignalsActionCompleted.as_str(), path.into()))
        }
        SignalCode::NetworkAnomalyWsError
        | SignalCode::NetworkAnomalyWsConnectTimeout
        | SignalCode::NetworkAnomalyWsBootstrapTimeout => {
            Some((SignalCode::NetworkWsLifecycle.as_str(), "ready".into()))
        }
        // No guess from generic service traffic for other paths. A future
        // regression lock can introduce an explicit measured traffic witness.
        _ => None,
    }
}

fn verified_traffic(
    day: &Day,
    triage: &Triage,
    path: &PathEvidence,
    fixed: &str,
    builds: &Builds,
) -> bool {
    let Some((traffic, route)) = traffic_code(&triage.code, &path.path) else {
        return false;
    };
    day.source_complete(&path.source)
        && day.rows.iter().any(|row| {
            row.source == path.source
                && row.owner == triage.owner
                && row.code == traffic
                && row.path == route
                && row.count > 0
                && builds.at_least(row.build.as_deref(), fixed)
        })
}

fn failures_at_or_unknown(day: &Day, key: &str, fixed: &str, builds: &Builds) -> u64 {
    day.rows
        .iter()
        .filter(|row| row.key() == key)
        // An unidentified build is not evidence of absence; ignore only a
        // positively witnessed older build.
        .filter(|row| {
            row.build
                .as_ref()
                .is_none_or(|candidate| !builds.older(candidate, fixed))
        })
        .map(|row| row.failures)
        .sum()
}

pub(super) fn confirm(
    days: &[Day],
    triage: &Triage,
    key: &str,
    fixed: &str,
    deployed_at: i64,
    builds: &Builds,
    p: Policy,
) -> bool {
    if !triage.paths_complete || triage.paths.is_empty() || days.len() < 7 {
        return false;
    }
    let window = &days[days.len() - 7..];
    window[0].day * DAY_MS >= deployed_at
        && window.windows(2).all(|pair| pair[0].day + 1 == pair[1].day)
        && window.iter().all(|day| {
            !bad(p, failures_at_or_unknown(day, key, fixed, builds))
                && triage
                    .paths
                    .iter()
                    .all(|path| verified_traffic(day, triage, path, fixed, builds))
        })
}

fn observed_recurrence(day: &Day, key: &str, fixed: &str, builds: &Builds, p: Policy) -> bool {
    let failures = day
        .rows
        .iter()
        .filter(|row| row.key() == key && builds.at_least(row.build.as_deref(), fixed))
        .map(|row| row.failures)
        .sum();
    bad(p, failures)
}

fn capture_paths<'a>(triage: &mut Triage, rows: impl Iterator<Item = &'a Row>) {
    let paths: BTreeSet<_> = triage
        .paths
        .iter()
        .cloned()
        .chain(rows.filter(|row| row.failures > 0).map(|row| PathEvidence {
            source: row.source.clone(),
            path: row.path.clone(),
        }))
        .collect();
    triage.paths_complete &= paths.len() <= 128;
    triage.paths = paths.into_iter().take(128).collect();
}

fn compare_acknowledgement(triage: &mut Triage, day: &Day, key: &str, p: Policy) {
    if !day.complete() {
        return;
    }
    let rows = || day.rows.iter().filter(|row| row.key() == key);
    let count = rows()
        .map(|row| {
            if row.submitted_code.is_some() || p.owner == "unassigned" {
                row.count
            } else {
                row.failures
            }
        })
        .sum();
    let Some(current) = AcknowledgementEvidence::from_day(day, count) else {
        return;
    };
    // A legacy/incomplete acknowledgement or a changed source inventory
    // has no comparable rate. Establish a new baseline, not a false reopen.
    if triage
        .acknowledgement
        .as_ref()
        .is_some_and(|prior| prior.sources == current.sources && prior.count != current.count)
    {
        triage.status = Status::Open;
        triage.last_count = count;
        capture_paths(triage, rows());
        triage.acknowledgement = None;
    } else {
        triage.acknowledgement = Some(current);
    }
}

pub(super) fn apply_day(ledger: &mut Ledger, mut day: Day) {
    let number = day.day;
    if ledger.days.last().is_some_and(|last| last.day >= number) {
        return;
    }
    let mut groups: BTreeMap<String, Vec<&Row>> = BTreeMap::new();
    for row in &day.rows {
        groups.entry(row.key()).or_default().push(row);
    }
    let mut triage_overflow = false;
    for (key, rows) in groups {
        let row = rows[0];
        let p = policy(&row.code);
        let failures: u64 = rows.iter().map(|row| row.failures).sum();
        let count = if row.submitted_code.is_some() || p.owner == "unassigned" {
            rows.iter().map(|r| r.count).sum()
        } else {
            failures
        };
        if !actionable(row, p, failures) && !ledger.triage.contains_key(&key) {
            continue;
        }
        if ledger.triage.len() >= MAX_TRIAGE && !ledger.triage.contains_key(&key) {
            triage_overflow = true;
            continue;
        }
        let triage = ledger
            .triage
            .entry(key)
            .or_insert_with(|| Triage::new(row, number));
        if matches!(triage.status, Status::Open) && actionable(row, p, failures) {
            capture_paths(triage, rows.iter().copied());
        }
        triage.last_count = count;
        triage.last_seen_day = number;
    }
    if triage_overflow {
        day.coverage
            .push(Coverage::unavailable("triage_state", "triage_capacity"));
    }
    ledger.days.push(day);
    let cutoff = number - RETENTION + 1;
    ledger.days.retain(|day| day.day >= cutoff);
    let latest = ledger.days.last().expect("inserted day");
    for (key, triage) in &mut ledger.triage {
        let p = policy(&triage.code);
        match &triage.status {
            Status::FixedPendingConfirm {
                fixed_at_build,
                deployed_at,
                locked_by,
            } if confirm(
                &ledger.days,
                triage,
                key,
                fixed_at_build,
                *deployed_at,
                &ledger.builds,
                p,
            ) =>
            {
                triage.status = Status::Closed {
                    fixed_at_build: fixed_at_build.clone(),
                    deployed_at: *deployed_at,
                    locked_by: locked_by.clone(),
                };
            }
            Status::Closed { fixed_at_build, .. }
                if observed_recurrence(latest, key, fixed_at_build, &ledger.builds, p) =>
            {
                let fixed = fixed_at_build.clone();
                capture_paths(
                    triage,
                    latest.rows.iter().filter(|row| {
                        row.key() == *key && ledger.builds.at_least(row.build.as_deref(), &fixed)
                    }),
                );
                triage.status = Status::Open;
                triage.reopened = true;
            }
            Status::Acknowledged { .. } => compare_acknowledgement(triage, latest, key, p),
            _ => {}
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub(super) struct Finding {
    pub key: String,
    pub code: String,
    pub submitted_code: Option<String>,
    pub assigned_to: &'static str,
    pub count: u64,
    pub failures: u64,
    pub previous_7d: Option<u64>,
    pub flags: Vec<&'static str>,
    pub triage: Option<Status>,
}

pub(super) fn findings(
    ledger: &Ledger,
    day: &Day,
    owner: Option<&str>,
    get_policy: impl Fn(&str) -> Policy,
) -> Vec<Finding> {
    let previous: Vec<_> = ledger
        .days
        .iter()
        .filter(|past| past.day >= day.day - 7 && past.day < day.day)
        .collect();
    let baseline_complete = previous.len() == 7
        && previous
            .windows(2)
            .all(|pair| pair[0].day + 1 == pair[1].day)
        && previous.iter().all(|past| past.comparable_to(day));
    let mut baseline = BTreeMap::<String, u64>::new();
    for row in previous
        .iter()
        .flat_map(|past| past.rows.iter())
        .filter(|row| row.visible(owner))
    {
        *baseline.entry(row.key()).or_default() += row.count;
    }
    let mut current = BTreeMap::<String, (&Row, u64, u64)>::new();
    for row in day.rows.iter().filter(|row| row.visible(owner)) {
        let (_, count, failures) = current.entry(row.key()).or_insert((row, 0, 0));
        *count += row.count;
        *failures += row.failures;
    }
    let mut out = Vec::new();
    for (key, (row, count, failures)) in current {
        let p = get_policy(&row.code);
        let status = ledger.triage.get(&key);
        if status.is_some_and(|t| matches!(t.status, Status::Acknowledged { .. })) {
            continue;
        }
        let mut flags = Vec::new();
        if row.submitted_code.is_some() {
            flags.push("unknown_code");
        }
        let old = baseline.get(&key).copied().unwrap_or(0);
        if old == 0 {
            flags.push(if baseline_complete {
                "new_code"
            } else {
                "new_in_retained_evidence"
            });
        }
        if p.owner == "unassigned" {
            flags.push("unassigned");
        }
        if bad(p, failures) {
            match p.disposition {
                Disposition::Budget => flags.push("over_budget"),
                Disposition::Fix if status.is_none_or(|t| matches!(t.status, Status::Open)) => {
                    flags.push("open_fix")
                }
                _ => {}
            }
        }
        if status.is_some_and(|t| t.reopened) {
            flags.push("reopened");
        }
        if !flags.is_empty() {
            out.push(Finding {
                key,
                code: row.code.clone(),
                submitted_code: row.submitted_code.clone(),
                assigned_to: p.owner,
                count,
                failures,
                previous_7d: baseline_complete.then_some(old),
                flags,
                triage: status.map(|t| t.status.clone()),
            });
        }
    }
    // A pending regression confirmation stays visible even when it has zero
    // observations. Missing and evicted windows are not successful checks.
    for (key, t) in &ledger.triage {
        if t.visible(owner)
            && matches!(t.status, Status::FixedPendingConfirm { .. } | Status::Open)
            && !out.iter().any(|f| &f.key == key)
        {
            out.push(Finding {
                key: key.clone(),
                code: t.code.clone(),
                submitted_code: t.submitted_code.clone(),
                assigned_to: get_policy(&t.code).owner,
                count: 0,
                failures: 0,
                previous_7d: baseline_complete.then_some(baseline.get(key).copied().unwrap_or(0)),
                flags: if matches!(t.status, Status::FixedPendingConfirm { .. }) {
                    vec!["fixed_pending_confirm"]
                } else {
                    vec!["open"]
                },
                triage: Some(t.status.clone()),
            });
        }
    }
    out.sort_by(|a, b| b.failures.cmp(&a.failures).then_with(|| a.key.cmp(&b.key)));
    out
}

pub(super) fn update(
    ledger: &mut Ledger,
    key: &str,
    owner: Option<&str>,
    action: &str,
    fixed: Option<&str>,
    declared_deployment: Option<i64>,
) -> anyhow::Result<()> {
    let t = ledger
        .triage
        .get_mut(key)
        .filter(|t| t.visible(owner))
        .ok_or_else(|| anyhow::anyhow!("triage entry not found"))?;
    match action {
        "acknowledge" => {
            t.status = Status::Acknowledged {
                count: t.last_count,
            };
            t.reopened = false;
            t.acknowledgement = ledger
                .days
                .iter()
                .find(|day| day.day == t.last_seen_day)
                .and_then(|day| AcknowledgementEvidence::from_day(day, t.last_count));
        }
        "fixed_pending_confirm" => {
            let p = policy(&t.code);
            anyhow::ensure!(
                !p.locked_by.is_empty(),
                "a registered regression test lock is required"
            );
            let build = fixed.ok_or_else(|| anyhow::anyhow!("fixed_at_build is required"))?;
            anyhow::ensure!(
                !build.is_empty()
                    && build.len() <= 128
                    && build
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || b"._:-".contains(&byte)),
                "invalid fixed build identity"
            );
            let witnessed = ledger.builds.witnessed.get(build).copied();
            let has_remote_source = t
                .paths
                .iter()
                .any(|path| !matches!(path.source.as_str(), "ui" | "controller"));
            if has_remote_source || witnessed.is_none() {
                anyhow::ensure!(
                    declared_deployment.is_some(),
                    "unwitnessed source requires the deployment timestamp"
                );
            }
            if let Some(at) = declared_deployment {
                anyhow::ensure!(
                    at >= 0 && at <= chrono::Utc::now().timestamp_millis(),
                    "invalid deployment timestamp"
                );
            }
            // A declaration may establish a pending fix, never build ordering
            // or confirmation authority. Waiting starts no earlier than the
            // actual witnessed local deployment where we have one.
            let deployed_at = witnessed
                .into_iter()
                .chain(declared_deployment)
                .max()
                .ok_or_else(|| anyhow::anyhow!("deployment evidence required"))?;
            anyhow::ensure!(
                t.paths.iter().all(|path| match path.source.as_str() {
                    "ui" => ledger.builds.current_web.as_deref() == Some(build),
                    "controller" => ledger.builds.current_controller.as_deref() == Some(build),
                    // Legacy sources lack a build witness. They remain pending
                    // until real path and build evidence is available.
                    _ => true,
                }),
                "fixed build does not match current local sources"
            );
            t.status = Status::FixedPendingConfirm {
                fixed_at_build: build.into(),
                deployed_at,
                locked_by: p.locked_by.iter().map(|value| (*value).into()).collect(),
            };
            t.reopened = false;
        }
        _ => anyhow::bail!("unknown triage action"),
    }
    Ok(())
}
