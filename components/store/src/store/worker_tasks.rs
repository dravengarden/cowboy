use anyhow::Result;
use cowboy_wire::worker_task::{Report, Source};

use super::{PostgresStorage, SqliteStorage, StorageBackend, Store};

#[derive(Clone, Debug, sqlx::FromRow)]
struct Row {
    worker_incarnation: String,
    source_rev: i64,
    source_kind: String,
    worker_exited: bool,
    observations_json: String,
}

#[derive(Clone, Debug)]
pub struct Observation {
    pub worker_incarnation: String,
    pub source_rev: i64,
    pub worker_exited: bool,
    pub report: Report,
}

fn stored_report(report: &Report) -> serde_json::Result<String> {
    if report.source == Source::RemoteClaudeKeeper {
        // Keep the JSON readable by Controllers that only know the previous
        // sources. They treat this report as observation-only. The indexed
        // source_kind retains the exact keeper identity for newer readers.
        return serde_json::to_string(&Report {
            source: Source::DirectNativeObserved,
            ..report.clone()
        });
    }
    serde_json::to_string(report)
}

impl Store {
    pub async fn active_task_session_ids(&self) -> Result<Vec<String>> {
        match &self.backend {
            StorageBackend::Postgres(db) => db.active_task_session_ids().await,
            StorageBackend::Sqlite(db) => db.active_task_session_ids().await,
        }
    }

    pub async fn observe_worker_tasks(
        &self,
        session: &str,
        worker: &str,
        revision: u64,
        report: &Report,
    ) -> Result<bool> {
        anyhow::ensure!(!report.owner.is_empty() && report.owner.len() <= 256);
        anyhow::ensure!(report.tasks.len() <= 256);
        let revision = i64::try_from(revision)?;
        match &self.backend {
            StorageBackend::Postgres(db) => {
                db.observe_worker_tasks(session, worker, revision, report)
                    .await
            }
            StorageBackend::Sqlite(db) => {
                db.observe_worker_tasks(session, worker, revision, report)
                    .await
            }
        }
    }

    pub async fn worker_task_observations(&self, session: &str) -> Result<Vec<Observation>> {
        let rows = match &self.backend {
            StorageBackend::Postgres(db) => db.worker_task_observations(session).await,
            StorageBackend::Sqlite(db) => db.worker_task_observations(session).await,
        }?;
        rows.into_iter()
            .map(|row| {
                let mut report: Report = serde_json::from_str(&row.observations_json)?;
                if row.source_kind == Source::RemoteClaudeKeeper.as_str() {
                    report.source = Source::RemoteClaudeKeeper;
                }
                Ok(Observation {
                    worker_incarnation: row.worker_incarnation,
                    source_rev: row.source_rev,
                    worker_exited: row.worker_exited,
                    report,
                })
            })
            .collect()
    }

    pub async fn observe_worker_tasks_exit(
        &self,
        session: &str,
        worker: &str,
        revision: u64,
    ) -> Result<()> {
        let revision = i64::try_from(revision)?;
        match &self.backend {
            StorageBackend::Postgres(db) => {
                db.observe_worker_tasks_exit(session, worker, revision)
                    .await
            }
            StorageBackend::Sqlite(db) => {
                db.observe_worker_tasks_exit(session, worker, revision)
                    .await
            }
        }
    }
}

macro_rules! queries {
    ($backend:ty, $deleted:literal) => {
        impl $backend {
            async fn active_task_session_ids(&self) -> Result<Vec<String>> {
                Ok(sqlx::query_scalar(
                    "SELECT session_id FROM background_commands WHERE state IN ('starting','running','stopping')
                     UNION SELECT parent_session_id FROM subagent_sessions WHERE state IN ('starting','running')
                     UNION SELECT parent_session_id FROM managed_agent_calls WHERE state IN ('queued','starting','running','waiting_input','stopping')
                     UNION SELECT session_id FROM session_worker_task_observations WHERE NOT worker_exited",
                ).fetch_all(&self.pool).await?)
            }

            async fn observe_worker_tasks(
                &self, session: &str, worker: &str, revision: i64, report: &Report,
            ) -> Result<bool> {
                let write = sqlx::query(concat!(
                    "INSERT INTO session_worker_task_observations (session_id, worker_incarnation,
                       source_rev, source_kind, owner_acp_session_id, clear_generation, observations_json)
                     SELECT s.id, $2, $3, $4, $5, COALESCE(c.generation, 0), $6
                     FROM sessions s LEFT JOIN session_widget_clears c ON c.session_id = s.id
                     WHERE s.id = $1 AND s.", $deleted, " IS NULL
                       AND NOT EXISTS (SELECT 1 FROM session_worker_task_observations old
                         WHERE old.session_id = s.id AND old.worker_incarnation = $2
                           AND (old.clear_generation <> COALESCE(c.generation, 0) OR old.worker_exited))
                     ON CONFLICT (session_id, worker_incarnation, source_kind, owner_acp_session_id)
                     DO UPDATE SET source_rev = excluded.source_rev,
                       observations_json = excluded.observations_json
                     WHERE session_worker_task_observations.source_rev < excluded.source_rev
                       AND session_worker_task_observations.clear_generation = excluded.clear_generation
                       AND NOT session_worker_task_observations.worker_exited"
                ))
                .bind(session).bind(worker).bind(revision).bind(report.source.as_str()).bind(&report.owner)
                .bind(stored_report(report)?).execute(&self.pool).await?;
                Ok(write.rows_affected() == 1)
            }

            async fn worker_task_observations(&self, session: &str) -> Result<Vec<Row>> {
                Ok(sqlx::query_as(concat!(
                    "SELECT observation.worker_incarnation, observation.source_rev, observation.source_kind, observation.worker_exited,
                       observation.observations_json
                     FROM session_worker_task_observations observation
                     JOIN sessions s ON s.id = observation.session_id
                     LEFT JOIN session_widget_clears c ON c.session_id = s.id
                     WHERE s.id = $1 AND s.", $deleted, " IS NULL
                       AND COALESCE(c.generation, 0) = observation.clear_generation"
                )).bind(session).fetch_all(&self.pool).await?)
            }

            async fn observe_worker_tasks_exit(&self, session: &str, worker: &str, revision: i64) -> Result<()> {
                sqlx::query(
                    "UPDATE session_worker_task_observations SET worker_exited = TRUE, source_rev = $3
                     WHERE session_id = $1 AND worker_incarnation = $2 AND source_rev <= $3"
                ).bind(session).bind(worker).bind(revision).execute(&self.pool).await?;
                Ok(())
            }
        }
    };
}

queries!(PostgresStorage, "deleted_at");
queries!(SqliteStorage, "deleted_at_ms");

#[cfg(test)]
mod tests {
    use super::*;
    use cowboy_wire::worker_task::{EntityType, Status, Task, TaskKind};
    use serde_json::json;

    #[test]
    fn worker_tasks_legacy_and_extended_observations_json() {
        // Simulate a reader with only the legacy task fields.
        #[derive(serde::Deserialize)]
        struct LegacyTask {
            task_id: String,
            status: Status,
        }
        let legacy_json = json!({
            "source": "direct_native_observed",
            "owner": "native",
            "tasks": [{
                "entity_type": "tool", "task_id": "timer", "status": "running",
                "title": "Timer", "assignment_generation": null, "outcome": null
            }],
            "observed_at_ms": 100,
            "fresh": true
        });
        let mut report: Report = serde_json::from_value(legacy_json.clone()).unwrap();
        assert_eq!(serde_json::to_value(&report).unwrap(), legacy_json);
        let task = &mut report.tasks[0];
        assert_eq!(
            (
                task.task_kind,
                task.started_at_ms,
                task.due_at_ms,
                &task.detail
            ),
            (None, None, None, &None)
        );
        task.task_kind = Some(TaskKind::Timer);
        task.started_at_ms = Some(90);
        task.due_at_ms = Some(200);
        task.detail = Some("Reminder".into());
        let mut extended: serde_json::Value =
            serde_json::from_str(&stored_report(&report).unwrap()).unwrap();
        extended["tasks"][0]["future_field"] = json!("ignored");
        assert_eq!(
            serde_json::from_value::<Report>(extended.clone()).unwrap(),
            report
        );
        let old: LegacyTask = serde_json::from_value(extended["tasks"][0].clone()).unwrap();
        assert_eq!(old.task_id, "timer");
        assert_eq!(old.status, Status::Running);
    }

    async fn durable_observations(url: &str) {
        let root = tempfile::tempdir().unwrap();
        let id = format!("tasks-{}", uuid::Uuid::new_v4());
        let store = Store::connect(url, root.path().join("artifacts"))
            .await
            .unwrap();
        store.migrate().await.unwrap();
        store
            .insert_session(
                &serde_json::from_value(json!({
                    "id": id, "provider": "antigravity", "machine_id": "hawk", "cwd": "/tmp",
                    "title": "task fixture", "origin": "api", "status": "running"
                }))
                .unwrap(),
            )
            .await
            .unwrap();
        let mut report = Report {
            source: Source::DirectNativeObserved,
            owner: "native".into(),
            tasks: vec![Task {
                entity_type: EntityType::Tool,
                task_id: "timer".into(),
                assignment_generation: Some(2),
                can_cancel_terminal: false,
                status: Status::Running,
                title: "Timer".into(),
                outcome: None,
                task_kind: Some(TaskKind::Timer),
                started_at_ms: Some(90),
                due_at_ms: Some(200),
                detail: Some("Inspect the fixture".into()),
            }],
            observed_at_ms: 100,
            fresh: true,
        };
        assert!(
            store
                .observe_worker_tasks(&id, "worker", 3, &report)
                .await
                .unwrap()
        );
        drop(store);
        let restored = Store::connect(url, root.path().join("artifacts"))
            .await
            .unwrap();
        let rows = restored.worker_task_observations(&id).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].report, report);
        report.tasks[0].status = Status::Done;
        assert!(
            restored
                .observe_worker_tasks(&id, "worker", 4, &report)
                .await
                .unwrap()
        );
        report.tasks[0].status = Status::Running;
        assert!(
            !restored
                .observe_worker_tasks(&id, "worker", 3, &report)
                .await
                .unwrap()
        );
        assert_eq!(
            restored.worker_task_observations(&id).await.unwrap()[0]
                .report
                .tasks[0]
                .status,
            Status::Done
        );
        restored
            .clear_conversation(&id, 110, None, None, None)
            .await
            .unwrap();
        assert!(
            restored
                .worker_task_observations(&id)
                .await
                .unwrap()
                .is_empty()
        );
        assert!(
            !restored
                .observe_worker_tasks(&id, "worker", 5, &report)
                .await
                .unwrap()
        );
        verify_keeper_compatibility(&restored, &id, report).await;
    }

    async fn verify_keeper_compatibility(restored: &Store, id: &str, report: Report) {
        let keeper = Report {
            source: Source::RemoteClaudeKeeper,
            tasks: vec![Task {
                entity_type: EntityType::Terminal,
                can_cancel_terminal: true,
                task_kind: None,
                due_at_ms: None,
                ..report.tasks[0].clone()
            }],
            ..report
        };
        assert!(
            restored
                .observe_worker_tasks(id, "next-worker", 1, &keeper)
                .await
                .unwrap()
        );
        let persisted = match &restored.backend {
            StorageBackend::Postgres(db) => db.worker_task_observations(id).await,
            StorageBackend::Sqlite(db) => db.worker_task_observations(id).await,
        }
        .unwrap();
        assert_eq!(persisted.len(), 1);
        assert_eq!(persisted[0].source_kind, "remote_claude_keeper");
        let compatible: Report = serde_json::from_str(&persisted[0].observations_json).unwrap();
        assert_eq!(compatible.source, Source::DirectNativeObserved);
        assert_eq!(
            restored.worker_task_observations(id).await.unwrap()[0].report,
            keeper
        );
    }

    #[tokio::test]
    async fn sqlite_worker_task_observations_survive_restart() {
        let dir = tempfile::tempdir().unwrap();
        durable_observations(&format!(
            "sqlite://{}",
            dir.path().join("store.db").display()
        ))
        .await;
    }

    #[tokio::test]
    #[ignore = "run nix develop -c just test-postgres"]
    async fn postgres_worker_task_observations_survive_restart() {
        durable_observations(&std::env::var("COWBOY_TEST_POSTGRES_URL").unwrap()).await;
    }
}
