use super::{
    data::*,
    source::{JsonlSource, LogSource as _},
    storage::*,
};
use opentelemetry_proto::tonic::{
    collector::logs::v1::ExportLogsServiceRequest,
    common::v1::{AnyValue, InstrumentationScope, any_value},
    logs::v1::LogRecord,
    resource::v1::Resource,
};
use prost::Message as _;
use std::os::unix::fs::PermissionsExt as _;

fn fixture() -> (tempfile::TempDir, SqliteStore) {
    let root = tempfile::tempdir().unwrap();
    let store = SqliteStore::open(root.path().join("logs"), true).unwrap();
    (root, store)
}
fn entry(at: i64, index: u64) -> Entry {
    let mut e = Entry::log(
        Resource {
            attributes: vec![text("service.name", "keeper"), text("host.id", "remote")],
            ..Default::default()
        },
        InstrumentationScope {
            name: "cowboy.test".into(),
            ..Default::default()
        },
        LogRecord {
            time_unix_nano: at as u64 * 1_000_000,
            observed_time_unix_nano: at as u64 * 1_000_000,
            severity_number: if index.is_multiple_of(3) { 17 } else { 9 },
            event_name: "cowboy.execution.fixture".into(),
            attributes: vec![
                text("cowboy.session.id", "s1"),
                text("cowboy.execution.environment.id", "env1"),
            ],
            body: Some(AnyValue {
                value: Some(any_value::Value::StringValue(format!("event {index}"))),
            }),
            ..Default::default()
        },
        at,
    );
    e.id = format!("{index:032x}");
    e.duration_ms = Some(index as f64);
    e
}
fn query(from: i64, to: i64) -> Query {
    Query {
        id: None,
        from_ms: from,
        to_ms: to,
        session: None,
        machine: None,
        environment: None,
        trace_id: None,
        event: None,
        service: None,
        signal: None,
        min_severity: 0,
        contains: None,
        limit: 10,
        after: None,
        include_protobuf: false,
    }
}

#[test]
fn pages_remain_stable_across_equal_timestamps_and_reject_foreign_cursors() {
    let (_root, store) = fixture();
    for n in 0..23 {
        store.append(&[entry(1000, n)], 1000).unwrap();
    }
    let mut q = query(0, 2000);
    let first = store.query(&q).unwrap();
    assert_eq!(first.items.len(), 10);
    assert_eq!(first.items[0].id, format!("{:032x}", 22));
    assert!(first.items[0].protobuf.is_empty());
    assert_eq!(first.items[0].attributes["host.id"], "remote");
    q.after = first.next_cursor.clone();
    let second = store.query(&q).unwrap();
    assert_eq!(second.items.len(), 10);
    assert_eq!(second.items[0].id, format!("{:032x}", 12));
    q.after = second.next_cursor;
    let third = store.query(&q).unwrap();
    assert_eq!(third.items.len(), 3);
    assert!(third.next_cursor.is_none());
    let (_other, other) = fixture();
    assert!(other.query(&q).is_err());
    q.session = Some("foreign".into());
    assert!(store.query(&q).is_err());
    let mut exact = query(0, 2000);
    exact.id = Some(format!("{:032x}", 7));
    assert_eq!(store.query(&exact).unwrap().items.len(), 1);
}

#[test]
fn timer_expiry_cleans_idle_records_and_rotation_retains_only_owned_files() {
    let (_root, store) = fixture();
    store
        .configure(Policy {
            retain_seconds: 120,
            rotate_seconds: 60,
            ..Default::default()
        })
        .unwrap();
    store.append(&[entry(1000, 1)], 1000).unwrap();
    store.append(&[entry(62000, 2)], 62000).unwrap();
    std::fs::write(store.directory.join("project-data"), b"untouched").unwrap();
    assert_eq!(store.status().unwrap()["segments"], 2);
    store.maintain(121001).unwrap();
    assert_eq!(store.query(&query(0, 200000)).unwrap().items.len(), 1);
    assert_eq!(store.status().unwrap()["expired_records"], 1);
    store.maintain(182001).unwrap();
    assert!(store.query(&query(0, 200000)).unwrap().items.is_empty());
    assert_eq!(store.status().unwrap()["segments"], 0);
    assert_eq!(
        std::fs::read(store.directory.join("project-data")).unwrap(),
        b"untouched"
    );
}

#[test]
fn sqlite_capacity_rotates_under_flood_and_releases_actual_disk_space() {
    let (_root, store) = fixture();
    store
        .configure(Policy {
            segment_bytes: 1024 * 1024,
            max_bytes: 2 * 1024 * 1024,
            ..Default::default()
        })
        .unwrap();
    for n in 0..200 {
        let mut e = entry(1000, n);
        let mut request = ExportLogsServiceRequest::decode(e.protobuf.as_slice()).unwrap();
        request.resource_logs[0].scope_logs[0].log_records[0]
            .attributes
            .push(text("padding", &"x".repeat(32 * 1024)));
        e.protobuf = request.encode_to_vec();
        store.append(&[e], 1000).unwrap();
    }
    let status = store.status().unwrap();
    assert!(status["retained_bytes"].as_u64().unwrap() <= 2 * 1024 * 1024);
    assert!(status["capacity_evicted_segments"].as_u64().unwrap() > 0);
    store.maintain(8 * 86400 * 1000).unwrap();
    assert_eq!(store.status().unwrap()["retained_bytes"], 0);
}

#[test]
fn concurrent_process_style_writers_keep_all_committed_events() {
    let (_root, store) = fixture();
    let jobs: Vec<_> = (0..4)
        .map(|owner| {
            let store = store.clone();
            std::thread::spawn(move || {
                for n in 0..20 {
                    // The capture writer retries a lock refusal for up to five
                    // seconds; a loaded host must not fail the contract here.
                    let started = std::time::Instant::now();
                    loop {
                        match store.append(&[entry(1000, owner * 20 + n)], 1000) {
                            Ok(()) => break,
                            Err(error)
                                if error.is::<super::storage::Busy>()
                                    && started.elapsed() < std::time::Duration::from_secs(5) =>
                            {
                                std::thread::sleep(std::time::Duration::from_millis(10));
                            }
                            Err(error) => panic!("append failed: {error}"),
                        }
                    }
                }
            })
        })
        .collect();
    for job in jobs {
        job.join().unwrap();
    }
    let metrics = store.metrics(&query(0, 2000)).unwrap();
    assert_eq!(metrics.groups.values().map(|s| s.count).sum::<u64>(), 80);
    assert_eq!(
        metrics
            .groups
            .values()
            .map(|s| s.duration_count)
            .sum::<u64>(),
        80
    );
    assert_eq!(metrics.groups.values().map(|s| s.errors).sum::<u64>(), 27);
}

#[test]
fn symlinks_unknown_schemas_and_public_paths_fail_without_modifying_targets() {
    let (root, store) = fixture();
    let store_link = root.path().join("linked-store");
    std::os::unix::fs::symlink(&store.directory, &store_link).unwrap();
    assert!(SqliteStore::open(store_link, false).is_err());
    let outside = root.path().join("outside");
    std::fs::write(&outside, b"private").unwrap();
    std::os::unix::fs::symlink(
        &outside,
        store
            .directory
            .join("otel-0000000000001000-0000000000000000.sqlite"),
    )
    .unwrap();
    assert!(store.maintain(200000).is_err());
    assert_eq!(std::fs::read(&outside).unwrap(), b"private");
    std::fs::remove_file(
        store
            .directory
            .join("otel-0000000000001000-0000000000000000.sqlite"),
    )
    .unwrap();
    let path = store
        .directory
        .join("otel-0000000000001000-0000000000000000.sqlite");
    std::fs::write(&path, b"not a database").unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
    assert!(store.maintain(200000).is_err());
    assert_eq!(std::fs::read(path).unwrap(), b"not a database");
    std::fs::set_permissions(&store.directory, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert!(SqliteStore::open(store.directory.clone(), false).is_err());
}

#[test]
fn legacy_jsonl_and_standard_otlp_use_the_same_query_projection() {
    let (root, store) = fixture();
    let dir = root.path().join("legacy");
    std::fs::create_dir(&dir).unwrap();
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();
    let e = entry(1000, 3);
    let r = ExportLogsServiceRequest::decode(e.protobuf.as_slice()).unwrap();
    let r = &r.resource_logs[0];
    let s = &r.scope_logs[0];
    let row = serde_json::json!({"signal":"logs","resource":r.resource,"scope":s.scope,"record":s.log_records[0]});
    let records = format!("{row}\n");
    store
        .append(&[Entry::legacy(&row, 1000).unwrap()], 1000)
        .unwrap();
    let path = dir.join("telemetry.jsonl");
    std::fs::write(&path, records).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
    let legacy = JsonlSource { directory: dir };
    let q = query(0, 2000);
    assert_eq!(
        legacy.query(&q).unwrap().items[0].event,
        store.query(&q).unwrap().items[0].event
    );
    assert_eq!(
        legacy
            .metrics(&q)
            .unwrap()
            .groups
            .values()
            .next()
            .unwrap()
            .errors,
        1
    );
    let mut q = q;
    q.include_protobuf = true;
    let page = store.query(&q).unwrap();
    let exported = ExportLogsServiceRequest::decode(page.items[0].protobuf.as_slice()).unwrap();
    assert_eq!(
        exported.resource_logs[0].scope_logs[0].log_records[0],
        s.log_records[0]
    );
}

#[test]
fn missing_evidence_is_not_health_and_metrics_are_not_limited_to_a_log_page() {
    let (_root, store) = fixture();
    assert_eq!(
        super::analysis::analyze(store.metrics(&query(0, 2000)).unwrap(), None)["status"],
        "no_evidence"
    );
    for n in 0..25 {
        store.append(&[entry(1000, n)], 1000).unwrap();
    }
    let mut q = query(1000, 2000);
    q.limit = 1;
    let metrics = store.metrics(&q).unwrap();
    assert_eq!(metrics.groups.values().next().unwrap().count, 25);
    assert!(!metrics.coverage.truncated);
    let analysis = super::analysis::analyze(metrics, None);
    assert!(!analysis["findings"].as_array().unwrap().is_empty());
}

#[test]
fn bad_filters_and_recursive_remote_requests_fail_before_execution() {
    let (_root, store) = fixture();
    let mut q = query(2, 1);
    assert!(store.query(&q).is_err());
    q = query(0, 1000);
    q.limit = 1001;
    assert!(store.query(&q).is_err());
    let source = super::source::Source {
        name: "host".into(),
        directory: store.directory,
        backend: super::source::Backend::Sqlite,
        ssh: Some("hawk".into()),
        ssh_config: None,
        sudo_user: None,
        command: "cowboy".into(),
    };
    assert!(super::source::execute_local(&source, super::source::Operation::Status).is_err());
    let mut source = source;
    source.ssh = Some("-oProxyCommand=bad".into());
    assert!(source.validate().is_err());
    assert_eq!(
        super::source::quote("/tmp/it's $(not-run)"),
        "'/tmp/it'\\''s $(not-run)'"
    );
}

#[test]
fn tracing_evidence_survives_disabled_stderr_filter_and_excludes_bodies() {
    let root = tempfile::tempdir().unwrap();
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "logs::tests::capture_child",
            "--ignored",
            "--nocapture",
        ])
        .env("COWBOY_TEST_LOG_DIRECTORY", root.path().join("logs"))
        .env("RUST_LOG", "off")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let store = SqliteStore::open(root.path().join("logs"), false).unwrap();
    let mut q = query(now_ms() - 60000, now_ms() + 1000);
    q.event = Some("browser.stop.begin".into());
    q.include_protobuf = true;
    let page = store.query(&q).unwrap();
    assert_eq!(page.items.len(), 1);
    assert_eq!(page.items[0].session, "session-private");
    let serialized = serde_json::to_string(&page).unwrap();
    assert!(!serialized.contains("secret-body"));
    assert!(!serialized.contains("secret-token"));
    assert_eq!(page.items[0].attributes["error.type"], "cursor_expired");
    // Machine browser lifecycle identifiers and outcomes are retained.
    assert_eq!(
        page.items[0].attributes["cowboy.browser.instance.id"],
        "b-fixture"
    );
    assert_eq!(
        page.items[0].attributes["cowboy.browser.phase"],
        "lease_expired"
    );
    assert_eq!(page.items[0].attributes["cowboy.graceful"], true);
    assert_eq!(page.items[0].attributes["cowboy.idle_ms"], 1200);
    let status = store.status().unwrap();
    assert_eq!(status["writers"][0]["stopped"], true);
    assert_eq!(status["writers"][0]["failures"], 0);
}

#[test]
fn telemetry_write_failure_kind_and_sink_are_queryable() {
    let root = tempfile::tempdir().unwrap();
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "logs::tests::capture_child", "--ignored"])
        .env("COWBOY_TEST_LOG_DIRECTORY", root.path().join("logs"))
        .env("COWBOY_TEST_LOG_FAULT", "telemetry_write")
        .env("RUST_LOG", "off")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let store = SqliteStore::open(root.path().join("logs"), false).unwrap();
    let mut q = query(now_ms() - 60_000, now_ms() + 1_000);
    q.event = Some("cowboy.logs.write_failed".into());
    let page = store.query(&q).unwrap();
    assert_eq!(page.items.len(), 2);
    for entry in &page.items {
        assert_eq!(entry.attributes["error.type"], "sqlite_CannotOpen");
        assert_eq!(entry.attributes["cowboy.phase"], "write");
        assert_eq!(entry.attributes["cowboy.error.kind"], "sqlite_CannotOpen");
    }
    assert!(
        !serde_json::to_string(&page)
            .unwrap()
            .contains("secret-body")
    );
    assert!(
        page.items
            .iter()
            .any(|entry| entry.attributes["cowboy.frontend_performance"] == true)
    );
    assert!(
        page.items
            .iter()
            .any(|entry| entry.attributes["cowboy.frontend_performance"] == false)
    );
}

#[test]
#[ignore = "isolated tracing singleton fixture; called by the parent test"]
fn capture_child() {
    let dir = std::env::var_os("COWBOY_TEST_LOG_DIRECTORY").expect("parent-owned fixture");
    let mut context = super::Context::new("cowboy-fixture");
    context.session = "session-private".into();
    let guard = super::init(dir.into(), context).unwrap();
    #[cfg(any(feature = "full", feature = "machine-host"))]
    assert!(!super::forward_runtime());
    tracing::error!(target:"cowboy::fixture",event_name="browser.stop.begin",reason="cursor_expired",token="secret-token",browser_instance="b-fixture",browser_phase="lease_expired",graceful=true,idle_ms=1200_u64,"secret-body");
    match std::env::var("COWBOY_TEST_LOG_FAULT").as_deref() {
        Ok("telemetry_write") => {
            for local_performance in [true, false] {
                tracing::warn!(target: "cowboy::fixture", event_name = signal_codes::SignalCode::CowboyLogsWriteFailed.as_str(), reason = "sqlite_CannotOpen", error_kind = %"sqlite_CannotOpen", frontend_performance = local_performance, phase = "write", "secret-body");
            }
        }
        Ok("initialization") => {
            let dir =
                std::path::PathBuf::from(std::env::var_os("COWBOY_TEST_LOG_DIRECTORY").unwrap());
            std::fs::write(dir.join("initialized"), b"ready").unwrap();
        }
        Ok("returned_error") => {
            assert!(
                guard
                    .track_outcome()
                    .finish(Err::<(), _>(anyhow::anyhow!("secret-error-body")))
                    .is_err()
            );
            return;
        }
        Ok("early_return") => {
            drop(guard.track_outcome());
            return;
        }
        Ok("queue") => {
            let dir =
                std::path::PathBuf::from(std::env::var_os("COWBOY_TEST_LOG_DIRECTORY").unwrap());
            let lock = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(dir.join(".logs.lock"))
                .unwrap();
            fs2::FileExt::lock_exclusive(&lock).unwrap();
            for _ in 0..5000 {
                tracing::info!(target:"cowboy::fixture",event_name="cowboy.execution.call_observed",bytes=4096);
            }
            tracing::error!(target:"cowboy::fixture",event_name="cowboy.execution.call_failed",reason="critical_after_flood");
            fs2::FileExt::unlock(&lock).unwrap();
        }
        Ok("storage") => {
            let dir =
                std::path::PathBuf::from(std::env::var_os("COWBOY_TEST_LOG_DIRECTORY").unwrap());
            std::fs::rename(dir.join("store.json"), dir.join("saved-state.json")).unwrap();
            tracing::error!(target:"cowboy::fixture",event_name="cowboy.logs.write_failed");
        }
        _ => {}
    }
    drop(guard);
}

#[test]
fn queue_overflow_keeps_the_reserved_failure_lane_and_reports_lost_evidence() {
    let root = tempfile::tempdir().unwrap();
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "logs::tests::capture_child",
            "--ignored",
            "--nocapture",
        ])
        .env("COWBOY_TEST_LOG_DIRECTORY", root.path().join("logs"))
        .env("COWBOY_TEST_LOG_FAULT", "queue")
        .env("RUST_LOG", "off")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(String::from_utf8_lossy(&output.stderr).contains("dropped_records="));
    let store = SqliteStore::open(root.path().join("logs"), false).unwrap();
    let mut q = query(now_ms() - 60000, now_ms() + 1000);
    q.event = Some("cowboy.execution.call_failed".into());
    let page = store.query(&q).unwrap();
    assert_eq!(page.items.len(), 1);
    assert!(
        page.coverage
            .issues
            .contains(&"writer_reported_queue_loss".into())
    );
    assert!(
        store.status().unwrap()["writers"][0]["dropped"]
            .as_u64()
            .unwrap()
            > 0
    );
}

#[test]
fn storage_failure_is_visible_after_recovery_without_claiming_durability() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join("logs");
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "logs::tests::capture_child",
            "--ignored",
            "--nocapture",
        ])
        .env("COWBOY_TEST_LOG_DIRECTORY", &dir)
        .env("COWBOY_TEST_LOG_FAULT", "storage")
        .env("RUST_LOG", "off")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(String::from_utf8_lossy(&output.stderr).contains("write/maintenance failed"));
    std::fs::rename(dir.join("saved-state.json"), dir.join("store.json")).unwrap();
    let store = SqliteStore::open(dir, false).unwrap();
    let q = query(now_ms() - 60000, now_ms() + 1000);
    assert!(
        store
            .query(&q)
            .unwrap()
            .coverage
            .issues
            .contains(&"writer_reported_storage_failures".into())
    );
    assert!(
        store.status().unwrap()["writers"][0]["failures"]
            .as_u64()
            .unwrap()
            > 0
    );
}

#[test]
fn original_batch_metric_context_and_opaque_log_trace_remain_queryable() {
    let (_root, store) = fixture();
    let metric = serde_json::json!({"schema_version":1,"kind":"metric","name":"queue_size","value":12.5,"occurred_at_ms":1000,
        "context":{"session_id":"s1","machine_id":"ovh","trace_id":"legacy-trace"},
        "dimensions":{"capacity":64,"cowboy.session.id":"wrong"}});
    let log = serde_json::json!({"kind":"log","event_name":"old.failure","level":"error","occurred_at_ms":1000,
        "session_id":"s1","machine_id":"ovh","trace_id":"legacy-trace"});
    store
        .append(
            &[
                Entry::legacy(&metric, 1000).unwrap(),
                Entry::legacy(&log, 1000).unwrap(),
            ],
            1000,
        )
        .unwrap();
    let mut q = query(0, 2000);
    q.session = Some("s1".into());
    q.machine = Some("ovh".into());
    q.trace_id = Some("legacy-trace".into());
    q.include_protobuf = true;
    let page = store.query(&q).unwrap();
    assert_eq!(page.items.len(), 2);
    for entry in page.items {
        assert_eq!(entry.attributes["cowboy.session.id"], "s1");
        assert_eq!(entry.attributes["cowboy.legacy.trace_id"], "legacy-trace");
        if entry.signal == "logs" {
            let exported = ExportLogsServiceRequest::decode(entry.protobuf.as_slice()).unwrap();
            assert!(
                exported.resource_logs[0].scope_logs[0].log_records[0]
                    .trace_id
                    .is_empty()
            );
        } else {
            assert_eq!(entry.attributes["capacity"], 64);
            assert!(entry.metric.unwrap().to_string().contains("legacy-trace"));
        }
    }
    let mut invalid = metric;
    invalid["context"]["session_id"] = "x".repeat(129).into();
    assert!(Entry::legacy(&invalid, 1000).is_err());
}

#[test]
fn standard_metric_points_and_scalar_legacy_attributes_remain_queryable() {
    use opentelemetry_proto::tonic::collector::metrics::v1::ExportMetricsServiceRequest;
    let (_root, store) = fixture();
    let e=Entry::legacy(&serde_json::json!({"kind":"metric","name":"queue_size","value":12.5,"occurred_at_ms":1000,"dimensions":{"active":true,"capacity":64}}),1000).unwrap();
    let exported = ExportMetricsServiceRequest::decode(e.protobuf.as_slice()).unwrap();
    assert_eq!(
        exported.resource_metrics[0].scope_metrics[0].metrics[0].name,
        "queue_size"
    );
    store.append(&[e], 1000).unwrap();
    let page = store.query(&query(0, 2000)).unwrap();
    assert!(page.items[0].metric.is_some());
    assert!(
        page.items[0]
            .metric
            .as_ref()
            .unwrap()
            .to_string()
            .contains("12.5")
    );
    let schema = super::cli::command_schema();
    let query = schema["cli"]["commands"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["name"] == "query")
        .unwrap();
    assert!(
        query["arguments"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["long"] == "session")
    );
}

#[test]
fn interrupted_segment_initialization_is_cleaned_without_touching_unowned_files() {
    let (_root, store) = fixture();
    let partial = store
        .directory
        .join("otel-0000000000001000-0000000000000001.creating");
    std::fs::write(&partial, b"partial").unwrap();
    std::fs::set_permissions(&partial, std::fs::Permissions::from_mode(0o600)).unwrap();
    let unrelated = store.directory.join("user.creating");
    std::fs::write(&unrelated, b"preserved").unwrap();
    store.maintain(1001).unwrap();
    assert!(!partial.exists());
    assert_eq!(std::fs::read(unrelated).unwrap(), b"preserved");
    store.append(&[entry(1001, 1)], 1001).unwrap();
}

#[test]
fn established_store_startup_tolerates_a_diagnostic_reader_lock() {
    let (_root, store) = fixture();
    let lock = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(store.directory.join(".logs.lock"))
        .unwrap();
    fs2::FileExt::lock_exclusive(&lock).unwrap();
    let child = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "logs::tests::capture_child",
            "--ignored",
            "--nocapture",
        ])
        .env("COWBOY_TEST_LOG_DIRECTORY", &store.directory)
        .env("COWBOY_TEST_LOG_FAULT", "initialization")
        .env("RUST_LOG", "off")
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
    while !store.directory.join("initialized").exists() && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let started_while_locked = store.directory.join("initialized").exists();
    fs2::FileExt::unlock(&lock).unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(started_while_locked);
    let mut q = query(now_ms() - 60000, now_ms() + 1000);
    q.event = Some("browser.stop.begin".into());
    assert_eq!(store.query(&q).unwrap().items.len(), 1);
    assert_eq!(store.status().unwrap()["writers"][0]["failures"], 0);
}

#[test]
fn fatal_return_and_unobserved_outcome_leave_safe_failure_evidence() {
    for (mode, event, level) in [
        ("returned_error", "cowboy.process.failed", 17),
        ("early_return", "cowboy.process.outcome_missing", 13),
    ] {
        let root = tempfile::tempdir().unwrap();
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "logs::tests::capture_child",
                "--ignored",
                "--nocapture",
            ])
            .env("COWBOY_TEST_LOG_DIRECTORY", root.path().join("logs"))
            .env("COWBOY_TEST_LOG_FAULT", mode)
            .env("RUST_LOG", "off")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let store = SqliteStore::open(root.path().join("logs"), false).unwrap();
        let mut q = query(now_ms() - 60000, now_ms() + 1000);
        q.event = Some(event.into());
        let page = store.query(&q).unwrap();
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].severity, level);
        assert!(
            !serde_json::to_string(&page)
                .unwrap()
                .contains("secret-error-body")
        );
    }
}

#[test]
fn historical_metric_time_and_correlation_survive_legacy_projection() {
    use opentelemetry_proto::tonic::metrics::v1::{
        HistogramDataPoint, NumberDataPoint, number_data_point,
    };
    let root = tempfile::tempdir().unwrap();
    std::fs::set_permissions(root.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
    let attrs = vec![
        text("cowboy.machine.id", "ovh"),
        text("cowboy.session.id", "s1"),
    ];
    let sum = NumberDataPoint {
        time_unix_nano: 1_000_000_000,
        attributes: attrs.clone(),
        value: Some(number_data_point::Value::AsInt(3)),
        ..Default::default()
    };
    let histogram = HistogramDataPoint {
        time_unix_nano: 1_000_000_000,
        attributes: attrs,
        count: 1,
        bucket_counts: vec![1],
        ..Default::default()
    };
    let resource = Resource {
        attributes: vec![text("service.name", "old"), text("host.id", "")],
        ..Default::default()
    };
    let mut records = String::new();
    for point in [
        serde_json::json!({"sum":sum}),
        serde_json::json!({"histogram":histogram}),
    ] {
        let row = serde_json::json!({"signal":"metrics","name":"old.metric","resource":resource,"point":point});
        records.push_str(&format!("{row}\n"));
    }
    let path = root.path().join("telemetry.jsonl");
    std::fs::write(&path, records).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)).unwrap();
    let mut q = query(0, 2000);
    q.machine = Some("ovh".into());
    q.session = Some("s1".into());
    let page = JsonlSource {
        directory: root.path().into(),
    }
    .query(&q)
    .unwrap();
    assert_eq!(page.items.len(), 2);
    for entry in page.items {
        assert_eq!(entry.timestamp_ms, 1000);
        assert_eq!(entry.observed_ms, 1000);
        assert_eq!(entry.attributes["cowboy.machine.id"], "ovh");
    }
}

#[test]
fn analysis_links_to_failure_records_after_a_run_of_successful_events() {
    let (_root, store) = fixture();
    for n in 0..6 {
        let mut e = entry(1000, n);
        e.severity = if n == 0 { 17 } else { 9 };
        store.append(&[e], 1000).unwrap();
    }
    let analysis = super::analysis::analyze(store.metrics(&query(0, 2000)).unwrap(), None);
    assert_eq!(
        analysis["findings"][0]["evidence_ids"],
        serde_json::json!([format!("{:032x}", 0)])
    );
}

#[test]
fn stale_writer_overflow_remains_queryable_and_compacts_with_loss_evidence() {
    let (_root, store) = fixture();
    let now = now_ms();
    store.append(&[entry(now, 1)], now).unwrap();
    for n in 0..4097 {
        let health = serde_json::json!({"schema":1,"instance":format!("{n:032x}"),"service":"fixture","pid":0,"updated_ms":now-60000,"stopped":false,"admitted":1,"written":0,"dropped":0,"failures":0,"pending_bytes":2048});
        let path = store.directory.join(format!("writer-{n:032x}.json"));
        std::fs::write(&path, serde_json::to_vec(&health).unwrap()).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
    }
    let q = query(now - 120000, now + 1000);
    let before = store.query(&q).unwrap();
    assert_eq!(before.items.len(), 1);
    assert!(
        before
            .coverage
            .issues
            .contains(&"writer_health_inventory_truncated".into())
    );
    store.maintain(now).unwrap();
    let status = store.status().unwrap();
    assert_eq!(status["writers"].as_array().unwrap().len(), 4096);
    assert_eq!(status["writer_history"]["compacted_records"], 1);
    let after = store.query(&q).unwrap();
    assert!(
        after
            .coverage
            .issues
            .contains(&"writer_history_compacted".into())
    );
    assert!(
        after
            .coverage
            .issues
            .contains(&"writer_health_stale".into())
    );
}

#[test]
fn incomplete_shutdown_flush_is_explicit_in_coverage() {
    let (_root, store) = fixture();
    let now = now_ms();
    let health = serde_json::json!({"schema":1,"instance":"00000000000000000000000000000001","service":"fixture","pid":0,"updated_ms":now,"stopped":true,"admitted":1,"written":0,"dropped":0,"failures":0,"pending_bytes":2048});
    atomic_json(
        &store
            .directory
            .join("writer-00000000000000000000000000000001.json"),
        &health,
    )
    .unwrap();
    assert!(
        store
            .query(&query(now - 1000, now + 1000))
            .unwrap()
            .coverage
            .issues
            .contains(&"writer_shutdown_flush_incomplete".into())
    );
}

#[test]
fn aggregated_metrics_equal_a_newest_first_record_scan() {
    let (_root, store) = fixture();
    // Several groups, severities, durations on every bucket boundary, beyond
    // one page, in more than one segment and with equal timestamps.
    for n in 0..240_u64 {
        let mut e = entry(1000 + (n / 3) as i64, n);
        e.event = format!("cowboy.fixture.{}", n % 5);
        e.severity = [9, 13, 17][(n % 3) as usize];
        e.duration_ms = match n % 4 {
            0 => None,
            1 => Some(super::analysis::BUCKETS[(n as usize / 4) % 14]),
            2 => Some(n as f64 * 997.0),
            _ => Some(0.5),
        };
        // Appended a rotation period apart: two segments.
        let now = if n < 120 { 1000 } else { 90_000_000 };
        store.append(&[e], now).unwrap();
    }
    let mut q = query(1000, 2000);
    let mut scanned = std::collections::BTreeMap::new();
    q.limit = 1000;
    for item in store.query(&q).unwrap().items {
        super::analysis::accumulate(&mut scanned, &item);
    }
    let metrics = store.metrics(&q).unwrap();
    assert_eq!(
        serde_json::to_value(&metrics.groups).unwrap(),
        serde_json::to_value(&scanned).unwrap()
    );
    assert_eq!(metrics.coverage.scanned, 240);
    assert_eq!(metrics.coverage.segments, 2);
    assert!(!metrics.coverage.truncated);
    // Filters apply as in a scan.
    q.min_severity = 13;
    q.event = Some("cowboy.fixture.1".into());
    let filtered = store.metrics(&q).unwrap();
    assert_eq!(filtered.groups.len(), 1);
    let series = filtered.groups.values().next().unwrap();
    assert_eq!(series.count, series.errors + series.warnings);
    assert_eq!(series.count, 32);
}

#[test]
fn aggregated_metrics_cap_the_same_groups_as_a_scan_on_equal_timestamps() {
    let (_root, store) = fixture();
    for n in 0..140_u64 {
        let mut e = entry(1000, n);
        e.event = format!("cowboy.fixture.{n:03}");
        store.append(&[e], 1000).unwrap();
    }
    let mut q = query(1000, 2000);
    q.limit = 1000;
    let mut scanned = std::collections::BTreeMap::new();
    for item in store.query(&q).unwrap().items {
        super::analysis::accumulate(&mut scanned, &item);
    }
    let metrics = store.metrics(&q).unwrap();
    assert_eq!(metrics.groups.len(), 129);
    assert_eq!(
        serde_json::to_value(&metrics.groups).unwrap(),
        serde_json::to_value(&scanned).unwrap()
    );
}

/// Machine telemetry keeps only allowlisted fields. Every field the broker's
/// heartbeat-gap records emit must survive that projection, or the journal
/// would hold evidence that VictoriaLogs silently lost.
#[test]
fn declared_signal_fields_are_stored() {
    use signal_codes::{SignalCode, tracing_field};
    let entry = SignalCode::CowboyLogsWriteFailed.definition();
    for (field, attribute) in [
        ("reason", "error.type"),
        ("error_kind", "cowboy.error.kind"),
        ("phase", "cowboy.phase"),
        ("frontend_performance", "cowboy.frontend_performance"),
    ] {
        assert!(entry.field(field).is_some());
        assert_eq!(tracing_field(field), Some(attribute));
    }
    // The upstream subprocess regression traverses tracing capture, writer,
    // SQLite and query using both sink identities.
    telemetry_write_failure_kind_and_sink_are_queryable();
}

#[test]
fn heartbeat_gap_fields_reach_machine_telemetry() {
    let source = include_str!("../../components/machine/src/machine_broker/liveness.rs");
    let names: std::collections::BTreeSet<&str> = source
        .lines()
        .map(str::trim)
        .filter(|line| line.starts_with("gap_"))
        .filter_map(|line| {
            let name = line.split([' ', ',', ':']).next()?;
            let rest = &line[name.len()..];
            // Event fields (`name = value` or shorthand `name,`), not struct
            // fields (`name: value`).
            (rest.starts_with(" =") || rest == ",").then_some(name)
        })
        .collect();
    assert!(names.len() >= 30, "{names:?}");
    for name in names {
        assert!(
            super::capture::telemetry_field(name).is_some(),
            "{name} is dropped by the telemetry allowlist"
        );
    }
}

#[test]
fn sqlite_observe_metric_histogram_aggregation() {
    use opentelemetry_proto::tonic::metrics::v1::{
        Histogram, HistogramDataPoint, Metric, metric::Data,
    };
    let (_root, store) = fixture();
    let mut detail_id = String::new();
    for detail in [false, true] {
        let point = HistogramDataPoint {
            time_unix_nano: 1_000_000_000,
            count: 6,
            sum: Some(0.054),
            max: Some(0.02),
            min: Some(0.0005),
            explicit_bounds: vec![0.001, 0.01, 0.025],
            bucket_counts: vec![2, 2, 2, 0],
            attributes: if detail {
                vec![text("sqlite.fingerprint", "1234")]
            } else {
                vec![]
            },
            ..Default::default()
        };
        let metric = Metric {
            name: "sqlite.lock.hold.duration".into(),
            unit: "s".into(),
            data: Some(Data::Histogram(Histogram {
                aggregation_temporality: 1,
                data_points: vec![point],
            })),
            ..Default::default()
        };
        let e = Entry::metric(
            Resource {
                attributes: vec![text("service.name", "cowboy-controller")],
                ..Default::default()
            },
            InstrumentationScope::default(),
            metric,
            1000,
        );
        if detail {
            detail_id = e.id.clone();
        }
        store.append(&[e], 1000).unwrap();
    }
    let metrics = store.metrics(&query(0, 2000)).unwrap();
    let group = &metrics.groups["cowboy-controller/metrics/sqlite.lock.hold.duration"];
    assert_eq!(group.duration_count, 6);
    assert!((group.duration_sum_ms - 54.0).abs() < 1e-6);
    assert_eq!(group.p50_ms, Some(10.0));
    assert_eq!(group.p95_ms, Some(25.0));
    assert_eq!(group.duration_max_ms, Some(20.0));
    assert_eq!(group.duration_min_ms, Some(0.5));
    let mut detail_query = query(0, 2000);
    detail_query.id = Some(detail_id);
    let metrics = store.metrics(&detail_query).unwrap();
    assert_eq!(
        metrics.groups["cowboy-controller/metrics/sqlite.lock.hold.duration"].duration_count,
        6
    );
    assert!(
        metrics
            .coverage
            .issues
            .contains(&"sqlite_detail_without_global".into())
    );
}

#[test]
fn sqlite_observe_overflow_percentile_is_unknown() {
    let mut s = super::data::Series {
        duration_count: 1,
        duration_max_ms: Some(999999.0),
        duration_buckets: vec![0; super::analysis::BUCKETS.len() + 1],
        ..Default::default()
    };
    *s.duration_buckets.last_mut().unwrap() = 1;
    assert_eq!(super::analysis::percentile(&s, 95), None);
}

fn histogram_fixture(
    event: &str,
    at: i64,
    temporality: i32,
    point: opentelemetry_proto::tonic::metrics::v1::HistogramDataPoint,
) -> Entry {
    use opentelemetry_proto::tonic::metrics::v1::{Histogram, Metric, metric::Data};
    Entry::metric(
        Resource {
            attributes: vec![text("service.name", "cowboy-controller")],
            ..Default::default()
        },
        InstrumentationScope::default(),
        Metric {
            name: event.into(),
            unit: "ms".into(),
            data: Some(Data::Histogram(Histogram {
                aggregation_temporality: temporality,
                data_points: vec![point],
            })),
            ..Default::default()
        },
        at,
    )
}

#[test]
fn sqlite_observe_cumulative_histograms_use_series_deltas_and_resets() {
    use opentelemetry_proto::tonic::metrics::v1::HistogramDataPoint;
    let (_root, store) = fixture();
    let append = |event: &str, at: i64, start: u64, count: u64, label: &str| {
        let point = HistogramDataPoint {
            start_time_unix_nano: start,
            time_unix_nano: at as u64 * 1_000_000,
            count,
            sum: Some(count as f64),
            max: Some(1.0),
            min: Some(1.0),
            explicit_bounds: vec![5.],
            bucket_counts: vec![count, 0],
            attributes: vec![text("series", label)],
            ..Default::default()
        };
        store
            .append(&[histogram_fixture(event, at, 2, point)], at)
            .unwrap();
    };
    append("cumulative", 1000, 0, 1, "a");
    append("cumulative", 2000, 0, 2, "a");
    let mut q = query(0, 3000);
    q.event = Some("cumulative".into());
    let m = store.metrics(&q).unwrap();
    assert_eq!(
        m.groups["cowboy-controller/metrics/cumulative"].duration_count,
        2
    );
    assert_eq!(
        m.groups["cowboy-controller/metrics/cumulative"].duration_sum_ms,
        2.0
    );
    // An independent series and two resets must not be subtracted from each other.
    append("cumulative", 2200, 0, 4, "b");
    append("cumulative", 2500, 0, 1, "a");
    append("cumulative", 2700, 2_600_000_000, 3, "a");
    let m = store.metrics(&q).unwrap();
    assert_eq!(
        m.groups["cowboy-controller/metrics/cumulative"].duration_count,
        10
    );
    // Partial retained window: do not count the historical baseline.
    let mut q = query(1500, 2400);
    q.event = Some("cumulative".into());
    let m = store.metrics(&q).unwrap();
    assert_eq!(
        m.groups["cowboy-controller/metrics/cumulative"].duration_count,
        0
    );
    assert!(
        m.coverage
            .issues
            .contains(&"cumulative_histogram_baseline_before_window".into())
    );
}

#[test]
fn sqlite_observe_histogram_unknown_extrema_and_finite_bounds() {
    use opentelemetry_proto::tonic::metrics::v1::HistogramDataPoint;
    let (_root, store) = fixture();
    for (event, buckets, max) in [
        ("overflow", vec![0, 1], None),
        ("mixed", vec![1, 1], None),
        ("finite", vec![1, 0], None),
        ("exact", vec![1, 1], Some(12.0)),
    ] {
        let point = HistogramDataPoint {
            count: buckets.iter().sum(),
            bucket_counts: buckets,
            explicit_bounds: vec![5.0],
            max,
            time_unix_nano: 1_000_000_000,
            ..Default::default()
        };
        store
            .append(&[histogram_fixture(event, 1000, 1, point)], 1000)
            .unwrap();
    }
    let m = store.metrics(&query(0, 2000)).unwrap();
    for event in ["overflow", "mixed"] {
        let g = &m.groups[&format!("cowboy-controller/metrics/{event}")];
        assert_eq!(g.duration_max_ms, None);
        assert_eq!(g.duration_max_upper_bound_ms, None);
        assert_eq!(g.duration_min_ms, None);
        assert_eq!(g.p95_ms, None);
    }
    let g = &m.groups["cowboy-controller/metrics/finite"];
    assert_eq!(g.duration_max_ms, None);
    assert_eq!(g.duration_max_upper_bound_ms, Some(5.0));
    let g = &m.groups["cowboy-controller/metrics/exact"];
    assert_eq!(g.duration_max_ms, Some(12.0));
    assert_eq!(g.duration_max_upper_bound_ms, Some(12.0));
}
