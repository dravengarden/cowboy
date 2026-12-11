use super::model::{Builds, Coverage, DAY_MS, Day, MAX_ROWS, Notice, Row};
use crate::server::AppState;
use cowboy::logs::{Backend, Entry, Metrics, Operation, Page, Query, Source};
use signal_codes::{SignalCode, bounded_submitted_code};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read as _;
use std::path::Path;

fn query(day: i64, service: Option<&str>) -> Query {
    Query {
        id: None,
        from_ms: day * DAY_MS,
        to_ms: (day + 1) * DAY_MS,
        session: None,
        machine: None,
        environment: None,
        trace_id: None,
        event: None,
        service: service.map(str::to_owned),
        signal: Some("logs".into()),
        min_severity: 0,
        contains: None,
        limit: 512,
        after: None,
        include_protobuf: false,
    }
}

fn normalize_code(raw: &str, submitted: Option<&str>) -> (String, Option<String>) {
    let registered = SignalCode::parse(raw);
    let code = registered.unwrap_or(SignalCode::SignalsUnknownCode);
    let unknown = (code == SignalCode::SignalsUnknownCode)
        .then(|| bounded_submitted_code(submitted.unwrap_or(raw)));
    (code.as_str().into(), unknown)
}

fn bounded_label(value: &str) -> Option<String> {
    (!value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b)))
    .then(|| value.to_owned())
}

fn source_issue(issues: &[String], truncated: bool, overflow: bool) -> Vec<String> {
    let mut out = Vec::new();
    if truncated {
        out.push("source_scan_incomplete".into());
    }
    if !issues.is_empty() {
        out.push("source_reported_incomplete".into());
    }
    if overflow {
        out.push("source_group_limit".into());
    }
    out
}

fn window_issues(oldest: Option<i64>, newest: Option<i64>, day: i64, issues: &mut Vec<String>) {
    if oldest.is_none_or(|old| old > day * DAY_MS) {
        issues.push("retained_window_unproven".into());
    }
    if newest.is_none_or(|newest| newest < (day + 1) * DAY_MS) {
        issues.push("settled_window_unproven".into());
    }
}

async fn metrics(
    source: &Source,
    day: i64,
    service: Option<&str>,
) -> anyhow::Result<(Vec<Row>, Coverage)> {
    let result = source
        .execute(Operation::Metrics {
            query: query(day, service),
        })
        .await?;
    let data: Metrics = serde_json::from_value(result)?;
    anyhow::ensure!(
        data.schema == "cowboy.logs.metrics/v1"
            && data.from_ms == day * DAY_MS
            && data.to_ms == (day + 1) * DAY_MS,
        "unexpected metrics window"
    );
    let overflow = data.groups.contains_key("__other_groups__");
    let mut issues = source_issue(&data.coverage.issues, data.coverage.truncated, overflow);
    window_issues(
        data.coverage.oldest_observed_ms,
        data.coverage.newest_observed_ms,
        day,
        &mut issues,
    );
    let mut rows = Vec::new();
    for (group, series) in data.groups {
        let mut parts = group.splitn(3, '/');
        let (Some(service), Some("logs"), Some(event)) = (parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        // Browser OTLP is not a global diagnostic. The local scoped reader
        // handles it separately; never disclose another owner's counts.
        if matches!(service, "cowboy-web" | "cowboy-client-aggregate") {
            continue;
        }
        let (code, submitted_code) = normalize_code(event, None);
        rows.push(Row {
            source: source.name.clone(),
            owner: None,
            code,
            submitted_code,
            build: None,
            path: String::new(),
            count: series.count,
            failures: series.warnings.saturating_add(series.errors),
            lost: 0,
        });
    }
    let traffic = rows.iter().map(|r| r.count).sum();
    Ok((
        rows,
        Coverage {
            source: source.name.clone(),
            complete: issues.is_empty(),
            traffic,
            issues,
        },
    ))
}

fn executable_build(path: &str) -> Option<String> {
    // Only the immutable Nix output name is a build label. A writable checkout
    // or a path captured from a remote host is not deployment authority.
    let value = path.strip_prefix("/nix/store/")?.split('/').next()?;
    bounded_label(value)
}

fn entry_row(entry: Entry, source: &str, ui: bool) -> Option<Row> {
    let owner = if ui {
        let owner = entry.attributes.get("cowboy.owner")?.as_str()?;
        if owner.len() != 64 || !owner.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        Some(owner[..16].to_owned())
    } else {
        None
    };
    let (code, submitted_code) = normalize_code(
        &entry.event,
        entry
            .attributes
            .get("cowboy.signal.submitted_code")
            .and_then(serde_json::Value::as_str),
    );
    let build = if ui {
        None
    } else {
        entry
            .attributes
            .get("process.executable.path")
            .and_then(serde_json::Value::as_str)
            .and_then(executable_build)
    };
    let path = entry
        .attributes
        .get("cowboy.phase")
        .and_then(serde_json::Value::as_str)
        .and_then(bounded_label)
        .unwrap_or_default();
    Some(Row {
        source: source.into(),
        owner,
        code,
        submitted_code,
        build,
        path,
        count: 1,
        failures: u64::from(entry.severity >= 13),
        lost: 0,
    })
}

/// Bounded provenance read using the same cursor protocol. A partial scan
/// cannot replace complete aggregate counts or prove an absence.
async fn local_provenance(
    source: &Source,
    day: i64,
    service: &str,
    ui: bool,
) -> anyhow::Result<(Vec<Row>, Coverage)> {
    let name = if ui { "ui-otlp" } else { "controller" };
    let mut query = query(day, Some(service));
    let mut groups = BTreeMap::<_, Row>::new();
    let mut complete = false;
    let mut issues = Vec::new();
    for _ in 0..8 {
        let data: Page = serde_json::from_value(
            source
                .execute(Operation::Query {
                    query: query.clone(),
                })
                .await?,
        )?;
        anyhow::ensure!(data.schema == "cowboy.logs.page/v1", "invalid source page");
        if !data.coverage.issues.is_empty() {
            issues.push("source_reported_incomplete".into());
        }
        window_issues(
            data.coverage.oldest_observed_ms,
            data.coverage.newest_observed_ms,
            day,
            &mut issues,
        );
        let had_cursor = data.next_cursor.is_some();
        for entry in data.items {
            let Some(row) = entry_row(entry, name, ui) else {
                issues.push("source_owner_missing".into());
                continue;
            };
            let key = (row.key(), row.build.clone(), row.path.clone());
            if groups.len() >= MAX_ROWS && !groups.contains_key(&key) {
                issues.push("source_group_limit".into());
                break;
            }
            let existing = groups.entry(key).or_insert_with(|| Row {
                count: 0,
                failures: 0,
                ..row.clone()
            });
            existing.count += row.count;
            existing.failures += row.failures;
        }
        query.after = data.next_cursor;
        if !had_cursor {
            complete = !data.coverage.truncated;
            break;
        }
    }
    if !complete {
        issues.push("source_scan_incomplete".into());
    }
    issues.sort();
    issues.dedup();
    let rows: Vec<_> = groups.into_values().collect();
    let traffic = rows.iter().map(|r| r.count).sum();
    Ok((
        rows,
        Coverage {
            source: name.into(),
            complete: complete && issues.is_empty(),
            traffic,
            issues,
        },
    ))
}

fn append(day: &mut Day, result: anyhow::Result<(Vec<Row>, Coverage)>, source: &str) {
    match result {
        Ok((rows, mut coverage)) => {
            let remaining = MAX_ROWS.saturating_sub(day.rows.len());
            if rows.len() > remaining {
                coverage.complete = false;
                coverage.issues.push("daily_group_limit".into());
            }
            day.rows.extend(rows.into_iter().take(remaining));
            day.coverage.push(coverage);
        }
        Err(error) => {
            super::report_api_failure("source", &error);
            day.coverage
                .push(Coverage::unavailable(source, "source_unavailable"));
        }
    }
}

pub(super) async fn collect(state: &AppState, day: i64, settled_at_ms: i64) -> Day {
    let mut out = Day {
        day,
        rows: Vec::new(),
        coverage: Vec::new(),
        notice: Notice::Unread,
        settled_at_ms: Some(settled_at_ms),
        expected_sources: vec!["controller".into(), "ui-otlp".into(), "ui".into()],
    };
    if let Some(dir) = state.logs_dir.as_ref() {
        let source = Source {
            name: "controller".into(),
            directory: dir.clone(),
            backend: Backend::Sqlite,
            ssh: None,
            ssh_config: None,
            sudo_user: None,
            command: "cowboy".into(),
        };
        let provenance = local_provenance(&source, day, "cowboy-controller", false).await;
        match provenance {
            Ok((rows, coverage)) if coverage.complete => {
                append(&mut out, Ok((rows, coverage)), "controller")
            }
            incomplete => {
                let mut issues = match incomplete {
                    Ok((_, coverage)) => coverage.issues,
                    Err(error) => {
                        super::report_api_failure("provenance", &error);
                        vec!["provenance_unavailable".into()]
                    }
                };
                issues.push("provenance_incomplete".into());
                let aggregate = metrics(&source, day, Some("cowboy-controller")).await.map(
                    |(rows, mut coverage)| {
                        coverage.complete = false;
                        coverage.issues.extend(issues);
                        coverage.issues.sort();
                        coverage.issues.dedup();
                        (rows, coverage)
                    },
                );
                append(&mut out, aggregate, "controller");
            }
        }
        append(
            &mut out,
            local_provenance(&source, day, "cowboy-web", true).await,
            "ui-otlp",
        );
    } else {
        out.coverage
            .push(Coverage::unavailable("controller", "disabled"));
        out.coverage
            .push(Coverage::unavailable("ui-otlp", "disabled"));
    }
    if let Some(dir) = state.ui_logs.dir().map(Path::to_path_buf) {
        let report = tokio::task::spawn_blocking(move || {
            cowboy::ui_logs::read_daily_signals(&dir, day * DAY_MS, (day + 1) * DAY_MS)
        })
        .await;
        let result = report
            .map_err(anyhow::Error::from)
            .and_then(|result| result)
            .map(|result| {
                let rows: Vec<_> = result
                    .counts
                    .into_iter()
                    .map(|(key, count)| Row {
                        source: "ui".into(),
                        owner: Some(key.owner),
                        code: key.code,
                        submitted_code: key.submitted_code,
                        build: Some(key.build),
                        path: key.path,
                        count: count.count,
                        failures: count.failures,
                        lost: count.lost,
                    })
                    .collect();
                let traffic = rows.iter().map(|r| r.count).sum();
                let coverage = Coverage {
                    source: "ui".into(),
                    complete: result.complete,
                    traffic,
                    issues: result.issues,
                };
                (rows, coverage)
            });
        append(&mut out, result, "ui");
        let health = state.ui_logs.health();
        if (health.write_failures() > 0
            || health.dropped_batches() > 0
            || health.maintenance_failures() > 0
            || health.eviction_observation_failures() > 0
            || health.evicted_segments() > 0)
            && let Some(coverage) = out.coverage.last_mut()
        {
            coverage.complete = false;
            coverage.issues.push("ui_writer_reported_loss".into());
        }
        if let Some(coverage) = out.coverage.last_mut() {
            if health
                .started_at_ms()
                .is_none_or(|started| started > day * DAY_MS)
            {
                coverage.complete = false;
                coverage.issues.push("ui_writer_lifetime_unproven".into());
            }
            if health.pending_bytes() > 0 {
                coverage.complete = false;
                coverage.issues.push("ui_writer_unsettled".into());
            }
        }
    } else {
        out.coverage.push(Coverage::unavailable("ui", "disabled"));
    }

    collect_machines(state, &mut out).await;
    out
}

async fn collect_machines(state: &AppState, day: &mut Day) {
    let path = state
        .service_config
        .get(&crate::config::schema::SIGNAL_SOURCE_CATALOG);
    let catalog = if path.is_empty() {
        Ok(Vec::new())
    } else {
        tokio::task::spawn_blocking(move || cowboy::logs::load_sources(Path::new(&path)))
            .await
            .map_err(anyhow::Error::from)
            .and_then(|value| value)
    };
    let sources = catalog
        .as_ref()
        .map(|sources| sources.as_slice())
        .unwrap_or_default();
    let connected: BTreeSet<_> = state
        .machine_control
        .connected_machine_ids()
        .into_iter()
        .collect();
    let mut ids = connected.clone();
    match state.store.as_ref() {
        Some(store) => match store.list_machines().await {
            Ok(machines) => ids.extend(
                machines
                    .into_iter()
                    .filter(|machine| !machine.revoked)
                    .map(|machine| machine.id),
            ),
            Err(error) => {
                super::report_api_failure("machine_inventory", &error);
                day.expected_sources.push("machines".into());
                day.coverage.push(Coverage::unavailable(
                    "machines",
                    "machine_inventory_unavailable",
                ));
            }
        },
        None => {
            day.expected_sources.push("machines".into());
            day.coverage.push(Coverage::unavailable(
                "machines",
                "machine_inventory_unavailable",
            ));
        }
    }
    for id in ids.iter().take(16) {
        let name = format!("machine:{id}");
        day.expected_sources.push(name.clone());
        if !connected.contains(id) {
            day.coverage
                .push(Coverage::unavailable(&name, "source_offline"));
            continue;
        }
        let Some(source) = sources.iter().find(|source| source.name == *id) else {
            day.coverage.push(Coverage::unavailable(
                &name,
                if catalog.is_err() {
                    "catalog_unavailable"
                } else {
                    "source_not_configured"
                },
            ));
            continue;
        };
        let mut source = source.clone();
        source.name = name.clone();
        append(day, metrics(&source, day.day, None).await, &name);
    }
    if ids.len() > 16 {
        if !day
            .expected_sources
            .iter()
            .any(|source| source == "machines")
        {
            day.expected_sources.push("machines".into());
        }
        day.coverage
            .push(Coverage::unavailable("machines", "source_limit"));
    }
}

/// Witness only actual deployed artifacts. The web label is the module asset
/// basename already emitted by the UI spool, not a client-supplied timestamp.
pub(super) fn observe_builds(state: &AppState, builds: &mut Builds, at: i64) -> anyhow::Result<()> {
    if let Some(build) = std::env::current_exe()?.to_str().and_then(executable_build) {
        builds.observe("controller", build, at, None);
    }
    let Some(root) = state.web_roots.observe() else {
        return Ok(());
    };
    let mut html = String::new();
    std::fs::File::open(root.join("index.html"))?
        .take(128 * 1024)
        .read_to_string(&mut html)?;
    // The Web artifact stamps its real source commit epoch in the immutable
    // worker. A rollback to an unseen older asset must not be ranked newer
    // merely because the Service observed it later.
    let mut worker = String::new();
    std::fs::File::open(root.join("sw.js"))?
        .take(128 * 1024)
        .read_to_string(&mut worker)?;
    let source_order = worker.lines().find_map(|line| {
        line.trim()
            .strip_prefix("const VERSION = \"cowboy-v")
            .and_then(|value| value.split_once('"'))
            .and_then(|(epoch, _)| epoch.parse::<i64>().ok())
    });
    // Vite emits the module entry as a script src into the immutable shell.
    for tag in html
        .split("<script")
        .skip(1)
        .filter_map(|tail| tail.split_once('>').map(|(tag, _)| tag))
    {
        if !tag.contains("type=\"module\"") {
            continue;
        }
        let Some((_, rest)) = tag.split_once("src=\"/assets/") else {
            continue;
        };
        let Some((name, _)) = rest.split_once('"') else {
            continue;
        };
        if let Some(build) = bounded_label(name).filter(|name| name.ends_with(".js")) {
            builds.observe("ui", build, at, source_order);
            break;
        }
    }
    Ok(())
}
