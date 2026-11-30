//! Versions of an `html_app` widget (docs/widget-html.md §9.2). Each row names
//! the content-addressed source artifact (`<html_sha256>.html`) of one version
//! and the widget revision that published it. A version is appended in the
//! same transaction as the widget write that changed the source, the oldest
//! beyond `HTML_VERSIONS_PER_WIDGET` is dropped there, and the write is
//! refused when the session would hold more than `HTML_BYTES_PER_SESSION`.
use super::super::{StorageBackend, Store};
use anyhow::Result;
use serde_json::Value;

/// Versions one widget retains; publishing another drops the oldest.
pub const HTML_VERSIONS_PER_WIDGET: i64 = 50;
/// Stored HTML (and, later, frame CSS) bytes of one session's versions.
pub const HTML_BYTES_PER_SESSION: i64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub struct HtmlVersion {
    pub version: i64,
    /// The widget revision that published this version.
    pub revision: i64,
    pub html_sha256: String,
    pub bytes: i64,
    /// The node's stamped `design`, when it had one.
    pub design: Option<Value>,
    pub warnings: Option<Value>,
    pub created_at_ms: i64,
}

/// A version to record with a widget write; the store fills in the revision.
#[derive(Debug, Clone, PartialEq)]
pub struct HtmlVersionWrite {
    pub version: i64,
    pub html_sha256: String,
    pub bytes: i64,
    pub design: Option<Value>,
    pub warnings: Option<Value>,
}

type Row = (i64, i64, String, i64, Option<String>, Option<String>, i64);

const COLUMNS: &str =
    "version, revision, html_sha256, bytes, design_json, warnings_json, created_at_ms";

fn version(row: Row) -> Result<HtmlVersion> {
    let (version, revision, html_sha256, bytes, design, warnings, created_at_ms) = row;
    let parse = |text: Option<String>| -> Result<Option<Value>> {
        text.map(|text| serde_json::from_str(&text))
            .transpose()
            .map_err(Into::into)
    };
    Ok(HtmlVersion {
        version,
        revision,
        html_sha256,
        bytes,
        design: parse(design)?,
        warnings: parse(warnings)?,
        created_at_ms,
    })
}

pub(crate) fn encoded(value: Option<&Value>) -> Result<Option<String>> {
    value
        .map(serde_json::to_string)
        .transpose()
        .map_err(Into::into)
}

/// Records `write` at `revision` inside the widget write's transaction, drops
/// the versions beyond the retention bound and reports whether the session
/// stays within its byte bound (the caller rolls back on `false`) and the
/// digests of the dropped versions, which the caller reclaims after commit.
macro_rules! record_html_version {
    ($tx:expr, $session:expr, $widget:expr, $revision:expr, $write:expr, $now:expr) => {{
        use $crate::store::session_widgets::html_versions::{
            HTML_BYTES_PER_SESSION, HTML_VERSIONS_PER_WIDGET, HtmlVersionWrite, encoded,
        };
        let write: &HtmlVersionWrite = $write;
        sqlx::query(
            "INSERT INTO session_widget_html_versions \
             (session_id, widget_id, version, revision, html_sha256, bytes, design_json, warnings_json, created_at_ms) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind($session)
        .bind($widget)
        .bind(write.version)
        .bind($revision)
        .bind(&write.html_sha256)
        .bind(write.bytes)
        .bind(encoded(write.design.as_ref())?)
        .bind(encoded(write.warnings.as_ref())?)
        .bind($now)
        .execute(&mut *$tx)
        .await?;
        let retired: Vec<(String,)> = sqlx::query_as(
            "DELETE FROM session_widget_html_versions \
             WHERE session_id = $1 AND widget_id = $2 AND version <= $3 RETURNING html_sha256",
        )
        .bind($session)
        .bind($widget)
        .bind(write.version - HTML_VERSIONS_PER_WIDGET)
        .fetch_all(&mut *$tx)
        .await?;
        // Versions a predecessor's Clear left behind (cleared widgets) do
        // not count; the collector deletes them.
        let (bytes,): (i64,) = sqlx::query_as(
            $crate::store::session_widgets::clears::LIVE_HTML_BYTES,
        )
        .bind($session)
        .fetch_one(&mut *$tx)
        .await?;
        (
            bytes <= HTML_BYTES_PER_SESSION,
            retired.into_iter().map(|(sha,)| sha).collect::<Vec<String>>(),
        )
    }};
}
pub(super) use record_html_version;

/// Orders installing HTML objects against reclaiming them, across sessions.
/// Objects are content-addressed, so two sessions' versions can name the
/// same one, while the widget write order is per session. An install holds
/// the fence shared from storing the object until its row committed (or the
/// write failed); a reclaim holds it exclusively while it decides that no row
/// names an object and unlinks it. So no reclaim ever runs between another
/// session's install and the commit of the row that names it.
static HTML_OBJECTS: tokio::sync::RwLock<()> = tokio::sync::RwLock::const_new(());

impl Store {
    /// The shared side of the HTML object fence, held by a write from before
    /// it installs a version's object until its transaction finished.
    pub async fn html_install_fence(&self) -> tokio::sync::RwLockReadGuard<'static, ()> {
        HTML_OBJECTS.read().await
    }

    /// Versions of a widget, newest first, below `before` when given.
    pub async fn session_widget_html_versions(
        &self,
        session_id: &str,
        widget_id: &str,
        before: Option<i64>,
        limit: i64,
    ) -> Result<Vec<HtmlVersion>> {
        let sql = format!(
            "SELECT {COLUMNS} FROM session_widget_html_versions \
             WHERE session_id = $1 AND widget_id = $2 AND ($3 IS NULL OR version < $3) \
             ORDER BY version DESC LIMIT $4"
        );
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, Row>(&sql)
                    .bind(session_id)
                    .bind(widget_id)
                    .bind(before)
                    .bind(limit)
                    .fetch_all(&$db.pool)
                    .await?
            };
        }
        let rows = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        rows.into_iter().map(version).collect()
    }

    /// One retained version of a widget.
    pub async fn session_widget_html_version(
        &self,
        session_id: &str,
        widget_id: &str,
        number: i64,
    ) -> Result<Option<HtmlVersion>> {
        let sql = format!(
            "SELECT {COLUMNS} FROM session_widget_html_versions \
             WHERE session_id = $1 AND widget_id = $2 AND version = $3"
        );
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, Row>(&sql)
                    .bind(session_id)
                    .bind(widget_id)
                    .bind(number)
                    .fetch_optional(&$db.pool)
                    .await?
            };
        }
        let row = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        row.map(version).transpose()
    }

    /// Digests of the HTML objects the session's version rows name, captured
    /// before a Clear so their objects can be reclaimed once it committed.
    pub async fn session_html_objects(&self, session_id: &str) -> Result<Vec<String>> {
        let sql =
            "SELECT DISTINCT html_sha256 FROM session_widget_html_versions WHERE session_id = $1";
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, (String,)>(sql)
                    .bind(session_id)
                    .fetch_all(&$db.pool)
                    .await?
            };
        }
        let rows = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        Ok(rows.into_iter().map(|(sha,)| sha).collect())
    }

    /// Remove at once each candidate HTML object that no version row (of any
    /// session) names any more, instead of leaving it for the collector's
    /// grace period. Returns how many objects went.
    ///
    /// Runs under the exclusive HTML object fence: every install holds it
    /// shared from storing its object until its transaction finished, so
    /// while this runs no writer of any session has an object installed
    /// whose row is not yet visible. The caller must not hold the fence. A
    /// failed lookup keeps the object for the collector.
    pub async fn reclaim_html_objects(&self, candidates: &[String]) -> Result<u64> {
        if candidates.is_empty() {
            return Ok(0);
        }
        let _fence = HTML_OBJECTS.write().await;
        let sql = "SELECT COUNT(*) FROM session_widget_html_versions WHERE html_sha256 = $1";
        let mut removed = 0_u64;
        let mut seen = std::collections::HashSet::new();
        for sha in candidates.iter().filter(|sha| seen.insert(sha.as_str())) {
            macro_rules! count {
                ($db:expr) => {
                    sqlx::query_as::<_, (i64,)>(sql)
                        .bind(sha)
                        .fetch_one(&$db.pool)
                        .await?
                };
            }
            let (rows,) = match &self.backend {
                StorageBackend::Postgres(db) => count!(db),
                StorageBackend::Sqlite(db) => count!(db),
            };
            if rows == 0
                && self
                    .artifacts()
                    .reclaim_private(sha, crate::artifacts::PrivateKind::Html)?
            {
                removed += 1;
            }
        }
        Ok(removed)
    }

    /// The number the widget's next version takes. Numbers are never reused,
    /// including after pruning.
    pub async fn next_session_widget_html_version(
        &self,
        session_id: &str,
        widget_id: &str,
    ) -> Result<i64> {
        let sql = "SELECT CAST(COALESCE(MAX(version), 0) AS BIGINT) FROM session_widget_html_versions \
                   WHERE session_id = $1 AND widget_id = $2";
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, (i64,)>(sql)
                    .bind(session_id)
                    .bind(widget_id)
                    .fetch_one(&$db.pool)
                    .await?
            };
        }
        let (max,) = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        Ok(max + 1)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{PublishOutcome, UpdateOutcome, WidgetWrite};
    use super::*;
    use serde_json::json;

    fn write(version: i64, bytes: i64) -> HtmlVersionWrite {
        HtmlVersionWrite {
            version,
            html_sha256: format!("{version:064x}"),
            bytes,
            design: None,
            warnings: (version == 1).then(|| json!({"remote_refs": 2})),
        }
    }

    fn document(version: i64) -> Value {
        json!({"schema":"cowboy.widget/1","title":"T","root":{"type":"html_app","id":"p",
            "title":"P","fallback":"f","html":{"sha256":format!("{version:064x}"),"bytes":10,"version":version}}})
    }

    async fn store() -> (tempfile::TempDir, Store) {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::connect("sqlite::memory:", directory.path().to_owned())
            .await
            .unwrap();
        store.migrate().await.unwrap();
        store
            .insert_session(&super::super::super::storage_contract_tests::session("s1"))
            .await
            .unwrap();
        (directory, store)
    }

    #[tokio::test]
    async fn versions_follow_widget_writes_are_bounded_and_cleared() {
        let (_directory, store) = store().await;
        let PublishOutcome::Committed(widget) = store
            .publish_session_widget_with_html("s1", "a", &document(1), 10, Some(&write(1, 10)))
            .await
            .unwrap()
        else {
            panic!("not committed")
        };
        assert_eq!(widget.revision, 1);
        let first = store
            .session_widget_html_version("s1", "a", 1)
            .await
            .unwrap()
            .unwrap();
        assert_eq!((first.revision, first.bytes), (1, 10));
        assert_eq!(first.warnings, Some(json!({"remote_refs": 2})));
        assert_eq!(
            store
                .next_session_widget_html_version("s1", "a")
                .await
                .unwrap(),
            2
        );
        // A write that keeps the source records no version.
        let UpdateOutcome::Committed(kept) = store
            .update_session_widget_with_html(
                "s1",
                "a",
                1,
                WidgetWrite::Document(document(1)),
                11,
                None,
            )
            .await
            .unwrap()
        else {
            panic!("not committed")
        };
        assert_eq!(kept.revision, 2);
        // A conflicting write records nothing.
        assert_eq!(
            store
                .update_session_widget_with_html(
                    "s1",
                    "a",
                    1,
                    WidgetWrite::Document(document(2)),
                    12,
                    Some(&write(2, 10))
                )
                .await
                .unwrap(),
            UpdateOutcome::Conflict(2)
        );
        assert!(
            store
                .session_widget_html_version("s1", "a", 2)
                .await
                .unwrap()
                .is_none()
        );
        store.clear_events("s1", 0).await.unwrap();
        assert!(
            store
                .session_widget_html_versions("s1", "a", None, 100)
                .await
                .unwrap()
                .is_empty(),
            "Clear drops versions with the widget"
        );
    }

    #[tokio::test]
    async fn the_oldest_versions_beyond_fifty_are_pruned() {
        let (_directory, store) = store().await;
        store
            .publish_session_widget_with_html("s1", "a", &document(1), 10, Some(&write(1, 10)))
            .await
            .unwrap();
        let mut revision = 1;
        for number in 2..=55 {
            let UpdateOutcome::Committed(next) = store
                .update_session_widget_with_html(
                    "s1",
                    "a",
                    revision,
                    WidgetWrite::Document(document(number)),
                    20 + number,
                    Some(&write(number, 10)),
                )
                .await
                .unwrap()
            else {
                panic!("not committed")
            };
            revision = next.revision;
        }
        let page = store
            .session_widget_html_versions("s1", "a", None, 100)
            .await
            .unwrap();
        assert_eq!(page.len(), 50, "the oldest beyond 50 are pruned");
        assert_eq!((page[0].version, page[49].version), (55, 6));
        assert_eq!(page[0].revision, revision);
        let older = store
            .session_widget_html_versions("s1", "a", Some(7), 10)
            .await
            .unwrap();
        assert_eq!(older.iter().map(|v| v.version).collect::<Vec<_>>(), [6]);
        assert_eq!(
            store
                .next_session_widget_html_version("s1", "a")
                .await
                .unwrap(),
            56,
            "numbers are never reused"
        );
    }

    #[tokio::test]
    async fn the_session_byte_bound_refuses_and_rolls_back() {
        let (_directory, store) = store().await;
        let big = HTML_BYTES_PER_SESSION / 2;
        assert!(matches!(
            store
                .publish_session_widget_with_html("s1", "a", &document(1), 10, Some(&write(1, big)))
                .await
                .unwrap(),
            PublishOutcome::Committed(_)
        ));
        assert!(matches!(
            store
                .publish_session_widget_with_html("s1", "b", &document(1), 11, Some(&write(1, big)))
                .await
                .unwrap(),
            PublishOutcome::Committed(_)
        ));
        assert_eq!(
            store
                .publish_session_widget_with_html("s1", "c", &document(1), 12, Some(&write(1, 1)))
                .await
                .unwrap(),
            PublishOutcome::HtmlLimit
        );
        assert!(
            store.session_widget("s1", "c").await.unwrap().is_none(),
            "a refused publish leaves no widget"
        );
        assert_eq!(
            store
                .update_session_widget_with_html(
                    "s1",
                    "a",
                    1,
                    WidgetWrite::Document(document(2)),
                    13,
                    Some(&write(2, 1))
                )
                .await
                .unwrap(),
            UpdateOutcome::HtmlLimit
        );
        let current = store.session_widget("s1", "a").await.unwrap().unwrap();
        assert_eq!(current.revision, 1, "a refused update changes nothing");
        assert!(
            store
                .session_widget_html_version("s1", "a", 2)
                .await
                .unwrap()
                .is_none()
        );
    }
}
