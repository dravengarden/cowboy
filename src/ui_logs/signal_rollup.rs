//! Bounded daily, owner-keyed signal counts. Use the existing UI scan,
//! inventory, decompression deadline, and private-file admission.
use super::*;
use serde::{Deserialize, Serialize};

const MAX_KEYS: usize = 2048;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct SignalKey {
    /// Server-produced hash, never a browser-supplied principal.
    pub owner: String,
    pub code: String,
    pub submitted_code: Option<String>,
    pub build: String,
    pub path: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct SignalCount {
    pub count: u64,
    pub failures: u64,
    #[serde(default)]
    pub lost: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct DailySignals {
    pub counts: Vec<(SignalKey, SignalCount)>,
    pub complete: bool,
    pub issues: Vec<String>,
}

#[derive(Default)]
pub(super) struct Accumulator {
    counts: BTreeMap<SignalKey, SignalCount>,
    seen: BTreeSet<u64>,
    legacy_clock: bool,
    newest_arrival: Option<i64>,
}

impl Accumulator {
    pub(super) fn accept(
        &mut self,
        row: &Value,
        line: &[u8],
        from: i64,
        to: i64,
        report: &mut UiAnomalyReport,
    ) {
        let fields = &row["fields"];
        let observed = fields["observed_ms"].as_i64();
        // A legacy row has no arrival clock. Its bounded timestamp skew
        // matters only to windows it could actually belong to.
        self.legacy_clock |= observed.is_none()
            && row["ts_ms"].as_i64().is_none_or(|at| {
                at.saturating_add(MAX_PAST_SKEW_MS) >= from
                    && at.saturating_sub(MAX_FUTURE_SKEW_MS) < to
            });
        if let Some(at) = observed {
            self.newest_arrival = Some(self.newest_arrival.map_or(at, |newest| newest.max(at)));
        }
        let Some(at) = observed.or_else(|| row["ts_ms"].as_i64()) else {
            report.issue("signal_time_invalid");
            return;
        };
        if at < to {
            let oldest = &mut report.oldest_record_ms;
            *oldest = Some(oldest.map_or(at, |old| old.min(at)));
        }
        if at < from
            || at >= to
            || anomaly::context_only(row)
            || !self.seen.insert(query::content_hash(line))
        {
            return;
        }
        let Some(owner) = fields["owner"]
            .as_str()
            .filter(|owner| owner.len() == 16 && owner.bytes().all(|b| b.is_ascii_hexdigit()))
        else {
            report.issue("signal_owner_missing");
            return;
        };
        let (raw, projected_failure) =
            anomaly::projected_signal_code(row).unwrap_or(("invalid_syntax", false));
        let registered = SignalCode::parse(raw).filter(|code| code.definition().ui());
        let code = registered.unwrap_or(SignalCode::SignalsUnknownCode);
        let submitted_code = (code == SignalCode::SignalsUnknownCode).then(|| {
            signal_codes::bounded_submitted_code(fields["submitted_code"].as_str().unwrap_or(raw))
        });
        let build = fields["build"]
            .as_str()
            .filter(|s| valid_token(s, 64))
            .unwrap_or("unknown")
            .to_owned();
        let path = match code {
            SignalCode::NetworkHttpFailed | SignalCode::NetworkHttpCompleted => {
                bounded_path(fields, &["route_class"])
            }
            SignalCode::SignalsActionFailed | SignalCode::SignalsActionCompleted => {
                bounded_path(fields, &["action", "phase"])
            }
            SignalCode::NetworkWsLifecycle => bounded_path(fields, &["action"]),
            SignalCode::SignalsClientDropped => bounded_path(fields, &["cause", "channel"]),
            _ => String::new(),
        };
        let key = SignalKey {
            owner: owner.into(),
            code: code.as_str().into(),
            submitted_code,
            build,
            path,
        };
        if self.counts.len() >= MAX_KEYS && !self.counts.contains_key(&key) {
            report.issue("signal_group_limit");
            return;
        }
        let count = self.counts.entry(key).or_default();
        count.count = count.count.saturating_add(1);
        if registered.is_none() || anomaly::projected_level(row, raw, projected_failure).is_some() {
            count.failures = count.failures.saturating_add(1);
        }
        if code == SignalCode::SignalsClientDropped {
            count.lost = count
                .lost
                .saturating_add(fields["count"].as_u64().unwrap_or(0));
            report.issue("client_signal_loss");
        }
    }
}

fn bounded_path(fields: &Value, keys: &[&str]) -> String {
    keys.iter()
        .map(|key| {
            let allowed: &[&str] = match *key {
                "route_class" => &[
                    "auth",
                    "session",
                    "queue",
                    "document",
                    "review",
                    "setup",
                    "automation",
                    "admin",
                    "provider",
                    "settings",
                    "usage",
                    "extension",
                    "attachment",
                    "version",
                    "asset",
                    "other",
                ],
                "action" => &[
                    "send",
                    "session",
                    "queue",
                    "steer",
                    "clear",
                    "delete",
                    "rename",
                    "setup",
                    "automation",
                    "admin",
                    "document",
                    "review",
                    "attachment",
                    "clipboard",
                    "service_worker",
                    "native_bridge",
                    "socket",
                    "ready",
                    "connect_attempt",
                    "open",
                    "close",
                    "probe_start",
                    "reconnect_triggered",
                    "reconnect_scheduled",
                    "reconnect_coalesced",
                    "device_proof_ready",
                ],
                "phase" => &[
                    "dispatch", "ack", "rollback", "retry", "read", "resize", "upload", "register",
                    "update", "cache", "bridge", "parse",
                ],
                "channel" => &["ui", "otlp"],
                "cause" => &[
                    "invalid_spool",
                    "overflow",
                    "expired",
                    "oversized",
                    "rejected",
                    "rate_limit",
                    "memory_unload",
                    "otlp_retry_exhausted",
                    "otlp_rejected",
                    "otlp_overflow",
                    "otlp_receipt_invalid",
                ],
                _ => &[],
            };
            fields[*key]
                .as_str()
                .filter(|value| allowed.contains(value))
                .unwrap_or("unknown")
        })
        .collect::<Vec<_>>()
        .join(":")
}

pub fn read_daily_signals(dir: &Path, from: i64, to: i64) -> Result<DailySignals> {
    crate::logs::storage::private(dir, true)?;
    let filter = UiAnomalyFilter::default();
    let mut scan = UiScan {
        from,
        to,
        owner: None,
        filter: &filter,
        until: Instant::now() + READ_TIME,
        limits: super::UiReadLimits::default(),
        bytes: 0,
        lines: 0,
        codes: BTreeMap::new(),
        seen: BTreeSet::new(),
        report: UiAnomalyReport::default(),
        digest: Some(Accumulator::default()),
    };
    let files = ui_inventory(dir, &mut scan)?;
    for path in files {
        if let Some(issue) = scan.limit() {
            scan.report.issue(issue);
            break;
        }
        scan.scan_file(&path);
    }
    let acc = scan.digest.take().expect("digest scan installed");
    let mut issues: Vec<String> = scan.report.issues.iter().map(ToString::to_string).collect();
    if acc.legacy_clock {
        issues.push("legacy_arrival_clock_unknown".into());
    }
    if scan.report.degraded_layout || scan.report.oldest_record_ms.is_none_or(|at| at > from) {
        issues.push("retained_window_unproven".into());
    }
    if acc.newest_arrival.is_none_or(|at| at < to) {
        issues.push("settled_window_unproven".into());
    }
    Ok(DailySignals {
        complete: issues.is_empty(),
        counts: acc.counts.into_iter().collect(),
        issues,
    })
}

pub fn signal_owner_key(principal: &str) -> String {
    owner_short_hash(principal)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daily_signal_rollup_counts_received_day_and_preserves_owner_and_loss() {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(unix)]
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
        let from = chrono::Utc::now().timestamp_millis() - 60_000;
        let mut acc = Accumulator::default();
        let mut report = UiAnomalyReport::default();
        let owner = signal_owner_key("owner-one");
        let row = serde_json::json!({
            "service": SERVICE_NAME, "ts_ms": from-60_000, "level":"warning",
            "code":SignalCode::SignalsClientDropped.as_str(),
            "fields":{"owner":owner, "observed_ms":from+10, "build":"main-new.js","cause":"overflow"}
        });
        let line = serde_json::to_vec(&row).unwrap();
        acc.accept(&row, &line, from, from + 86_400_000, &mut report);
        acc.accept(&row, &line, from, from + 86_400_000, &mut report);
        assert_eq!(acc.counts.len(), 1);
        let (key, count) = acc.counts.first_key_value().unwrap();
        assert_eq!(key.owner, owner);
        assert_eq!(count.count, 1);
        assert_eq!(count.failures, 1);
        assert!(report.issues.contains("client_signal_loss"));
        let mut older = row.clone();
        older["fields"]["observed_ms"] = (from - 1).into();
        let bytes = format!("{}\n{}\n", older, row);
        fs::write(dir.path().join("active.jsonl"), bytes).unwrap();
        let daily = read_daily_signals(dir.path(), from, from + 86_400_000).unwrap();
        assert!(!daily.complete);
        assert_eq!(daily.counts[0].1.count, 1);
    }

    #[test]
    fn daily_signal_rollup_reads_rotated_segments_by_arrival_not_event_bounds() {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(unix)]
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
        let from = chrono::Utc::now().timestamp_millis() - 60_000;
        let event = from - 2 * 86_400_000;
        let record = serde_json::json!({
            "service": SERVICE_NAME, "ts_ms": event, "level":"warning",
            "code":SignalCode::NetworkHttpFailed.as_str(),
            "fields":{"owner":signal_owner_key("owner-one"), "observed_ms":from+10,
                "build":"main-new.js","route_class":"session"}
        });
        let segment = dir
            .path()
            .join(format!("seg-{event:019}-{event:019}-0000.jsonl"));
        fs::write(&segment, format!("{record}\n")).unwrap();
        assert!(
            Command::new("zstd")
                .arg("-q")
                .arg("--rm")
                .arg(&segment)
                .status()
                .unwrap()
                .success()
        );
        assert!(!segment.exists());
        let rollup = read_daily_signals(dir.path(), from, from + 86_400_000).unwrap();
        assert_eq!(rollup.counts.len(), 1);
        assert_eq!(rollup.counts[0].1.count, 1);
    }

    #[test]
    fn daily_signal_rollup_projects_viewport_fallback_and_excludes_context_copies() {
        let from = chrono::Utc::now().timestamp_millis() - 60_000;
        let mut acc = Accumulator::default();
        let mut report = UiAnomalyReport::default();
        let row = serde_json::json!({
            "service": SERVICE_NAME, "id":"fixture-one", "ts_ms":from+10,
            "level":"info", "code":"transcript.scroll.viewport_restore",
            "fields":{"owner":signal_owner_key("one"),"observed_ms":from+10,
                "build":"fixture","offset_fallback":true}
        });
        acc.accept(
            &row,
            &serde_json::to_vec(&row).unwrap(),
            from,
            from + 1000,
            &mut report,
        );
        let mut copy = row.clone();
        copy["id"] = "fixture-two".into();
        copy["fields"]["breadcrumb"] = true.into();
        acc.accept(
            &copy,
            &serde_json::to_vec(&copy).unwrap(),
            from,
            from + 1000,
            &mut report,
        );
        let failure = serde_json::json!({
            "service":SERVICE_NAME,"id":"fixture-three","ts_ms":from+20,
            "level":"warning","code":"network.http_failed",
            "fields":{"owner":signal_owner_key("one"),"observed_ms":from+20,
                "route_class":"session","build":"fixture","context_only":true}
        });
        acc.accept(
            &failure,
            &serde_json::to_vec(&failure).unwrap(),
            from,
            from + 1000,
            &mut report,
        );
        assert_eq!(acc.counts.len(), 1);
        let (key, count) = acc.counts.first_key_value().unwrap();
        assert_eq!(key.code, "transcript.viewport_restore.offset_fallback");
        assert_eq!((count.count, count.failures), (1, 1));
    }
}
