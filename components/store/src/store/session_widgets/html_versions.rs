//! Versions of an `html_app` widget (docs/widget-html.md §9.2, §12.2). Each
//! row holds one version's source bytes (and frame CSS, once design packs
//! stamp it) and the widget revision that published it. Nothing is shared
//! across sessions or widgets: a version is appended in the same transaction
//! as the widget write that changed the source, the oldest beyond
//! `HTML_VERSIONS_PER_WIDGET` is deleted there, Clear deletes a session's
//! rows in its own transaction, and the write is refused when the session
//! would hold more than `HTML_BYTES_PER_SESSION` or the Controller more than
//! its configured total. Deleting a row is the whole reclaim.
use super::super::{StorageBackend, Store};
use anyhow::Result;
use serde_json::Value;

/// Versions one widget retains; publishing another drops the oldest.
pub const HTML_VERSIONS_PER_WIDGET: i64 = 50;
/// Stored HTML and frame CSS bytes of one session's live versions: 64
/// whole sources (`HTML_STAGE_BYTES`).
pub const HTML_BYTES_PER_SESSION: i64 = 256 * 1024 * 1024;

/// Which stored-bytes bound a write would exceed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HtmlBound {
    /// The session's live versions would exceed `HTML_BYTES_PER_SESSION`.
    Session,
    /// Every version the Controller stores would exceed
    /// `widgets.html_bytes_total`.
    Controller,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HtmlVersion {
    pub version: i64,
    /// The widget revision that published this version.
    pub revision: i64,
    pub html_sha256: String,
    pub bytes: i64,
    pub frame_css_bytes: i64,
    /// The node's stamped `design`, when it had one.
    pub design: Option<Value>,
    pub warnings: Option<Value>,
    pub created_at_ms: i64,
}

/// A version to record with a widget write; the store fills in the
/// revision. The bytes are written in the widget write's transaction.
#[derive(Debug, Clone, PartialEq)]
pub struct HtmlVersionWrite {
    pub version: i64,
    pub html_sha256: String,
    pub html: Vec<u8>,
    pub frame_css: Option<Vec<u8>>,
    pub design: Option<Value>,
    pub warnings: Option<Value>,
    /// `widgets.html_bytes_total`, the Controller-wide bound in force.
    pub controller_bytes: i64,
}

impl HtmlVersionWrite {
    /// The bytes this version adds to the stored total.
    #[must_use]
    pub fn stored_bytes(&self) -> i64 {
        let css = self.frame_css.as_ref().map_or(0, Vec::len);
        i64::try_from(self.html.len().saturating_add(css)).unwrap_or(i64::MAX)
    }
}

type Row = (
    i64,
    i64,
    String,
    i64,
    i64,
    Option<String>,
    Option<String>,
    i64,
);

const COLUMNS: &str = "version, revision, html_sha256, bytes, frame_css_bytes, design_json, warnings_json, created_at_ms";

fn version(row: Row) -> Result<HtmlVersion> {
    let (version, revision, html_sha256, bytes, frame_css_bytes, design, warnings, created_at_ms) =
        row;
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
        frame_css_bytes,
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

/// Serializes the Controller-wide byte check of concurrent writers on
/// PostgreSQL (held to commit). SQLite has one writer already.
pub(super) const LOCK_HTML_TOTAL_PG: &str =
    "SELECT pg_advisory_xact_lock(hashtext('cowboy-widget-html-bytes-v1'))";
pub(super) const LOCK_HTML_TOTAL_SQLITE: &str = "SELECT 1";

/// What the Controller-wide bound counts: every version's bytes and every
/// staged upload's (`html_stages`).
pub(super) const TOTAL_HTML_BYTES: &str = "SELECT CAST(\
     (SELECT COALESCE(SUM(bytes + frame_css_bytes), 0) FROM session_widget_html_versions) + \
     (SELECT COALESCE(SUM(bytes), 0) FROM session_widget_html_stages) AS BIGINT)";

/// The bytes of a widget's versions the write at `version` prunes (the
/// oldest beyond `HTML_VERSIONS_PER_WIDGET`).
pub(super) const PRUNED_HTML_BYTES: &str = "SELECT CAST(COALESCE(SUM(bytes + frame_css_bytes), 0) AS BIGINT) \
     FROM session_widget_html_versions WHERE session_id = $1 AND widget_id = $2 AND version <= $3";

/// Records `write` at `revision` inside the widget write's transaction and
/// deletes the versions beyond the retention bound, or reports the bound the
/// write would exceed (the caller rolls back). Both bounds are decided
/// before the body is inserted, from the prospective retained bytes (what is
/// stored, less what this write prunes, plus its own bytes), so a refused
/// write never writes its bytes: no WAL, heap or TOAST tuple is produced for
/// it. The Controller-wide sum is taken under `$total_lock`, held to commit,
/// so two concurrent writers can never both pass on the same headroom.
/// Temporary database growth is therefore bounded by the byte budgets of the
/// writes that pass (and the row caps: 50 versions per widget, pruned in the
/// same transaction, and the session's widget caps).
macro_rules! record_html_version {
    ($tx:expr, $session:expr, $widget:expr, $revision:expr, $write:expr, $now:expr, $total_lock:expr) => {{
        use $crate::store::session_widgets::html_versions::{
            HTML_BYTES_PER_SESSION, HTML_VERSIONS_PER_WIDGET, HtmlBound, HtmlVersionWrite, encoded,
        };
        let write: &HtmlVersionWrite = $write;
        let css_bytes = i64::try_from(write.frame_css.as_ref().map_or(0, Vec::len)).unwrap_or(i64::MAX);
        let prune_through = write.version - HTML_VERSIONS_PER_WIDGET;
        let (pruned,): (i64,) = sqlx::query_as(
            $crate::store::session_widgets::html_versions::PRUNED_HTML_BYTES,
        )
        .bind($session)
        .bind($widget)
        .bind(prune_through)
        .fetch_one(&mut *$tx)
        .await?;
        let added = write.stored_bytes().saturating_sub(pruned);
        // Versions a predecessor's Clear left behind (cleared widgets) do
        // not count toward the session; reconciliation deletes them.
        let (session_bytes,): (i64,) = sqlx::query_as(
            $crate::store::session_widgets::clears::LIVE_HTML_BYTES,
        )
        .bind($session)
        .fetch_one(&mut *$tx)
        .await?;
        let refused = if session_bytes.saturating_add(added) > HTML_BYTES_PER_SESSION {
            Some(HtmlBound::Session)
        } else {
            sqlx::query($total_lock).execute(&mut *$tx).await?;
            let (total,): (i64,) = sqlx::query_as($crate::store::session_widgets::html_versions::TOTAL_HTML_BYTES)
                .fetch_one(&mut *$tx)
                .await?;
            (total.saturating_add(added) > write.controller_bytes).then_some(HtmlBound::Controller)
        };
        if refused.is_none() {
            sqlx::query(
                "DELETE FROM session_widget_html_versions \
                 WHERE session_id = $1 AND widget_id = $2 AND version <= $3",
            )
            .bind($session)
            .bind($widget)
            .bind(prune_through)
            .execute(&mut *$tx)
            .await?;
            sqlx::query(
                "INSERT INTO session_widget_html_versions \
                 (session_id, widget_id, version, revision, html_sha256, bytes, frame_css_bytes, design_json, warnings_json, created_at_ms, html, frame_css) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
            )
            .bind($session)
            .bind($widget)
            .bind(write.version)
            .bind($revision)
            .bind(&write.html_sha256)
            .bind(i64::try_from(write.html.len()).unwrap_or(i64::MAX))
            .bind(css_bytes)
            .bind(encoded(write.design.as_ref())?)
            .bind(encoded(write.warnings.as_ref())?)
            .bind($now)
            .bind(&write.html)
            .bind(write.frame_css.as_deref())
            .execute(&mut *$tx)
            .await?;
        }
        refused
    }};
}
pub(super) use record_html_version;

/// One page of a widget's versions read from a single snapshot together
/// with the widget itself and its oldest retained version, so `current`,
/// the page and `pruned` never mix states of different writes.
#[derive(Debug, Clone, PartialEq)]
pub struct HtmlVersionPage {
    pub widget: super::StoredWidget,
    pub versions: Vec<HtmlVersion>,
    pub oldest: Option<i64>,
}

impl Store {
    /// [`HtmlVersionPage`] of a live widget, or `None` when it is not live.
    pub async fn session_widget_html_version_page(
        &self,
        session_id: &str,
        widget_id: &str,
        before: Option<i64>,
        limit: i64,
    ) -> Result<Option<HtmlVersionPage>> {
        let widget_sql = format!(
            "SELECT {} FROM session_widgets WHERE session_id = $1 AND widget_id = $2 AND cleared = FALSE",
            super::COLUMNS
        );
        let page_sql = format!(
            "SELECT {COLUMNS} FROM session_widget_html_versions \
             WHERE session_id = $1 AND widget_id = $2 AND ($3 IS NULL OR version < $3) \
             ORDER BY version DESC LIMIT $4"
        );
        let oldest_sql = "SELECT MIN(version) FROM session_widget_html_versions \
                          WHERE session_id = $1 AND widget_id = $2";
        macro_rules! read {
            ($db:expr, $begin:expr) => {{
                let mut tx = $db.pool.begin().await?;
                if let Some(begin) = $begin {
                    sqlx::query(begin).execute(&mut *tx).await?;
                }
                let row = sqlx::query_as::<_, super::Row>(&widget_sql)
                    .bind(session_id)
                    .bind(widget_id)
                    .fetch_optional(&mut *tx)
                    .await?;
                let Some(row) = row else {
                    tx.rollback().await?;
                    return Ok(None);
                };
                let rows = sqlx::query_as::<_, Row>(&page_sql)
                    .bind(session_id)
                    .bind(widget_id)
                    .bind(before)
                    .bind(limit)
                    .fetch_all(&mut *tx)
                    .await?;
                let (oldest,): (Option<i64>,) = sqlx::query_as(oldest_sql)
                    .bind(session_id)
                    .bind(widget_id)
                    .fetch_one(&mut *tx)
                    .await?;
                tx.commit().await?;
                (row, rows, oldest)
            }};
        }
        // A read-only REPEATABLE READ transaction on PostgreSQL; a SQLite
        // read transaction keeps the snapshot of its first read.
        let (row, rows, oldest) = match &self.backend {
            StorageBackend::Postgres(db) => read!(
                db,
                Some("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            ),
            StorageBackend::Sqlite(db) => read!(db, None::<&str>),
        };
        Ok(Some(HtmlVersionPage {
            widget: super::widget(row)?,
            versions: rows.into_iter().map(version).collect::<Result<_>>()?,
            oldest,
        }))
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

    /// A retained version's metadata with its source bytes, or with its
    /// frame CSS when `frame_css` is set (`None` bytes when it has none).
    pub async fn session_widget_html_bytes(
        &self,
        session_id: &str,
        widget_id: &str,
        number: i64,
        frame_css: bool,
    ) -> Result<Option<(HtmlVersion, Option<Vec<u8>>)>> {
        let column = if frame_css { "frame_css" } else { "html" };
        let sql = format!(
            "SELECT {COLUMNS}, {column} FROM session_widget_html_versions \
             WHERE session_id = $1 AND widget_id = $2 AND version = $3"
        );
        macro_rules! read {
            ($db:expr) => {{
                use sqlx::Row as _;
                let row = sqlx::query(&sql)
                    .bind(session_id)
                    .bind(widget_id)
                    .bind(number)
                    .fetch_optional(&$db.pool)
                    .await?;
                match row {
                    None => None,
                    Some(row) => Some((
                        (
                            row.try_get::<i64, _>(0)?,
                            row.try_get::<i64, _>(1)?,
                            row.try_get::<String, _>(2)?,
                            row.try_get::<i64, _>(3)?,
                            row.try_get::<i64, _>(4)?,
                            row.try_get::<Option<String>, _>(5)?,
                            row.try_get::<Option<String>, _>(6)?,
                            row.try_get::<i64, _>(7)?,
                        ),
                        row.try_get::<Option<Vec<u8>>, _>(8)?,
                    )),
                }
            }};
        }
        let row = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        row.map(|(row, bytes)| Ok((version(row)?, bytes)))
            .transpose()
    }

    /// Every stored version's and staged upload's bytes across the
    /// Controller, as the Controller-wide bound counts them.
    pub async fn total_html_bytes(&self) -> Result<i64> {
        macro_rules! read {
            ($db:expr) => {
                sqlx::query_as::<_, (i64,)>(TOTAL_HTML_BYTES)
                    .fetch_one(&$db.pool)
                    .await?
            };
        }
        let (total,) = match &self.backend {
            StorageBackend::Postgres(db) => read!(db),
            StorageBackend::Sqlite(db) => read!(db),
        };
        Ok(total)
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
    use super::super::{PublishOutcome, UpdateOutcome, WidgetWrite, WriteExtras};
    use super::*;
    use serde_json::json;

    fn write(version: i64, bytes: i64) -> HtmlVersionWrite {
        HtmlVersionWrite {
            version,
            html_sha256: format!("{version:064x}"),
            html: vec![b'x'; usize::try_from(bytes).unwrap()],
            frame_css: None,
            design: None,
            warnings: (version == 1).then(|| json!({"remote_refs": 2})),
            controller_bytes: i64::MAX,
        }
    }

    fn html(version: &HtmlVersionWrite) -> WriteExtras<'_> {
        WriteExtras {
            html: Some(version),
            ..Default::default()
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
            .publish_session_widget(
                &store.widget_write_now("s1").await.unwrap(),
                "a",
                &document(1),
                10,
                html(&write(1, 10)),
            )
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
        // The bytes live in the row, private to this widget's version.
        let (_, source) = store
            .session_widget_html_bytes("s1", "a", 1, false)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(source, Some(vec![b'x'; 10]));
        let (_, css) = store
            .session_widget_html_bytes("s1", "a", 1, true)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(css, None);
        assert!(
            store
                .session_widget_html_bytes("s1", "other", 1, false)
                .await
                .unwrap()
                .is_none()
        );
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
            .update_session_widget(
                &store.widget_write_now("s1").await.unwrap(),
                "a",
                1,
                WidgetWrite::Document(document(1)),
                11,
                WriteExtras::default(),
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
                .update_session_widget(
                    &store.widget_write_now("s1").await.unwrap(),
                    "a",
                    1,
                    WidgetWrite::Document(document(2)),
                    12,
                    html(&write(2, 10))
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
            .publish_session_widget(
                &store.widget_write_now("s1").await.unwrap(),
                "a",
                &document(1),
                10,
                html(&write(1, 10)),
            )
            .await
            .unwrap();
        let mut revision = 1;
        for number in 2..=55 {
            let UpdateOutcome::Committed(next) = store
                .update_session_widget(
                    &store.widget_write_now("s1").await.unwrap(),
                    "a",
                    revision,
                    WidgetWrite::Document(document(number)),
                    20 + number,
                    html(&write(number, 10)),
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
        // The widget, a page and the oldest retained version, in one snapshot.
        let snapshot = store
            .session_widget_html_version_page("s1", "a", None, 3)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(snapshot.widget.revision, revision);
        assert_eq!(
            snapshot
                .versions
                .iter()
                .map(|v| v.version)
                .collect::<Vec<_>>(),
            [55, 54, 53]
        );
        assert_eq!(snapshot.oldest, Some(6));
        assert!(
            store
                .session_widget_html_version_page("s1", "absent", None, 3)
                .await
                .unwrap()
                .is_none()
        );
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
        assert!(matches!(
            store
                .publish_session_widget(
                    &store.widget_write_now("s1").await.unwrap(),
                    "a",
                    &document(1),
                    10,
                    html(&write(1, 10))
                )
                .await
                .unwrap(),
            PublishOutcome::Committed(_)
        ));
        assert!(matches!(
            store
                .publish_session_widget(
                    &store.widget_write_now("s1").await.unwrap(),
                    "b",
                    &document(1),
                    11,
                    html(&write(1, 10))
                )
                .await
                .unwrap(),
            PublishOutcome::Committed(_)
        ));
        // The bound counts the recorded sizes: two versions recorded at half
        // of it each fill it without allocating hundreds of MiB here.
        store
            .execute_for_test(&format!(
                "UPDATE session_widget_html_versions SET bytes = {} WHERE session_id = 's1'",
                HTML_BYTES_PER_SESSION / 2
            ))
            .await
            .unwrap();
        assert_eq!(
            store
                .publish_session_widget(
                    &store.widget_write_now("s1").await.unwrap(),
                    "c",
                    &document(1),
                    12,
                    html(&write(1, 1))
                )
                .await
                .unwrap(),
            PublishOutcome::HtmlLimit(HtmlBound::Session)
        );
        assert!(
            store.session_widget("s1", "c").await.unwrap().is_none(),
            "a refused publish leaves no widget"
        );
        assert_eq!(
            store
                .update_session_widget(
                    &store.widget_write_now("s1").await.unwrap(),
                    "a",
                    1,
                    WidgetWrite::Document(document(2)),
                    13,
                    html(&write(2, 1))
                )
                .await
                .unwrap(),
            UpdateOutcome::HtmlLimit(HtmlBound::Session)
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
