//! The restart record for a peer completion watch.
use super::{StorageBackend, Store};
use anyhow::Result;

#[derive(Clone, Debug, PartialEq, Eq, sqlx::FromRow)]
pub struct PeerWatch {
    pub sender: String,
    pub target: String,
    pub prompt: String,
    pub owner: Option<String>,
    pub kind: String,
    pub started_at_ms: i64,
    pub generation: String,
}

impl Store {
    pub async fn insert_peer_watch(&self, watch: &PeerWatch) -> Result<()> {
        let sql = "INSERT INTO peer_watches (sender,target,prompt,owner,kind,started_at_ms,generation) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING";
        macro_rules! insert {
            ($db:expr) => {
                sqlx::query(sql)
                    .bind(&watch.sender)
                    .bind(&watch.target)
                    .bind(&watch.prompt)
                    .bind(&watch.owner)
                    .bind(&watch.kind)
                    .bind(watch.started_at_ms)
                    .bind(&watch.generation)
                    .execute(&$db.pool)
                    .await?
                    .rows_affected()
            };
        }
        match &self.backend {
            StorageBackend::Postgres(db) => insert!(db),
            StorageBackend::Sqlite(db) => insert!(db),
        };
        Ok(())
    }

    pub async fn delete_peer_watch(&self, watch: &PeerWatch) -> Result<()> {
        let sql = "DELETE FROM peer_watches WHERE sender=$1 AND target=$2 AND prompt=$3 AND generation=$4";
        macro_rules! remove {
            ($db:expr) => {
                sqlx::query(sql)
                    .bind(&watch.sender)
                    .bind(&watch.target)
                    .bind(&watch.prompt)
                    .bind(&watch.generation)
                    .execute(&$db.pool)
                    .await?
                    .rows_affected()
            };
        }
        match &self.backend {
            StorageBackend::Postgres(db) => remove!(db),
            StorageBackend::Sqlite(db) => remove!(db),
        };
        Ok(())
    }

    pub async fn peer_watch_exists(
        &self,
        sender: &str,
        target: &str,
        prompt: &str,
        generation: &str,
    ) -> Result<bool> {
        let sql = "SELECT 1 FROM peer_watches WHERE sender=$1 AND target=$2 AND prompt=$3 AND generation=$4";
        macro_rules! exists {
            ($db:expr) => {
                sqlx::query_scalar::<_, i32>(sql)
                    .bind(sender)
                    .bind(target)
                    .bind(prompt)
                    .bind(generation)
                    .fetch_optional(&$db.pool)
                    .await?
            };
        }
        Ok(match &self.backend {
            StorageBackend::Postgres(db) => exists!(db),
            StorageBackend::Sqlite(db) => exists!(db),
        }
        .is_some())
    }

    pub async fn peer_watches_before_generation(&self, generation: &str) -> Result<Vec<PeerWatch>> {
        let sql = "SELECT sender,target,prompt,owner,kind,started_at_ms,generation FROM peer_watches WHERE generation <> $1 ORDER BY started_at_ms,sender,target,prompt,generation";
        macro_rules! list {
            ($db:expr) => {
                sqlx::query_as(sql)
                    .bind(generation)
                    .fetch_all(&$db.pool)
                    .await?
            };
        }
        Ok(match &self.backend {
            StorageBackend::Postgres(db) => list!(db),
            StorageBackend::Sqlite(db) => list!(db),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sqlite_peer_watch_restart_records() {
        exercise("sqlite::memory:").await;
    }

    #[tokio::test]
    #[ignore = "run nix develop -c just test-postgres (owns an isolated database)"]
    async fn postgres_peer_watch_restart_records() {
        exercise(&std::env::var("COWBOY_TEST_POSTGRES_URL").unwrap()).await;
    }

    async fn exercise(url: &str) {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::connect(url, directory.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        let old = PeerWatch {
            sender: "planner".into(),
            target: "executor".into(),
            prompt: "initial:executor".into(),
            owner: Some("owner".into()),
            kind: "create".into(),
            started_at_ms: 1_000,
            generation: "old".into(),
        };
        let current = PeerWatch {
            generation: "current".into(),
            ..old.clone()
        };
        store.insert_peer_watch(&old).await.unwrap();
        store.insert_peer_watch(&old).await.unwrap();
        store.insert_peer_watch(&current).await.unwrap();
        assert_eq!(
            store
                .peer_watches_before_generation("current")
                .await
                .unwrap(),
            vec![old.clone()]
        );
        assert!(
            store
                .peer_watch_exists("planner", "executor", "initial:executor", "old")
                .await
                .unwrap()
        );
        assert!(
            !store
                .peer_watch_exists("other", "executor", "initial:executor", "old")
                .await
                .unwrap()
        );
        store.delete_peer_watch(&old).await.unwrap();
        assert!(
            store
                .peer_watches_before_generation("current")
                .await
                .unwrap()
                .is_empty()
        );
        assert!(
            store
                .peer_watch_exists("planner", "executor", "initial:executor", "current")
                .await
                .unwrap()
        );
    }
}
