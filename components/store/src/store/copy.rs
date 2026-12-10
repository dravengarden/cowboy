//! One-time, fail-closed durable-store copy operations.

use crate::store::observed_sql as sql;
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::str::FromStr as _;
use std::time::Duration;

use anyhow::{Context as _, Result};
use futures::TryStreamExt as _;
use serde::Serialize;
use sqlx::postgres::PgConnection;
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection, SqliteJournalMode, SqliteSynchronous};
use sqlx::{Connection as _, Row as _};

use super::sqlite::SqliteStorage;

const TABLES: &[&str] = &[
    "provider_account_registries",
    "provider_account_operations",
    "provider_account_stops",
    "provider_account_agent_stops",
    "provider_account_controls",
    "provider_account_fences",
    "provider_account_grants",
    "provider_grant_routes",
    "provider_login_operations",
    "provider_native_generations",
    "provider_native_login_renewals",
    "browser_placements",
    "provider_legacy_browsers",
    "provider_browser_shares",
    "provider_browser_share_members",
    "provider_browser_share_bindings",
    "browser_pending_navigations",
    "provider_session_transitions",
    "provider_session_transition_stops",
    "provider_session_transition_commits",
    "agent_api_operations",
    "user_preference_owners",
    "user_preferences",
    "user_preference_operations",
    "draft_document_owners",
    "draft_documents",
    "draft_workspace_folder_imports",
    "workspace_item_order",
    "draft_document_operations",
    "draft_document_history",
    "draft_document_trash_meta",
    "draft_document_tombstones",
    "draft_document_purged_ops",
    "folder_trash_only_receipts",
    "core_security_authority",
    "cardea_operation_capacity",
    "cardea_operations",
    "machines",
    "serialized_account_requirements",
    "usage_execution_machines",
    "plugin_install_operations",
    "plugin_install_staging_resolutions",
    "plugin_uninstall_operations",
    "plugin_uninstall_resolutions",
    "telemetry_binding_journal",
    "users",
    "user_devices",
    "user_device_refresh_tokens",
    "active_client_leases",
    "capacity_waiters",
    "oidc_logout_jtis",
    "auth_audit_events",
    "external_passkey_ceremonies",
    "session_folders",
    "sessions",
    "session_agents",
    "session_agent_segments",
    "session_agent_advances",
    "session_active_spec",
    "session_doc_snapshots",
    "session_pinned_docs",
    "doc_translation_cache",
    "experiments",
    "experiment_revisions",
    "experiment_proposals",
    "session_experiment_assignments",
    "experiment_mcp_call_facts",
    "experiment_decision_snapshots",
    "experiment_audit_log",
    "prompt_dispatches",
    "managed_agent_calls",
    "route_receipts",
    "session_mutation_receipts",
    "managed_call_notices",
    "peer_watches",
    "background_commands",
    "background_command_notices",
    "subagent_definitions",
    "subagent_sessions",
    "subagent_turns",
    "subagent_notices",
    "swarms",
    "swarm_members",
    "swarm_read_cursors",
    "swarm_messages",
    "swarm_tasks",
    "swarm_notices",
    "swarm_operations",
    "workflows",
    "workflow_events",
    "workflow_agents",
    "workflow_rpc_receipts",
    "workflow_notices",
    "session_worker_task_observations",
    "managed_review_inputs",
    "managed_review_sources",
    "events",
    "archived_lineage_segments",
    "archived_lineage_events",
    "session_lineage_edges",
    "session_turn_completions",
    "session_duplicate_receipts",
    "turn_cache_facts",
    "session_cache_events",
    "turn_cache_backfill_state",
    "transcript_anchors",
    "subagent_events",
    "session_native_conversations",
    "native_conversation_purges",
    "session_widgets",
    "session_widget_interactions",
    "session_widget_html_versions",
    "session_widget_clears",
    "session_widget_html_stages",
    "session_widget_html_stage_chunks",
    "session_widget_html_stage_begins",
    "notification_intents",
    "notification_deliveries",
    "web_push_subscriptions",
    "task_acknowledgements",
    "settings",
    "scheduled_wakeups",
    "scheduled_provider_actions",
    "provider_account_reset_schedules",
    "provider_action_logs",
    "machine_enrollment_tokens",
    "runtime_incidents",
    "provider_usage_events",
    "provider_usage_producers",
    "user_sessions",
    "browser_device_bindings",
    "user_api_tokens",
    "user_passkeys",
    "admin_passkeys",
    "automations",
    "automation_revisions",
    "automation_runs",
    "automation_run_descendants",
    "automation_capacity_locks",
    "automation_machine_fences",
    "automation_approval_challenges",
    "automation_operation_receipts",
    "automation_notification_intents",
    "automation_notification_deliveries",
    "web_push_subscription_capabilities",
    "automation_notification_prefs",
];

#[derive(Debug, Serialize)]
pub struct StoreCopyReport {
    source_backend: &'static str,
    destination_backend: &'static str,
    tables: BTreeMap<String, u64>,
    total_rows: u64,
    destination_bytes: u64,
    foreign_key_check: &'static str,
    integrity_check: &'static str,
}

#[derive(Debug)]
struct PgColumn {
    name: String,
    data_type: String,
}

fn quote_identifier(identifier: &str) -> Result<String> {
    anyhow::ensure!(
        !identifier.is_empty()
            && identifier
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_'),
        "unsafe SQL identifier {identifier:?}"
    );
    Ok(format!("\"{identifier}\""))
}

fn source_column_name<'a>(
    destination: &str,
    source: &'a BTreeMap<String, PgColumn>,
) -> Option<&'a str> {
    if let Some((name, _)) = source.get_key_value(destination) {
        return Some(name);
    }
    // The shipped auth_audit_events schemas use detail (PG jsonb) and
    // detail_json (SQLite text). Keep the exact legacy alias in the copy
    // contract rather than dropping the column or changing a migration.
    if destination == "detail_json" {
        return source
            .get_key_value("detail")
            .filter(|(_, column)| matches!(column.data_type.as_str(), "json" | "jsonb"))
            .map(|(name, _)| name.as_str());
    }
    destination
        .strip_suffix("_ms")
        .and_then(|candidate| source.get_key_value(candidate))
        .map(|(name, _)| name.as_str())
}

fn postgres_projection(destination: &str, source: &BTreeMap<String, PgColumn>) -> Result<String> {
    let source_name = source_column_name(destination, source).with_context(|| {
        format!("SQLite column {destination:?} has no PostgreSQL source column")
    })?;
    let column = source
        .get(source_name)
        .context("resolved PostgreSQL source column disappeared")?;
    let quoted_source = quote_identifier(&column.name)?;
    let expression = if column.data_type == "timestamp with time zone"
        || column.data_type == "timestamp without time zone"
    {
        format!(
            "CASE WHEN {quoted_source} IS NULL THEN NULL ELSE round(extract(epoch FROM {quoted_source}) * 1000)::bigint END"
        )
    } else if column.data_type == "bytea" {
        // Bytes travel as hex inside the JSON transport row; the SQLite
        // insert decodes them back into a BLOB (`sqlite_insert_sql`).
        format!("encode({quoted_source}, 'hex')")
    } else if matches!(column.data_type.as_str(), "json" | "jsonb") {
        // Encode the JSON document as text inside the transport row. Otherwise
        // row_to_json + json_extract collapses JSON null into SQL NULL, which
        // would turn an invalid execution binding into legacy local execution.
        format!("{quoted_source}::text")
    } else {
        quoted_source
    };
    Ok(format!(
        "{expression} AS {}",
        quote_identifier(destination)?
    ))
}

fn ensure_column_contract(
    table: &str,
    source: &BTreeMap<String, PgColumn>,
    destination: &[String],
) -> Result<()> {
    let mapped = destination
        .iter()
        .filter_map(|column| source_column_name(column, source))
        .collect::<BTreeSet<_>>();
    let source_names = source.keys().map(String::as_str).collect::<BTreeSet<_>>();
    anyhow::ensure!(
        mapped == source_names,
        "column set for {table} does not match the copy contract: PostgreSQL {source_names:?}, mapped by SQLite {mapped:?}"
    );
    Ok(())
}

fn sqlite_insert_sql(table: &str, columns: &[String], blobs: &BTreeSet<&str>) -> Result<String> {
    let table = quote_identifier(table)?;
    let quoted = columns
        .iter()
        .map(|column| quote_identifier(column))
        .collect::<Result<Vec<_>>>()?;
    let extracted = columns
        .iter()
        .map(|column| {
            let value = format!("json_extract(?1, '$.\"{column}\"')");
            if blobs.contains(column.as_str()) {
                format!("unhex({value})")
            } else {
                value
            }
        })
        .collect::<Vec<_>>();
    Ok(format!(
        "INSERT INTO {table} ({}) SELECT {}",
        quoted.join(", "),
        extracted.join(", ")
    ))
}

/// The PostgreSQL row select and SQLite insert copying `table`: `bytea`
/// columns travel as hex and are decoded into BLOBs.
fn copy_statements(
    table: &str,
    source_columns: &BTreeMap<String, PgColumn>,
    destination_columns: &[String],
) -> Result<(String, String)> {
    let projections = destination_columns
        .iter()
        .map(|column| postgres_projection(column, source_columns))
        .collect::<Result<Vec<_>>>()?;
    let select_sql = format!(
        "SELECT row_to_json(projected)::text FROM (SELECT {} FROM {}) AS projected",
        projections.join(", "),
        quote_identifier(table)?
    );
    let blobs = destination_columns
        .iter()
        .filter(|column| {
            source_column_name(column, source_columns)
                .and_then(|name| source_columns.get(name))
                .is_some_and(|source| source.data_type == "bytea")
        })
        .map(String::as_str)
        .collect::<BTreeSet<_>>();
    Ok((
        select_sql,
        sqlite_insert_sql(table, destination_columns, &blobs)?,
    ))
}

async fn postgres_tables(source: &mut PgConnection) -> Result<BTreeSet<String>> {
    let rows: Vec<String> = sql::query_scalar(
        r"SELECT table_name
          FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE'
            AND table_name <> '_sqlx_migrations'
          ORDER BY table_name",
    )
    .fetch_all(source)
    .await
    .context("listing PostgreSQL Cowboy tables")?;
    Ok(rows.into_iter().collect())
}

async fn sqlite_tables(destination: &mut SqliteConnection) -> Result<BTreeSet<String>> {
    let rows: Vec<String> = sql::query_scalar(
        r"SELECT name
          FROM sqlite_schema
          WHERE type = 'table'
            AND name NOT LIKE 'sqlite_%'
            AND name <> '_sqlx_migrations'
          ORDER BY name",
    )
    .fetch_all(destination)
    .await
    .context("listing SQLite Cowboy tables")?;
    Ok(rows.into_iter().collect())
}

async fn postgres_columns(
    source: &mut PgConnection,
    table: &str,
) -> Result<BTreeMap<String, PgColumn>> {
    let rows = sql::query(
        r"SELECT column_name, data_type
          FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1
          ORDER BY ordinal_position",
    )
    .bind(table)
    .fetch_all(source)
    .await
    .with_context(|| format!("listing PostgreSQL columns for {table}"))?;
    rows.into_iter()
        .map(|row| {
            let name: String = row.try_get("column_name")?;
            let data_type: String = row.try_get("data_type")?;
            Ok((name.clone(), PgColumn { name, data_type }))
        })
        .collect::<std::result::Result<_, sqlx::Error>>()
        .with_context(|| format!("decoding PostgreSQL columns for {table}"))
}

async fn sqlite_columns(destination: &mut SqliteConnection, table: &str) -> Result<Vec<String>> {
    let sql = format!("PRAGMA table_info({})", quote_identifier(table)?);
    let rows = sql::query(&sql)
        .fetch_all(destination)
        .await
        .with_context(|| format!("listing SQLite columns for {table}"))?;
    rows.into_iter()
        .map(|row| row.try_get("name"))
        .collect::<std::result::Result<_, sqlx::Error>>()
        .with_context(|| format!("decoding SQLite columns for {table}"))
}

/// Copy a complete `PostgreSQL` Cowboy store into a newly created `SQLite` file.
///
/// The source is held in one repeatable-read, read-only transaction. The
/// destination is written in one transaction and is removed on every failure,
/// so a caller can never mistake a partial copy for a cutover candidate.
#[allow(clippy::too_many_lines)] // one fail-closed snapshot/copy/validation transaction
pub async fn postgres_to_sqlite(
    source_url: &str,
    destination_url: &str,
    artifact_dir: PathBuf,
) -> Result<StoreCopyReport> {
    anyhow::ensure!(
        source_url.starts_with("postgres://") || source_url.starts_with("postgresql://"),
        "store-copy source must be PostgreSQL"
    );
    anyhow::ensure!(
        destination_url.starts_with("sqlite:"),
        "store-copy destination must be SQLite"
    );

    let destination_options = SqliteConnectOptions::from_str(destination_url)
        .context("parsing SQLite destination URL")?
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .busy_timeout(Duration::from_secs(5));
    let destination_path = destination_options.get_filename().to_owned();
    anyhow::ensure!(
        destination_path != std::path::Path::new(":memory:"),
        "store-copy requires a file-backed SQLite destination"
    );
    anyhow::ensure!(
        !destination_path.exists(),
        "refusing to overwrite SQLite destination {}",
        destination_path.display()
    );
    let parent = destination_path
        .parent()
        .context("SQLite destination has no parent directory")?;
    anyhow::ensure!(
        parent.is_dir(),
        "SQLite destination parent does not exist: {}",
        parent.display()
    );

    let copy_result = async {
        let sqlite_storage = SqliteStorage::connect(destination_url, artifact_dir).await?;
        sqlite_storage.migrate().await?;
        drop(sqlite_storage);

        let mut source = PgConnection::connect(source_url)
            .await
            .context("connecting to PostgreSQL source")?;
        let mut destination = SqliteConnection::connect_with(&destination_options)
            .await
            .context("connecting to SQLite destination")?;

        let expected: BTreeSet<String> = TABLES.iter().map(|table| (*table).to_owned()).collect();
        let source_tables = postgres_tables(&mut source).await?;
        anyhow::ensure!(
            source_tables == expected,
            "PostgreSQL table set does not match the copy contract: expected {expected:?}, found {source_tables:?}"
        );
        let destination_tables = sqlite_tables(&mut destination).await?;
        anyhow::ensure!(
            destination_tables == expected,
            "SQLite table set does not match the copy contract: expected {expected:?}, found {destination_tables:?}"
        );

        let mut source_transaction = sql::begin_conn(&mut source).await.context("starting source snapshot")?;
        sql::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .execute(&mut *source_transaction)
            .await
            .context("configuring source snapshot")?;
        let core_owned: i64 = sql::query_scalar("SELECT COUNT(*) FROM core_security_authority")
            .fetch_one(&mut *source_transaction).await?;
        anyhow::ensure!(core_owned == 0,
            "store-copy cannot relocate core-owned security; it requires a separate namespace/authority migration");
        let mut destination_transaction = sql::begin_conn(&mut destination)
            .await
            .context("starting SQLite copy transaction")?;
        sql::query("DELETE FROM machines")
            .execute(&mut *destination_transaction)
            .await
            .context("removing SQLite bootstrap Machine row")?;

        let mut copied = BTreeMap::new();
        sql::query("DELETE FROM cardea_operation_capacity")
            .execute(&mut *destination_transaction)
            .await
            .context("removing SQLite bootstrap Cardea capacity row")?;
        for table in TABLES {
            eprintln!("copying {table}...");
            let source_columns = postgres_columns(&mut source_transaction, table).await?;
            let destination_columns = sqlite_columns(&mut destination_transaction, table).await?;
            ensure_column_contract(table, &source_columns, &destination_columns)?;
            let (select_sql, insert_sql) =
                copy_statements(table, &source_columns, &destination_columns)?;
            let mut rows = sql::query_scalar::<_, String>(&select_sql)
                .fetch(&mut *source_transaction);
            let mut count = 0_u64;
            while let Some(row) = rows
                .try_next()
                .await
                .with_context(|| format!("reading PostgreSQL row from {table}"))?
            {
                sql::query(&insert_sql)
                    .bind(row)
                    .execute(&mut *destination_transaction)
                    .await
                    .with_context(|| format!("writing SQLite row to {table}"))?;
                count = count.saturating_add(1);
                if count.is_multiple_of(10_000) {
                    eprintln!("copied {table}: {count} rows");
                }
            }
            drop(rows);
            copied.insert((*table).to_owned(), count);
            eprintln!("copied {table}: {count} rows complete");
        }

        sql::commit(destination_transaction)
            .await
            .context("committing SQLite copy")?;

        for (table, source_count) in &copied {
            let sql = format!("SELECT COUNT(*) FROM {}", quote_identifier(table)?);
            let destination_count: i64 = sql::query_scalar(&sql)
                .fetch_one(&mut destination)
                .await
                .with_context(|| format!("counting copied SQLite table {table}"))?;
            anyhow::ensure!(
                u64::try_from(destination_count).ok() == Some(*source_count),
                "row-count mismatch for {table}: source {source_count}, destination {destination_count}"
            );
        }

        let foreign_key_violations = sql::query("PRAGMA foreign_key_check")
            .fetch_all(&mut destination)
            .await
            .context("checking SQLite foreign keys")?;
        anyhow::ensure!(
            foreign_key_violations.is_empty(),
            "SQLite foreign_key_check reported {} violation(s)",
            foreign_key_violations.len()
        );
        let integrity: String = sql::query_scalar("PRAGMA quick_check")
            .fetch_one(&mut destination)
            .await
            .context("checking SQLite database integrity")?;
        anyhow::ensure!(integrity == "ok", "SQLite quick_check failed: {integrity}");
        sql::rollback(source_transaction)
            .await
            .context("closing PostgreSQL source snapshot")?;
        destination.close().await.context("closing SQLite destination")?;

        let destination_bytes = std::fs::metadata(&destination_path)
            .with_context(|| format!("reading {} metadata", destination_path.display()))?
            .len();
        let total_rows = copied.values().copied().sum();
        Ok(StoreCopyReport {
            source_backend: "postgresql",
            destination_backend: "sqlite",
            tables: copied,
            total_rows,
            destination_bytes,
            foreign_key_check: "ok",
            integrity_check: "ok",
        })
    }
    .await;

    if copy_result.is_err() {
        let _ = std::fs::remove_file(&destination_path);
        let mut wal = destination_path.as_os_str().to_owned();
        wal.push("-wal");
        let _ = std::fs::remove_file(PathBuf::from(wal));
        let mut shm = destination_path.as_os_str().to_owned();
        shm.push("-shm");
        let _ = std::fs::remove_file(PathBuf::from(shm));
    }
    copy_result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn copy_contract_covers_the_complete_migrated_schema() {
        let mut destination = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        sqlx::migrate!("../../migrations/sqlite")
            .run(&mut destination)
            .await
            .unwrap();
        let expected: BTreeSet<String> = TABLES.iter().map(|name| (*name).to_owned()).collect();
        assert_eq!(
            expected.len(),
            TABLES.len(),
            "copy order contains duplicate tables"
        );
        assert_eq!(sqlite_tables(&mut destination).await.unwrap(), expected);
    }

    #[tokio::test]
    #[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
    async fn postgres_copy_keeps_execution_binding_json_distinct_from_sql_null() {
        let url = std::env::var("COWBOY_TEST_POSTGRES_URL").expect("isolated database URL");
        let mut source = PgConnection::connect(&url).await.unwrap();
        let mut destination = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        sql::query("CREATE TEMP TABLE sample (id INTEGER, execution_binding JSONB)")
            .execute(&mut source)
            .await
            .unwrap();
        sql::query("CREATE TABLE sample (id INTEGER, execution_binding TEXT CHECK (execution_binding IS NULL OR json_valid(execution_binding)))")
            .execute(&mut destination).await.unwrap();
        let records = [
            None,
            Some(serde_json::Value::Null),
            Some(crate::execution_environment::fixture().record().clone()),
            Some(serde_json::json!({ "schema": 99, "retain": [true, "future"] })),
            Some(serde_json::json!("unknown")),
            Some(serde_json::json!(true)),
            Some(serde_json::json!(42)),
        ];
        for (id, record) in records.iter().enumerate() {
            sql::query("INSERT INTO sample VALUES ($1, $2)")
                .bind(i32::try_from(id).unwrap())
                .bind(record)
                .execute(&mut source)
                .await
                .unwrap();
        }
        let columns = vec!["id".to_owned(), "execution_binding".to_owned()];
        let source_columns = BTreeMap::from([
            (
                "id".into(),
                PgColumn {
                    name: "id".into(),
                    data_type: "integer".into(),
                },
            ),
            (
                "execution_binding".into(),
                PgColumn {
                    name: "execution_binding".into(),
                    data_type: "jsonb".into(),
                },
            ),
        ]);
        let projections = columns
            .iter()
            .map(|name| postgres_projection(name, &source_columns).unwrap())
            .collect::<Vec<_>>()
            .join(", ");
        let rows: Vec<String> = sql::query_scalar(&format!(
            "SELECT row_to_json(projected)::text FROM (SELECT {projections} FROM sample) AS projected"
        )).fetch_all(&mut source).await.unwrap();
        for row in rows {
            sql::query(&sqlite_insert_sql("sample", &columns, &BTreeSet::new()).unwrap())
                .bind(row)
                .execute(&mut destination)
                .await
                .unwrap();
        }
        let copied: Vec<Option<serde_json::Value>> =
            sql::query_scalar("SELECT execution_binding FROM sample ORDER BY id")
                .fetch_all(&mut destination)
                .await
                .unwrap();
        assert_eq!(copied, records);
    }

    #[test]
    fn timestamp_columns_map_to_millisecond_destinations() {
        let source = BTreeMap::from([
            (
                "created_at".to_owned(),
                PgColumn {
                    name: "created_at".to_owned(),
                    data_type: "timestamp with time zone".to_owned(),
                },
            ),
            (
                "fire_at_ms".to_owned(),
                PgColumn {
                    name: "fire_at_ms".to_owned(),
                    data_type: "bigint".to_owned(),
                },
            ),
        ]);
        assert!(
            postgres_projection("created_at_ms", &source)
                .unwrap()
                .contains("extract(epoch FROM \"created_at\") * 1000")
        );
        assert_eq!(
            postgres_projection("fire_at_ms", &source).unwrap(),
            "\"fire_at_ms\" AS \"fire_at_ms\""
        );
        ensure_column_contract(
            "scheduled_wakeups",
            &source,
            &["created_at_ms".to_owned(), "fire_at_ms".to_owned()],
        )
        .unwrap();
    }

    #[test]
    fn column_contract_rejects_an_unmapped_source_column() {
        let source = BTreeMap::from([
            (
                "id".to_owned(),
                PgColumn {
                    name: "id".to_owned(),
                    data_type: "text".to_owned(),
                },
            ),
            (
                "legacy".to_owned(),
                PgColumn {
                    name: "legacy".to_owned(),
                    data_type: "text".to_owned(),
                },
            ),
        ]);
        let error = ensure_column_contract("sample", &source, &["id".to_owned()]).unwrap_err();
        assert!(error.to_string().contains("legacy"));
    }

    #[test]
    fn audit_detail_keeps_its_legacy_sqlite_column_name() {
        let source = BTreeMap::from([(
            "detail".to_owned(),
            PgColumn {
                name: "detail".to_owned(),
                data_type: "jsonb".to_owned(),
            },
        )]);
        ensure_column_contract("auth_audit_events", &source, &["detail_json".to_owned()]).unwrap();
        assert_eq!(
            postgres_projection("detail_json", &source).unwrap(),
            "\"detail\"::text AS \"detail_json\""
        );
    }

    #[tokio::test]
    async fn sqlite_json_insert_preserves_scalars_objects_and_nulls() {
        let mut connection = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        sql::query(
            "CREATE TABLE sample (id INTEGER, enabled INTEGER, payload TEXT CHECK(json_valid(payload)), optional TEXT)",
        )
        .execute(&mut connection)
        .await
        .unwrap();
        let columns = vec![
            "id".to_owned(),
            "enabled".to_owned(),
            "payload".to_owned(),
            "optional".to_owned(),
        ];
        sql::query(&sqlite_insert_sql("sample", &columns, &BTreeSet::new()).unwrap())
            .bind(r#"{"id":7,"enabled":true,"payload":{"answer":42},"optional":null}"#)
            .execute(&mut connection)
            .await
            .unwrap();
        let row = sql::query("SELECT id, enabled, payload, optional FROM sample")
            .fetch_one(&mut connection)
            .await
            .unwrap();
        assert_eq!(row.get::<i64, _>("id"), 7);
        assert_eq!(row.get::<i64, _>("enabled"), 1);
        assert_eq!(row.get::<String, _>("payload"), r#"{"answer":42}"#);
        assert_eq!(row.get::<Option<String>, _>("optional"), None);
    }

    /// PostgreSQL `bytea` (HTML widget sources) travels as hex and lands as
    /// the same SQLite BLOB, NULL included.
    #[tokio::test]
    async fn sqlite_blob_columns_decode_hex_transport() {
        let mut connection = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        sql::query("CREATE TABLE sample (id INTEGER, html BLOB NOT NULL, frame_css BLOB)")
            .execute(&mut connection)
            .await
            .unwrap();
        let columns = vec!["id".to_owned(), "html".to_owned(), "frame_css".to_owned()];
        let source = BTreeMap::from([(
            "html".to_owned(),
            PgColumn {
                name: "html".to_owned(),
                data_type: "bytea".to_owned(),
            },
        )]);
        assert_eq!(
            postgres_projection("html", &source).unwrap(),
            "encode(\"html\", 'hex') AS \"html\""
        );
        let blobs = BTreeSet::from(["html", "frame_css"]);
        sql::query(&sqlite_insert_sql("sample", &columns, &blobs).unwrap())
            .bind(r#"{"id":1,"html":"3c2100ff","frame_css":null}"#)
            .execute(&mut connection)
            .await
            .unwrap();
        let row = sql::query("SELECT html, frame_css FROM sample")
            .fetch_one(&mut connection)
            .await
            .unwrap();
        assert_eq!(row.get::<Vec<u8>, _>("html"), vec![0x3c, 0x21, 0x00, 0xff]);
        assert_eq!(row.get::<Option<Vec<u8>>, _>("frame_css"), None);
    }
}
